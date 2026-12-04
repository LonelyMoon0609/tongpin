/** Object URLs and original File objects live here, backed by IndexedDB for reload resilience. */
import { mimeFromName } from "./types";

export interface BlobEntry {
  url: string;
  mime: string;
  file?: File;
}

interface StoredBlobRow {
  id: string;
  blob: Blob;
  mime: string;
  name: string;
  updatedAt: number;
}

const DB_NAME = "tongpin-media-cache";
const STORE_NAME = "blobs";
const MAX_CACHED_TRACKS = 24;

const map = new Map<string, BlobEntry>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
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

async function persistBlob(id: string, blob: Blob, mime: string, name: string): Promise<void> {
  if (id === "demo-evening") return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const row: StoredBlobRow = { id, blob, mime, name, updatedAt: Date.now() };
    store.put(row);

    const allReq = store.getAll();
    allReq.onsuccess = () => {
      const rows = (allReq.result as StoredBlobRow[] | undefined) ?? [];
      if (rows.length > MAX_CACHED_TRACKS) {
        rows.sort((a, b) => a.updatedAt - b.updatedAt);
        const toDelete = rows.slice(0, rows.length - MAX_CACHED_TRACKS);
        for (const item of toDelete) {
          store.delete(item.id);
        }
      }
    };
  } catch {
    /* ignore IndexedDB quota or private browsing restrictions */
  }
}

async function deletePersistedBlob(id: string): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);
  } catch {
    /* ignore */
  }
}

export const blobs = {
  get(id: string): BlobEntry | undefined {
    return map.get(id);
  },
  set(id: string, entry: BlobEntry) {
    const prev = map.get(id);
    if (prev && prev.url !== entry.url) URL.revokeObjectURL(prev.url);
    map.set(id, entry);
  },
  putFile(id: string, file: File): string {
    const mime = file.type || mimeFromName(file.name);
    const url = URL.createObjectURL(file);
    this.set(id, { url, mime, file });
    void persistBlob(id, file, mime, file.name);
    return url;
  },
  putBytes(id: string, parts: BlobPart[], mime: string, name = "track"): string {
    const type = mime || mimeFromName(name);
    const blob = new Blob(parts, { type });
    const file = new File([blob], name, { type });
    const url = URL.createObjectURL(blob);
    this.set(id, { url, mime: type, file });
    void persistBlob(id, blob, type, name);
    return url;
  },
  has(id: string): boolean {
    return map.has(id);
  },
  async restore(id: string): Promise<BlobEntry | undefined> {
    const existing = map.get(id);
    if (existing) return existing;
    const db = await openCacheDb();
    if (!db) return undefined;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(id);
        req.onsuccess = () => {
          const existing = map.get(id);
          if (existing) {
            resolve(existing);
            return;
          }
          const row = req.result as StoredBlobRow | undefined;
          if (!row?.blob) {
            resolve(undefined);
            return;
          }
          const mime = row.mime || mimeFromName(row.name || "track");
          const file =
            row.blob instanceof File
              ? row.blob
              : new File([row.blob], row.name || "track", { type: mime });
          const url = URL.createObjectURL(file);
          const entry: BlobEntry = { url, mime, file };
          this.set(id, entry);
          resolve(entry);
        };
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    });
  },
  remove(id: string) {
    const prev = map.get(id);
    if (prev) URL.revokeObjectURL(prev.url);
    map.delete(id);
    void deletePersistedBlob(id);
  },
};
