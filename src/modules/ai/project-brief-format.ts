/**
 * Project brief: the facts about the open project, in one block of text.
 *
 * Why this exists (Phase 4 item 6, "AI engineering assistant", slice 1): the
 * assistant can read individual elements, schedules and clash results, but it
 * had no way to state what the project actually contains — how many elements,
 * of what kinds, on which levels, with which sheets, revisions and issues. A
 * question like "what is in this project" or "what is the current revision"
 * was answered from whatever the model guessed, which is exactly what the
 * assistant's own system prompt forbids.
 *
 * This module is the deterministic half: it turns already-collected facts into
 * a stable, quotable block. It imports nothing, so it is safe to test directly
 * and safe for the assistant to reuse. Collection lives in ./project-brief.
 */

export interface ProjectBriefFacts {
  project: { name: string; units: string; status: string };
  model: { elements: number; byType: Array<[string, number]> };
  levels: { count: number; names: string[] };
  sheets: { count: number; items: Array<{ number: string; name: string; titleblock?: string }> };
  revisions: { count: number; latest: string | null };
  issues: { total: number; open: number; overdue: number };
  team: { count: number; members: Array<{ name: string; role: string }> };
  transmittals: { count: number; latest: { to: string; at: string } | null };
}

/** How many distinct element types the model line names before it summarizes. */
export const BRIEF_NAMED_TYPES = 6;
/** How many sheets the brief lists by name before it stops. */
export const BRIEF_NAMED_SHEETS = 6;
/** How many level names the brief lists. */
export const BRIEF_NAMED_LEVELS = 8;
/** How many team members the brief names before it summarizes. */
export const BRIEF_NAMED_MEMBERS = 6;

/** Elements per type, biggest group first; an untyped element counts as "element". */
export function countElementTypes(elements: Array<{ type?: string }>): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const el of elements ?? []) {
    const t = String((el && el.type) || "element");
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function listOrNone(items: string[], none: string): string {
  return items.length ? items.join(", ") : none;
}

/** One stable block of text. Every line is a fact, none of it is a guess. */
export function formatProjectBrief(f: ProjectBriefFacts): string {
  const named = f.model.byType.slice(0, BRIEF_NAMED_TYPES).map(([t, n]) => `${n} ${t}`);
  const rest = f.model.byType.length - named.length;
  const model = f.model.elements
    ? `${plural(f.model.elements, "element", "elements")} (${named.join(", ")}${rest > 0 ? `, +${plural(rest, "other type", "other types")}` : ""})`
    : "no authored elements";

  const levels = f.levels.count
    ? `${f.levels.count} — ${listOrNone(f.levels.names.slice(0, BRIEF_NAMED_LEVELS), "unnamed")}${f.levels.names.length > BRIEF_NAMED_LEVELS ? `, +${f.levels.names.length - BRIEF_NAMED_LEVELS} more` : ""}`
    : "none";

  const sheetItems = f.sheets.items.slice(0, BRIEF_NAMED_SHEETS).map((s) =>
    s.titleblock ? `${s.number} ${s.name} [${s.titleblock}]` : `${s.number} ${s.name}`,
  );
  const sheets = f.sheets.count
    ? `${f.sheets.count} — ${listOrNone(sheetItems, "unnamed")}${f.sheets.items.length > BRIEF_NAMED_SHEETS ? `, +${f.sheets.items.length - BRIEF_NAMED_SHEETS} more` : ""}`
    : "none";

  const revisions = f.revisions.count
    ? `${f.revisions.count} — latest ${f.revisions.latest ?? "unnamed"}`
    : "none";

  const issues = f.issues.total
    ? `${f.issues.total} (${f.issues.open} open${f.issues.overdue > 0 ? `, ${f.issues.overdue} overdue` : ""})`
    : "none";

  const namedMembers = f.team.members.slice(0, BRIEF_NAMED_MEMBERS).map((m) => `${m.name} (${m.role})`);
  const team = f.team.count
    ? `${f.team.count} — ${listOrNone(namedMembers, "unnamed")}${f.team.members.length > BRIEF_NAMED_MEMBERS ? `, +${f.team.members.length - BRIEF_NAMED_MEMBERS} more` : ""}`
    : "none";

  const transmittals = f.transmittals.count
    ? `${f.transmittals.count} — last to ${f.transmittals.latest?.to ?? "unknown"}${f.transmittals.latest?.at ? ` on ${f.transmittals.latest.at}` : ""}`
    : "none";

  return [
    `Project brief — ${f.project.name || "Untitled project"}`,
    `Units: ${f.project.units} · Status: ${f.project.status}`,
    `Model: ${model}`,
    `Levels: ${levels}`,
    `Sheets: ${sheets}`,
    `Revisions: ${revisions}`,
    `Issues: ${issues}`,
    `Team: ${team}`,
    `Transmittals: ${transmittals}`,
  ].join("\n");
}

/** A short machine-readable form for the assistant's tool result. */
export function briefFactsForTool(f: ProjectBriefFacts): Record<string, unknown> {
  return {
    project: f.project,
    model: { elements: f.model.elements, topTypes: f.model.byType.slice(0, BRIEF_NAMED_TYPES) },
    levels: f.levels,
    sheets: { count: f.sheets.count, numbers: f.sheets.items.map((s) => s.number) },
    revisions: f.revisions,
    issues: f.issues,
    team: { count: f.team.count, names: f.team.members.map((m) => m.name) },
    transmittals: f.transmittals,
  };
}

/**
 * File name for a saved brief: the project, slugged, then the date.
 *
 * A person who quotes the brief in an email usually also wants to attach it,
 * and the attachment should say which project and which day it describes
 * without anyone retyping that. Slugged to [a-z0-9-] so the same name works on
 * Windows, macOS and a phone.
 */
export function briefFileName(projectName: string, at: Date = new Date()): string {
  const slug =
    String(projectName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project";
  const ymd = [
    at.getFullYear(),
    String(at.getMonth() + 1).padStart(2, "0"),
    String(at.getDate()).padStart(2, "0"),
  ].join("-");
  return `${slug}-brief-${ymd}.txt`;
}
