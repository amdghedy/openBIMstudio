/**
 * Persistent schedule storage.
 *
 * Stores user-created schedule definitions, separate from the built-in
 * templates. A definition is self-contained — everything the generator
 * needs to produce rows.
 *
 * Ownership (Batch 1): definitions are project data. They travel inside
 * the project document as `ProjectDoc.documentation.schedules` (see
 * modules/documentation/documentation-persistence.ts), which is written
 * on save and applied on open. localStorage (`obs.schedules.definitions.v1`)
 * remains only as the session mirror, exactly like the views/templates
 * stores: opening a project replaces the mirror with the project's copy,
 * and a legacy project without a schedules section adopts the mirror
 * only when the documentation owner stamp does not name another project.
 * Every mutation notifies listeners and marks the project dirty (via the
 * module-state change event projects.ts already listens to), so a
 * schedule-only edit is picked up by autosave instead of leaving the
 * stored record stale.
 */
import type { ScheduleDefinition } from "./schedule-types";
import {
  sanitizeColumnFormat,
  sanitizeConditionalRules,
  sanitizeGrouping,
  sanitizeScheduleFilters,
  sanitizeSortKeys,
} from "./schedule-editor";
import { sanitizeScheduleKind } from "./schedule-keys";
import { notifyModuleStateChanged } from "../projects/module-state";

const STORE_KEY = "obs.schedules.definitions.v1";

export interface StoredSchedule extends ScheduleDefinition {
  /** Auto-filled when the user creates a schedule. */
  createdAt?: number;
  /** Last time the definition was edited or run. */
  lastRunAt?: number;
  /** Marked when the schedule is derived from a built-in template. */
  derivedFrom?: string;
}

const listeners = new Set<() => void>();

/** Subscribe to definition changes (save/delete/rename/duplicate/import/restore/clear). */
export function onSchedulesChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function newScheduleId(): string {
  return `sch-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Validate one schedule definition from untrusted input (a project file
 * or an import). This is the same rule importSchedules has always used —
 * a definition needs at least a non-empty name and its columns array —
 * plus plain-data sanitizing: the result is a JSON round-trip copy, so
 * functions/class instances/prototype tricks in the input cannot enter
 * the store, and a missing id is assigned (as import always did).
 * Returns null when unusable; the caller reports the drop.
 */
export function normalizeStoredSchedule(raw: unknown): StoredSchedule | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.name !== "string" || !raw.name.trim()) return null;
  if (!Array.isArray(raw.columns)) return null;
  let copy: Record<string, unknown>;
  try {
    copy = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof copy.id !== "string" || !copy.id) copy.id = newScheduleId();
  // Columns are the one nested list the generator dereferences blindly;
  // keep only column-shaped entries (an object with a string key).
  copy.columns = (copy.columns as unknown[]).filter(
    (c) => isRecord(c) && typeof c.key === "string" && !!c.key,
  );
  // Per-column format fields (Batch 7 Wave 2): cleaned so a hostile
  // or stale file cannot put decimals: 99 or align: "sideways" into
  // the renderer; defaults govern whatever is dropped.
  for (const c of copy.columns as Record<string, unknown>[]) sanitizeColumnFormat(c);
  // Editor state (Batch 7 Wave 2): filters, conditional rules, sort
  // keys and grouping keep only well-shaped entries; a malformed
  // list is dropped whole so the definition falls back to unfiltered
  // / unsorted / ungrouped rather than half-applying.
  const filters = sanitizeScheduleFilters(copy.filters);
  if (filters) copy.filters = filters; else delete copy.filters;
  const rules = sanitizeConditionalRules(copy.conditionalFormatting);
  if (rules) copy.conditionalFormatting = rules; else delete copy.conditionalFormatting;
  const sortKeys = sanitizeSortKeys(copy.sortKeys);
  if (sortKeys) copy.sortKeys = sortKeys; else delete copy.sortKeys;
  const grouping = sanitizeGrouping(copy.grouping);
  if (grouping) copy.grouping = grouping; else delete copy.grouping;
  // Multi-category list (Batch 7 Wave 1): keep only non-empty strings;
  // a malformed/empty list is dropped so the legacy single `category`
  // governs, exactly as definitionCategories() resolves it.
  if (copy.categories !== undefined) {
    const cats = Array.isArray(copy.categories)
      ? copy.categories.filter(
          (c): c is string => typeof c === "string" && !!c.trim(),
        )
      : [];
    if (cats.length) copy.categories = cats;
    else delete copy.categories;
  }
  // Kind + key/embedded/takeoff config (Batch 7 Wave 3): a malformed
  // config drops the definition back to a standard schedule rather
  // than half-applying — keys persist inside the definition, so this
  // is also what makes them travel in the project document.
  sanitizeScheduleKind(copy);
  return copy as unknown as StoredSchedule;
}

export function listSavedSchedules(): StoredSchedule[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as StoredSchedule[];
  } catch {
    return [];
  }
}

export function getSavedSchedule(id: string): StoredSchedule | null {
  return listSavedSchedules().find((s) => s.id === id) ?? null;
}

function persist(list: StoredSchedule[]): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  } catch (err) {
    console.warn("[schedule-store] failed to persist", err);
  }
  for (const cb of listeners) {
    try { cb(); } catch { /* */ }
  }
  // Schedule definitions are project data now: a mutation must reach
  // autosave. projects.ts suppresses this during open/create hydration.
  notifyModuleStateChanged();
}

export function saveSchedule(def: ScheduleDefinition): StoredSchedule {
  const list = listSavedSchedules();
  const idx = list.findIndex((s) => s.id === def.id);
  const stored: StoredSchedule = {
    ...def,
    createdAt: idx >= 0 ? list[idx].createdAt : Date.now(),
    lastRunAt: Date.now(),
  };
  if (idx >= 0) list[idx] = stored;
  else list.unshift(stored);
  persist(list);
  return stored;
}

export function deleteSchedule(id: string): void {
  const list = listSavedSchedules();
  if (!list.some((s) => s.id === id)) return; // no-op: nothing to dirty
  persist(list.filter((s) => s.id !== id));
}

export function renameSchedule(id: string, name: string): void {
  const list = listSavedSchedules();
  const idx = list.findIndex((s) => s.id === id);
  if (idx < 0 || list[idx].name === name) return;
  list[idx] = { ...list[idx], name, updatedAt: Date.now() };
  persist(list);
}

export function duplicateSchedule(id: string, newName?: string): StoredSchedule | null {
  const src = getSavedSchedule(id);
  if (!src) return null;
  const copy: StoredSchedule = {
    ...JSON.parse(JSON.stringify(src)),
    id: newScheduleId(),
    name: newName ?? `${src.name} (copy)`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  delete (copy as any).lastRunAt;
  delete (copy as any).derivedFrom;
  const list = listSavedSchedules();
  list.unshift(copy);
  persist(list);
  return copy;
}

export function exportSchedules(): string {
  return JSON.stringify(listSavedSchedules(), null, 2);
}

export function importSchedules(json: string): number {
  try {
    const incoming = JSON.parse(json);
    if (!Array.isArray(incoming)) return 0;
    const list = listSavedSchedules();
    const byId = new Map(list.map((s) => [s.id, s]));
    let count = 0;
    for (const raw of incoming) {
      const s = normalizeStoredSchedule(raw);
      if (!s) continue;
      byId.set(s.id, s);
      count++;
    }
    if (count > 0) persist([...byId.values()]);
    return count;
  } catch {
    return 0;
  }
}

// ---------- Project persistence ----------
//
// Definitions travel with the project file (ProjectDoc.documentation.
// schedules) so a schedule view placed on a sheet still resolves when
// the project is opened on another machine — before this, the ViewDef
// travelled but its definition stayed in this browser's localStorage
// and the generator rendered "Saved schedule not found".

/** Plain-data snapshot for the project file. */
export function serializeSchedules(): StoredSchedule[] {
  return JSON.parse(JSON.stringify(listSavedSchedules())) as StoredSchedule[];
}

export interface SchedulesRestoreResult {
  applied: boolean;
  count: number;
  issues: string[];
}

/**
 * Replace the definitions from a project-file snapshot. Validates every
 * entry (same rule as import), drops malformed entries with an issue
 * each, never throws. An explicitly empty list is the project's answer
 * and clears the store; a non-array leaves the current definitions alone.
 */
export function restoreSchedules(data: unknown): SchedulesRestoreResult {
  if (!Array.isArray(data)) {
    return { applied: false, count: 0, issues: ["schedule definitions are not an array — kept current schedules"] };
  }
  const good: StoredSchedule[] = [];
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const raw of data) {
    const s = normalizeStoredSchedule(raw);
    if (!s) {
      issues.push("dropped a malformed schedule definition");
      continue;
    }
    if (seen.has(s.id)) {
      issues.push(`dropped a duplicate schedule definition (${s.id})`);
      continue;
    }
    seen.add(s.id);
    good.push(s);
  }
  persist(good);
  return { applied: true, count: good.length, issues };
}

/** Clear all definitions (new project / foreign-owner reset). */
export function clearSchedules(): void {
  persist([]);
}
