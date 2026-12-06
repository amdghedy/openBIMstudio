/**
 * The one opener for the project database.
 *
 * Two modules used to open `open-bim-studio` on their own, each at version 4
 * and each creating only the stores it needed: this one's caller (store.ts:
 * projects, modelBlobs, projectJournal, projectJournalBlobs) and
 * indexeddb-journal.ts (projectOps, projectOperationSnapshots,
 * projectJournalQuarantine). IndexedDB lets the *first* opener define the
 * schema for a version, so whichever module ran first won: the journal's three
 * stores existed, `projects` did not, and every save died with
 * `NotFoundError: One of the specified object stores was not found`. The
 * project could not be saved at all in that session, which is why a reload
 * showed an empty database and every in-memory edit was lost.
 *
 * One opener, one cached connection, every store created on upgrade. Version 5
 * is the version that repairs the databases the split left behind: an existing
 * version-4 database upgrades and gains the stores it was missing.
 *
 * `scopedDbName` still applies: each signed-in account gets its own database.
 */
import { scopedDbName } from "../../core/account-scope";

export const PROJECT_DB_NAME = "open-bim-studio";
export const PROJECT_DB_VERSION = 5;

export const STORE_PROJECTS = "projects";
export const STORE_MODEL_BLOBS = "modelBlobs";
export const STORE_JOURNAL = "projectJournal";
export const STORE_JOURNAL_BLOBS = "projectJournalBlobs";
export const STORE_OPERATION_JOURNAL = "projectOps";
export const STORE_OPERATION_SNAPSHOTS = "projectOperationSnapshots";
export const STORE_JOURNAL_QUARANTINE = "projectJournalQuarantine";

/** Every store this database must have, whatever module asked for the connection first. */
export const PROJECT_DB_STORES = [
  STORE_PROJECTS,
  STORE_MODEL_BLOBS,
  STORE_JOURNAL,
  STORE_JOURNAL_BLOBS,
  STORE_OPERATION_JOURNAL,
  STORE_OPERATION_SNAPSHOTS,
  STORE_JOURNAL_QUARANTINE,
] as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function createMissingStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
    db.createObjectStore(STORE_PROJECTS, { keyPath: "id" });
  }
  if (!db.objectStoreNames.contains(STORE_MODEL_BLOBS)) {
    const blobs = db.createObjectStore(STORE_MODEL_BLOBS);
    blobs.createIndex("projectId", "projectId", { unique: false });
  }
  if (!db.objectStoreNames.contains(STORE_JOURNAL)) {
    const journal = db.createObjectStore(STORE_JOURNAL, { keyPath: "id", autoIncrement: true });
    journal.createIndex("projectId", "projectId", { unique: false });
  }
  if (!db.objectStoreNames.contains(STORE_JOURNAL_BLOBS)) {
    const archived = db.createObjectStore(STORE_JOURNAL_BLOBS, { keyPath: "key" });
    archived.createIndex("projectId", "projectId", { unique: false });
  }
  if (!db.objectStoreNames.contains(STORE_OPERATION_JOURNAL)) {
    const ops = db.createObjectStore(STORE_OPERATION_JOURNAL, { keyPath: "key" });
    ops.createIndex("projectId", "projectId", { unique: false });
  }
  if (!db.objectStoreNames.contains(STORE_OPERATION_SNAPSHOTS)) {
    const snapshots = db.createObjectStore(STORE_OPERATION_SNAPSHOTS, { keyPath: "key" });
    snapshots.createIndex("projectId", "projectId", { unique: false });
  }
  if (!db.objectStoreNames.contains(STORE_JOURNAL_QUARANTINE)) {
    const quarantine = db.createObjectStore(STORE_JOURNAL_QUARANTINE, { keyPath: "key" });
    quarantine.createIndex("projectId", "projectId", { unique: false });
  }
}

/**
 * The shared connection. Cached, so the project store and the operation journal
 * cannot end up on two connections with two schemas again.
 */
export function openProjectDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(scopedDbName(PROJECT_DB_NAME), PROJECT_DB_VERSION);
      req.onupgradeneeded = () => createMissingStores(req.result);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (dbPromise === opening) dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error("Unable to open the project database."));
      req.onblocked = () => {
        // Existing tabs may still hold an older connection. Keep the request
        // pending; their onversionchange handlers close those connections.
      };
    });
    dbPromise = opening;
    void opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
  }
  return dbPromise!;
}

/** Drop the cached connection (tests, and after an account-scope change). */
export function closeProjectDb(): void {
  const pending = dbPromise;
  dbPromise = null;
  void pending?.then((db) => db.close()).catch(() => undefined);
}
