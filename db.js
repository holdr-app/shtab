import { STORES, planImport, validateBackup } from './backup.js';

// Хранилище: IndexedDB. Один объектный склад на тип данных.
const DB_NAME = 'shtab', DB_VER = 1;
let _db;
function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => { _db = r.result; res(_db); };
    r.onerror = () => rej(r.error);
  });
}
const tx = async (s, mode, fn) => { const db = await open(); return new Promise((res, rej) => { const t = db.transaction(s, mode); const out = fn(t.objectStore(s)); t.oncomplete = () => res(out && 'result' in out ? out.result : out); t.onerror = () => rej(t.error); }); };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const all = s => tx(s, 'readonly', st => st.getAll());
export const get = (s, id) => tx(s, 'readonly', st => st.get(id));
export const put = (s, o) => { o.id = o.id || uid(); return tx(s, 'readwrite', st => { st.put(o); return { result: o }; }); };
export const del = (s, id) => tx(s, 'readwrite', st => st.delete(id));
// Читаем все разделы из одного снимка, пока другие вкладки могут менять записи.
export async function exportAll() {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, 'readonly');
    const data = { app: 'shtab', v: 1, at: new Date().toISOString() };
    for (const name of STORES) {
      const request = tx.objectStore(name).getAll();
      request.onsuccess = () => { data[name] = request.result; };
    }
    tx.oncomplete = () => resolve(data);
    tx.onabort = () => reject(tx.error);
  });
}

export async function importAll(data, options = {}) {
  validateBackup(data);
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, options.preview ? 'readonly' : 'readwrite');
    const keys = {};
    for (const name of STORES) {
      const request = tx.objectStore(name).getAllKeys();
      request.onsuccess = () => { keys[name] = new Set(request.result); };
    }
    // Запросы завершаются в порядке постановки. В последнем обработчике транзакция ещё активна.
    const settings = tx.objectStore('settings').getAll();
    let result, error;
    settings.onsuccess = () => {
      try {
        const { writes, ...counts } = planImport(data, keys, settings.result, options);
        result = counts;
        if (!options.preview) for (const name of STORES) {
          const store = tx.objectStore(name);
          for (const row of writes[name]) store.put(row);
        }
      } catch (err) {
        error = err;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(error || tx.error || new Error('Перенос отменён'));
  });
}

export const wipe = async () => { for (const s of STORES) for (const r of await all(s)) await del(s, r.id); };
