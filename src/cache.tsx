/**
 * Small IndexedDB cache for the drillhole tables: the second visit opens
 * from the browser instead of downloading ~80 000 rows again. Entries are
 * refreshed after MAX_AGE; ?nocache in the URL skips the cache.
 */
const DB = "mining-webmap";
const STORE = "rows";
const MAX_AGE = 12 * 3600 * 1000;
const disabled = new URLSearchParams(location.search).has("nocache") || !("indexedDB" in globalThis);

let dbPromise: Promise<IDBDatabase> | null = null;
function open() {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const req = action(db.transaction(STORE, mode).objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

/** Value under key if fresh, otherwise load() and store it. */
export async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (disabled) return load();
  try {
    const entry = await run<{ time: number; value: T } | undefined>("readonly", (store) => store.get(key));
    if (entry && Date.now() - entry.time < MAX_AGE) return entry.value;
  } catch {
    // Private mode or blocked storage: just download.
  }
  const value = await load();
  run("readwrite", (store) => store.put({ time: Date.now(), value }, key)).catch(() => {});
  return value;
}
