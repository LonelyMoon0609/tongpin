const KEY = "tongpin-wallpaper";
const DB_NAME = "tongpin-settings-db";
const STORE_NAME = "kv";

let memoryCache: string | null | undefined = undefined;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openSettingsDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function loadWallpaper(): string | null {
  if (memoryCache !== undefined) return memoryCache;
  if (typeof localStorage === "undefined") return null;
  try {
    const val = localStorage.getItem(KEY);
    if (val) memoryCache = val;
    return val;
  } catch {
    return null;
  }
}

export async function hydrateWallpaper(): Promise<string | null> {
  const db = await openSettingsDb();
  if (db) {
    const idbVal = await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(KEY);
        req.onsuccess = () => resolve((req.result as string | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (idbVal) {
      memoryCache = idbVal;
      return idbVal;
    }
  }
  return loadWallpaper();
}

export function saveWallpaper(data: string | null) {
  memoryCache = data;
  if (typeof localStorage !== "undefined") {
    try {
      if (!data) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, data);
    } catch {
      // If image exceeds localStorage 5MB quota, IndexedDB below still persists it cleanly
    }
  }
  void openSettingsDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      if (!data) store.delete(KEY);
      else store.put(data, KEY);
    } catch {
      /* ignore */
    }
  });
}

export async function encodeWallpaper(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const max = 1600;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no-canvas");
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL("image/jpeg", 0.78);
}
