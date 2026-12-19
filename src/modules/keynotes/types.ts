/**
 * Keynotes — types + lookup system.
 *
 * Keynotes tag elements with standardized codes from a keynote file
 * (BIM's Keynote Legend feature). Each keynote has a code (e.g.
 * "05 10 00.A"), a title, and is organized hierarchically by
 * division → section → topic.
 *
 * This module supports:
 *   - Parsing a keynote file's text (tab-delimited: code \t title)
 *   - Assigning keynotes to elements by element ID (records only)
 *   - Exporting a keynote legend / CSV (sorted list of used keynotes)
 *
 * Drawing lives in ./render.ts (pure geometry) and reaches the plan
 * canvas, Views panel, sheet and PDF through the annotation layer.
 */

import { notifyModuleStateChanged } from "../projects/module-state";

/** A single keynote entry. */
export interface Keynote {
  /** Keynote code (e.g. "05 10 00.A" or "10 20 00.B1"). */
  code: string;
  /** Human-readable title. */
  title: string;
  /** Division number (e.g. "05" for Structural). */
  division: string;
  /** Section number (e.g. "10"). */
  section: string;
}

/** A keynote assignment on an element. */
export interface KeynoteAssignment {
  /** Element ID the keynote is attached to. */
  elementId: string;
  /** View ID (null = applies in all views). */
  viewId: string | null;
  /** Keynote code. */
  code: string;
  /** Position offset [dx, dz] in mm from the element. */
  offsetMm: [number, number];
  /** Whether to show a leader. */
  leader: boolean;
  /**
   * Number drawn in the tag, unique within the assignment's scope (its view, or
   * the project for a null viewId). Assigned once when the keynote is attached
   * and kept for the life of the assignment: the plan reads "12" today and
   * still reads "12" after ten more keynotes are added around it, because the
   * tag and the legend have to keep agreeing. Removing an assignment leaves its
   * number unused rather than renumbering everything after it.
   */
  number: number;
  /**
   * Where the leader points, in plan metres (world X/Z). Absent means the
   * leader runs to the element's own anchor, which is what a keynote attached
   * by clicking an element gets.
   */
  leaderTarget?: [number, number] | null;
}

/** Keynote store (loaded keynote file). */
const keynoteMap = new Map<string, Keynote>();
const assignments: KeynoteAssignment[] = [];

/**
 * How tags read: the tag number (default) or the keynote code. This used
 * to be plan-canvas-local state, so the sheet could not draw the same
 * tag the canvas drew; it lives with the assignments now and travels in
 * the project document with them.
 */
export type KeynoteTagMode = "number" | "code";
let tagMode: KeynoteTagMode = "number";
export function getKeynoteTagMode(): KeynoteTagMode { return tagMode; }
export function setKeynoteTagMode(mode: KeynoteTagMode): void {
  const next = mode === "code" ? "code" : "number";
  if (next === tagMode) return;
  tagMode = next;
  notifyModuleStateChanged();
}

/** Snapshot for the project document (loaded keynote list + assignments). */
export function exportKeynotesState(): { keynotes: Keynote[]; assignments: KeynoteAssignment[]; tagMode: KeynoteTagMode } {
  return JSON.parse(JSON.stringify({ keynotes: [...keynoteMap.values()], assignments, tagMode }));
}

/** Replace the keynote list and assignments from a saved snapshot (invalid entries are skipped). */
export function importKeynotesState(data: unknown): void {
  keynoteMap.clear();
  assignments.length = 0;
  const d = data as { keynotes?: unknown; assignments?: unknown; tagMode?: unknown } | null;
  tagMode = d?.tagMode === "code" ? "code" : "number";
  if (!d || typeof d !== "object") return;
  for (const raw of Array.isArray(d.keynotes) ? d.keynotes : []) {
    const k = raw as Partial<Keynote> | null;
    if (!k || typeof k.code !== "string" || typeof k.title !== "string") continue;
    keynoteMap.set(k.code, { code: k.code, title: k.title, division: String(k.division ?? ""), section: String(k.section ?? "") });
  }
  for (const raw of Array.isArray(d.assignments) ? d.assignments : []) {
    const a = raw as Partial<KeynoteAssignment> | null;
    if (!a || typeof a.elementId !== "string" || typeof a.code !== "string") continue;
    const off = Array.isArray(a.offsetMm) && a.offsetMm.length === 2 ? [Number(a.offsetMm[0]) || 0, Number(a.offsetMm[1]) || 0] as [number, number] : [0, 0] as [number, number];
    const lt = Array.isArray(a.leaderTarget) && a.leaderTarget.length === 2
      ? [Number(a.leaderTarget[0]) || 0, Number(a.leaderTarget[1]) || 0] as [number, number]
      : null;
    assignments.push({
      elementId: a.elementId,
      viewId: typeof a.viewId === "string" ? a.viewId : null,
      code: a.code,
      offsetMm: off,
      leader: !!a.leader,
      number: Number.isFinite(Number(a.number)) && Number(a.number) > 0 ? Math.floor(Number(a.number)) : 0,
      // Undefined, not null: a saved document must round-trip to the same
      // shape it was serialized from, and a null leader target is noise in it.
      leaderTarget: lt ?? undefined,
    });
  }
  // A document saved before tags carried numbers gets them now, in file order
  // and per scope, so its tags and its legend agree from the first render.
  const highest = new Map<string, number>();
  for (const a of assignments) {
    const scope = a.viewId ?? "";
    const cur = highest.get(scope) ?? 0;
    if (!a.number) a.number = cur + 1;
    highest.set(scope, Math.max(cur, a.number));
  }
}

/** Parse a keynote file (tab-delimited: code \t title). */
export function loadKeynoteFile(text: string): number {
  keynoteMap.clear();
  const lines = text.split(/\r?\n/);
  let count = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const parts = trimmed.split("\t");
    if (parts.length < 2) continue;
    const code = parts[0].trim();
    const title = parts[1].trim();
    if (!code) continue;
    const divSec = code.split(".");
    const div = divSec[0]?.split(" ")[0] ?? "";
    const sec = divSec[0]?.split(" ")[1] ?? "";
    keynoteMap.set(code, { code, title, division: div, section: sec });
    count++;
  }
  notifyModuleStateChanged();
  console.log(`[keynotes] loaded ${count} keynote(s) from file`);
  return count;
}

/** Look up a keynote by code. */
export function getKeynote(code: string): Keynote | null {
  return keynoteMap.get(code) ?? null;
}

/** List all loaded keynotes. */
export function listKeynotes(): Keynote[] {
  return [...keynoteMap.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** Search keynotes by title or code. */
export function searchKeynotes(query: string): Keynote[] {
  const q = query.toLowerCase();
  return listKeynotes().filter(
    (k) => k.code.toLowerCase().includes(q) || k.title.toLowerCase().includes(q),
  );
}

/**
 * Next free tag number in a scope. Numbers are stable, so this is the highest
 * number in use plus one: a tag removed in the middle leaves its number unused
 * and nothing after it renumbers.
 */
export function nextKeynoteNumber(viewId: string | null): number {
  const scope = viewId ?? "";
  let max = 0;
  for (const a of assignments) {
    if ((a.viewId ?? "") !== scope) continue;
    if (a.number > max) max = a.number;
  }
  return max + 1;
}

/** Assign a keynote to an element. A tag with no number gets the next free one in its scope. */
export function assignKeynote(assignment: KeynoteAssignment): void {
  const a: KeynoteAssignment = { ...assignment };
  if (!a.number || a.number <= 0) a.number = nextKeynoteNumber(a.viewId ?? null);
  assignments.push(a);
  notifyModuleStateChanged();
}

/** Get all keynote assignments for a view (or all views). */
export function getAssignments(viewId: string | null): KeynoteAssignment[] {
  if (viewId === null) return assignments;
  return assignments.filter((a) => a.viewId === null || a.viewId === viewId);
}

/** Remove a keynote assignment. */
export function removeAssignment(elementId: string, viewId: string | null): void {
  const idx = assignments.findIndex(
    (a) => a.elementId === elementId && (viewId === null || a.viewId === viewId),
  );
  if (idx >= 0) { assignments.splice(idx, 1); notifyModuleStateChanged(); }
}

/** Generate a keynote legend: sorted list of all used keynotes. */
export function generateLegend(): Array<{ code: string; title: string; count: number }> {
  const used = new Map<string, number>();
  for (const a of assignments) {
    used.set(a.code, (used.get(a.code) ?? 0) + 1);
  }
  return [...used.entries()]
    .map(([code, count]) => ({
      code,
      title: keynoteMap.get(code)?.title ?? "Unknown",
      count,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Export keynote legend as CSV. */
export function legendToCSV(): string {
  const legend = generateLegend();
  const header = "Code,Title,Count";
  const rows = legend.map((l) => `"${l.code}","${l.title}",${l.count}`);
  return [header, ...rows].join("\r\n");
}
