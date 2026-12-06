/**
 * Project activity log — what happened to this project, in order.
 *
 * Collaboration today is live presence and share links: you can see who is
 * connected right now, but not what changed while you were away. This store
 * keeps a bounded, ordered record of project events (opened, saved, revisions
 * recorded, transmittals issued, share links created) so a project carries its
 * own history instead of relying on memory.
 *
 * What it is not: a per-element diff or a server-side audit trail. Entries are
 * summaries written at the moment the event happened, with the actor being the
 * local session name (default "This session") until a signed-in identity
 * exists to attribute them to.
 */
import type { ActivityEntry, ActivityKind } from "../projects/types";

export type { ActivityEntry, ActivityKind };

const STORAGE_KEY = "obs.activity.v1";
const ACTOR_KEY = "obs.activity.actor";
/** A project can run for months; keep the newest entries and drop the tail. */
const MAX_ENTRIES = 500;

let entries: ActivityEntry[] = [];
let loaded = false;
const listeners = new Set<() => void>();

const uid = () =>
  (crypto as any).randomUUID?.() ?? `act-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    /* storage full / unavailable — the project file still carries the log */
  }
}

function notify(): void {
  persist();
  for (const fn of listeners) fn();
}

export function loadActivityLog(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) entries = parsed.filter((e) => e && typeof e.id === "string");
  } catch {
    entries = [];
  }
}

export function onActivityChange(cb: () => void): () => void {
  loadActivityLog();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The name entries are attributed to. Defaults to "This session". */
export function activityActor(): string {
  try {
    const stored = localStorage.getItem(ACTOR_KEY);
    if (stored && stored.trim()) return stored.trim();
  } catch { /* storage unavailable */ }
  return "This session";
}

export function setActivityActor(name: string): void {
  try {
    if (name.trim()) localStorage.setItem(ACTOR_KEY, name.trim());
    else localStorage.removeItem(ACTOR_KEY);
  } catch { /* storage unavailable */ }
  notify();
}

/** Record one event. Newest entries are kept when the log passes its cap. */
export function recordActivity(kind: ActivityKind, summary: string, actor?: string): ActivityEntry {
  loadActivityLog();
  const entry: ActivityEntry = {
    id: uid(),
    at: new Date().toISOString(),
    actor: (actor || activityActor()).trim() || "This session",
    kind,
    summary: String(summary ?? "").trim(),
  };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries = entries.slice(entries.length - MAX_ENTRIES);
  notify();
  return entry;
}

/**
 * Rewrite one entry's summary in place.
 *
 * Continuous model edits coalesce into the row that is still inside its rate
 * window (see features/model-activity-tracking) instead of appending a row per
 * burst, so a long editing session stays readable. Returns false when the row
 * is gone (log cleared, or replaced by a project load), which tells the caller
 * to write a fresh entry rather than lose the edit.
 */
export function updateActivity(id: string, summary: string): boolean {
  loadActivityLog();
  const entry = entries.find((e) => e.id === id);
  if (!entry) return false;
  entry.summary = String(summary ?? "").trim();
  notify();
  return true;
}

/** Newest first. */
export function listActivity(): ActivityEntry[] {
  loadActivityLog();
  return entries.slice().reverse();
}

export function clearActivity(): void {
  loadActivityLog();
  entries = [];
  notify();
}

/** Project save: the whole log, deep-copied so the document owns its data. */
export function serializeActivity(): ActivityEntry[] {
  loadActivityLog();
  return entries.map((e) => ({ ...e }));
}

/** Project load: replace the log with the project's copy (absent = empty). */
export function loadActivityFromProject(list: ActivityEntry[] | undefined): void {
  loaded = true;
  entries = Array.isArray(list)
    ? list
        .filter((e) => e && typeof e.id === "string" && typeof e.at === "string")
        .slice(-MAX_ENTRIES)
        .map((e) => ({
          id: e.id,
          at: e.at,
          actor: typeof e.actor === "string" && e.actor.trim() ? e.actor : "This session",
          kind: (e.kind ?? "model-change") as ActivityKind,
          summary: String(e.summary ?? ""),
        }))
    : [];
  notify();
}

export const ACTIVITY_MAX_ENTRIES = MAX_ENTRIES;
