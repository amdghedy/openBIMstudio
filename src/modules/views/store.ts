/**
 * View store — CRUD + persistence for ViewDef.
 *
 * Ownership (Batch 1): views are project data and travel inside the
 * project document (`ProjectDoc.documentation.views`); localStorage is
 * only the session mirror. Every persisted mutation marks the project
 * dirty (module-state change event) so autosave picks view-only edits
 * up; projects.ts suppresses that during open/create hydration.
 */

import type {
  ViewDef, ViewKind, Discipline, PlanDisplayOptions, ViewPhaseConfig,
} from "./types";
import { notifyModuleStateChanged } from "../projects/module-state";
import { viewTemplatesStore } from "../view-templates/view-templates-store";
import { levelScopedViewFields, matchLevelForViewName, type LevelRef } from "./level-binding";
import { scopeBoxesForView, applyToView as applyScopeBoxToView } from "../scope-box/scope-box";
import { defaultElevationOrigin } from "./elevation-marker";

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
      // Viewer side for a north-looking view: south of the model.
      // (Was [0, 3, 15] — the south default — until Batch 3 Wave 2;
      // stored views with that origin read through the legacy shim
      // in elevation-marker.ts.)
      elevation: { direction: "north", origin: defaultElevationOrigin("north"), farClip: 60 },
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

/**
 * Move a view onto a different id, keeping its records.
 *
 * A view's id is referenced from outside this store — sheet viewports,
 * annotations, matchlines, regions, crops, template bindings — so this does not
 * move those references; the caller owns them. It exists for the seed heal: a
 * plan view seeded against a placeholder level id ("plan-level-0" for a level
 * that no project level owns) has to take the level's canonical id, or the app
 * ends up with two plan views for one level and a sheet names the one the
 * canvas did not draw. Refuses an id that is already taken, and returns null
 * for a view that is not there.
 */
export function rekeyView(oldId: string, newId: string): ViewDef | null {
  if (oldId === newId) return getView(oldId);
  const v = views.find((x) => x.id === oldId);
  if (!v || views.some((x) => x.id === newId)) return null;
  v.id = newId;
  v.updatedAt = Date.now();
  persist();
  notify();
  return v;
}

export function updateView(id: string, patch: Partial<ViewDef>): ViewDef | null {
  const v = views.find((x) => x.id === id);
  if (!v) return null;
  Object.assign(v, patch, { updatedAt: Date.now() });
  persist();
  notify();
  return v;
}

/** Dependent views of a primary (Batch 2 Wave 3), in store order. */
export function dependentsOf(id: string): ViewDef[] {
  return views.filter((v) => v.primaryViewId === id);
}

/**
 * The view whose annotation a view draws: itself, or — for a dependent
 * view — its primary, following the chain to the root (a dependent of a
 * dependent is created against the root, but a restored file could carry
 * a chain; the cycle guard keeps a malformed file from looping). A
 * primary id that no longer resolves is returned as-is: the annotation
 * records bound to it still exist and still draw, rather than the
 * dependent silently losing its detailing because its primary is gone.
 */
export function annotationSourceViewId(viewId: string): string {
  let cur = viewId;
  const seen = new Set<string>([cur]);
  for (;;) {
    const primary = getView(cur)?.primaryViewId;
    if (!primary || seen.has(primary)) return cur;
    seen.add(primary);
    cur = primary;
    if (!getView(cur)) return cur;
  }
}

/**
 * The view whose VG/template binding a view renders with. A dependent
 * inherits its primary's binding (resolved, never copied) until someone
 * writes VG or a template onto the dependent itself — that write creates
 * its own binding and from then on the dependent's VG is its own
 * (annotation stays shared). Every other view resolves to itself.
 */
export function vgSourceViewId(viewId: string): string {
  const view = getView(viewId);
  if (!view?.primaryViewId) return viewId;
  if (viewTemplatesStore.hasViewBinding(viewId)) return viewId;
  return annotationSourceViewId(viewId);
}

/**
 * The colour-scheme field a view renders with (Batch 3 Wave 3),
 * mirroring VG inheritance: the view's own field (a scheme, or
 * explicit null = off) wins; a dependent with no field of its own
 * inherits its primary's, resolved at render time, never copied — so
 * changing the primary's scheme restyles the dependent. Undefined
 * means no view in the chain set one: the caller falls back to the
 * global PlanOptions colour fill.
 */
export function resolveViewColorScheme(
  viewId: string,
): { schemeId: string } | null | undefined {
  const view = getView(viewId);
  if (!view) return undefined;
  if (view.colorScheme !== undefined) return view.colorScheme;
  if (!view.primaryViewId) return undefined;
  return getView(annotationSourceViewId(viewId))?.colorScheme;
}

/**
 * The plan display options a view renders with (Batch 1b): the
 * global switches, overridden field by field by the primary's
 * stored overrides, then by the view's own. A dependent therefore
 * inherits its primary's plan options live (never copied) until it
 * sets a field itself. Unknown view = the global switches as-is.
 */
export function resolveViewPlanOptions(
  viewId: string,
  global: PlanDisplayOptions,
): PlanDisplayOptions {
  const view = getView(viewId);
  if (!view) return { ...global };
  const primaryId = annotationSourceViewId(viewId);
  const primary = primaryId !== viewId ? getView(primaryId) : null;
  return {
    ...global,
    ...(primary?.planOptions ?? {}),
    ...(view.planOptions ?? {}),
  };
}

/**
 * The phase config a view renders with (Batch 1b): its own, else a
 * dependent inherits its primary's, else undefined = the global
 * current phase/filter decides.
 */
export function resolveViewPhase(viewId: string): ViewPhaseConfig | undefined {
  const view = getView(viewId);
  if (!view) return undefined;
  if (view.phase) return view.phase;
  if (!view.primaryViewId) return undefined;
  return getView(annotationSourceViewId(viewId))?.phase;
}

/**
 * The plan orientation a view renders with (Batch 1b): its own,
 * else a dependent inherits its primary's, else undefined = the
 * project planOrientation decides.
 */
export function resolveViewOrientation(
  viewId: string,
): "project" | "true" | undefined {
  const view = getView(viewId);
  if (!view) return undefined;
  if (view.orientation) return view.orientation;
  if (!view.primaryViewId) return undefined;
  return getView(annotationSourceViewId(viewId))?.orientation;
}

/** Detail views cropped from a parent view (Batch 3 Wave 1). */
export function detailViewsOf(id: string): ViewDef[] {
  return views.filter((v) => v.kind === "detail" && v.detail?.parentViewId === id);
}

export function deleteView(id: string): boolean {
  // A primary with dependents cannot be deleted: the dependents draw
  // its annotation and inherit its VG, so deleting it would orphan
  // them. Refuse (callers explain via dependentsOf) rather than
  // silently promoting or cascading.
  if (dependentsOf(id).length) return false;
  // Same for a detail parent: the detail crops this view's model, so
  // deleting the parent would leave a detail that can only draw its
  // "parent missing" notice. Refuse (callers explain via
  // detailViewsOf); deleting the detail itself stays allowed, and
  // its callout then reads "detail deleted".
  if (detailViewsOf(id).length) return false;
  const before = views.length;
  views = views.filter((v) => v.id !== id);
  if (views.length === before) return false;
  persist();
  notify();
  return true;
}

/** A view name no stored view carries yet: `base`, else `base 2`, `base 3`, … */
export function uniqueViewName(base: string): string {
  const taken = new Set(views.map((v) => v.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base} ${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * Duplicate a stored view (G11 Project Browser menu): the copy keeps the
 * kind and its plan / elevation / section configuration, with a fresh id
 * and a uniquified name (duplicating twice never yields two views both
 * called "X (copy)").
 *
 * The VG binding travels too (Batch 1): the template assignment and a
 * deep copy of the local VG overrides — view filters included, they live
 * in localVg. The binding lives in the view templates store keyed by
 * view id, so copying only the ViewDef (which carries templateId but not
 * localVg) silently dropped every local override — hidden categories,
 * detail level, filters — from the copy. Scope-box application travels
 * as well (Batch 2 Wave 3): every box applied to the source is applied
 * to the copy.
 *
 * Annotations are NOT copied here — that is duplicateViewWithDetailing
 * (./duplicate-detailing), offered next to this in the menu. The copy is
 * always independent: duplicating a dependent view produces a primary
 * view (its VG/scope-box state is taken from the primary it inherited
 * from), never a second dependent sharing the original's annotation.
 */
export function duplicateView(id: string): ViewDef | null {
  const src = views.find((v) => v.id === id);
  if (!src) return null;
  const now = Date.now();
  const copy: ViewDef = {
    ...JSON.parse(JSON.stringify(src)),
    id: `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: uniqueViewName(`${src.name} (copy)`),
    createdAt: now,
    updatedAt: now,
  };
  delete copy.primaryViewId;
  // Hidden-annotation ids name the source's records; a detailing
  // duplicate clones those records under fresh ids, so the copied
  // list would hide nothing while "Unhide all" claimed otherwise.
  // Hidden markers key on section/elevation views, which the copy
  // shares, so they travel and the copy looks like the source.
  delete copy.hiddenAnnotationIds;
  // The copy is independent, so an inherited colour scheme is
  // materialised onto it (like the VG binding below): duplicating a
  // dependent must not silently drop the scheme it was drawing with.
  const inheritedScheme = resolveViewColorScheme(src.id);
  if (inheritedScheme !== undefined) copy.colorScheme = inheritedScheme;
  else delete copy.colorScheme;
  // Same materialisation for the Batch 1b per-view fields: the copy
  // is independent, so what it inherited from a primary is written
  // onto it; what nobody set stays absent (global decides).
  const primaryId = annotationSourceViewId(src.id);
  const primary = primaryId !== src.id ? getView(primaryId) : null;
  const mergedOptions = {
    ...(primary?.planOptions ?? {}),
    ...(src.planOptions ?? {}),
  };
  if (Object.keys(mergedOptions).length) copy.planOptions = mergedOptions;
  else delete copy.planOptions;
  const inheritedPhase = resolveViewPhase(src.id);
  if (inheritedPhase) copy.phase = { ...inheritedPhase };
  else delete copy.phase;
  const inheritedOrientation = resolveViewOrientation(src.id);
  if (inheritedOrientation) copy.orientation = inheritedOrientation;
  else delete copy.orientation;
  // VG state is read from wherever the source actually renders it from:
  // a dependent's own binding if it has one, else its primary's.
  const vgSrcId = vgSourceViewId(src.id);
  const binding = viewTemplatesStore.getViewBinding(vgSrcId);
  const templateId = viewTemplatesStore.hasViewBinding(vgSrcId)
    ? binding.templateId
    : binding.templateId ?? getView(vgSrcId)?.templateId ?? src.templateId ?? null;
  if (templateId) copy.templateId = templateId;
  else delete copy.templateId;
  const added = addView(copy);
  if (templateId || binding.localVg) {
    viewTemplatesStore.setViewTemplate(added.id, templateId);
    // setViewLocalVg deep-clones, so later edits to either view's local
    // VG never leak into the other.
    if (binding.localVg) viewTemplatesStore.setViewLocalVg(added.id, binding.localVg);
  }
  copyScopeBoxApplication(src, added.id);
  return added;
}

/** Apply every scope box applied to `src` (or its primary) to `dstId`. Returns how many. */
export function copyScopeBoxApplication(src: ViewDef, dstId: string): number {
  const boxIds = new Set<string>();
  for (const box of scopeBoxesForView(src.id)) boxIds.add(box.id);
  const sourceId = annotationSourceViewId(src.id);
  if (sourceId !== src.id) {
    for (const box of scopeBoxesForView(sourceId)) boxIds.add(box.id);
  }
  let applied = 0;
  for (const boxId of boxIds) {
    if (applyScopeBoxToView(boxId, dstId)) applied++;
  }
  return applied;
}

/**
 * Create a dependent view of a stored view (Batch 2 Wave 3): same kind
 * and configuration, its own copy of the crop/annotation crop/scale, a
 * uniquified "(dependent)" name — and no annotation or VG binding of its
 * own. Rendering resolves both from the primary (annotationSourceViewId
 * / vgSourceViewId), so detailing placed on the primary appears in the
 * dependent and a VG change on the primary restyles it. Creating a
 * dependent of a dependent attaches it to the root primary, with the
 * selected view's crop.
 *
 * Batch 2b: the plan workspace can open this dependent directly
 * (Project Browser ▸ Open in Plan Workspace); annotation edits there
 * write to the primary's shared detailing, matching sheets.
 */
export function createDependentView(id: string): ViewDef | null {
  const src = views.find((v) => v.id === id);
  if (!src) return null;
  const now = Date.now();
  const dependent: ViewDef = {
    ...JSON.parse(JSON.stringify(src)),
    id: `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: uniqueViewName(`${src.name} (dependent)`),
    primaryViewId: annotationSourceViewId(src.id),
    createdAt: now,
    updatedAt: now,
  };
  // No template of its own: the binding is inherited from the primary.
  delete dependent.templateId;
  // Same for the colour scheme: inherited live from the primary
  // (resolveViewColorScheme), not copied — a copy would freeze it.
  delete dependent.colorScheme;
  // Batch 1b per-view fields inherit the same way. Grid bubbles are
  // the exception (like hiddenMarkers): the dependent keeps its own
  // list so it can hide a bubble the primary shows.
  delete dependent.planOptions;
  delete dependent.phase;
  delete dependent.orientation;
  return addView(dependent);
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
    def.elevation = { direction: "south", origin: defaultElevationOrigin("south"), farClip: 60 };
  }
  if (kind === "legend") {
    // A legend lists the keynotes of the sheet it sits on unless it is asked
    // for the whole project, which is what a cover-sheet legend wants.
    def.legend = { scope: "sheet" };
    // Paper-space table: scene units are mm/1000, so 1:1 prints as drawn.
    def.scale = 1;
  }
  if (kind === "drafting") {
    // Details are drawn large; 1:20 is the usual drafting scale.
    def.scale = 20;
  }
  return addView(def);
}

/**
 * The project's keynote legend view, created on first use. One is enough: a
 * legend placed on several sheets lists each sheet's own keynotes, because the
 * scope resolves against the sheet the legend is placed on, not the view.
 */
export function ensureKeynoteLegendView(scope: "sheet" | "project" = "sheet"): ViewDef {
  const existing = views.find((v) => v.kind === "legend"
    && (v.legend?.kind ?? "keynote") === "keynote"
    && (v.legend?.scope ?? "sheet") === scope);
  if (existing) return existing;
  const view = createView("legend", scope === "project" ? "Keynote Legend (project)" : "Keynote Legend");
  if (scope !== "sheet") updateView(view.id, { legend: { scope, kind: "keynote" } });
  return getView(view.id) ?? view;
}

/**
 * The project's colour-fill legend view (Batch 3 Wave 3), created on
 * first use like the keynote one. Sheet scope needs no scheme stored:
 * it resolves the scheme of a plan view on the sheet it sits on, so
 * one view serves every sheet. Project scope is per scheme.
 */
export function ensureColorSchemeLegendView(
  scope: "sheet" | "project" = "sheet",
  schemeId?: string,
): ViewDef {
  const existing = views.find((v) => v.kind === "legend"
    && v.legend?.kind === "color-scheme"
    && (v.legend?.scope ?? "sheet") === scope
    && (scope !== "project" || v.legend?.schemeId === schemeId));
  if (existing) return existing;
  return createColorSchemeLegendView(
    scope === "project" ? "Color Fill Legend (project)" : "Color Fill Legend",
    scope,
    schemeId,
  );
}

/** Hand-create a colour-fill legend view: always a NEW uniquified view. */
export function createColorSchemeLegendView(
  name = "Color Fill Legend",
  scope: "sheet" | "project" = "sheet",
  schemeId?: string,
): ViewDef {
  const view = createView("legend", uniqueViewName(name.trim() || "Color Fill Legend"));
  updateView(view.id, {
    legend: { scope, kind: "color-scheme", ...(schemeId ? { schemeId } : {}) },
  });
  return getView(view.id) ?? view;
}

/**
 * Create a detail view cropping a parent plan / ceiling plan
 * (Batch 3 Wave 1) — the only creation path for kind "detail": a
 * detail without a parent region is meaningless, so the callout tool
 * (which knows both) is what creates one, never a bare menu entry.
 * Returns null, creating nothing, when the parent is missing, is not
 * plan-like, or the region has no area.
 */
export function createDetailView(
  parentViewId: string,
  region: { x: number; y: number; w: number; h: number },
  scale = 20,
): ViewDef | null {
  const parent = getView(parentViewId);
  if (!parent || (parent.kind !== "plan" && parent.kind !== "rcp") || !parent.plan) {
    return null;
  }
  if (![region.x, region.y, region.w, region.h].every(Number.isFinite)
    || region.w <= 0 || region.h <= 0) {
    return null;
  }
  const now = Date.now();
  // "Detail 1", "Detail 2", … — the next number no detail carries,
  // uniquified against every view name so a renamed view cannot clash.
  let n = views.filter((v) => v.kind === "detail").length + 1;
  while (views.some((v) => v.name === `Detail ${n}`)) n++;
  const def: ViewDef = {
    id: `view-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind: "detail",
    name: `Detail ${n}`,
    scale: Number.isFinite(scale) && scale > 0 ? scale : 20,
    discipline: parent.discipline,
    crop: { ...region },
    detail: {
      parentViewId,
      region: { ...region },
      zoom: parent.scale > 0 ? parent.scale / (scale > 0 ? scale : 20) : 1,
    },
    createdAt: now,
    updatedAt: now,
  };
  return addView(def);
}

/**
 * Hand-create a legend view (Batch 3 Wave 1): always a NEW view with
 * a uniquified name — unlike ensureKeynoteLegendView, which dedupes
 * for the Annotate button. A project may carry several legends
 * (sheet-scoped ones for different sheets, a project one for cover).
 */
export function createLegendView(
  name = "Keynote Legend",
  scope: "sheet" | "project" = "sheet",
): ViewDef {
  const view = createView("legend", uniqueViewName(name.trim() || "Keynote Legend"));
  if (scope !== "sheet") updateView(view.id, { legend: { scope } });
  return getView(view.id) ?? view;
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
  // The canonical plan is an independent view: a dependent (or a copy
  // that happens to sort first) must not become the view the plan
  // workspace edits annotation against.
  // The canonical id is the one this function creates, and the one the plan
  // workspace binds its annotation to (a matchline, tag or keynote stores a
  // viewId). Another flow can also leave a plan view for the same level with a
  // generated id; when that one happened to come first in the array the plan
  // answered to a different view after a reload, and everything bound to the
  // canonical id stopped drawing. Prefer the canonical id whenever it exists.
  const canonicalId = `plan-${level.id}`;
  const existing = views.find((v) => v.id === canonicalId)
    ?? views.find((v) => v.kind === "plan" && v.plan?.levelId === level.id && !v.primaryViewId)
    ?? views.find((v) => v.kind === "plan" && v.plan?.levelId === level.id);
  if (existing) return existing;
  // Adopt an orphan seeded plan for this level ("Level 0 Plan" bound to the
  // placeholder "level-0") instead of creating a second plan with the same
  // name: whichever ran first, reconcile or ensure, the level ends with ONE
  // plan view, and annotation/sheets naming the seeded id keep working.
  const orphan = views.find((v) => v.kind === "plan" && !v.primaryViewId
    && v.name === `${level.name} Plan`);
  if (orphan?.plan) {
    orphan.plan = { ...orphan.plan, levelId: level.id, levelElevation: level.elevation };
    orphan.updatedAt = Date.now();
    persist(); notify();
    return orphan;
  }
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
export function reconcilePlanViews(levels: readonly PlanLevelRef[]): {
  repaired: { id: string; levelId: string }[];
  merged: { from: string; to: string }[];
} {
  const repaired: { id: string; levelId: string }[] = [];
  const merged: { from: string; to: string }[] = [];
  if (!levels.length) return { repaired, merged };
  const known = new Set(levels.map((l) => l.id));
  for (const v of views) {
    // Ceiling plans are level-scoped the same way and used to be bound to the
    // same literal `level-0`, so they are repaired here too.
    if ((v.kind !== "plan" && v.kind !== "rcp") || !v.plan) continue;
    if (known.has(v.plan.levelId)) continue;
    const match = matchLevelForViewName(v.name, levels);
    if (!match) continue;
    // A canonical plan for this level already exists (ensure ran before
    // reconcile): repairing the seeded orphan would leave two independent
    // plans with the same name, and the user can open the wrong one and see
    // no annotation. Merge the seeded duplicate into the canonical view
    // instead; callers rekey annotation/sheet references from -> to.
    const canonical = v.kind === "plan" && !v.primaryViewId
      ? views.find((x) => x !== v && x.kind === "plan" && !x.primaryViewId
          && x.plan?.levelId === match.id)
      : undefined;
    if (canonical) {
      views = views.filter((x) => x !== v);
      merged.push({ from: v.id, to: canonical.id });
      continue;
    }
    v.plan = { ...v.plan, levelId: match.id, levelElevation: match.elevation };
    v.updatedAt = Date.now();
    repaired.push({ id: v.id, levelId: match.id });
  }
  if (repaired.length || merged.length) { persist(); notify(); }
  return { repaired, merged };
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
    // primaryViewId (dependent views) passes through the snapshot like
    // every other ViewDef field; only a malformed value is dropped. A
    // dangling primary id is kept — its annotation records may still
    // exist and the dependent keeps drawing them.
    if (v.primaryViewId !== undefined
      && (typeof v.primaryViewId !== "string" || !v.primaryViewId || v.primaryViewId === v.id)) {
      delete v.primaryViewId;
      issues.push(`view ${v.id}: dropped malformed primaryViewId`);
    }
    // colorScheme (Batch 3 Wave 3): absent / null / { schemeId } are
    // the three real states; anything else is dropped to absent (the
    // global fallback) and reported, never guessed into a scheme.
    if (v.colorScheme !== undefined && v.colorScheme !== null
      && (typeof v.colorScheme !== "object"
        || typeof v.colorScheme.schemeId !== "string" || !v.colorScheme.schemeId)) {
      delete v.colorScheme;
      issues.push(`view ${v.id}: dropped malformed colorScheme`);
    }
    // Batch 1b/2b per-view fields: malformed values are dropped to
    // absent (global/inherited decides) and reported, never guessed.
    if (v.planOptions !== undefined
      && (typeof v.planOptions !== "object" || v.planOptions === null
        || Array.isArray(v.planOptions))) {
      delete v.planOptions;
      issues.push(`view ${v.id}: dropped malformed planOptions`);
    }
    if (v.phase !== undefined
      && (typeof v.phase !== "object" || v.phase === null
        || typeof v.phase.phaseId !== "string" || !v.phase.phaseId
        || !["show-all", "show-complete", "show-new", "show-previous",
          "show-previous-and-new", "show-demo"].includes(v.phase.filter))) {
      delete v.phase;
      issues.push(`view ${v.id}: dropped malformed phase`);
    }
    if (v.orientation !== undefined
      && v.orientation !== "project" && v.orientation !== "true") {
      delete v.orientation;
      issues.push(`view ${v.id}: dropped malformed orientation`);
    }
    if (v.hiddenGridBubbles !== undefined
      && (!Array.isArray(v.hiddenGridBubbles)
        || v.hiddenGridBubbles.some((k) => typeof k !== "string"))) {
      delete v.hiddenGridBubbles;
      issues.push(`view ${v.id}: dropped malformed hiddenGridBubbles`);
    }
    if (v.camera !== undefined) {
      const c = v.camera as { pos?: unknown; target?: unknown; projection?: unknown };
      const vec = (a: unknown): boolean => Array.isArray(a) && a.length === 3
        && a.every((n) => typeof n === "number" && Number.isFinite(n));
      if (!c || typeof c !== "object" || !vec(c.pos) || !vec(c.target)
        || (c.projection !== "perspective" && c.projection !== "orthographic")) {
        delete v.camera;
        issues.push(`view ${v.id}: dropped malformed camera`);
      }
    }
    if (v.legend !== undefined
      && (typeof v.legend !== "object" || v.legend === null
        || (v.legend.scope !== "sheet" && v.legend.scope !== "project")
        || (v.legend.kind !== undefined
          && v.legend.kind !== "keynote" && v.legend.kind !== "color-scheme"))) {
      delete v.legend;
      issues.push(`view ${v.id}: dropped malformed legend config`);
    }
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
