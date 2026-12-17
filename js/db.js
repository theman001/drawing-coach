// IndexedDB data layer. Everything the app keeps lives here (images as Blobs).
//
// stores:
//   connections { id, provider, name, model, imageModel, apiKey, baseUrl, createdAt, updatedAt }
//   projects    { id, name, goal, styleDesc, connectionId, styleSheet, mySheet, done: {1..6: bool}, createdAt, updatedAt }
//   images      { id, projectId, step, kind, blob, width, height, createdAt }      index: projectId
//   records     { id, projectId, step, kind, text, imageIds, meta, model, createdAt } index: projectId
//   meta        { key, value }   e.g. defaultConnectionId

export const STORES = ['connections', 'projects', 'images', 'records', 'meta'];
let dbPromise;

function open() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('drawing-coach', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('connections', { keyPath: 'id' });
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('images', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      db.createObjectStore('records', { keyPath: 'id' }).createIndex('projectId', 'projectId');
      db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

/** Run fn(store...) inside one transaction; resolves with fn's result after commit. */
async function tx(names, mode, fn) {
  const t = (await open()).transaction(names, mode);
  const out = fn(...[names].flat().map((n) => t.objectStore(n)));
  const committed = new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onabort = () => reject(t.error); // not onerror: t.error is still null there
  });
  // all() also observes a failed request promise in `out`, so it is never an unhandled rejection
  return (await Promise.all([out, committed]))[0];
}

export const get = (store, id) => tx(store, 'readonly', (s) => done(s.get(id)));
export const getAll = (store) => tx(store, 'readonly', (s) => done(s.getAll()));
export const put = (store, obj) => tx(store, 'readwrite', (s) => done(s.put(obj))).then(() => obj);
export const del = (store, id) => tx(store, 'readwrite', (s) => done(s.delete(id)));
export const delMany = (store, ids) => tx(store, 'readwrite', (s) => ids.forEach((id) => s.delete(id)));
export const byProject = (store, projectId) => tx(store, 'readonly', (s) => done(s.index('projectId').getAll(projectId)));

export const getMeta = async (key) => (await get('meta', key))?.value;
export const setMeta = (key, value) => put('meta', { key, value });

/** Project + its images and records, in one transaction. */
export const deleteProject = (id) =>
  tx(['projects', 'images', 'records'], 'readwrite', (p, i, r) => {
    p.delete(id);
    for (const s of [i, r]) s.index('projectId').getAllKeys(id).onsuccess = (e) => e.target.result.forEach((k) => s.delete(k));
  });

export const clearAll = () => tx(STORES, 'readwrite', (...stores) => stores.forEach((s) => s.clear()));
/** 일부 저장소만 비운다 (API 초기화·프로젝트 초기화). */
export const clearStores = (names) => tx(names, 'readwrite', (...stores) => stores.forEach((s) => s.clear()));

/** Replace everything with `data` ({ store: rows[] }) atomically. */
export const replaceAll = (data) =>
  tx(STORES, 'readwrite', (...stores) =>
    stores.forEach((s) => { s.clear(); (data[s.name] || []).forEach((row) => s.put(row)); }));

/** Connection a project should use: its own pick, else the default, else the first one. */
export async function resolveConnection(project) {
  const all = await getAll('connections');
  const pick = (id) => all.find((c) => c.id === id);
  return pick(project?.connectionId) || pick(await getMeta('defaultConnectionId')) || all[0] || null;
}
