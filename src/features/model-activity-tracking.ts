/**
 * Continuous model-change tracking for the project activity log.
 *
 * The activity log records discrete events (opened, saved, revision recorded,
 * transmittal issued, share link created). Nothing recorded the thing
 * collaborators most want to see when they come back to a project: that the
 * model itself changed while they were away, and roughly how much.
 *
 * This module turns the authoring change stream into bounded log entries.
 * Bounds, stated so a busy session cannot flood the log:
 *
 *  - Debounce: a burst of edits becomes ONE entry, written after
 *    MODEL_ACTIVITY_QUIET_MS of quiet. Dragging a wall is a stream of
 *    authoring changes; it must not write a row per pointer move.
 *  - Rate limit: at most one entry per MODEL_ACTIVITY_WINDOW_MS. Changes
 *    inside the window add no rows — they update the newest model-change row
 *    in place with the running edit count and the current model size, so a
 *    long editing session costs a handful of rows, not hundreds.
 *  - Cap: the log itself keeps the newest ACTIVITY_MAX_ENTRIES (500).
 *
 * It never records while the project is transitioning (open / create / adopt
 * hydration raises authoring changes that are not edits) and never while no
 * project is open: the log is project history and travels in the project file,
 * so an entry written before a project exists would be orphaned.
 */
import {
  ACTIVITY_MAX_ENTRIES,
  recordActivity,
  updateActivity,
} from "../modules/collaboration/activity-log";

/** Quiet period after the last authoring change before a burst is written. */
export const MODEL_ACTIVITY_QUIET_MS = 1500;
/** Minimum gap between two model-change entries; inside it, the row is updated. */
export const MODEL_ACTIVITY_WINDOW_MS = 60_000;
/** How many distinct element types the summary names before it says "and N more". */
export const MODEL_ACTIVITY_NAMED_TYPES = 3;

export { ACTIVITY_MAX_ENTRIES };

/** Count elements per type, biggest group first. */
export function countByType(elements: Array<{ type?: string }>): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const el of elements) {
    const t = String((el && el.type) || "element");
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The one-line summary for a burst: how many authoring changes, how big the
 * model is now, and what it is mostly made of.
 */
export function describeModelEdit(
  total: number,
  groups: Array<[string, number]>,
  edits: number,
): string {
  const named = groups.slice(0, MODEL_ACTIVITY_NAMED_TYPES).map(([t, n]) => `${n} ${t}`);
  const rest = groups.length - named.length;
  const makeup = named.length
    ? `${named.join(", ")}${rest > 0 ? `, +${plural(rest, "other type", "other types")}` : ""}`
    : "empty";
  const changes = edits > 1 ? `${edits} changes, ` : "";
  return `Model edited — ${changes}${plural(total, "element", "elements")} (${makeup})`;
}

/** True when this burst belongs in the existing row instead of a new one. */
export function shouldCoalesce(now: number, lastWriteAt: number): boolean {
  if (!lastWriteAt) return false;
  const delta = now - lastWriteAt;
  return delta >= 0 && delta < MODEL_ACTIVITY_WINDOW_MS;
}

type Deps = {
  getCurrentProject(): { id: string } | null;
  isTransitioning(): boolean;
  getElements(): Array<{ type?: string }>;
  onAuthoringChange(cb: () => void): () => void;
};

let deps: Deps | null = null;
let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
/** Authoring changes seen since the last write. */
let editsSinceWrite = 0;
/** When the newest model-change row was written (0 = none in this project). */
let lastWriteAt = 0;
/** The row a burst inside the window updates in place. */
let lastEntryId: string | null = null;
/** The project the counters belong to; a different project starts fresh. */
let trackedProjectId: string | null = null;

function resetFor(projectId: string | null): void {
  trackedProjectId = projectId;
  editsSinceWrite = 0;
  lastWriteAt = 0;
  lastEntryId = null;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function flush(): void {
  timer = null;
  if (!deps) return;
  let doc: { id: string } | null = null;
  try {
    doc = deps.getCurrentProject();
  } catch {
    return;
  }
  if (!doc) return;
  if (doc.id !== trackedProjectId) resetFor(doc.id);
  let elements: Array<{ type?: string }> = [];
  try {
    elements = deps.getElements() ?? [];
  } catch {
    /* authoring not ready: nothing to describe */
  }
  const groups = countByType(elements);
  const summary = describeModelEdit(elements.length, groups, editsSinceWrite);
  const now = Date.now();
  if (lastEntryId && shouldCoalesce(now, lastWriteAt)) {
    if (updateActivity(lastEntryId, summary)) {
      editsSinceWrite = 0;
      return;
    }
    // The row was dropped (log cleared or replaced by a project load): write a
    // fresh one rather than silently losing the edit.
    lastEntryId = null;
    lastWriteAt = 0;
  }
  const entry = recordActivity("model-change", summary);
  lastEntryId = entry.id;
  lastWriteAt = now;
  editsSinceWrite = 0;
}

function onChange(): void {
  if (!deps) return;
  try {
    if (deps.isTransitioning()) return;
    const doc = deps.getCurrentProject();
    if (!doc) return;
    if (doc.id !== trackedProjectId) resetFor(doc.id);
  } catch {
    return;
  }
  editsSinceWrite += 1;
  if (timer) clearTimeout(timer);
  timer = setTimeout(flush, MODEL_ACTIVITY_QUIET_MS);
}

/**
 * Subscribe once. Dynamic imports keep the authoring module (and its scene
 * graph) out of this module's static imports, so importing the tracker during
 * boot costs nothing until the first change arrives.
 */
export async function startModelActivityTracking(): Promise<boolean> {
  if (started) return true;
  started = true;
  try {
    const [authoring, projects] = await Promise.all([
      import("./authoring"),
      import("../modules/projects/projects"),
    ]);
    deps = {
      getCurrentProject: () => (projects.getCurrentProject() as { id: string } | null) ?? null,
      isTransitioning: () => projects.isTransitioning(),
      getElements: () => authoring.getElements() as Array<{ type?: string }>,
      onAuthoringChange: (cb: () => void) => authoring.onAuthoringChange(cb),
    };
    deps.onAuthoringChange(onChange);
    return true;
  } catch (e) {
    started = false;
    console.warn("[model-activity] tracking not started", e);
    return false;
  }
}

if (typeof window !== "undefined") void startModelActivityTracking();
