// Gera os ícones PNG do app (o iOS exige PNG para o ícone da tela de início).
// Uso: node tools/make-icons.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
mkdirSync(outDir, { recursive: true });

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

const mix = (a, b, t) => a + (b - a) * t;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const C0 = hex('#2E1065'), C1 = hex('#6D28D9'), C2 = hex('#C026D3'), GLOW = hex('#E9D5FF');

// A nota musical em coordenadas 0..512, igual a icons/icon.svg.
function inEllipse(x, y, cx, cy, rx, ry, deg) {
  const a = (deg * Math.PI) / 180, dx = x - cx, dy = y - cy;
  const u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a);
  return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
}
function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const NOTE = [[196, 150], [346, 116], [346, 322], [322, 322], [322, 156], [220, 179], [220, 360], [196, 360]];
const inNote = (x, y) =>
  inPoly(x, y, NOTE) || inEllipse(x, y, 170, 358, 44, 34, -18) || inEllipse(x, y, 298, 326, 44, 34, -18);

function render(size, { rounded }) {
  const S = 4, scale = 512 / size, r = 112;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const x = (px + (sx + 0.5) / S) * scale, y = (py + (sy + 0.5) / S) * scale;
        if (rounded) {
          const cx = Math.min(Math.max(x, r), 512 - r), cy = Math.min(Math.max(y, r), 512 - r);
          if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        }
        const t = (x + y) / 1024;
        let c = t < 0.6 ? C0.map((v, i) => mix(v, C1[i], t / 0.6)) : C1.map((v, i) => mix(v, C2[i], (t - 0.6) / 0.4));
        const g = Math.max(0, 1 - Math.hypot(x - 143, y - 133) / 230) * 0.85;
        c = c.map((v, i) => mix(v, GLOW[i], g));
        if (inNote(x, y)) c = [255, 255, 255];
        R += c[0]; G += c[1]; B += c[2]; A += 255;
      }
      const n = S * S, o = py * (size * 4 + 1) + 1 + px * 4;
      const a = A / n;
      raw[o] = a ? Math.round(R / (A / 255)) : 0;
      raw[o + 1] = a ? Math.round(G / (A / 255)) : 0;
      raw[o + 2] = a ? Math.round(B / (A / 255)) : 0;
      raw[o + 3] = Math.round(a);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// iOS arredonda o ícone sozinho: o apple-touch-icon e o maskable ficam quadrados.
writeFileSync(join(outDir, 'apple-touch-icon.png'), render(180, { rounded: false }));
writeFileSync(join(outDir, 'icon-192.png'), render(192, { rounded: true }));
writeFileSync(join(outDir, 'icon-512.png'), render(512, { rounded: true }));
writeFileSync(join(outDir, 'icon-maskable-512.png'), render(512, { rounded: false }));
console.log('Ícones gerados em', outDir);
