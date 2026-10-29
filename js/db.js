// IndexedDB: guarda os arquivos de áudio, os dados das músicas, as playlists e as preferências.

const DB_NAME = 'leitor-musica';
const VERSION = 1;
let dbPromise;

function open() {
  dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

const wrap = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const getAll = async (name) => wrap((await store(name)).getAll());
export const get = async (name, key) => wrap((await store(name)).get(key));
export const put = async (name, value, key) => wrap((await store(name, 'readwrite')).put(value, key));
export const del = async (name, key) => wrap((await store(name, 'readwrite')).delete(key));

// Grava a música e o arquivo juntos, para nunca ficar uma sem o outro.
export async function addTrack(track, file) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['tracks', 'files'], 'readwrite');
    tx.objectStore('tracks').put(track);
    tx.objectStore('files').put(file, track.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function removeTrack(id) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['tracks', 'files'], 'readwrite');
    tx.objectStore('tracks').delete(id);
    tx.objectStore('files').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
