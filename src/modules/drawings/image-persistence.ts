/**
 * Supplied rasters outlive the tab.
 *
 * A raster is never inside the DWG or DXF: the file points at an image and the
 * user supplies it (IMAGEATTACH / IMAGEFOLDER). Those pixels used to live only
 * in the session's in-memory map, so a save, a reload or a reopened drawing put
 * every image back to "missing" and the drawing came back blank. This module
 * keeps the bytes in IndexedDB, keyed by the drawing the user supplied them for
 * and the base name the drawing references them by, so they come back with it.
 *
 * Two limits are deliberate, because a folder of site photos can be hundreds of
 * megabytes and a silent quota failure looks like a broken drawing:
 * - a per-file cap (MAX_FILE_BYTES): a bigger raster is not stored, and the
 *   caller is told so it can say why;
 * - a per-drawing cap (MAX_DRAWING_BYTES): the oldest supplied files are
 *   dropped first, and the caller is told how many.
 */

export const IMAGE_DB_NAME = "obs-cad-supplied-images";
export const IMAGE_DB_VERSION = 1;
export const IMAGE_STORE = "images";
/** A single raster above this is used for the session but not kept. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** Total kept per drawing. */
export const MAX_DRAWING_BYTES = 128 * 1024 * 1024;

export interface StoredImageRecord {
  /** `${drawingKey}::${name}` - one row per supplied file per drawing. */
  id: string;
  drawingKey: string;
  /** Lower-cased base name, the same key the viewer matches references by. */
  name: string;
  blob: Blob;
  bytes: number;
  at: number;
}

export interface StoredImage {
  name: string;
  blob: Blob;
  bytes: number;
  at: number;
}

/** The caps, injectable so a test can exercise eviction with tiny blobs. */
export interface ImageLimits {
  maxFileBytes: number;
  maxDrawingBytes: number;
}
export const DEFAULT_LIMITS: ImageLimits = { maxFileBytes: MAX_FILE_BYTES, maxDrawingBytes: MAX_DRAWING_BYTES };

export interface SaveResult {
  stored: boolean;
  /** Why it was not stored, in the words the caller can log. */
  reason?: "too-large" | "unavailable";
  /** Names dropped to stay under the per-drawing cap. */
  evicted: string[];
}

export const imageRecordId = (drawingKey: string, name: string): string =>
  `${drawingKey.trim().toLowerCase()}::${name.trim().toLowerCase()}`;

/** The base name a drawing references a raster by (a DWG may store a Windows path). */
export const imageBaseName = (file: string | undefined): string =>
  !file ? "" : (file.split(/[\\/]/).pop() ?? "").trim().toLowerCase();

type Idb = IDBDatabase;

const request = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error("indexedDB request failed"));
  });

const txDone = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("indexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("indexedDB transaction aborted"));
  });

/** Open (and on first use create) the store. Resolves null when the browser gives us none. */
export function openImageDb(factory?: IDBFactory): Promise<Idb | null> {
  const idb = factory ?? (typeof indexedDB !== "undefined" ? indexedDB : undefined);
  if (!idb) return Promise.resolve(null);
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(IMAGE_DB_NAME, IMAGE_DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IMAGE_STORE)) {
        const store = db.createObjectStore(IMAGE_STORE, { keyPath: "id" });
        store.createIndex("byDrawing", "drawingKey", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
}

/** Every raster kept for one drawing, oldest first. */
export async function loadSuppliedImages(drawingKey: string, db?: Idb | null): Promise<StoredImage[]> {
  const conn = db ?? (await openImageDb());
  if (!conn) return [];
  try {
    const tx = conn.transaction(IMAGE_STORE, "readonly");
    const rows = await request<StoredImageRecord[]>(
      tx.objectStore(IMAGE_STORE).index("byDrawing").getAll(drawingKey.trim().toLowerCase()) as IDBRequest<StoredImageRecord[]>,
    );
    await txDone(tx);
    return rows
      .filter((r) => r && r.blob instanceof Blob)
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
      .map((r) => ({ name: r.name, blob: r.blob, bytes: r.bytes, at: r.at }));
  } catch {
    return [];
  }
}

/**
 * Keep one supplied raster. Honest about what it could not keep: an oversized
 * file is used for the session and reported, not silently dropped.
 */
export async function saveSuppliedImage(
  drawingKey: string,
  name: string,
  blob: Blob,
  now: number,
  db?: Idb | null,
  limits: ImageLimits = DEFAULT_LIMITS,
): Promise<SaveResult> {
  const cleanName = name.trim().toLowerCase();
  if (!cleanName) return { stored: false, reason: "unavailable", evicted: [] };
  if (blob.size > limits.maxFileBytes) return { stored: false, reason: "too-large", evicted: [] };
  const conn = db ?? (await openImageDb());
  if (!conn) return { stored: false, reason: "unavailable", evicted: [] };
  try {
    const existing = await loadSuppliedImages(drawingKey, conn);
    const evicted: string[] = [];
    let total = existing.filter((e) => e.name !== cleanName).reduce((n, e) => n + e.bytes, 0) + blob.size;
    const dropOrder = existing.filter((e) => e.name !== cleanName).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    const toDrop: string[] = [];
    while (total > limits.maxDrawingBytes && dropOrder.length) {
      const victim = dropOrder.shift()!;
      total -= victim.bytes;
      toDrop.push(victim.name);
      evicted.push(victim.name);
    }
    const tx = conn.transaction(IMAGE_STORE, "readwrite");
    const store = tx.objectStore(IMAGE_STORE);
    for (const n of toDrop) store.delete(imageRecordId(drawingKey, n));
    const record: StoredImageRecord = {
      id: imageRecordId(drawingKey, cleanName),
      drawingKey: drawingKey.trim().toLowerCase(),
      name: cleanName,
      blob,
      bytes: blob.size,
      at: now,
    };
    store.put(record);
    await txDone(tx);
    return { stored: true, evicted };
  } catch {
    return { stored: false, reason: "unavailable", evicted: [] };
  }
}

/** Forget one supplied raster (the user asked for it, or the drawing no longer points at it). */
export async function forgetSuppliedImage(drawingKey: string, name: string, db?: Idb | null): Promise<boolean> {
  const conn = db ?? (await openImageDb());
  if (!conn) return false;
  try {
    const tx = conn.transaction(IMAGE_STORE, "readwrite");
    tx.objectStore(IMAGE_STORE).delete(imageRecordId(drawingKey, name));
    await txDone(tx);
    return true;
  } catch {
    return false;
  }
}

/** Forget every raster kept for one drawing. */
export async function forgetAllSuppliedImages(drawingKey: string, db?: Idb | null): Promise<number> {
  const conn = db ?? (await openImageDb());
  if (!conn) return 0;
  try {
    const rows = await loadSuppliedImages(drawingKey, conn);
    const tx = conn.transaction(IMAGE_STORE, "readwrite");
    const store = tx.objectStore(IMAGE_STORE);
    for (const r of rows) store.delete(imageRecordId(drawingKey, r.name));
    await txDone(tx);
    return rows.length;
  } catch {
    return 0;
  }
}

/** Total bytes kept for one drawing, for the panel's honest line. */
export async function suppliedImageBytes(drawingKey: string, db?: Idb | null): Promise<number> {
  const rows = await loadSuppliedImages(drawingKey, db);
  return rows.reduce((n, r) => n + r.bytes, 0);
}
