import * as db from './db.js';
import { readTags, parseFileName } from './id3.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const audio = $('#audio');
// A cada publicação: aumente APP_VERSION, acrescente a entrada no topo de CHANGELOG
// e use o mesmo número na VERSION de sw.js.
const APP_VERSION = 4;
const CHANGELOG = [
  { v: 4, date: '18/12/2026', notes: ['Novo botão ⓘ na Biblioteca com a versão e as novidades.', 'Aviso quando uma atualização é instalada, com o botão “Atualizar”.'] },
  { v: 3, date: '18/12/2026', notes: ['Tela bloqueada: os controles de anterior/próxima são registrados de novo a cada música, para o iPhone não mostrar “±10 s”.', 'O app busca sempre a versão mais nova quando há internet.'] },
  { v: 2, date: '18/12/2026', notes: ['Tela bloqueada sem os botões de ±10 s.', 'Capa quadrada na tela bloqueada, sem faixas brancas.'] },
  { v: 1, date: '29/10/2026', notes: ['Primeira versão: biblioteca, player, playlists, favoritos e busca.'] },
];

const state = {
  tracks: new Map(),
  favorites: [],
  playlists: [],
  view: 'library',
  libTab: 'songs',
  sort: 'title',
  query: '',
  recents: [],
  queue: [],
  original: [],
  index: -1,
  shuffle: false,
  loop: 'off',
  context: '',
  collection: null,
  editing: false,
  seeking: false,
};

const lists = new Map();
const artUrls = new Map();
let fileUrl = null;

/* ---------- Utilitários ---------- */

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const icon = (name, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} aria-hidden="true"><use href="#i-${name}"/></svg>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const UNKNOWN_ARTIST = 'Artista desconhecido';
const UNKNOWN_ALBUM = 'Álbum desconhecido';

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const s = Math.floor(sec % 60), m = Math.floor(sec / 60) % 60, h = Math.floor(sec / 3600);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function totalLabel(ids) {
  const secs = ids.reduce((sum, id) => sum + (state.tracks.get(id)?.duration || 0), 0);
  const h = Math.floor(secs / 3600), m = Math.round((secs % 3600) / 60);
  const dur = h ? `${h} h ${String(m).padStart(2, '0')} min` : secs && m < 1 ? 'menos de 1 min' : `${m} min`;
  return `${plural(ids.length, 'música', 'músicas')} · ${dur}`;
}

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

const GRADIENTS = [
  'radial-gradient(circle at 28% 30%, #E9D5FF 0%, rgba(233,213,255,0) 32%), radial-gradient(circle at 72% 72%, #6366F1 0%, rgba(99,102,241,0) 48%), linear-gradient(150deg, #2E1065 0%, #6D28D9 55%, #C026D3 100%)',
  'radial-gradient(circle at 70% 25%, #67E8F9 0%, rgba(103,232,249,0) 40%), linear-gradient(160deg, #0C4A6E, #1E1B4B)',
  'radial-gradient(circle at 50% 110%, #FDBA74 0%, rgba(253,186,116,0) 55%), linear-gradient(180deg, #1E3A8A, #312E81)',
  'radial-gradient(circle at 30% 70%, #F472B6 0%, rgba(244,114,182,0) 45%), linear-gradient(135deg, #18181B, #4C1D95)',
  'conic-gradient(from 200deg at 50% 50%, #7C3AED, #22D3EE, #7C3AED)',
  'radial-gradient(circle at 70% 30%, #FDE68A 0%, rgba(253,230,138,0) 40%), linear-gradient(170deg, #78350F, #1C1917)',
  'linear-gradient(135deg, #27272A 0%, #3F3F46 50%, #6D28D9 100%)',
  'radial-gradient(circle at 50% 40%, #A78BFA 0%, rgba(167,139,250,0) 35%), linear-gradient(180deg, #09090B, #1E1B4B)',
  'radial-gradient(circle at 25% 25%, #FB7185 0%, rgba(251,113,133,0) 40%), linear-gradient(135deg, #4C0519, #1E1B4B)',
];

function artUrl(t) {
  if (!t?.art) return null;
  if (!artUrls.has(t.id)) artUrls.set(t.id, URL.createObjectURL(t.art));
  return artUrls.get(t.id);
}

function coverStyle(t, seed) {
  const url = artUrl(t);
  if (url) return `background-image:url('${url}')`;
  const key = seed ?? (t ? (t.album || t.title) : 'x');
  return `background-image:${GRADIENTS[hash(key) % GRADIENTS.length]}`;
}

function coverHTML(t, { cls = '', seed, glyph = 'note', eq = false } = {}) {
  const hasArt = !!t?.art;
  return `<span class="cover ${cls}" style="${esc(coverStyle(t, seed))}">${hasArt ? '' : `<span class="cover-glyph">${icon(glyph)}</span>`}${eq ? '<span class="eq"><i></i><i></i><i></i><i></i></span>' : ''}</span>`;
}

// Normaliza caractere a caractere (sem acento, minúsculo) mantendo o mesmo comprimento.
function fold(s) {
  let out = '';
  for (const ch of String(s)) {
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '') || ch;
    out += base.toLowerCase()[0] || ch;
  }
  return out;
}

function highlight(text, q) {
  if (!q) return esc(text);
  const chars = [...text];
  const folded = fold(text);
  const i = folded.indexOf(q);
  if (i < 0) return esc(text);
  return esc(chars.slice(0, i).join('')) + `<mark>${esc(chars.slice(i, i + q.length).join(''))}</mark>` + esc(chars.slice(i + q.length).join(''));
}

const current = () => state.tracks.get(state.queue[state.index]) || null;
const artistOf = (t) => t.artist || UNKNOWN_ARTIST;
const albumKey = (t) => `${t.album || UNKNOWN_ALBUM}\u0001${t.albumArtist || ''}`;

function albumArtist(ts) {
  if (ts[0]?.albumArtist) return ts[0].albumArtist;
  const names = new Set(ts.map(artistOf));
  return names.size === 1 ? [...names][0] : 'Vários artistas';
}

function sortedTracks() {
  const all = [...state.tracks.values()];
  if (state.sort === 'recent') return all.sort((a, b) => b.addedAt - a.addedAt);
  if (state.sort === 'artist') return all.sort((a, b) => collator.compare(artistOf(a), artistOf(b)) || collator.compare(a.title, b.title));
  return all.sort((a, b) => collator.compare(a.title, b.title));
}

/* ---------- Linhas de música ---------- */

function trackRow(t, listKey, i, { query = '', removable = false } = {}) {
  const isCur = current()?.id === t.id;
  const sub = query ? highlight(artistOf(t), query) : esc(artistOf(t));
  return `<li class="row${isCur ? ' is-current' : ''}" data-id="${t.id}">
    ${removable ? `<button class="remove-btn" data-action="remove-from-playlist" data-index="${i}" aria-label="Remover ${esc(t.title)} da playlist">${icon('minus-circle')}</button>` : ''}
    <button class="row-main" data-action="play-list" data-list="${listKey}" data-index="${i}">
      ${coverHTML(t, { eq: true })}
      <span class="row-text"><span class="row-title">${highlight(t.title, query)}</span><span class="row-sub">${sub}</span></span>
    </button>
    <span class="row-time">${t.duration ? fmt(t.duration) : ''}</span>
    <button class="row-btn more" data-action="track-menu" data-id="${t.id}" aria-label="Opções de ${esc(t.title)}">${icon('more')}</button>
    ${removable ? `<span class="drag-handle" aria-hidden="true">${icon('drag')}</span>` : ''}
  </li>`;
}

function trackList(ids, listKey, opts = {}) {
  lists.set(listKey, ids);
  return `<ul class="list" data-list="${listKey}">${ids.map((id, i) => trackRow(state.tracks.get(id), listKey, i, opts)).join('')}</ul>`;
}

function markCurrent() {
  const id = current()?.id;
  $$('.row[data-id]').forEach((row) => row.classList.toggle('is-current', row.dataset.id === id));
}

/* ---------- Biblioteca ---------- */

function emptyLibrary() {
  return `<div class="empty">
    <div class="empty-art">${icon('note')}</div>
    <h2>Sua biblioteca está vazia</h2>
    <p>Adicione arquivos MP3 do app Arquivos do iPhone, do iCloud Drive ou de uma pasta do computador. Eles ficam guardados neste aparelho.</p>
    <button class="pill-btn solid" data-action="import">${icon('plus')}Adicionar músicas</button>
  </div>`;
}

function renderLibrary() {
  const n = state.tracks.size;
  $('#library-count').textContent = n ? `${plural(n, 'música', 'músicas')} · neste aparelho` : 'Nenhuma música ainda';
  $$('#view-library .chip').forEach((c) => {
    const on = c.dataset.tab === state.libTab;
    c.classList.toggle('is-active', on);
    c.setAttribute('aria-selected', on);
  });
  const body = $('#library-body');
  if (!n) { body.innerHTML = emptyLibrary(); return; }

  if (state.libTab === 'artists') {
    const groups = new Map();
    for (const t of state.tracks.values()) {
      const a = artistOf(t);
      if (!groups.has(a)) groups.set(a, []);
      groups.get(a).push(t);
    }
    const names = [...groups.keys()].sort(collator.compare);
    body.innerHTML = `<ul class="list" style="padding-top:10px">${names.map((name) => {
      const ts = groups.get(name);
      const withArt = ts.find((t) => t.art) || ts[0];
      return `<li class="row"><button class="row-main" data-action="open-collection" data-type="artist" data-key="${esc(name)}">
        ${coverHTML(withArt, { cls: 'round', seed: name, glyph: 'user' })}
        <span class="row-text"><span class="row-title">${esc(name)}</span><span class="row-sub">${plural(ts.length, 'música', 'músicas')}</span></span>
      </button></li>`;
    }).join('')}</ul>`;
    return;
  }

  if (state.libTab === 'albums') {
    const groups = new Map();
    for (const t of state.tracks.values()) {
      const k = albumKey(t);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    const keys = [...groups.keys()].sort(collator.compare);
    body.innerHTML = `<div class="grid">${keys.map((k) => {
      const ts = groups.get(k);
      const album = k.split('\u0001')[0];
      const artist = albumArtist(ts);
      return `<button class="card" data-action="open-collection" data-type="album" data-key="${esc(k)}">
        ${coverHTML(ts.find((t) => t.art) || ts[0], { seed: album, glyph: 'disc' })}
        <span><span class="card-title" style="display:block">${esc(album)}</span><span class="card-sub" style="display:block">${esc(artist)}</span></span>
      </button>`;
    }).join('')}</div>`;
    return;
  }

  const ids = sortedTracks().map((t) => t.id);
  body.innerHTML = `
    <div class="action-pair">
      <button class="pill-btn" data-action="play-all" data-list="library">${icon('play')}Tocar tudo</button>
      <button class="pill-btn" data-action="shuffle-all" data-list="library">${icon('shuffle')}Aleatório</button>
    </div>
    <div class="sort-row">
      <label><span class="sr-only">Ordenar por</span>
        <select class="sort-select" id="sort-select">
          <option value="title"${state.sort === 'title' ? ' selected' : ''}>Ordenar: Título</option>
          <option value="artist"${state.sort === 'artist' ? ' selected' : ''}>Ordenar: Artista</option>
          <option value="recent"${state.sort === 'recent' ? ' selected' : ''}>Ordenar: Adicionadas recentemente</option>
        </select>
      </label>
    </div>
    ${trackList(ids, 'library')}`;
}

/* ---------- Playlists ---------- */

function playlistCoverTrack(ids) {
  return ids.map((id) => state.tracks.get(id)).find((t) => t?.art) || null;
}

function renderPlaylists() {
  const favIds = state.favorites.filter((id) => state.tracks.has(id));
  const pls = [...state.playlists].sort((a, b) => b.createdAt - a.createdAt);
  $('#playlists-body').innerHTML = `
    <button class="fav-card" data-action="open-collection" data-type="favorites">
      <span class="fav-icon">${icon('heart-fill')}</span>
      <span class="fav-text"><strong>Favoritos</strong><span>${favIds.length ? totalLabel(favIds) : 'Toque no coração para salvar'}</span></span>
      ${favIds.length ? `<span class="fav-play" data-action="play-favorites" role="button" aria-label="Tocar Favoritos">${icon('play')}</span>` : ''}
    </button>
    <div class="section-head"><h2>Suas playlists</h2><span>${plural(pls.length, 'playlist', 'playlists')}</span></div>
    <div class="grid" style="padding-top:0">
      <button class="card card-new" data-action="new-playlist">
        <span class="cover">${icon('plus')}Nova playlist</span>
        <span class="card-sub">Criar</span>
      </button>
      ${pls.map((pl) => {
        const ids = pl.trackIds.filter((id) => state.tracks.has(id));
        return `<button class="card" data-action="open-collection" data-type="playlist" data-key="${pl.id}">
          ${coverHTML(playlistCoverTrack(ids), { seed: pl.id, glyph: 'playlist' })}
          <span><span class="card-title" style="display:block">${esc(pl.name)}</span><span class="card-sub" style="display:block">${plural(ids.length, 'música', 'músicas')}</span></span>
        </button>`;
      }).join('')}
    </div>
    <button class="app-version" data-action="about">Leitor de Música · versão ${APP_VERSION} · ${CHANGELOG[0].date}</button>`;
}

/* ---------- Busca ---------- */

function renderSearch() {
  const q = fold(state.query.trim());
  $('#search-clear').hidden = !state.query;
  const body = $('#search-body');
  if (!state.tracks.size) {
    body.innerHTML = `<div class="empty"><h2>Nada para buscar ainda</h2><p>Adicione músicas à biblioteca para encontrá-las aqui.</p><button class="pill-btn solid" data-action="import">${icon('plus')}Adicionar músicas</button></div>`;
    return;
  }
  if (!q) {
    body.innerHTML = state.recents.length
      ? `<div class="section-head"><h2>Buscas recentes</h2><button data-action="clear-recents">Limpar</button></div>
         <div class="recents">${state.recents.map((r) => `<button class="recent" data-action="recent" data-q="${esc(r)}">${icon('clock')}${esc(r)}</button>`).join('')}</div>`
      : `<div class="empty"><h2>Busque nas suas músicas</h2><p>Digite parte do título, do artista ou do álbum. Os resultados aparecem enquanto você digita.</p></div>`;
    return;
  }
  const hits = sortedTracks().filter((t) => fold(t.title).includes(q) || fold(artistOf(t)).includes(q) || fold(t.album || '').includes(q));
  if (!hits.length) {
    body.innerHTML = `<div class="empty"><h2>Nada encontrado</h2><p>Nenhuma música local corresponde a “${esc(state.query.trim())}”.</p></div>`;
    return;
  }
  body.innerHTML = `<div class="result-count">${hits.length === 1 ? '1 RESULTADO' : `${hits.length} RESULTADOS`}</div>${trackList(hits.map((t) => t.id), 'search', { query: q })}`;
}

function rememberSearch() {
  const q = state.query.trim();
  if (!q) return;
  state.recents = [q, ...state.recents.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 8);
  db.put('kv', state.recents, 'recents');
}

/* ---------- Página de coleção (playlist, favoritos, artista, álbum) ---------- */

function getCollection() {
  const c = state.collection;
  if (!c) return null;
  if (c.type === 'favorites') {
    const ids = state.favorites.filter((id) => state.tracks.has(id));
    return { title: 'Favoritos', ids, seed: 'fav', glyph: 'heart-fill', context: 'Favoritos' };
  }
  if (c.type === 'playlist') {
    const pl = state.playlists.find((p) => p.id === c.key);
    if (!pl) return null;
    const ids = pl.trackIds.filter((id) => state.tracks.has(id));
    return { title: pl.name, ids, pl, seed: pl.id, glyph: 'playlist', editable: true, context: pl.name };
  }
  if (c.type === 'artist') {
    const ts = [...state.tracks.values()].filter((t) => artistOf(t) === c.key)
      .sort((a, b) => collator.compare(a.album || '', b.album || '') || (a.track || 0) - (b.track || 0) || collator.compare(a.title, b.title));
    return { title: c.key, ids: ts.map((t) => t.id), seed: c.key, glyph: 'user', round: true, context: c.key };
  }
  if (c.type === 'album') {
    const ts = [...state.tracks.values()].filter((t) => albumKey(t) === c.key)
      .sort((a, b) => (a.track || 0) - (b.track || 0) || collator.compare(a.title, b.title));
    const album = c.key.split('\u0001')[0];
    return { title: album, sub: albumArtist(ts), ids: ts.map((t) => t.id), seed: album, glyph: 'disc', context: album };
  }
  return null;
}

function renderCollection() {
  const page = $('#collection');
  const col = getCollection();
  if (!col) { closeCollection(); return; }
  const coverTrack = playlistCoverTrack(col.ids);
  const editing = state.editing && col.editable;
  page.innerHTML = `
    <div class="page-glow"></div>
    <div class="page-bar">
      <button class="text-btn" data-action="close-collection">${icon('chevron-left')}Voltar</button>
      ${col.editable ? `<span style="display:flex;gap:4px">
        ${editing ? '' : `<button class="text-btn" data-action="playlist-menu" aria-label="Opções da playlist">${icon('more')}</button>`}
        <button class="text-btn bold" data-action="toggle-edit">${editing ? 'Concluído' : 'Editar'}</button>
      </span>` : ''}
    </div>
    <div class="hero">
      ${coverHTML(coverTrack, { cls: col.round ? 'round' : '', seed: col.seed, glyph: col.glyph })}
      <h2>${esc(col.title)}</h2>
      <p>${col.sub ? `${esc(col.sub)} · ` : ''}${col.ids.length ? totalLabel(col.ids) : 'Nenhuma música'}</p>
    </div>
    ${col.ids.length && !editing ? `<div class="action-pair">
      <button class="pill-btn solid" data-action="play-all" data-list="collection">${icon('play')}Tocar</button>
      <button class="pill-btn" data-action="shuffle-all" data-list="collection">${icon('shuffle')}Aleatório</button>
    </div>` : ''}
    ${col.editable ? `<div class="add-songs"><button class="pill-btn" data-action="add-songs">${icon('plus')}Adicionar músicas</button></div>` : ''}
    ${col.ids.length ? `<div class="${editing ? 'editing' : ''}">${trackList(col.ids, 'collection', { removable: col.editable })}</div>`
      : `<div class="empty" style="padding-top:36px"><p>${state.collection.type === 'favorites' ? 'Toque no coração no player para guardar músicas aqui.' : 'Esta lista ainda está vazia.'}</p></div>`}`;
}

function openCollection(type, key) {
  state.collection = { type, key };
  state.editing = false;
  renderCollection();
  const page = $('#collection');
  page.scrollTop = 0;
  page.inert = false;
  page.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => { if (state.collection) page.classList.add('is-open'); });
}

function closeCollection() {
  const page = $('#collection');
  if (!state.collection) return;
  state.collection = null;
  state.editing = false;
  page.classList.remove('is-open');
  page.inert = true;
  page.setAttribute('aria-hidden', 'true');
}

/* ---------- Abas ---------- */

function renderView() {
  if (state.view === 'library') renderLibrary();
  if (state.view === 'playlists') renderPlaylists();
  if (state.view === 'search') renderSearch();
  if (state.collection) renderCollection();
}

function switchTab(name) {
  closeCollection();
  state.view = name;
  $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${name}`));
  $$('.tab').forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle('is-active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  renderView();
  window.scrollTo(0, 0);
  if (name === 'search') $('#search-input').focus({ preventScroll: true });
}

/* ---------- Reprodução ---------- */

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

async function playList(ids, index, { shuffle = false, context = '' } = {}) {
  if (!ids.length) return;
  state.original = ids.slice();
  state.context = context;
  if (shuffle) state.shuffle = true;
  if (state.shuffle) {
    const first = index ?? Math.floor(Math.random() * ids.length);
    const rest = shuffled(ids.filter((_, i) => i !== first));
    state.queue = [ids[first], ...rest];
    await loadIndex(0, true);
  } else {
    state.queue = ids.slice();
    await loadIndex(index ?? 0, true);
  }
}

async function loadIndex(i, autoplay) {
  state.index = i;
  const t = current();
  if (!t) return;
  const blob = await db.get('files', t.id);
  if (!blob) {
    toast(`Não foi possível abrir “${t.title}”.`);
    return;
  }
  if (fileUrl) URL.revokeObjectURL(fileUrl);
  fileUrl = URL.createObjectURL(blob);
  audio.src = fileUrl;
  updateNowPlaying();
  if (autoplay) {
    try { await audio.play(); } catch (err) { if (err.name !== 'AbortError') console.warn(err); }
  }
  saveSession();
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (auto && state.loop === 'one') {
    audio.currentTime = 0;
    audio.play();
    return;
  }
  let i = state.index + 1;
  if (i >= state.queue.length) {
    if (state.loop === 'all' || !auto) i = 0;
    else {
      audio.pause();
      audio.currentTime = 0;
      return;
    }
  }
  loadIndex(i, auto || !audio.paused);
}

function prev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  let i = state.index - 1;
  if (i < 0) i = state.loop === 'all' ? state.queue.length - 1 : 0;
  loadIndex(i, !audio.paused);
}

function togglePlay() {
  if (!current()) {
    const ids = sortedTracks().map((t) => t.id);
    if (ids.length) playList(ids, 0, { context: 'Biblioteca' });
    else $('#file-input').click();
    return;
  }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}

function toggleShuffle() {
  const cur = state.queue[state.index];
  state.shuffle = !state.shuffle;
  if (cur) {
    if (state.shuffle) {
      state.queue = [cur, ...shuffled(state.original.filter((id) => id !== cur))];
      state.index = 0;
    } else {
      state.queue = state.original.slice();
      state.index = Math.max(0, state.queue.indexOf(cur));
    }
  }
  updateModes();
  renderQueue();
  saveSession();
  toast(state.shuffle ? 'Aleatório ativado' : 'Aleatório desativado');
}

function cycleLoop() {
  state.loop = { off: 'all', all: 'one', one: 'off' }[state.loop];
  updateModes();
  saveSession();
  toast({ off: 'Repetir desativado', all: 'Repetindo todas', one: 'Repetindo esta música' }[state.loop]);
}

function playNext(id) {
  if (!current()) { playList([id], 0, { context: 'Fila' }); return; }
  state.queue.splice(state.index + 1, 0, id);
  const pos = state.original.indexOf(state.queue[state.index]);
  state.original.splice(pos + 1, 0, id);
  renderQueue();
  saveSession();
  toast('Vai tocar a seguir');
}

function addToQueue(id) {
  if (!current()) { playList([id], 0, { context: 'Fila' }); return; }
  state.queue.push(id);
  state.original.push(id);
  renderQueue();
  saveSession();
  toast('Adicionada ao fim da fila');
}

function dropFromQueue(ids) {
  const cur = state.queue[state.index];
  const gone = new Set(ids);
  state.queue = state.queue.filter((id) => !gone.has(id));
  state.original = state.original.filter((id) => !gone.has(id));
  if (cur && gone.has(cur)) {
    const wasPlaying = !audio.paused;
    if (state.queue.length) loadIndex(Math.min(state.index, state.queue.length - 1), wasPlaying);
    else clearPlayer();
  } else {
    state.index = state.queue.indexOf(cur);
    renderQueue();
  }
  saveSession();
}

function clearPlayer() {
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  state.queue = [];
  state.original = [];
  state.index = -1;
  closePlayer();
  updateNowPlaying();
}

/* ---------- Interface do player ---------- */

function formatLabel(t) {
  const ext = (t.fileName?.match(/\.([^.]+)$/)?.[1] || t.type?.split('/')[1] || '').toUpperCase().replace('MPEG', 'MP3');
  if (!t.duration || !t.size) return ext;
  const kbps = Math.round((t.size * 8) / t.duration / 1000);
  const common = [96, 128, 160, 192, 224, 256, 320].find((k) => Math.abs(k - kbps) <= 8);
  return `${ext} · ${common || kbps} kbps`;
}

function updateNowPlaying() {
  const t = current();
  document.body.classList.toggle('has-mini', !!t);
  $('#mini').hidden = !t;
  if (!t) {
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    markCurrent();
    return;
  }
  const style = coverStyle(t);
  const glyph = t.art ? '' : `<span class="cover-glyph">${icon('note')}</span>`;
  $('#mini-cover').setAttribute('style', style);
  $('#mini-cover').innerHTML = glyph;
  $('#mini-title').textContent = t.title;
  $('#mini-artist').textContent = artistOf(t);
  $('#player-art').setAttribute('style', style);
  $('#player-art').innerHTML = glyph;
  $('#player-art').setAttribute('aria-label', `Capa de ${t.album || t.title}`);
  $('#player-art').setAttribute('role', 'img');
  $('#player-bg').setAttribute('style', style);
  $('#player-title').textContent = t.title;
  $('#player-artist').textContent = artistOf(t);
  $('#player-eyebrow').textContent = state.context ? 'TOCANDO DE' : 'TOCANDO';
  $('#player-context').textContent = state.context || t.album || '';
  $('#player-format').textContent = formatLabel(t);
  $('.mini-main').setAttribute('aria-label', `Abrir player: ${t.title}, ${artistOf(t)}`);
  updateFav();
  updateModes();
  renderQueue();
  markCurrent();
  updateProgress();

  if ('mediaSession' in navigator) {
    const setMeta = (artwork) => {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: artistOf(t), album: t.album || '', artwork });
    };
    const icon512 = [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
    if (!t.art) setMeta(icon512);
    else if (squareArt.has(t.id)) setMeta([{ src: squareArt.get(t.id), sizes: '512x512', type: 'image/jpeg' }]);
    else {
      setMeta(icon512);
      squareArtUrl(t).then((src) => {
        if (src && current()?.id === t.id) setMeta([{ src, sizes: '512x512', type: 'image/jpeg' }]);
      });
    }
  }
}

// A tela bloqueada do iOS preenche capas que não são quadradas com faixas brancas:
// recorta o centro da capa num quadrado só para ela.
const squareArt = new Map();
async function squareArtUrl(t) {
  try {
    const bmp = await createImageBitmap(t.art);
    const side = Math.min(bmp.width, bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 512, 512);
    bmp.close?.();
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    squareArt.set(t.id, url);
    return url;
  } catch {
    return null;
  }
}

function updatePlayState() {
  const playing = !audio.paused && !!current();
  document.body.classList.toggle('is-paused', !playing);
  $('#player').classList.toggle('is-paused', !playing);
  for (const btn of [$('#btn-play'), $('#mini-play')]) {
    btn.innerHTML = icon(playing ? 'pause' : 'play');
    btn.setAttribute('aria-label', playing ? 'Pausar' : 'Tocar');
    btn.classList.toggle('is-play', !playing);
  }
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

function updateModes() {
  const sh = $('#btn-shuffle');
  sh.setAttribute('aria-pressed', state.shuffle);
  const lp = $('#btn-loop');
  lp.classList.toggle('is-on', state.loop !== 'off');
  lp.querySelector('.badge').hidden = state.loop !== 'one';
  lp.setAttribute('aria-label', { off: 'Repetir: desligado', all: 'Repetir: todas', one: 'Repetir: uma' }[state.loop]);
}

function updateFav() {
  const t = current();
  const on = !!t && state.favorites.includes(t.id);
  const btn = $('#player-fav');
  btn.setAttribute('aria-pressed', on);
  btn.setAttribute('aria-label', on ? 'Remover dos Favoritos' : 'Favoritar');
  btn.innerHTML = icon(on ? 'heart-fill' : 'heart');
}

function setRange(input, frac) {
  input.style.setProperty('--p', `${Math.max(0, Math.min(1, frac)) * 100}%`);
}

function updateProgress() {
  const dur = audio.duration || current()?.duration || 0;
  const cur = audio.currentTime || 0;
  const frac = dur ? cur / dur : 0;
  $('#mini-progress').style.width = `${frac * 100}%`;
  if (state.seeking) return;
  const seek = $('#seek');
  seek.value = Math.round(frac * 1000);
  setRange(seek, frac);
  $('#t-cur').textContent = fmt(cur);
  $('#t-left').textContent = `-${fmt(Math.max(0, dur - cur))}`;
}

function renderQueue() {
  const upcoming = state.queue.slice(state.index + 1, state.index + 101);
  const mode = [state.shuffle && 'aleatório', state.loop === 'all' && 'repetindo', state.loop === 'one' && 'repetindo uma'].filter(Boolean).join(' · ');
  $('#queue-sub').textContent = [state.context && `Tocando de ${state.context}`, mode].filter(Boolean).join(' · ');
  $('#queue-list').innerHTML = upcoming.length
    ? upcoming.map((id, k) => {
      const t = state.tracks.get(id);
      if (!t) return '';
      return `<li class="queue-item"><button class="row-main" data-action="jump" data-index="${state.index + 1 + k}">
        ${coverHTML(t)}
        <span class="row-text"><span class="row-title">${esc(t.title)}</span><span class="row-sub">${esc(artistOf(t))}</span></span>
      </button></li>`;
    }).join('')
    : `<li class="queue-empty">${state.loop === 'all' ? 'A fila recomeça do início.' : 'Nada mais na fila.'}</li>`;
}

function openPlayer() {
  if (!current()) return;
  const p = $('#player');
  p.inert = false;
  p.setAttribute('aria-hidden', 'false');
  p.classList.add('is-open');
}

function closePlayer() {
  const p = $('#player');
  p.classList.remove('is-open', 'show-queue');
  $('#btn-queue').setAttribute('aria-pressed', 'false');
  p.inert = true;
  p.setAttribute('aria-hidden', 'true');
}

// Arrastar para baixo fecha o player.
function setupPlayerDrag() {
  const p = $('#player');
  let startY = null, lastY = 0, lastT = 0, v = 0;
  const down = (e) => {
    if (e.target.closest('button, input, .queue-panel')) return;
    startY = e.clientY; lastY = startY; lastT = e.timeStamp; v = 0;
    p.classList.add('dragging');
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (startY === null) return;
    const dy = Math.max(0, e.clientY - startY);
    v = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastT);
    lastY = e.clientY; lastT = e.timeStamp;
    p.style.transform = `translateY(${dy}px)`;
  };
  const up = (e) => {
    if (startY === null) return;
    const dy = e.clientY - startY;
    startY = null;
    p.classList.remove('dragging');
    p.style.transform = '';
    if (dy > 120 || v > 0.6) closePlayer();
  };
  for (const el of [$('#player-grab'), $('.player-header'), $('.player-stage')]) {
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }
}

/* ---------- Favoritos e playlists ---------- */

function toggleFav(id) {
  const t = state.tracks.get(id);
  if (!t) return;
  const on = state.favorites.includes(id);
  state.favorites = on ? state.favorites.filter((x) => x !== id) : [id, ...state.favorites];
  db.put('kv', state.favorites, 'favorites');
  updateFav();
  if (!on) {
    const btn = $('#player-fav');
    btn.classList.remove('pop');
    void btn.offsetWidth;
    btn.classList.add('pop');
  }
  if (state.view === 'playlists' || state.collection?.type === 'favorites') renderView();
  toast(on ? 'Removida dos Favoritos' : 'Adicionada aos Favoritos');
}

async function createPlaylist(trackIds = []) {
  const name = await promptDialog({ title: 'Nova playlist', text: 'Dê um nome para a playlist.', placeholder: 'Minha playlist', ok: 'Criar' });
  if (!name) return null;
  const pl = { id: uid(), name, trackIds, createdAt: Date.now() };
  state.playlists.push(pl);
  await db.put('playlists', pl);
  renderView();
  return pl;
}

async function savePlaylist(pl) {
  await db.put('playlists', pl);
  renderView();
}

async function addToPlaylist(pl, ids) {
  const fresh = ids.filter((id) => !pl.trackIds.includes(id));
  pl.trackIds.push(...fresh);
  await savePlaylist(pl);
  if (fresh.length) toast(`${plural(fresh.length, 'música adicionada', 'músicas adicionadas')} a “${pl.name}”`);
  else toast(`Já estava em “${pl.name}”`);
}

async function removeFromPlaylist(index) {
  const col = getCollection();
  if (!col?.pl) return;
  const id = col.ids[index];
  const pl = col.pl;
  const realIndex = pl.trackIds.indexOf(id);
  pl.trackIds.splice(realIndex, 1);
  await savePlaylist(pl);
  const t = state.tracks.get(id);
  toast(`“${t?.title}” removida`, {
    action: 'Desfazer',
    onAction: async () => {
      pl.trackIds.splice(realIndex, 0, id);
      await savePlaylist(pl);
    },
  });
}

async function deleteTrack(id) {
  const t = state.tracks.get(id);
  if (!t) return;
  const ok = await confirmDialog({ title: 'Apagar música?', text: `“${t.title}” será apagada deste aparelho e de todas as playlists.`, ok: 'Apagar', danger: true });
  if (!ok) return;
  dropFromQueue([id]);
  await db.removeTrack(id);
  state.tracks.delete(id);
  if (artUrls.has(id)) { URL.revokeObjectURL(artUrls.get(id)); artUrls.delete(id); }
  state.favorites = state.favorites.filter((x) => x !== id);
  db.put('kv', state.favorites, 'favorites');
  for (const pl of state.playlists) {
    if (pl.trackIds.includes(id)) {
      pl.trackIds = pl.trackIds.filter((x) => x !== id);
      db.put('playlists', pl);
    }
  }
  renderView();
  toast('Música apagada');
}

// Reordenar arrastando a alça (modo de edição da playlist).
function setupReorder() {
  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.editing .drag-handle');
    if (!handle) return;
    const row = handle.closest('.row');
    const rows = $$('.row', row.parentElement);
    drag = { row, rows, from: rows.indexOf(row), to: rows.indexOf(row), startY: e.clientY, h: row.offsetHeight };
    row.classList.add('dragging');
    rows.forEach((r) => r !== row && r.classList.add('shifting'));
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    drag.row.style.transform = `translateY(${dy}px)`;
    drag.to = Math.max(0, Math.min(drag.rows.length - 1, drag.from + Math.round(dy / drag.h)));
    drag.rows.forEach((r, i) => {
      if (r === drag.row) return;
      let shift = 0;
      if (drag.to > drag.from && i > drag.from && i <= drag.to) shift = -drag.h;
      if (drag.to < drag.from && i < drag.from && i >= drag.to) shift = drag.h;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  });
  const end = async () => {
    if (!drag) return;
    const { from, to, rows } = drag;
    drag = null;
    rows.forEach((r) => { r.style.transform = ''; r.classList.remove('dragging', 'shifting'); });
    if (from === to) return;
    const col = getCollection();
    if (!col?.pl) return;
    const ids = col.ids.slice();
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    const missing = col.pl.trackIds.filter((id) => !state.tracks.has(id));
    col.pl.trackIds = [...ids, ...missing];
    await savePlaylist(col.pl);
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}

/* ---------- Folhas, diálogos e avisos ---------- */

let sheetTimer = null;
function openSheet(html, { tall = false } = {}) {
  const sheet = $('#sheet'), bd = $('#sheet-backdrop');
  clearTimeout(sheetTimer);
  sheet.innerHTML = `<span class="sheet-grab" aria-hidden="true"></span>${html}`;
  sheet.classList.toggle('tall', tall);
  sheet.hidden = false;
  bd.hidden = false;
  requestAnimationFrame(() => { if (!sheet.hidden) { sheet.classList.add('is-open'); bd.classList.add('is-open'); } });
}

function closeSheet() {
  const sheet = $('#sheet'), bd = $('#sheet-backdrop');
  if (sheet.hidden) return;
  sheet.classList.remove('is-open');
  bd.classList.remove('is-open');
  sheetTimer = setTimeout(() => { sheet.hidden = true; bd.hidden = true; }, 320);
}

function sheetItem(cmd, label, ic, { id = '', danger = false, extra = '' } = {}) {
  return `<li><button class="sheet-item${danger ? ' danger' : ''}" data-action="sheet-cmd" data-cmd="${cmd}" data-id="${id}" ${extra}>${icon(ic)}${label}</button></li>`;
}

function openTrackMenu(id, { inPlaylist = false } = {}) {
  const t = state.tracks.get(id);
  if (!t) return;
  const fav = state.favorites.includes(id);
  openSheet(`
    <div class="sheet-head">${coverHTML(t)}<span class="sheet-head-text"><strong>${esc(t.title)}</strong><span>${esc(artistOf(t))}${t.album ? ` · ${esc(t.album)}` : ''}</span></span></div>
    <ul class="sheet-items">
      ${sheetItem('play-next', 'Tocar a seguir', 'play-next', { id })}
      ${sheetItem('add-queue', 'Adicionar à fila', 'queue', { id })}
      ${sheetItem('fav', fav ? 'Remover dos Favoritos' : 'Adicionar aos Favoritos', fav ? 'heart-fill' : 'heart', { id })}
      ${sheetItem('to-playlist', 'Adicionar a uma playlist…', 'playlist', { id })}
      ${sheetItem('artist', 'Ver artista', 'user', { id })}
      ${sheetItem('album', 'Ver álbum', 'disc', { id })}
      ${sheetItem('delete', 'Apagar do aparelho', 'trash', { id, danger: true })}
    </ul>
    <button class="sheet-cancel" data-action="close-sheet">Cancelar</button>`);
}

function openPlaylistChooser(id) {
  const pls = [...state.playlists].sort((a, b) => collator.compare(a.name, b.name));
  openSheet(`
    <div class="sheet-head"><span class="sheet-title">Adicionar a uma playlist</span></div>
    <ul class="sheet-items">
      ${sheetItem('new-with', 'Nova playlist…', 'plus', { id })}
      ${pls.map((pl) => sheetItem('add-to', esc(pl.name), 'playlist', { id, extra: `data-pl="${pl.id}"` })).join('')}
    </ul>
    <button class="sheet-cancel" data-action="close-sheet">Cancelar</button>`);
}

function openPlaylistMenu() {
  openSheet(`
    <ul class="sheet-items">
      ${sheetItem('rename-pl', 'Renomear playlist', 'edit')}
      ${sheetItem('delete-pl', 'Apagar playlist', 'trash', { danger: true })}
    </ul>
    <button class="sheet-cancel" data-action="close-sheet">Cancelar</button>`);
}

// Seletor para adicionar várias músicas à playlist aberta.
const picker = { selected: new Set(), q: '' };

function openPicker() {
  picker.selected = new Set();
  picker.q = '';
  openSheet(`
    <div class="picker-top">
      <button class="text-btn" data-action="close-sheet">Cancelar</button>
      <span class="sheet-title">Adicionar músicas</span>
      <button class="text-btn bold" data-action="picker-done" id="picker-done">OK</button>
    </div>
    <div class="picker-search"><label class="search-field">${icon('search')}<span class="sr-only">Filtrar músicas</span><input id="picker-input" type="search" placeholder="Filtrar" autocomplete="off"></label></div>
    <ul class="picker-list" id="picker-list"></ul>`, { tall: true });
  renderPicker();
  $('#picker-input').addEventListener('input', (e) => { picker.q = e.target.value; renderPicker(); });
}

function renderPicker() {
  const q = fold(picker.q.trim());
  const inPl = new Set(getCollection()?.ids || []);
  const ts = sortedTracks().filter((t) => !q || fold(t.title).includes(q) || fold(artistOf(t)).includes(q));
  $('#picker-list').innerHTML = ts.length ? ts.map((t) => {
    const already = inPl.has(t.id);
    const on = picker.selected.has(t.id) || already;
    return `<li><button class="pick" data-action="pick" data-id="${t.id}" aria-pressed="${on}" ${already ? 'disabled style="opacity:.5"' : ''}>
      ${coverHTML(t)}
      <span class="row-text"><span class="row-title">${highlight(t.title, q)}</span><span class="row-sub">${esc(artistOf(t))}${already ? ' · já está na playlist' : ''}</span></span>
      <span class="check">${icon('check')}</span>
    </button></li>`;
  }).join('') : '<li class="queue-empty">Nenhuma música encontrada.</li>';
  const n = picker.selected.size;
  $('#picker-done').textContent = n ? `Adicionar (${n})` : 'OK';
}

let dialogResolve = null;

function showDialog({ title, text = '', input = false, value = '', placeholder = '', ok = 'OK', danger = false }) {
  const bd = $('#dialog-backdrop');
  $('#dialog-title').textContent = title;
  $('#dialog-text').textContent = text;
  const inp = $('#dialog-input');
  inp.hidden = !input;
  inp.value = value;
  inp.placeholder = placeholder;
  const okBtn = $('#dialog-ok');
  okBtn.textContent = ok;
  okBtn.classList.toggle('danger', danger);
  bd.hidden = false;
  requestAnimationFrame(() => bd.classList.add('is-open'));
  if (input) setTimeout(() => { inp.focus(); inp.select(); }, 60);
  return new Promise((resolve) => { dialogResolve = resolve; });
}

function closeDialog(result) {
  const bd = $('#dialog-backdrop');
  bd.classList.remove('is-open');
  bd.hidden = true;
  const r = dialogResolve;
  dialogResolve = null;
  r?.(result);
}

async function promptDialog(opts) {
  const res = await showDialog({ ...opts, input: true });
  const v = typeof res === 'string' ? res.trim() : '';
  return v || null;
}

const confirmDialog = async (opts) => (await showDialog(opts)) !== null;

/* ---------- Versão e atualizações ---------- */

let swReg = null;
let updateReady = false;

function changelogHTML(entries) {
  return entries.map((e) => `<section class="release">
    <h3>Versão ${e.v}<span>${e.date}</span></h3>
    <ul>${e.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
  </section>`).join('');
}

function openAbout({ title, only } = {}) {
  const entries = only ? CHANGELOG.filter((e) => only.includes(e.v)) : CHANGELOG;
  const status = updateReady
    ? `<button class="pill-btn solid" data-action="reload">${icon('refresh')}Nova versão pronta: atualizar agora</button>`
    : `<button class="pill-btn" data-action="check-update" id="check-update">${icon('refresh')}Procurar atualização</button>`;
  openSheet(`
    <div class="about-head">
      <img src="icons/icon-192.png" alt="" width="56" height="56">
      <div><strong>${esc(title || 'Leitor de Música')}</strong><span>Versão ${APP_VERSION} · atualizado em ${CHANGELOG[0].date}</span></div>
    </div>
    <div class="about-body">
      ${only ? '' : `<div class="about-status">${status}</div>`}
      <h2 class="about-sub">${only ? 'O que mudou' : 'Histórico de atualizações'}</h2>
      ${changelogHTML(entries)}
    </div>
    <button class="sheet-cancel" data-action="close-sheet">${only ? 'Entendi' : 'Fechar'}</button>`, { tall: !only });
}

async function checkForUpdate() {
  const btn = $('#check-update');
  if (btn) { btn.disabled = true; btn.lastChild.textContent = 'Procurando…'; }
  try {
    if (!swReg) throw new Error('sem service worker');
    await swReg.update();
    // Dá um instante para a versão nova instalar e assumir.
    await new Promise((r) => setTimeout(r, 2500));
    if (updateReady || swReg.installing || swReg.waiting) {
      updateReady = true;
      openAbout();
    } else if (btn) {
      btn.lastChild.textContent = `Você já está na versão mais nova (${APP_VERSION})`;
    }
  } catch {
    if (btn) { btn.disabled = false; btn.lastChild.textContent = 'Sem conexão: tente de novo'; }
  }
}

function markUpdateReady() {
  if (updateReady) return;
  updateReady = true;
  $('#about-dot').hidden = false;
  toast('Nova versão do app instalada', { action: 'Atualizar', onAction: () => location.reload(), duration: 0 });
}

// Mostra as novidades uma vez, na primeira abertura depois de uma atualização.
function showWhatsNew(hasData) {
  let seen = 0;
  try { seen = Number(localStorage.getItem('leitor-seen-version')) || 0; } catch { /* sem armazenamento */ }
  // Até a versão 3 o app não guardava a versão vista: quem já tem músicas veio de lá.
  if (!seen && hasData) seen = 3;
  try { localStorage.setItem('leitor-seen-version', String(APP_VERSION)); } catch { /* sem armazenamento */ }
  if (!seen || seen >= APP_VERSION) return;
  const fresh = CHANGELOG.filter((e) => e.v > seen).map((e) => e.v);
  openAbout({ title: `Atualizado para a versão ${APP_VERSION}`, only: fresh });
}

let toastTimer = null;
function toast(text, { action, onAction, duration = action ? 5000 : 2200 } = {}) {
  const el = $('#toast');
  $('#toast-text').textContent = text;
  const btn = $('#toast-action');
  btn.hidden = !action;
  btn.textContent = action || '';
  btn.onclick = action ? () => { el.hidden = true; onAction?.(); } : null;
  el.hidden = false;
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  if (duration) toastTimer = setTimeout(() => { el.hidden = true; }, duration);
}

/* ---------- Importação ---------- */

function probeDuration(file) {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = (d) => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      a.removeAttribute('src');
      resolve(isFinite(d) ? d : 0);
    };
    a.preload = 'metadata';
    a.onloadedmetadata = () => finish(a.duration);
    a.onerror = () => finish(0);
    setTimeout(() => finish(0), 8000);
    a.src = url;
  });
}

async function shrinkArt(blob) {
  if (!blob) return null;
  try {
    const bmp = await createImageBitmap(blob);
    const max = 600;
    if (bmp.width <= max && bmp.height <= max && blob.size < 250_000) { bmp.close?.(); return blob; }
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    return await new Promise((r) => canvas.toBlob((b) => r(b || blob), 'image/jpeg', 0.86));
  } catch {
    return blob;
  }
}

const AUDIO_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|oga|opus|mp4)$/i;

async function importFiles(files) {
  const audioFiles = files.filter((f) => f.type.startsWith('audio/') || AUDIO_EXT.test(f.name));
  if (!audioFiles.length) { toast('Nenhum arquivo de áudio selecionado.'); return; }
  navigator.storage?.persist?.().catch(() => {});
  const known = new Set([...state.tracks.values()].map((t) => `${t.fileName}|${t.size}`));
  let added = 0, skipped = 0, failed = 0;
  for (let i = 0; i < audioFiles.length; i++) {
    const f = audioFiles[i];
    toast(`Importando ${i + 1} de ${audioFiles.length}…`, { duration: 0 });
    if (known.has(`${f.name}|${f.size}`)) { skipped++; continue; }
    try {
      const tags = /\.mp3$/i.test(f.name) || f.type === 'audio/mpeg' ? await readTags(f) : {};
      const fromName = parseFileName(f.name);
      const track = {
        id: uid(),
        title: tags.title || fromName.title || f.name,
        artist: tags.artist || fromName.artist || '',
        album: tags.album || '',
        albumArtist: tags.albumArtist || '',
        track: tags.track || 0,
        year: tags.year || '',
        duration: await probeDuration(f),
        art: await shrinkArt(tags.picture),
        fileName: f.name,
        size: f.size,
        type: f.type || 'audio/mpeg',
        addedAt: Date.now() + i,
      };
      await db.addTrack(track, f);
      state.tracks.set(track.id, track);
      known.add(`${f.name}|${f.size}`);
      added++;
    } catch (err) {
      console.error('Falha ao importar', f.name, err);
      failed++;
      if (err?.name === 'QuotaExceededError') { toast('Sem espaço no aparelho para mais músicas.'); break; }
    }
  }
  renderView();
  const parts = [];
  if (added) parts.push(`${plural(added, 'música adicionada', 'músicas adicionadas')}`);
  if (skipped) parts.push(`${skipped} já na biblioteca`);
  if (failed) parts.push(`${failed} com erro`);
  toast(parts.join(' · ') || 'Nada importado');
}

/* ---------- Sessão ---------- */

let saveTimer = null;
function saveSession() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    db.put('kv', {
      queue: state.queue, original: state.original, index: state.index,
      shuffle: state.shuffle, loop: state.loop, context: state.context,
      time: audio.currentTime || 0,
    }, 'session').catch(() => {});
  }, 300);
}

async function restoreSession() {
  const s = await db.get('kv', 'session');
  if (!s) return;
  state.shuffle = !!s.shuffle;
  state.loop = s.loop || 'off';
  state.context = s.context || '';
  const curId = s.queue?.[s.index];
  state.queue = (s.queue || []).filter((id) => state.tracks.has(id));
  state.original = (s.original || []).filter((id) => state.tracks.has(id));
  const i = state.queue.indexOf(curId);
  updateModes();
  if (i < 0) return;
  await loadIndex(i, false);
  if (s.time) {
    audio.addEventListener('loadedmetadata', () => { audio.currentTime = s.time; updateProgress(); }, { once: true });
  }
}

/* ---------- Eventos ---------- */

const actions = {
  'tab': (el) => switchTab(el.dataset.tab),
  'lib-tab': (el) => { state.libTab = el.dataset.tab; renderLibrary(); },
  'import': () => $('#file-input').click(),
  'play-list': (el) => {
    const ids = lists.get(el.dataset.list) || [];
    const ctx = { library: 'Biblioteca', search: 'Busca', collection: getCollection()?.context }[el.dataset.list];
    if (el.dataset.list === 'search') rememberSearch();
    playList(ids, +el.dataset.index, { context: ctx });
  },
  'play-all': (el) => {
    state.shuffle = false;
    actions['play-list']({ dataset: { list: el.dataset.list, index: 0 } });
  },
  'shuffle-all': (el) => {
    const ids = lists.get(el.dataset.list) || [];
    const ctx = el.dataset.list === 'library' ? 'Biblioteca' : getCollection()?.context;
    playList(ids, undefined, { shuffle: true, context: ctx });
  },
  'play-favorites': (el, e) => {
    e.stopPropagation();
    const ids = state.favorites.filter((id) => state.tracks.has(id));
    playList(ids, 0, { context: 'Favoritos' });
  },
  'toggle-play': togglePlay,
  'next': () => next(false),
  'prev': prev,
  'shuffle': toggleShuffle,
  'loop': cycleLoop,
  'open-player': openPlayer,
  'close-player': closePlayer,
  'toggle-queue': () => {
    const on = $('#player').classList.toggle('show-queue');
    $('#btn-queue').setAttribute('aria-pressed', on);
  },
  'jump': (el) => loadIndex(+el.dataset.index, true),
  'fav-current': () => { const t = current(); if (t) toggleFav(t.id); },
  'current-menu': () => { const t = current(); if (t) openTrackMenu(t.id); },
  'track-menu': (el) => openTrackMenu(el.dataset.id),
  'close-sheet': closeSheet,
  'open-collection': (el, e) => {
    if (e.target.closest('[data-action="play-favorites"]')) return;
    openCollection(el.dataset.type, el.dataset.key);
  },
  'close-collection': closeCollection,
  'toggle-edit': () => { state.editing = !state.editing; renderCollection(); },
  'playlist-menu': openPlaylistMenu,
  'new-playlist': () => createPlaylist(),
  'add-songs': openPicker,
  'remove-from-playlist': (el) => removeFromPlaylist(+el.dataset.index),
  'pick': (el) => {
    const id = el.dataset.id;
    if (picker.selected.has(id)) picker.selected.delete(id); else picker.selected.add(id);
    el.setAttribute('aria-pressed', picker.selected.has(id));
    const n = picker.selected.size;
    $('#picker-done').textContent = n ? `Adicionar (${n})` : 'OK';
  },
  'picker-done': async () => {
    const pl = getCollection()?.pl;
    closeSheet();
    if (pl && picker.selected.size) await addToPlaylist(pl, [...picker.selected]);
  },
  'search-clear': () => {
    state.query = '';
    $('#search-input').value = '';
    renderSearch();
    $('#search-input').focus();
  },
  'recent': (el) => {
    state.query = el.dataset.q;
    $('#search-input').value = state.query;
    renderSearch();
  },
  'about': () => openAbout(),
  'check-update': checkForUpdate,
  'reload': () => location.reload(),
  'clear-recents': () => { state.recents = []; db.put('kv', [], 'recents'); renderSearch(); },
  'sheet-cmd': async (el) => {
    const { cmd, id } = el.dataset;
    const t = state.tracks.get(id);
    closeSheet();
    switch (cmd) {
      case 'play-next': playNext(id); break;
      case 'add-queue': addToQueue(id); break;
      case 'fav': toggleFav(id); break;
      case 'to-playlist': setTimeout(() => openPlaylistChooser(id), 330); break;
      case 'new-with': { const pl = await createPlaylist([id]); if (pl) toast(`Adicionada a “${pl.name}”`); break; }
      case 'add-to': { const pl = state.playlists.find((p) => p.id === el.dataset.pl); if (pl) addToPlaylist(pl, [id]); break; }
      case 'artist': closePlayer(); openCollection('artist', artistOf(t)); break;
      case 'album': closePlayer(); openCollection('album', albumKey(t)); break;
      case 'delete': deleteTrack(id); break;
      case 'rename-pl': {
        const pl = getCollection()?.pl;
        if (!pl) break;
        const name = await promptDialog({ title: 'Renomear playlist', value: pl.name, ok: 'Salvar' });
        if (name) { pl.name = name; savePlaylist(pl); }
        break;
      }
      case 'delete-pl': {
        const pl = getCollection()?.pl;
        if (!pl) break;
        if (await confirmDialog({ title: 'Apagar playlist?', text: `“${pl.name}” será apagada. As músicas continuam na biblioteca.`, ok: 'Apagar', danger: true })) {
          state.playlists = state.playlists.filter((p) => p.id !== pl.id);
          await db.del('playlists', pl.id);
          closeCollection();
          renderView();
          toast('Playlist apagada');
        }
        break;
      }
    }
  },
};

function bindEvents() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = actions[el.dataset.action];
    if (fn) fn(el, e);
  });

  document.addEventListener('change', (e) => {
    if (e.target.id === 'sort-select') {
      state.sort = e.target.value;
      db.put('kv', state.sort, 'sort');
      renderLibrary();
    }
  });

  $('#file-input').addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) importFiles(files);
  });

  const search = $('#search-input');
  search.addEventListener('input', () => { state.query = search.value; renderSearch(); });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { rememberSearch(); search.blur(); } });

  $('#dialog').addEventListener('submit', (e) => {
    e.preventDefault();
    closeDialog($('#dialog-input').hidden ? true : $('#dialog-input').value);
  });
  $('#dialog-cancel').addEventListener('click', () => closeDialog(null));

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    state.seeking = true;
    const dur = audio.duration || current()?.duration || 0;
    const frac = seek.value / 1000;
    setRange(seek, frac);
    $('#t-cur').textContent = fmt(frac * dur);
    $('#t-left').textContent = `-${fmt(dur - frac * dur)}`;
  });
  seek.addEventListener('change', () => {
    const dur = audio.duration || 0;
    if (dur) audio.currentTime = (seek.value / 1000) * dur;
    state.seeking = false;
    saveSession();
  });

  const vol = $('#volume');
  vol.addEventListener('input', () => {
    audio.volume = vol.value / 100;
    setRange(vol, vol.value / 100);
    db.put('kv', audio.volume, 'volume');
  });

  audio.addEventListener('play', updatePlayState);
  audio.addEventListener('pause', () => { updatePlayState(); saveSession(); });
  audio.addEventListener('ended', () => next(true));
  audio.addEventListener('timeupdate', () => {
    updateProgress();
    if (Math.floor(audio.currentTime) % 5 === 0) saveSession();
  });
  audio.addEventListener('loadedmetadata', () => {
    const t = current();
    if (t && audio.duration && Math.abs((t.duration || 0) - audio.duration) > 1) {
      t.duration = audio.duration;
      db.put('tracks', t);
    }
    updateProgress();
    updateMediaPosition();
  });
  audio.addEventListener('error', () => {
    if (!audio.getAttribute('src')) return;
    toast('Este arquivo não pode ser reproduzido neste aparelho.');
  });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    if (e.key === 'Escape') {
      if (!$('#dialog-backdrop').hidden) closeDialog(null);
      else if (!$('#sheet').hidden) closeSheet();
      else if ($('#player').classList.contains('is-open')) closePlayer();
      else closeCollection();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); });

  registerMediaHandlers();
  // O iOS ignora os controles registrados antes de o app virar o "Tocando agora"
  // e cai no padrão "±10 s": registra de novo sempre que a música começa a tocar.
  audio.addEventListener('playing', registerMediaHandlers);

  setupPlayerDrag();
  setupReorder();
}

function registerMediaHandlers() {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* ação não suportada */ } };
  set('play', () => audio.play());
  set('pause', () => audio.pause());
  set('previoustrack', prev);
  set('nexttrack', () => next(false));
  set('seekto', (d) => { audio.currentTime = d.seekTime; updateMediaPosition(); });
  // Com estes dois definidos, o iOS mostra "±10 s" no lugar de anterior/próxima.
  set('seekbackward', null);
  set('seekforward', null);
}

function updateMediaPosition() {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !audio.duration) return;
  try {
    navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, audio.duration) });
  } catch { /* ignorado */ }
}

// No iOS o volume é só do botão físico: esconde o controle quando o navegador ignora audio.volume.
function setupVolume(saved) {
  const probe = new Audio();
  probe.volume = 0.5;
  const controllable = Math.abs(probe.volume - 0.5) < 0.01;
  $('#volume-row').hidden = !controllable;
  if (controllable && typeof saved === 'number') audio.volume = saved;
  $('#volume').value = Math.round(audio.volume * 100);
  setRange($('#volume'), audio.volume);
}

/* ---------- Início ---------- */

async function init() {
  bindEvents();
  try {
    const [tracks, playlists, favorites, recents, sort, volume] = await Promise.all([
      db.getAll('tracks'), db.getAll('playlists'), db.get('kv', 'favorites'), db.get('kv', 'recents'), db.get('kv', 'sort'), db.get('kv', 'volume'),
    ]);
    for (const t of tracks) state.tracks.set(t.id, t);
    state.playlists = playlists;
    state.favorites = favorites || [];
    state.recents = recents || [];
    state.sort = sort || 'title';
    setupVolume(volume);
    await restoreSession();
  } catch (err) {
    console.error(err);
    toast('Não foi possível abrir o armazenamento do aparelho.');
  }
  updatePlayState();
  renderView();
  showWhatsNew(state.tracks.size > 0);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    // A versão nova assume sozinha (skipWaiting); se já havia uma antes, avisa para recarregar.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) markUpdateReady(); });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        swReg = reg;
        // Ao voltar para o app, procura uma versão nova.
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      })
      .catch((err) => console.warn('Service worker não registrado', err));
  }
}

init();
