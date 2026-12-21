/**
 * Documentation persistence — views, view templates, view bindings,
 * revisions, revision clouds and schedule definitions travelling with
 * the project file.
 *
 * Before this module, templates and revisions lived in localStorage only:
 * a project moved to another machine lost its view templates, its
 * per-view VG bindings and its whole revision history. Schedule
 * definitions joined the snapshot in Batch 1: schedule ViewDefs already
 * travelled, but their definitions stayed in one browser's localStorage,
 * so the generator rendered "Saved schedule not found" anywhere else.
 * The snapshot below is stored as `ProjectDoc.documentation` (see
 * projects/types.ts) and is written on save / applied on open by
 * modules/projects/projects.ts. localStorage remains only a session
 * mirror of each store.
 *
 * Ownership / migration rule (Batch 1). The mirror stores are global to
 * the browser, so without provenance a legacy project (no documentation
 * section, or no schedules section) would silently inherit whatever
 * project was open before it — and then save that inheritance into
 * itself. A small owner stamp (`obs.documentation.owner.v1`, holding a
 * project id, set on save/open/create) records which project the mirror
 * belongs to. On open, per section:
 *   - section present in the project: the project wins, stores replaced;
 *   - section absent, stamp absent or naming this project: adopt the
 *     mirror once as migration (pre-stamp data has no provenance, so it
 *     is adopted rather than destroyed) and report `needsSave` so the
 *     adopted data is written into the project document;
 *   - section absent, stamp naming a DIFFERENT project: reset that
 *     store to its seed/empty defaults instead of inheriting another
 *     project's documentation, and report `needsSave`.
 * After an open the stamp names the opened project. A snapshot with an
 * unsupported version is never adopted/reset/stamped: overwriting a
 * newer format's documentation with seeds would destroy it.
 *
 * The snapshot is untrusted input on the way back in (a .obsproj header or
 * an IndexedDB record can be hand-edited), so deserialization validates
 * every entry, drops what is malformed, records each drop as an issue, and
 * never throws. Prototype-polluting keys are refused at every level.
 *
 * Pure apart from the stores it reads/writes; the validation helpers
 * are exported for node tests.
 */

import { viewTemplatesStore } from "../view-templates/view-templates-store";
import {
  serializeRevisions,
  replaceAllRevisions,
  normalizeRevisionSettings,
  type RevisionRecord,
  type RevisionCloudDef,
  type RevisionSettings,
  type RevisionStatus,
} from "../revisions/model";
import * as viewsStore from "../views/store";
import type { ViewDef } from "../views/types";
import {
  serializeSchedules,
  restoreSchedules,
  clearSchedules,
  listSavedSchedules,
  type StoredSchedule,
} from "../schedules/schedule-store";
import {
  serializeScheduleSnapshots,
  restoreScheduleSnapshots,
  clearScheduleSnapshots,
  listSnapshots,
} from "../schedules/schedule-diff";
import type { ScheduleSnapshot } from "../schedules/schedule-types";

export const DOCUMENTATION_SNAPSHOT_VERSION = 1;

/** localStorage key holding the id of the project the mirror stores belong to. */
export const DOCUMENTATION_OWNER_KEY = "obs.documentation.owner.v1";

export interface DocumentationSnapshot {
  version: 1;
  /**
   * The canonical view collection. Optional so a project written before this
   * field existed still loads; absent is handled by the ownership rule above.
   */
  views?: {
    views: ViewDef[];
  };
  viewTemplates: {
    templates: unknown[];
    bindings: Record<string, unknown>;
  };
  revisions: {
    revisions: RevisionRecord[];
    clouds: RevisionCloudDef[];
    /** Numbering scheme (Batch 6 Wave 3); absent = default numeric. */
    settings?: RevisionSettings;
  };
  /**
   * Saved schedule definitions (+ their diff snapshots). Optional so a
   * project written before Batch 1 still loads; absent is handled by
   * the ownership rule above.
   */
  schedules?: {
    definitions: StoredSchedule[];
    snapshots?: ScheduleSnapshot[];
  };
}

const REVISION_STATUSES: RevisionStatus[] = [
  "draft",
  "for-review",
  "for-approval",
  "issued-for-construction",
  "as-built",
  "superseded",
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string");
}

function asDateString(v: unknown, fallback: string): string {
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  return fallback;
}

/** The project id the documentation mirror stores currently belong to, if stamped. */
export function readDocumentationOwner(): string | null {
  try {
    const raw = localStorage.getItem(DOCUMENTATION_OWNER_KEY);
    return raw ? raw : null;
  } catch {
    return null;
  }
}

/** Stamp the mirror stores as belonging to `projectId` (save/open/create). */
export function stampDocumentationOwner(projectId: string): void {
  try {
    localStorage.setItem(DOCUMENTATION_OWNER_KEY, projectId);
  } catch { /* storage unavailable: adoption falls back to stamp-absent */ }
}

/**
 * Reset every documentation store to its seed/empty defaults. Used for
 * a brand-new project and for the foreign-owner branch of the ownership
 * rule, so one project's documentation never leaks into another.
 * (Sheets/annotations are reset by projects.ts alongside this: they are
 * flushed to the document separately from this snapshot.)
 */
export function resetDocumentationStores(): void {
  viewsStore.resetViewsToSeeds();
  viewTemplatesStore.resetToSeeds();
  replaceAllRevisions([], []);
  clearSchedules();
  clearScheduleSnapshots();
}

/** Validate one revision record from a project file; null when unusable. */
export function normalizeRevisionRecord(raw: unknown): RevisionRecord | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  const seq = typeof raw.sequence === "number" && Number.isFinite(raw.sequence)
    ? Math.floor(raw.sequence)
    : null;
  if (seq === null) return null;
  const status: RevisionStatus = REVISION_STATUSES.includes(raw.status as RevisionStatus)
    ? (raw.status as RevisionStatus)
    : "draft";
  // Sheet fingerprints round-trip: dropping them here made every sheet
  // read as "not stamped" after a reopen, defeating revision currency.
  // Absent stays absent (legacy records); present keeps string entries.
  let sheetFingerprints: Record<string, string> | undefined;
  if (isRecord(raw.sheetFingerprints)) {
    sheetFingerprints = {};
    for (const [sheetId, fp] of Object.entries(raw.sheetFingerprints)) {
      if (sheetId === "__proto__" || sheetId === "constructor" || sheetId === "prototype") continue;
      if (typeof fp === "string") sheetFingerprints[sheetId] = fp;
    }
  }
  return {
    id: raw.id,
    sequence: seq,
    sequenceLabel:
      typeof raw.sequenceLabel === "string" && raw.sequenceLabel
        ? raw.sequenceLabel
        : `Rev ${String(seq).padStart(2, "0")}`,
    description: typeof raw.description === "string" ? raw.description : "General revisions",
    date: asDateString(raw.date, new Date().toISOString().slice(0, 10)),
    issuedTo: typeof raw.issuedTo === "string" ? raw.issuedTo : "",
    issuedBy: typeof raw.issuedBy === "string" ? raw.issuedBy : "Author",
    checkedBy: typeof raw.checkedBy === "string" ? raw.checkedBy : "",
    approvedBy: typeof raw.approvedBy === "string" ? raw.approvedBy : "",
    status,
    sheetIds: asStringArray(raw.sheetIds),
    elementIds: asStringArray(raw.elementIds),
    ...(sheetFingerprints !== undefined ? { sheetFingerprints } : {}),
    visible: raw.visible !== false,
  };
}

/** Validate one revision cloud from a project file; null when unusable. */
export function normalizeRevisionCloud(raw: unknown): RevisionCloudDef | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.revisionId !== "string" || !raw.revisionId) return null;
  if (!Array.isArray(raw.points) || raw.points.length < 3) return null;
  const points: [number, number][] = [];
  for (const p of raw.points) {
    if (!Array.isArray(p) || p.length < 2) return null;
    const x = Number(p[0]);
    const y = Number(p[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push([x, y]);
  }
  const corner = raw.deltaCorner;
  const offset = Array.isArray(raw.deltaOffset)
    && raw.deltaOffset.length >= 2
    && Number.isFinite(Number(raw.deltaOffset[0]))
    && Number.isFinite(Number(raw.deltaOffset[1]))
    ? [Number(raw.deltaOffset[0]), Number(raw.deltaOffset[1])] as [number, number]
    : undefined;
  return {
    id: raw.id,
    revisionId: raw.revisionId,
    points,
    viewId: typeof raw.viewId === "string" ? raw.viewId : null,
    sheetId: typeof raw.sheetId === "string" ? raw.sheetId : null,
    note: typeof raw.note === "string" ? raw.note : undefined,
    // Delta corner/offset (Batch 5 Wave 4) used to be dropped here,
    // so a moved tag silently returned to NE on reopen.
    ...(corner === "ne" || corner === "nw" || corner === "se" || corner === "sw"
      ? { deltaCorner: corner } : {}),
    ...(offset ? { deltaOffset: offset } : {}),
  };
}

/** Current documentation state as a plain-data snapshot for the project file. */
export function serializeDocumentation(): DocumentationSnapshot {
  const vt = viewTemplatesStore.serialize();
  const rev = serializeRevisions();
  return {
    version: 1,
    views: { views: viewsStore.serializeViews() },
    viewTemplates: { templates: vt.templates, bindings: vt.bindings },
    revisions: {
      revisions: rev.revisions, clouds: rev.clouds, settings: rev.settings,
    },
    schedules: {
      definitions: serializeSchedules(),
      snapshots: serializeScheduleSnapshots(),
    },
  };
}

export interface RestoreResult {
  /** True when the snapshot was an object we could apply (even partially). */
  applied: boolean;
  /** One line per dropped entry / repair, for the open log. */
  issues: string[];
  counts: {
    templates: number;
    bindings: number;
    revisions: number;
    clouds: number;
    views: number;
    schedules: number;
    scheduleSnapshots: number;
  };
  /** Sections adopted from the local mirror as migration (absent in the project). */
  adopted: string[];
  /** Sections reset to seed/empty defaults (mirror belonged to another project). */
  reset: string[];
  /**
   * True when adoption/reset changed what this project should contain, so
   * the caller should mark the project dirty once hydration finishes and
   * let autosave write the migrated documentation into the document.
   */
  needsSave: boolean;
}

type Section = "views" | "viewTemplates" | "revisions" | "schedules" | "scheduleSnapshots";

function resetSection(section: Section): void {
  switch (section) {
    case "views": viewsStore.resetViewsToSeeds(); break;
    case "viewTemplates": viewTemplatesStore.resetToSeeds(); break;
    case "revisions": replaceAllRevisions([], []); break;
    case "schedules": clearSchedules(); break;
    case "scheduleSnapshots": clearScheduleSnapshots(); break;
  }
}

/**
 * Apply a project-file documentation snapshot to the live stores. Validates
 * everything, drops malformed entries with an issue each, never throws.
 *
 * With `projectId` (the open path), absent sections follow the ownership
 * rule in the module header and the owner stamp is moved to this project.
 * Without it, absent sections simply keep the current stores (the legacy
 * behaviour unit tests and partial restores rely on).
 */
export function restoreDocumentation(data: unknown, projectId?: string): RestoreResult {
  const result: RestoreResult = {
    applied: false,
    issues: [],
    counts: { templates: 0, bindings: 0, revisions: 0, clouds: 0, views: 0, schedules: 0, scheduleSnapshots: 0 },
    adopted: [],
    reset: [],
    needsSave: false,
  };
  const issues = result.issues;

  // Absent section entirely (legacy project): ownership rule for every section.
  // Present-but-malformed and unsupported-version snapshots are NOT absence:
  // they keep the current stores and are reported, never silently replaced.
  let snapshot: Record<string, unknown> | null = null;
  if (data === null || data === undefined) {
    if (!projectId) {
      issues.push("documentation snapshot is absent — kept current documentation");
      return result;
    }
  } else if (!isRecord(data)) {
    issues.push("documentation snapshot is not an object — kept current documentation");
    return result;
  } else if (data.version !== undefined && data.version !== 1) {
    issues.push(`documentation snapshot version ${String(data.version)} is not supported — kept current documentation`);
    return result;
  } else {
    snapshot = data;
    result.applied = true;
  }

  const owner = projectId ? readDocumentationOwner() : null;
  const mirrorIsForeign = !!projectId && owner !== null && owner !== projectId;

  /**
   * Resolve one absent/malformed section. Returns true when the caller
   * should leave the store as this function left it (adopted or reset);
   * without a projectId the store is simply kept, as before.
   */
  const resolveAbsent = (section: Section, malformed: boolean): void => {
    if (!projectId) {
      if (malformed) issues.push(`${section} section is malformed — kept current ${section}`);
      return;
    }
    if (mirrorIsForeign) {
      resetSection(section);
      result.reset.push(section);
      issues.push(
        `${section} ${malformed ? "section is malformed" : "absent from this project"} and the local copy belongs to another project — reset to defaults instead of inheriting it`,
      );
    } else {
      result.adopted.push(section);
      issues.push(
        `${section} ${malformed ? "section is malformed" : "absent from this project"} — adopted the local copy as migration; it will be saved into the project`,
      );
    }
    result.needsSave = true;
  };

  // Views: the project's own collection wins over whatever this browser holds,
  // because a sheet in the file references these ids.
  if (snapshot && isRecord(snapshot.views)) {
    const restored = viewsStore.restoreViews((snapshot.views as Record<string, unknown>).views);
    issues.push(...restored.issues);
    result.counts.views = restored.count;
    if (!restored.applied && projectId) {
      // A views list with no usable entry is not an answer from the
      // project; do not let a foreign mirror ride along either.
      resolveAbsent("views", true);
      result.counts.views = viewsStore.listViews().length;
    }
  } else {
    resolveAbsent("views", !!snapshot && snapshot.views !== undefined);
    if (projectId) result.counts.views = viewsStore.listViews().length;
  }

  // View templates + bindings (validated inside the store).
  if (snapshot && isRecord(snapshot.viewTemplates)) {
    issues.push(...viewTemplatesStore.restoreSnapshot(snapshot.viewTemplates));
    result.counts.templates = viewTemplatesStore.listTemplates().length;
    result.counts.bindings = Object.keys(viewTemplatesStore.serialize().bindings).length;
  } else {
    resolveAbsent("viewTemplates", !!snapshot && snapshot.viewTemplates !== undefined);
    if (projectId) {
      result.counts.templates = viewTemplatesStore.listTemplates().length;
      result.counts.bindings = Object.keys(viewTemplatesStore.serialize().bindings).length;
    }
  }

  // Revisions + clouds.
  if (snapshot && isRecord(snapshot.revisions)) {
    const revs: RevisionRecord[] = [];
    const rawRevs = (snapshot.revisions as Record<string, unknown>).revisions;
    if (Array.isArray(rawRevs)) {
      // Labels are unique per project (Wave 3); a hand-edited file
      // with duplicates gets the later ones suffixed, never two
      // identical deltas, and the repair is reported.
      const usedLabels = new Set<string>();
      for (const raw of rawRevs) {
        const r = normalizeRevisionRecord(raw);
        if (!r) {
          issues.push("dropped a malformed revision record");
          continue;
        }
        if (usedLabels.has(r.sequenceLabel.trim().toLowerCase())) {
          let i = 2;
          while (usedLabels.has(`${r.sequenceLabel}-${i}`.toLowerCase())) i++;
          issues.push(
            `duplicate revision label "${r.sequenceLabel}" renamed to "${r.sequenceLabel}-${i}"`,
          );
          r.sequenceLabel = `${r.sequenceLabel}-${i}`;
        }
        usedLabels.add(r.sequenceLabel.trim().toLowerCase());
        revs.push(r);
      }
    } else if (rawRevs !== undefined) {
      issues.push("revision list is not an array — kept current revisions");
    }
    const clouds: RevisionCloudDef[] = [];
    const rawClouds = (snapshot.revisions as Record<string, unknown>).clouds;
    if (Array.isArray(rawClouds)) {
      for (const raw of rawClouds) {
        const c = normalizeRevisionCloud(raw);
        if (c) clouds.push(c);
        else issues.push("dropped a malformed revision cloud");
      }
    } else if (rawClouds !== undefined) {
      issues.push("revision cloud list is not an array — kept current clouds");
    }
    if (Array.isArray(rawRevs) || Array.isArray(rawClouds)) {
      const rawSettings = (snapshot.revisions as Record<string, unknown>).settings;
      const applied = replaceAllRevisions(
        revs, clouds,
        rawSettings === undefined
          ? undefined : normalizeRevisionSettings(rawSettings),
      );
      result.counts.revisions = applied.revisions;
      result.counts.clouds = applied.clouds;
    } else {
      // A revisions section with neither list is not an answer from the
      // project; apply the ownership rule rather than keeping a mirror
      // that may belong to another project.
      resolveAbsent("revisions", true);
      if (projectId) {
        const rev = serializeRevisions();
        result.counts.revisions = rev.revisions.length;
        result.counts.clouds = rev.clouds.length;
      }
    }
  } else {
    resolveAbsent("revisions", !!snapshot && snapshot.revisions !== undefined);
    if (projectId) {
      const rev = serializeRevisions();
      result.counts.revisions = rev.revisions.length;
      result.counts.clouds = rev.clouds.length;
    }
  }

  // Schedule definitions + snapshots: the definitions a schedule view
  // references must arrive with the project, not dangle.
  const schedulesSection = snapshot && isRecord(snapshot.schedules)
    ? (snapshot.schedules as Record<string, unknown>)
    : null;
  if (schedulesSection && Array.isArray(schedulesSection.definitions)) {
    const restored = restoreSchedules(schedulesSection.definitions);
    issues.push(...restored.issues);
    result.counts.schedules = restored.count;
  } else {
    resolveAbsent("schedules", !!snapshot && snapshot.schedules !== undefined);
    if (projectId) result.counts.schedules = listSavedSchedules().length;
  }
  if (schedulesSection && Array.isArray(schedulesSection.snapshots)) {
    const restored = restoreScheduleSnapshots(schedulesSection.snapshots);
    issues.push(...restored.issues);
    result.counts.scheduleSnapshots = restored.count;
  } else {
    resolveAbsent(
      "scheduleSnapshots",
      !!schedulesSection && schedulesSection.snapshots !== undefined,
    );
    if (projectId) result.counts.scheduleSnapshots = listSnapshots().length;
  }

  if (projectId) stampDocumentationOwner(projectId);
  return result;
}
