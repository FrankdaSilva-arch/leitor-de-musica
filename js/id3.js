// Leitor mínimo de tags ID3 (v2.2, v2.3, v2.4 e v1) direto do arquivo, sem dependências.

const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const isFrameId = (b, o, len) => {
  for (let i = 0; i < len; i++) {
    const c = b[o + i];
    if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39))) return false;
  }
  return true;
};

// Remove a "dessincronização" (0xFF 0x00 → 0xFF).
function unsync(b) {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

function decode(bytes, enc) {
  if (!bytes.length) return '';
  let label = 'iso-8859-1';
  if (enc === 3) label = 'utf-8';
  else if (enc === 2) label = 'utf-16be';
  else if (enc === 1) {
    if (bytes[0] === 0xfe && bytes[1] === 0xff) { label = 'utf-16be'; bytes = bytes.subarray(2); }
    else { label = 'utf-16le'; if (bytes[0] === 0xff && bytes[1] === 0xfe) bytes = bytes.subarray(2); }
  }
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return '';
  }
}

function textFrame(body) {
  const s = decode(body.subarray(1), body[0]);
  return s.split('\u0000').map((x) => x.trim()).filter(Boolean).join(', ');
}

// Índice logo após o terminador nulo da string (1 byte ou 2 bytes alinhados, conforme a codificação).
function skipString(b, start, enc) {
  if (enc === 1 || enc === 2) {
    for (let i = start; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i + 2;
  } else {
    for (let i = start; i < b.length; i++) if (b[i] === 0) return i + 1;
  }
  return b.length;
}

function pictureFrame(body, v22) {
  const enc = body[0];
  let pos, mime;
  if (v22) {
    const fmt = String.fromCharCode(body[1], body[2], body[3]).toLowerCase();
    mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
    pos = 4;
  } else {
    const end = skipString(body, 1, 0);
    mime = decode(body.subarray(1, end - 1), 0).toLowerCase() || 'image/jpeg';
    if (!mime.includes('/')) mime = 'image/' + (mime === 'jpg' ? 'jpeg' : mime);
    pos = end;
  }
  const type = body[pos];
  pos = skipString(body, pos + 1, enc);
  const data = body.subarray(pos);
  if (data.length < 64) return null;
  // Confia na assinatura do arquivo mais que no tipo declarado.
  if (data[0] === 0x89 && data[1] === 0x50) mime = 'image/png';
  else if (data[0] === 0xff && data[1] === 0xd8) mime = 'image/jpeg';
  return { type, mime, data };
}

function readV2(head, data, result) {
  const ver = head[3], flags = head[5];
  if (flags & 0x80 && ver < 4) data = unsync(data);
  let pos = 0;
  if (flags & 0x40 && ver >= 3) pos = ver === 4 ? syncsafe(data, 0) : u32(data, 0) + 4;
  const v22 = ver === 2;
  const idLen = v22 ? 3 : 4, hdrLen = v22 ? 6 : 10;
  let picture = null;

  while (pos + hdrLen <= data.length && isFrameId(data, pos, idLen)) {
    const id = String.fromCharCode(...data.subarray(pos, pos + idLen));
    let size;
    if (v22) size = (data[pos + 3] << 16) | (data[pos + 4] << 8) | data[pos + 5];
    else if (ver === 4) {
      size = syncsafe(data, pos + 4);
      // Alguns programas gravam v2.4 com tamanho comum (não syncsafe).
      const alt = u32(data, pos + 4);
      if (alt !== size && !isFrameId(data, pos + hdrLen + size, 4) && isFrameId(data, pos + hdrLen + alt, 4)) size = alt;
    } else size = u32(data, pos + 4);
    if (size <= 0 || pos + hdrLen + size > data.length) break;

    let body = data.subarray(pos + hdrLen, pos + hdrLen + size);
    const fflags = v22 ? 0 : data[pos + 9];
    pos += hdrLen + size;

    if (ver === 3 && fflags & 0xc0) continue; // comprimido ou criptografado
    if (ver === 4) {
      if (fflags & 0x0c) continue;
      if (fflags & 0x02) body = unsync(body);
      if (fflags & 0x01) body = body.subarray(4);
    }

    switch (id) {
      case 'TIT2': case 'TT2': result.title ||= textFrame(body); break;
      case 'TPE1': case 'TP1': result.artist ||= textFrame(body); break;
      case 'TPE2': case 'TP2': result.albumArtist ||= textFrame(body); break;
      case 'TALB': case 'TAL': result.album ||= textFrame(body); break;
      case 'TRCK': case 'TRK': result.track ||= parseInt(textFrame(body), 10) || 0; break;
      case 'TYER': case 'TYE': case 'TDRC': result.year ||= textFrame(body).slice(0, 4); break;
      case 'APIC': case 'PIC': {
        const pic = pictureFrame(body, v22);
        if (pic && (!picture || (pic.type === 3 && picture.type !== 3))) picture = pic;
        break;
      }
    }
  }
  if (picture) result.picture = new Blob([picture.data], { type: picture.mime });
}

function readV1(b, result) {
  if (b[0] !== 0x54 || b[1] !== 0x41 || b[2] !== 0x47) return;
  const field = (o, n) => decode(b.subarray(o, o + n), 0).replace(/\u0000.*$/s, '').trim();
  result.title ||= field(3, 30);
  result.artist ||= field(33, 30);
  result.album ||= field(63, 30);
  result.year ||= field(93, 4);
  if (b[125] === 0 && b[126]) result.track ||= b[126];
}

export async function readTags(file) {
  const result = {};
  try {
    const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33 && head[3] >= 2 && head[3] <= 4) {
      const size = syncsafe(head, 6);
      const data = new Uint8Array(await file.slice(10, 10 + size).arrayBuffer());
      readV2(head, data, result);
    }
  } catch (err) {
    console.warn('ID3v2 ilegível em', file.name, err);
  }
  if ((!result.title || !result.artist) && file.size > 128) {
    try {
      readV1(new Uint8Array(await file.slice(file.size - 128).arrayBuffer()), result);
    } catch { /* sem ID3v1 */ }
  }
  return result;
}

// "01 - Artista - Título.mp3" → { artist, title }
export function parseFileName(name) {
  let base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  base = base.replace(/^\d{1,3}\s*[-.)]\s*/, '');
  const parts = base.split(/\s+[-–—]\s+/);
  if (parts.length >= 2) return { artist: parts[0].trim(), title: parts.slice(1).join(' - ').trim() };
  return { title: base };
}
