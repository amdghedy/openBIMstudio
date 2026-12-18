/**
 * View store — CRUD + persistence for ViewDef.
 *
 * Ownership (Batch 1): views are project data and travel inside the
 * project document (`ProjectDoc.documentation.views`); localStorage is
 * only the session mirror. Every persisted mutation marks the project
 * dirty (module-state change event) so autosave picks view-only edits
 * up; projects.ts suppresses that during open/create hydration.
 */

import type { ViewDef, ViewKind, Discipline } from "./types";
import { notifyModuleStateChanged } from "../projects/module-state";
import { viewTemplatesStore } from "../view-templates/view-templates-store";
import { levelScopedViewFields, matchLevelForViewName, type LevelRef } from "./level-binding";

const STORAGE_KEY = "obs.views.v1";

let views: ViewDef[] = [];
const listeners = new Set<() => void>();

function notify(): void {
  for (const cb of listeners) {
    try { cb(); } catch { /* */ }
  }
}

function persist(): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(views)); } catch { /* */ }
  notifyModuleStateChanged();
}

export function bootViewsStore(): void {
  // Seed only on a true first boot: no persisted state at all. A persisted
  // empty list is a real state (a project restored with zero views, or the
  // user deleted the last view) — reseeding here resurrected the default
  // views into such a project the next time a panel booted the store.
  let hadPersistedState = false;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw !== null) {
      hadPersistedState = true;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) views = parsed;
    }
  } catch { /* unreadable storage: fall through to the in-memory state */ }
  if (!hadPersistedState && !views.length) seedDefaultViews();
  notify();
}

/** Reset to the seed views (new project / foreign-owner reset). */
export function resetViewsToSeeds(): void {
  seedDefaultViews();
  persist();
  notify();
}

function seedDefaultViews(): void {
  // R10 — seeded plan view ranges use Revit's out-of-the-box defaults:
  // Cut 1.2 m, Top 2.3 m, Bottom 0, View Depth 0 (same as Bottom).
  const now = Date.now();
  views = [
    {
      id: "plan-level-0",
      kind: "plan",
      name: "Level 0 Plan",
      scale: 100,
      discipline: "COORD",
      crop: null,
      plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "plan-level-1",
      kind: "plan",
      name: "Level 1 Plan",
      scale: 100,
      discipline: "COORD",
      crop: null,
      plan: { levelId: "level-1", levelElevation: 3, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "elev-north",
      kind: "elevation",
      name: "North Elevation",
      scale: 100,
      discipline: "COORD",
      crop: null,
      elevation: { direction: "north", origin: [0, 3, 15], farClip: 60 },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "section-a",
      kind: "section",
      name: "Section A-A",
      scale: 50,
      discipline: "COORD",
      crop: null,
      section: { cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right", top: 6, bottom: -1, farClip: 30 },
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function listViews(): ViewDef[] { return views.slice(); }
export function listViewsByKind(kind: ViewKind): ViewDef[] { return views.filter((v) => v.kind === kind); }
export function getView(id: string): ViewDef | null { return views.find((v) => v.id === id) ?? null; }

export function addView(def: ViewDef): ViewDef {
  views.push(def);
  persist();
  notify();
  return def;
}

export function updateView(id: string, patch: Partial<ViewDef>): ViewDef | null {
  const v = views.find((x) => x.id === id);
  if (!v) return null;
  Object.assign(v, patch, { updatedAt: Date.now() });
  persist();
  notify();
  return v;
}

export function deleteView(id: string): boolean {
  const before = views.length;
  views = views.filter((v) => v.id !== id);
  if (views.length === before) return false;
  persist();
  notify();
  return true;
}

/**
 * Duplicate a stored view (G11 Project Browser menu): the copy keeps the
 * kind and its plan / elevation / section configuration, with a fresh id.
 *
 * The VG binding travels too (Batch 1): the template assignment and a
 * deep copy of the local VG overrides. The binding lives in the view
 * templates store keyed by view id, so copying only the ViewDef (which
 * carries templateId but not localVg) silently dropped every local
 * override — hidden categories, detail level, filters — from the copy.
 * Annotations are still NOT copied; the menu says so.
 */
export function duplicateView(id: string): ViewDef | null {
  const src = views.find((v) => v.id === id);
  if (!src) return null;
  const now = Date.now();
  const copy: ViewDef = {
    ...JSON.parse(JSON.stringify(src)),
    id: `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${src.name} (copy)`,
    createdAt: now,
    updatedAt: now,
  };
  const binding = viewTemplatesStore.getViewBinding(src.id);
  const templateId = binding.templateId ?? src.templateId ?? null;
  if (templateId) copy.templateId = templateId;
  else delete copy.templateId;
  const added = addView(copy);
  if (templateId || binding.localVg) {
    viewTemplatesStore.setViewTemplate(added.id, templateId);
    // setViewLocalVg deep-clones, so later edits to either view's local
    // VG never leak into the other.
    if (binding.localVg) viewTemplatesStore.setViewLocalVg(added.id, binding.localVg);
  }
  return added;
}

export function createView(kind: ViewKind, name: string, discipline: Discipline = "COORD"): ViewDef {
  const now = Date.now();
  const def: ViewDef = {
    id: `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind, name, scale: 100, discipline, crop: null,
    createdAt: now, updatedAt: now,
  };
  if (kind === "plan" || kind === "rcp") {
    def.plan = { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 };
    // A ceiling plan looks up, so its view range has to reach the ceiling: the
    // ceiling sits about 3 m above the level, above a floor plan's 2.3 m top.
    if (kind === "rcp") def.plan.topHeight = 3.2;
  }
  if (kind === "section") {
    def.section = { cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right", top: 6, bottom: -1, farClip: 30 };
  }
  if (kind === "elevation") {
    def.elevation = { direction: "south", origin: [0, 3, 15], farClip: 60 };
  }
  if (kind === "legend") {
    // A legend lists the keynotes of the sheet it sits on unless it is asked
    // for the whole project, which is what a cover-sheet legend wants.
    def.legend = { scope: "sheet" };
  }
  return addView(def);
}

/**
 * The project's keynote legend view, created on first use. One is enough: a
 * legend placed on several sheets lists each sheet's own keynotes, because the
 * scope resolves against the sheet the legend is placed on, not the view.
 */
export function ensureKeynoteLegendView(scope: "sheet" | "project" = "sheet"): ViewDef {
  const existing = views.find((v) => v.kind === "legend" && (v.legend?.scope ?? "sheet") === scope);
  if (existing) return existing;
  return createView("legend", scope === "project" ? "Keynote Legend (project)" : "Keynote Legend");
}

export interface PlanLevelRef { id: string; name: string; elevation: number }

/**
 * The one plan view a level has.
 *
 * A sheet names a view by id, so the plan workspace and the sheet have to name
 * the same view. Plan views used to be seeded against the literals "level-0" /
 * "level-1" while a project's real levels carry their own ids, so the plan
 * workspace's view id matched no ViewDef at all and a sheet could not name what
 * the canvas was drawing. Created on demand, when a plan is opened for a level,
 * never for every level of an imported model: a real building has forty of them.
 */
export function ensurePlanViewForLevel(level: PlanLevelRef): ViewDef {
  const existing = views.find((v) => v.kind === "plan" && v.plan?.levelId === level.id);
  if (existing) return existing;
  const now = Date.now();
  return addView({
    id: `plan-${level.id}`,
    kind: "plan",
    name: `${level.name} Plan`,
    scale: 100,
    discipline: "COORD",
    crop: null,
    plan: {
      levelId: level.id, levelElevation: level.elevation,
      cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0,
    },
    createdAt: now, updatedAt: now,
  });
}

/**
 * The one ceiling plan (RCP) a level has.
 *
 * Ceiling plans used to be created through `createView("rcp", …)`, which bound
 * every one of them to the literal `level-0` at elevation 0. Real projects seed
 * levels with generated ids, so that id resolved to no level and every ceiling
 * plan cut 1.2 m above elevation 0 whichever level the user was on. Created on
 * demand, per level, exactly like a plan view.
 */
export function ensureCeilingPlanViewForLevel(level: PlanLevelRef): ViewDef {
  const existing = views.find((v) => v.kind === "rcp" && v.plan?.levelId === level.id);
  if (existing) return existing;
  return addView(levelScopedViewFields(level, "rcp", Date.now()));
}

/**
 * Bind an existing level-scoped view to a level.
 *
 * This is the repair the user can trigger: a ceiling plan saved before level
 * binding existed carries the literal "level-0", which resolves to no level,
 * so it cuts at elevation 0 with nothing on screen saying why. Binding writes
 * the level's id and elevation and persists, so the next render cuts at the
 * right height and the fix travels with the project.
 */
export function bindViewToLevel(viewId: string, level: PlanLevelRef): ViewDef | null {
  const v = views.find((x) => x.id === viewId);
  if (!v || !v.plan) return null;
  if (v.plan.levelId === level.id && v.plan.levelElevation === level.elevation) return v;
  v.plan = { ...v.plan, levelId: level.id, levelElevation: level.elevation };
  v.updatedAt = Date.now();
  persist();
  notify();
  return v;
}

/**
 * A ceiling plan for a level, or a newly created one when `level` is null
 * (no levels in the project yet): that keeps the old behaviour for an empty
 * project instead of inventing a level id that will never resolve.
 */
export function ceilingPlanView(level: PlanLevelRef | null): ViewDef {
  if (level) return ensureCeilingPlanViewForLevel(level);
  return createView("rcp", "Ceiling Plan");
}

/**
 * Repair seeded plan views whose level does not exist in this project.
 *
 * The seeded "Level 0 Plan" and "Level 1 Plan" bind level ids a real project
 * does not have, so they draw nothing and no sheet can usefully reference them.
 * A view whose level id resolves to no level is matched to the level with the
 * same name and repaired to that level's id. When nothing matches it is left
 * exactly as it is: deleting a view the user may still have on a sheet would be
 * worse than a view that draws nothing.
 */
export function reconcilePlanViews(levels: readonly PlanLevelRef[]): { repaired: { id: string; levelId: string }[] } {
  const repaired: { id: string; levelId: string }[] = [];
  if (!levels.length) return { repaired };
  const known = new Set(levels.map((l) => l.id));
  for (const v of views) {
    // Ceiling plans are level-scoped the same way and used to be bound to the
    // same literal `level-0`, so they are repaired here too.
    if ((v.kind !== "plan" && v.kind !== "rcp") || !v.plan) continue;
    if (known.has(v.plan.levelId)) continue;
    const match = matchLevelForViewName(v.name, levels);
    if (!match) continue;
    v.plan = { ...v.plan, levelId: match.id, levelElevation: match.elevation };
    v.updatedAt = Date.now();
    repaired.push({ id: v.id, levelId: match.id });
  }
  if (repaired.length) { persist(); notify(); }
  return { repaired };
}

/** The plan view a plan canvas works against: the first plan in the store.
 *  Shared by the annotation tools (which create section markers on it) and the
 *  plan panel (which draws them), so both agree on the view id. */
export function firstPlanViewId(): string {
  return listViews().find((v) => v.kind === "plan")?.id ?? "";
}

export function onViewsChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * The canonical view collection, as plain data for the project snapshot.
 *
 * Views used to live only in localStorage (`obs.views.v1`), so a project that
 * referenced a view id could be reopened — in the same browser — and look
 * right, while the same `.obsproj` opened in a clean profile had sheets
 * pointing at views that did not exist. This is the portable form.
 */
export function serializeViews(): ViewDef[] {
  return JSON.parse(JSON.stringify(views)) as ViewDef[];
}

export interface ViewsRestoreResult {
  applied: boolean;
  count: number;
  issues: string[];
}

/**
 * Replace the collection from a project snapshot.
 *
 * Entries without an id or a kind are skipped and reported rather than dropped
 * silently, and an unusable list leaves the current views alone: a project file
 * that predates this field must not wipe the views the user already has.
 */
export function restoreViews(list: unknown): ViewsRestoreResult {
  if (!Array.isArray(list)) {
    return { applied: false, count: 0, issues: ["views is not an array — kept the current views"] };
  }
  const good: ViewDef[] = [];
  const issues: string[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") { issues.push("skipped a view that is not an object"); continue; }
    const v = entry as ViewDef;
    if (typeof v.id !== "string" || !v.id) { issues.push("skipped a view without an id"); continue; }
    if (typeof v.kind !== "string" || !v.kind) { issues.push(`skipped view ${v.id}: no kind`); continue; }
    good.push(v);
  }
  if (!good.length) {
    // An explicitly empty list is a real answer: the project has no views, so
    // the project's state wins and the browser's are cleared. Anything else
    // (a list whose every entry was malformed) is not an answer, and the
    // current views stay.
    if (list.length === 0) {
      views = [];
      persist();
      notify();
      return { applied: true, count: 0, issues };
    }
    return { applied: false, count: 0, issues: [...issues, "no usable views in the snapshot — kept the current views"] };
  }
  views = good;
  persist();
  notify();
  return { applied: true, count: good.length, issues };
}
