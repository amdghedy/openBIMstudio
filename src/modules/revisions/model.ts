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
 *
 * Numbering (Batch 6 Wave 3, audit 60): `sequence` stays the integer
 * order; the printed label is generated from the project-level
 * RevisionSettings scheme (numeric, alpha, custom-prefix) when a
 * revision is added, and may then be edited per revision as long as
 * it stays unique. The settings travel in the same documentation
 * snapshot as the records.
 */
import { notifyModuleStateChanged } from "../projects/module-state";

export type RevisionStatus =
  | "draft"
  | "for-review"
  | "for-approval"
  | "issued-for-construction"
  | "as-built"
  | "superseded";

/** How revision labels are generated (Batch 6 Wave 3, audit 60). */
export type RevisionNumberingScheme = "numeric" | "alpha" | "custom-prefix";

export interface RevisionSettings {
  scheme: RevisionNumberingScheme;
  /** Custom-prefix scheme only, e.g. "P" gives P01, "C" gives C01. */
  prefix?: string;
  /**
   * Label value of the first revision (sequence 1). Numeric/custom may
   * start at 0; alpha starts at 1 = "A" (2 = "B", ...).
   */
  startAt?: number;
  /** Zero-pad width for numeric/custom labels (default 2). */
  pad?: number;
}

export const DEFAULT_REVISION_SETTINGS: RevisionSettings = {
  scheme: "numeric", prefix: "", startAt: 1, pad: 2,
};

/** Validate/coerce untrusted settings (project file, UI) to a safe shape. */
export function normalizeRevisionSettings(raw: unknown): RevisionSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scheme: RevisionNumberingScheme =
    r.scheme === "alpha" || r.scheme === "custom-prefix" ? r.scheme : "numeric";
  const prefix = typeof r.prefix === "string"
    ? r.prefix.trim().replace(/\s+/g, "").slice(0, 8) : "";
  const startRaw = typeof r.startAt === "number" && Number.isFinite(r.startAt)
    ? Math.floor(r.startAt) : 1;
  const startAt = Math.min(9999, Math.max(scheme === "alpha" ? 1 : 0, startRaw));
  const padRaw = typeof r.pad === "number" && Number.isFinite(r.pad)
    ? Math.floor(r.pad) : 2;
  const pad = Math.min(6, Math.max(1, padRaw));
  return { scheme, prefix, startAt, pad };
}

/** 1 -> "A", 26 -> "Z", 27 -> "AA", 28 -> "AB" (bijective base-26). */
export function alphaRevisionLabel(value: number): string {
  let n = Math.max(1, Math.floor(value) || 1);
  let out = "";
  while (n > 0) {
    n -= 1;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return out;
}

/**
 * The label a scheme generates for an integer sequence. Sequence is
 * order (1st, 2nd, ...); startAt shifts the printed value, so a
 * numeric scheme starting at 0 labels sequence 1 as Rev 00.
 */
export function formatRevisionLabel(
  settings: RevisionSettings, sequence: number,
): string {
  const st = normalizeRevisionSettings(settings);
  const seq = Math.max(1, Math.floor(sequence) || 1);
  const value = (st.startAt ?? 1) + seq - 1;
  if (st.scheme === "alpha") return `Rev ${alphaRevisionLabel(value)}`;
  const num = String(Math.max(0, value)).padStart(st.pad ?? 2, "0");
  if (st.scheme === "custom-prefix") return `${st.prefix || "P"}${num}`;
  return `Rev ${num}`;
}

/**
 * The short form a delta tag prints: the Rev prefix is stripped, a
 * custom label prints unchanged. The triangle is small; the full
 * label lives in the table/titleblock/register.
 */
export function revisionShortLabel(
  recordOrLabel: Pick<RevisionRecord, "sequenceLabel"> | string,
): string {
  const label = typeof recordOrLabel === "string"
    ? recordOrLabel : recordOrLabel.sequenceLabel;
  const short = String(label ?? "").trim().replace(/^rev\.?\s+/i, "");
  return short || String(label ?? "").trim();
}

/** A real calendar date in YYYY-MM-DD form (2026-02-30 is refused). */
export function isValidRevisionDate(date: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date ?? "").trim());
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1
    && dt.getUTCDate() === d;
}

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

/** Which corner of the cloud the delta tag sits outside. */
export type DeltaCorner = "ne" | "nw" | "se" | "sw";

export interface RevisionCloudDef {
  id: string;
  revisionId: string;
  points: [number, number][]; // 2D polygon vertices in drawing space
  viewId: string | null;
  sheetId: string | null;
  note?: string;
  /**
   * Delta tag corner (Batch 5 Wave 4). Absent = "ne", the
   * conventional spot every pre-Wave-4 cloud drew at. For a
   * sheet-bound cloud the points are sheet millimetres (y down),
   * so "ne" is the top-right of the sheet; for a view cloud the
   * points are view-frame metres (z up), so "ne" is top-right of
   * the drawing. The renderer takes the axis convention.
   */
  deltaCorner?: DeltaCorner;
  /** Extra delta offset in the cloud's own drawing units. */
  deltaOffset?: [number, number];
}

const STORAGE_KEY_REVS = "obs.revisions.records.v2";
const STORAGE_KEY_CLOUDS = "obs.revisions.clouds.v2";
const STORAGE_KEY_SETTINGS = "obs.revisions.settings.v1";

let currentRevisions: RevisionRecord[] = [];
let currentClouds: RevisionCloudDef[] = [];
let currentSettings: RevisionSettings = { ...DEFAULT_REVISION_SETTINGS };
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
    const rawS = localStorage.getItem(STORAGE_KEY_SETTINGS);
    currentRevisions = rawR ? JSON.parse(rawR) : [];
    currentClouds = rawC ? JSON.parse(rawC) : [];
    currentSettings = normalizeRevisionSettings(rawS ? JSON.parse(rawS) : null);
  } catch {
    currentRevisions = [];
    currentClouds = [];
    currentSettings = { ...DEFAULT_REVISION_SETTINGS };
  }
  loaded = true;
}

export function saveRevisionStore(): void {
  try {
    localStorage.setItem(STORAGE_KEY_REVS, JSON.stringify(currentRevisions));
    localStorage.setItem(STORAGE_KEY_CLOUDS, JSON.stringify(currentClouds));
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(currentSettings));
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

/** The project numbering scheme labels are generated from. */
export function getRevisionSettings(): RevisionSettings {
  if (!loaded) loadRevisionStore();
  return { ...currentSettings };
}

/** Label the NEXT added revision would take under `settings` (preview). */
export function nextRevisionLabel(settings?: RevisionSettings): string {
  const existing = listAllRevisions();
  const nextSeq = existing.length
    ? Math.max(...existing.map((e) => e.sequence)) + 1 : 1;
  return formatRevisionLabel(settings ?? getRevisionSettings(), nextSeq);
}

export interface RevisionLabelValidation { ok: boolean; error?: string }

/**
 * A custom label must be non-blank and unique across the project
 * (trimmed, case-insensitive — two spellings of one label are one
 * revision on a drawing, however they were typed).
 */
export function validateRevisionLabel(
  label: string, excludeRevisionId?: string,
): RevisionLabelValidation {
  const trimmed = String(label ?? "").trim();
  if (!trimmed) return { ok: false, error: "Revision label cannot be blank." };
  const clash = listAllRevisions().find(
    (r) => r.id !== excludeRevisionId
      && r.sequenceLabel.trim().toLowerCase() === trimmed.toLowerCase(),
  );
  if (clash) {
    return {
      ok: false,
      error: `Revision label "${trimmed}" is already used by sequence ${clash.sequence} (${clash.description}).`,
    };
  }
  return { ok: true };
}

/**
 * Change the numbering scheme. Future revisions always take the new
 * scheme; `applyToExisting` additionally regenerates every existing
 * label from its (unchanged) sequence — custom labels are replaced,
 * which is why the UI asks first. Returns how many labels changed.
 */
export function setRevisionSettings(
  settings: RevisionSettings,
  opts: { applyToExisting?: boolean } = {},
): { settings: RevisionSettings; relabelled: number } {
  if (!loaded) loadRevisionStore();
  currentSettings = normalizeRevisionSettings(settings);
  let relabelled = 0;
  if (opts.applyToExisting) {
    const used = new Set<string>();
    const ordered = [...currentRevisions]
      .sort((a, b) => a.sequence - b.sequence);
    for (const rec of ordered) {
      let label = formatRevisionLabel(currentSettings, rec.sequence);
      // Legacy duplicate sequences would generate one label twice;
      // suffix the later one rather than print two identical deltas.
      if (used.has(label.toLowerCase())) {
        let i = 2;
        while (used.has(`${label}-${i}`.toLowerCase())) i++;
        label = `${label}-${i}`;
      }
      used.add(label.toLowerCase());
      if (rec.sequenceLabel !== label) {
        rec.sequenceLabel = label;
        relabelled++;
      }
    }
  }
  saveRevisionStore();
  return { settings: { ...currentSettings }, relabelled };
}

export function getSheetRevisions(sheetId: string): RevisionRecord[] {
  return listAllRevisions()
    .filter(
      (r) => r.visible !== false && (!r.sheetIds.length || r.sheetIds.includes(sheetId)),
    )
    .sort((a, b) => a.sequence - b.sequence);
}

export function addRevisionRecord(data: Partial<RevisionRecord>): RevisionRecord {
  const existing = listAllRevisions();
  const nextSeq = existing.length > 0 ? Math.max(...existing.map((e) => e.sequence)) + 1 : 1;
  const sequence = data.sequence ?? nextSeq;
  // An explicit (custom) label must be unique; a generated one is made
  // unique by advancing the printed value past any custom label that
  // already claims it, so two deltas never print the same mark.
  let sequenceLabel = data.sequenceLabel?.trim();
  if (sequenceLabel) {
    const v = validateRevisionLabel(sequenceLabel);
    if (!v.ok) throw new Error(v.error);
  } else {
    sequenceLabel = formatRevisionLabel(getRevisionSettings(), sequence);
    let bump = 0;
    while (!validateRevisionLabel(sequenceLabel).ok && bump < 1000) {
      bump++;
      sequenceLabel = formatRevisionLabel(getRevisionSettings(), sequence + bump);
    }
  }
  if (data.date && !isValidRevisionDate(data.date)) {
    throw new Error(`Revision date "${data.date}" is not a valid YYYY-MM-DD date.`);
  }

  const rec: RevisionRecord = {
    id: `rev-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
    sequence,
    sequenceLabel,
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

export interface UpdateRevisionResult { ok: boolean; error?: string }

const REVISION_STATUSES: readonly string[] = [
  "draft", "for-review", "for-approval",
  "issued-for-construction", "as-built", "superseded",
];

/**
 * Checked revision patch: a duplicate/blank label, an impossible date
 * or an unknown status is refused whole (nothing half-applies) and
 * reported, so the settings UI can say why and keep editing.
 */
export function updateRevisionRecordChecked(
  id: string, patch: Partial<RevisionRecord>,
): UpdateRevisionResult {
  if (!loaded) loadRevisionStore();
  const target = currentRevisions.find((r) => r.id === id);
  if (!target) return { ok: false, error: "Revision not found." };
  const next: Partial<RevisionRecord> = { ...patch };
  if (next.sequenceLabel !== undefined) {
    const v = validateRevisionLabel(next.sequenceLabel, id);
    if (!v.ok) return { ok: false, error: v.error };
    next.sequenceLabel = next.sequenceLabel.trim();
  }
  if (next.date !== undefined && !isValidRevisionDate(next.date)) {
    return {
      ok: false,
      error: `Revision date "${next.date}" is not a valid YYYY-MM-DD date.`,
    };
  }
  if (next.status !== undefined && !REVISION_STATUSES.includes(next.status)) {
    return { ok: false, error: `Unknown revision status "${next.status}".` };
  }
  if (next.sheetIds !== undefined) {
    next.sheetIds = [...new Set(next.sheetIds.filter((x) => typeof x === "string"))];
  }
  Object.assign(target, next);
  saveRevisionStore();
  return { ok: true };
}

/** Legacy update: delegates to the checked path; false when refused. */
export function updateRevisionRecord(id: string, patch: Partial<RevisionRecord>): boolean {
  return updateRevisionRecordChecked(id, patch).ok;
}

/** How many clouds a revision owns (delete warnings name the count). */
export function countCloudsForRevision(revisionId: string): number {
  if (!loaded) loadRevisionStore();
  return currentClouds.filter((c) => c.revisionId === revisionId).length;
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

/** Patch one cloud (delta corner/offset, note, binding). False when gone. */
export function updateCloudDef(
  id: string, patch: Partial<Omit<RevisionCloudDef, "id">>,
): boolean {
  if (!loaded) loadRevisionStore();
  const cloud = currentClouds.find((c) => c.id === id);
  if (!cloud) return false;
  Object.assign(cloud, patch);
  saveRevisionStore();
  return true;
}

/**
 * Clouds bound to a sheet (Batch 5 Wave 4): drawn on the sheet's
 * annotation layer in sheet millimetres, outside any viewport.
 * A cloud whose revision is hidden does not draw, same rule as
 * view clouds.
 */
export function listCloudsForSheet(sheetId: string): RevisionCloudDef[] {
  if (!loaded) loadRevisionStore();
  const hidden = new Set(
    currentRevisions.filter((r) => r.visible === false).map((r) => r.id),
  );
  return currentClouds.filter(
    (c) => c.sheetId === sheetId && !c.viewId && !hidden.has(c.revisionId),
  );
}

/**
 * Legacy unassigned clouds: bound to no view and no sheet, so they
 * draw nowhere (see listCloudsVisibleInView). They are kept, not
 * deleted, and the Revision Settings panel lists them for
 * reassignment to a view or sheet (Batch 5 Wave 4).
 */
export function listUnassignedClouds(): RevisionCloudDef[] {
  if (!loaded) loadRevisionStore();
  return currentClouds.filter((c) => !c.viewId && !c.sheetId);
}

/**
 * Rebind a cloud to a view XOR a sheet (the other binding clears:
 * a cloud lives in exactly one frame, and its points are in that
 * frame's units). False when the cloud is gone or neither target
 * is named — unassigning is not offered, deleting is.
 */
export function assignCloud(
  id: string, target: { viewId?: string | null; sheetId?: string | null },
): boolean {
  const viewId = target.viewId ?? null;
  const sheetId = target.sheetId ?? null;
  if (!viewId && !sheetId) return false;
  return updateCloudDef(id, {
    viewId: viewId ?? null,
    sheetId: viewId ? null : sheetId,
  });
}

// ---------- Project persistence ----------
//
// Revisions and clouds travel with the project file (ProjectDoc.
// documentation) so a project moved to another machine keeps its revision
// history. The caller (documentation-persistence) validates the snapshot;
// replaceAll trusts already-normalized data but still drops non-objects.

/** Plain-data snapshot for the project file (records, clouds, scheme). */
export function serializeRevisions(): {
  revisions: RevisionRecord[]; clouds: RevisionCloudDef[];
  settings: RevisionSettings;
} {
  if (!loaded) loadRevisionStore();
  return {
    revisions: JSON.parse(JSON.stringify(currentRevisions)) as RevisionRecord[],
    clouds: JSON.parse(JSON.stringify(currentClouds)) as RevisionCloudDef[],
    settings: { ...currentSettings },
  };
}

/**
 * Replace store contents from a project-file snapshot. Never throws.
 * Absent settings (a project saved before schemes existed, or a reset)
 * mean the default numeric scheme — never the previous project's.
 */
export function replaceAllRevisions(
  revisions: unknown,
  clouds: unknown,
  settings?: unknown,
): { revisions: number; clouds: number } {
  const revs = Array.isArray(revisions) ? revisions.filter((r) => r && typeof r === "object") : [];
  const cls = Array.isArray(clouds) ? clouds.filter((c) => c && typeof c === "object") : [];
  currentRevisions = JSON.parse(JSON.stringify(revs)) as RevisionRecord[];
  currentClouds = JSON.parse(JSON.stringify(cls)) as RevisionCloudDef[];
  currentSettings = normalizeRevisionSettings(settings ?? null);
  loaded = true;
  saveRevisionStore();
  return { revisions: currentRevisions.length, clouds: currentClouds.length };
}
