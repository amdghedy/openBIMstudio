/**
 * Production Revision Tracking Data Model & Store.
 *
 * Tracks project and sheet revision sequences, issued dates, approval status,
 * delta element changes, and cloud associations.
 *
 * Ownership (Batch 1): revisions/clouds are project data travelling in
 * `ProjectDoc.documentation.revisions`; localStorage is the session
 * mirror. Every save of the store marks the project dirty so autosave
 * persists revision-only edits (suppressed during open/create).
 */
import { notifyModuleStateChanged } from "../projects/module-state";

export type RevisionStatus =
  | "draft"
  | "for-review"
  | "for-approval"
  | "issued-for-construction"
  | "as-built"
  | "superseded";

export interface RevisionRecord {
  id: string;
  sequence: number; // 1, 2, 3...
  sequenceLabel: string; // e.g. "Rev A", "Rev 01"
  description: string;
  date: string; // ISO YYYY-MM-DD
  issuedTo: string;
  issuedBy: string;
  checkedBy: string;
  approvedBy: string;
  status: RevisionStatus;
  sheetIds: string[]; // Specific sheets affected (or empty for project-wide)
  elementIds: string[]; // IDs of elements altered in this revision
  /**
   * Content fingerprint per sheet this revision covers, taken when the
   * revision was recorded (see modules/sheets/sheet-fingerprint). A sheet
   * whose current fingerprint no longer matches is stale and needs a new
   * revision before it can be issued. Records made before fingerprints
   * existed have no entry and read as "not stamped".
   */
  sheetFingerprints?: Record<string, string>;
  /** False hides the revision from tables/panels (kept, not deleted). */
  visible?: boolean;
}

export interface RevisionCloudDef {
  id: string;
  revisionId: string;
  points: [number, number][]; // 2D polygon vertices in drawing space
  viewId: string | null;
  sheetId: string | null;
  note?: string;
}

const STORAGE_KEY_REVS = "obs.revisions.records.v2";
const STORAGE_KEY_CLOUDS = "obs.revisions.clouds.v2";

let currentRevisions: RevisionRecord[] = [];
let currentClouds: RevisionCloudDef[] = [];
/**
 * True once the store has been read (from localStorage or a project file).
 * The old `if (!currentRevisions.length) load()` check re-read localStorage
 * after every intentional emptying — including a project restore with zero
 * revisions — resurrecting stale data. The flag makes "empty" a real state.
 */
let loaded = false;
const changeListeners = new Set<() => void>();

export function loadRevisionStore(): void {
  try {
    const rawR = localStorage.getItem(STORAGE_KEY_REVS);
    const rawC = localStorage.getItem(STORAGE_KEY_CLOUDS);
    currentRevisions = rawR ? JSON.parse(rawR) : [];
    currentClouds = rawC ? JSON.parse(rawC) : [];
  } catch {
    currentRevisions = [];
    currentClouds = [];
  }
  loaded = true;
}

export function saveRevisionStore(): void {
  try {
    localStorage.setItem(STORAGE_KEY_REVS, JSON.stringify(currentRevisions));
    localStorage.setItem(STORAGE_KEY_CLOUDS, JSON.stringify(currentClouds));
  } catch {
    /* storage quota fallback */
  }
  changeListeners.forEach((fn) => {
    try { fn(); } catch { /* ignore */ }
  });
  notifyModuleStateChanged();
}

export function onRevisionStoreChange(cb: () => void): () => void {
  changeListeners.add(cb);
  return () => changeListeners.delete(cb);
}

export function listAllRevisions(): RevisionRecord[] {
  if (!loaded) loadRevisionStore();
  return currentRevisions.slice();
}

export function listAllClouds(): RevisionCloudDef[] {
  if (!loaded) loadRevisionStore();
  return currentClouds.slice();
}

export function getSheetRevisions(sheetId: string): RevisionRecord[] {
  return listAllRevisions().filter(
    (r) => r.visible !== false && (!r.sheetIds.length || r.sheetIds.includes(sheetId))
  );
}

export function addRevisionRecord(data: Partial<RevisionRecord>): RevisionRecord {
  const existing = listAllRevisions();
  const nextSeq = existing.length > 0 ? Math.max(...existing.map((e) => e.sequence)) + 1 : 1;

  const rec: RevisionRecord = {
    id: `rev-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    sequence: data.sequence ?? nextSeq,
    sequenceLabel: data.sequenceLabel ?? `Rev ${String(data.sequence ?? nextSeq).padStart(2, "0")}`,
    description: data.description || "General revisions",
    date: data.date || new Date().toISOString().slice(0, 10),
    issuedTo: data.issuedTo || "",
    issuedBy: data.issuedBy || "Author",
    checkedBy: data.checkedBy || "",
    approvedBy: data.approvedBy || "",
    status: data.status || "draft",
    sheetIds: data.sheetIds || [],
    elementIds: data.elementIds || [],
    sheetFingerprints: { ...(data.sheetFingerprints ?? {}) },
    visible: data.visible ?? true,
  };

  currentRevisions.push(rec);
  saveRevisionStore();
  return rec;
}

export function updateRevisionRecord(id: string, patch: Partial<RevisionRecord>): void {
  const target = currentRevisions.find((r) => r.id === id);
  if (!target) return;
  Object.assign(target, patch);
  saveRevisionStore();
}

export function removeRevisionRecord(id: string): void {
  currentRevisions = currentRevisions.filter((r) => r.id !== id);
  currentClouds = currentClouds.filter((c) => c.revisionId !== id);
  saveRevisionStore();
}

export function addRevisionCloudDef(cloud: Omit<RevisionCloudDef, "id">): RevisionCloudDef {
  const c: RevisionCloudDef = {
    ...cloud,
    id: `cloud-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
  };
  currentClouds.push(c);
  saveRevisionStore();
  return c;
}

export function listCloudsForView(viewId: string | null): RevisionCloudDef[] {
  if (!loaded) loadRevisionStore();
  return currentClouds.filter((c) => c.viewId === viewId);
}

/**
 * Clouds that draw in a view: only clouds bound to that exact view.
 *
 * Unassigned clouds (viewId null) draw nowhere. They are legacy records
 * from when placement silently dropped a fixed rectangle at the origin
 * and, because null meant "everywhere", that rectangle appeared in
 * every view and on every sheet — wrong data on issued drawings. The
 * record is kept (not deleted) but it no longer asserts a revision
 * where nobody placed one. Sheet-bound clouds (sheetId set, viewId
 * null) likewise stay out of views, and a cloud whose revision is
 * hidden does not draw — the revision table excludes hidden revisions,
 * so the drawing must agree.
 */
export function listCloudsVisibleInView(viewId: string): RevisionCloudDef[] {
  if (!loaded) loadRevisionStore();
  const hidden = new Set(
    currentRevisions.filter((r) => r.visible === false).map((r) => r.id),
  );
  return currentClouds.filter((c) => c.viewId === viewId && !hidden.has(c.revisionId));
}

export function removeCloudDef(id: string): void {
  currentClouds = currentClouds.filter((c) => c.id !== id);
  saveRevisionStore();
}

// ---------- Project persistence ----------
//
// Revisions and clouds travel with the project file (ProjectDoc.
// documentation) so a project moved to another machine keeps its revision
// history. The caller (documentation-persistence) validates the snapshot;
// replaceAll trusts already-normalized data but still drops non-objects.

/** Plain-data snapshot for the project file. */
export function serializeRevisions(): { revisions: RevisionRecord[]; clouds: RevisionCloudDef[] } {
  if (!loaded) loadRevisionStore();
  return {
    revisions: JSON.parse(JSON.stringify(currentRevisions)) as RevisionRecord[],
    clouds: JSON.parse(JSON.stringify(currentClouds)) as RevisionCloudDef[],
  };
}

/** Replace store contents from a project-file snapshot. Never throws. */
export function replaceAllRevisions(
  revisions: unknown,
  clouds: unknown,
): { revisions: number; clouds: number } {
  const revs = Array.isArray(revisions) ? revisions.filter((r) => r && typeof r === "object") : [];
  const cls = Array.isArray(clouds) ? clouds.filter((c) => c && typeof c === "object") : [];
  currentRevisions = JSON.parse(JSON.stringify(revs)) as RevisionRecord[];
  currentClouds = JSON.parse(JSON.stringify(cls)) as RevisionCloudDef[];
  loaded = true;
  saveRevisionStore();
  return { revisions: currentRevisions.length, clouds: currentClouds.length };
}
