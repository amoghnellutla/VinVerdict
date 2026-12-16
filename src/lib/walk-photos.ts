/**
 * The walk-around's photos, kept on the phone only (IndexedDB: photos are too big for localStorage). Never uploaded.
 * Each is shrunk to at most 1600 px (JPEG) and dropped after 7 days, like the rest of what's kept about a car.
 * Browser only; every call resolves (null / false) when storage is blocked (private mode, full).
 */

const DB = "vinverdict";
const STORE = "walk-photos";
const KEEP_MS = 7 * 86_400_000;

type Row = { blob: Blob; at: number };

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); resolve(req ? (req.result as T) : null); };
      tx.onerror = () => { db.close(); resolve(null); };
      tx.onabort = () => { db.close(); resolve(null); };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export const photoKey = (carKey: string, itemId: string) => `${carKey}|${itemId}`;

export async function putPhoto(key: string, blob: Blob): Promise<boolean> {
  const row: Row = { blob, at: Date.now() };
  return (await run("readwrite", (s) => s.put(row, key))) !== null;
}

export async function getPhoto(key: string, now = Date.now()): Promise<Blob | null> {
  const row = await run<Row | undefined>("readonly", (s) => s.get(key));
  return row && row.blob instanceof Blob && now - row.at <= KEEP_MS ? row.blob : null;
}

export async function deletePhoto(key: string): Promise<void> {
  await run("readwrite", (s) => s.delete(key));
}

/** Drop photos older than 7 days (called when the walk-around opens). */
export async function prunePhotos(now = Date.now()): Promise<void> {
  await run("readwrite", (s) => {
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      const row = c.value as Row;
      if (!row || typeof row.at !== "number" || now - row.at > KEEP_MS) c.delete();
      c.continue();
    };
  });
}

/** A photo shrunk for keeping: at most `max` px on its long side, JPEG. Null if the browser can't decode it. */
export async function shrinkPhoto(file: Blob, max = 1600): Promise<Blob | null> {
  if (typeof createImageBitmap === "undefined") return null;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext("2d")?.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
  } catch {
    return null;
  }
}
