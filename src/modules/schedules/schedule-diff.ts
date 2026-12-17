/**
 * Schedule snapshot diffing.
 *
 * A snapshot captures the current row values for a schedule. Later, after
 * the model has been edited, the user can diff the current run against the
 * snapshot to see added/removed/changed rows.
 *
 * Ownership (Batch 1): snapshots are project data and travel inside the
 * project document (`ProjectDoc.documentation.schedules.snapshots`, see
 * modules/documentation/documentation-persistence.ts); localStorage is
 * only the session mirror. Mutations mark the project dirty so autosave
 * persists them.
 */
import type { ScheduleRun, ScheduleSnapshot, ScheduleRow } from "./schedule-types";
import { notifyModuleStateChanged } from "../projects/module-state";

const SNAPSHOT_KEY = "obs.schedule.snapshots";

export function takeSnapshot(run: ScheduleRun, label?: string): ScheduleSnapshot {
  const id = (crypto as any).randomUUID?.() ?? `snap-${Date.now()}`;
  const snap: ScheduleSnapshot = {
    id,
    label: label ?? `Snapshot ${new Date().toLocaleString()}`,
    definitionId: run.definition.id,
    takenAt: Date.now(),
    rows: {},
  };
  for (const row of run.rows) {
    if (row.subtotal) continue;
    snap.rows[row.id] = { ...row.values };
  }
  saveSnapshot(snap);
  return snap;
}

export function listSnapshots(definitionId?: string): ScheduleSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return [];
    const arr: ScheduleSnapshot[] = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const sorted = arr.sort((a, b) => b.takenAt - a.takenAt);
    return definitionId ? sorted.filter((s) => s.definitionId === definitionId) : sorted;
  } catch {
    return [];
  }
}

function persistSnapshots(list: ScheduleSnapshot[]): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn("[schedule-diff] failed to save snapshot", err);
  }
  notifyModuleStateChanged();
}

function saveSnapshot(snap: ScheduleSnapshot): void {
  const list = listSnapshots();
  list.unshift(snap);
  // Keep the most recent 50 per definition + a hard cap of 200 total.
  persistSnapshots(list.slice(0, 200));
}

export function deleteSnapshot(id: string): void {
  const list = listSnapshots();
  if (!list.some((s) => s.id === id)) return; // no-op: nothing to dirty
  persistSnapshots(list.filter((s) => s.id !== id));
}

// ---------- Project persistence ----------

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Validate one snapshot from a project file; null when unusable. */
export function normalizeScheduleSnapshot(raw: unknown): ScheduleSnapshot | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== "string" || !raw.id) return null;
  if (typeof raw.definitionId !== "string" || !raw.definitionId) return null;
  if (!isRecord(raw.rows)) return null;
  const rows: ScheduleSnapshot["rows"] = {};
  for (const [rowId, values] of Object.entries(raw.rows)) {
    if (rowId === "__proto__" || rowId === "constructor" || rowId === "prototype") continue;
    if (!isRecord(values)) continue;
    const clean: Record<string, string | number | null> = {};
    for (const [k, v] of Object.entries(values)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (typeof v === "string" || v === null || (typeof v === "number" && Number.isFinite(v))) {
        clean[k] = v as string | number | null;
      }
    }
    rows[rowId] = clean;
  }
  return {
    id: raw.id,
    label: typeof raw.label === "string" && raw.label ? raw.label : "Snapshot",
    definitionId: raw.definitionId,
    takenAt: typeof raw.takenAt === "number" && Number.isFinite(raw.takenAt) ? raw.takenAt : 0,
    rows,
  };
}

/** Plain-data snapshot list for the project file. */
export function serializeScheduleSnapshots(): ScheduleSnapshot[] {
  return JSON.parse(JSON.stringify(listSnapshots())) as ScheduleSnapshot[];
}

export interface ScheduleSnapshotsRestoreResult {
  applied: boolean;
  count: number;
  issues: string[];
}

/**
 * Replace the snapshots from a project-file snapshot. Drops malformed
 * entries with an issue each, never throws; an explicitly empty list
 * clears, a non-array leaves the current snapshots alone.
 */
export function restoreScheduleSnapshots(data: unknown): ScheduleSnapshotsRestoreResult {
  if (!Array.isArray(data)) {
    return { applied: false, count: 0, issues: ["schedule snapshots are not an array — kept current snapshots"] };
  }
  const good: ScheduleSnapshot[] = [];
  const issues: string[] = [];
  for (const raw of data) {
    const snap = normalizeScheduleSnapshot(raw);
    if (snap) good.push(snap);
    else issues.push("dropped a malformed schedule snapshot");
  }
  persistSnapshots(good.slice(0, 200));
  return { applied: true, count: Math.min(good.length, 200), issues };
}

/** Clear all snapshots (new project / foreign-owner reset). */
export function clearScheduleSnapshots(): void {
  persistSnapshots([]);
}

/* ═════════════════════════════════════════════════════════════════════════
   Diff
   ═════════════════════════════════════════════════════════════════════════ */
export interface DiffEntry {
  rowId: string;
  kind: "added" | "removed" | "changed";
  /** For "changed" — which columns differ. */
  changedColumns?: { key: string; before: string | number | null; after: string | number | null }[];
  /** For "added" — the new values. */
  values?: Record<string, string | number | null>;
}

export interface ScheduleDiff {
  definitionId: string;
  snapshotId: string;
  snapshotLabel: string;
  snapshotAt: number;
  currentAt: number;
  added: DiffEntry[];
  removed: DiffEntry[];
  changed: DiffEntry[];
  unchanged: number;
}

export function diffAgainstSnapshot(run: ScheduleRun, snap: ScheduleSnapshot): ScheduleDiff {
  const current: Record<string, ScheduleRow> = {};
  for (const row of run.rows) {
    if (row.subtotal) continue;
    current[row.id] = row;
  }

  const added: DiffEntry[] = [];
  const removed: DiffEntry[] = [];
  const changed: DiffEntry[] = [];
  let unchanged = 0;

  for (const id of Object.keys(current)) {
    if (!(id in snap.rows)) {
      added.push({ rowId: id, kind: "added", values: { ...current[id].values } });
      continue;
    }
    const before = snap.rows[id];
    const after = current[id].values;
    const diffs: DiffEntry["changedColumns"] = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const k of keys) {
      const b = before[k];
      const a = after[k];
      if (!valuesEqual(b, a)) {
        diffs.push({ key: k, before: b, after: a });
      }
    }
    if (diffs.length) {
      changed.push({ rowId: id, kind: "changed", changedColumns: diffs });
    } else {
      unchanged++;
    }
  }

  for (const id of Object.keys(snap.rows)) {
    if (!(id in current)) {
      removed.push({ rowId: id, kind: "removed", values: snap.rows[id] });
    }
  }

  return {
    definitionId: run.definition.id,
    snapshotId: snap.id,
    snapshotLabel: snap.label,
    snapshotAt: snap.takenAt,
    currentAt: run.generatedAt,
    added,
    removed,
    changed,
    unchanged,
  };
}

function valuesEqual(a: any, b: any): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  // Numeric tolerance
  const na = typeof a === "number" ? a : parseFloat(String(a));
  const nb = typeof b === "number" ? b : parseFloat(String(b));
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return Math.abs(na - nb) < 1e-6;
  }
  return String(a) === String(b);
}

export function summarizeDiff(diff: ScheduleDiff): string {
  return (
    `+${diff.added.length} added · ` +
    `−${diff.removed.length} removed · ` +
    `~${diff.changed.length} changed · ` +
    `${diff.unchanged} unchanged`
  );
}