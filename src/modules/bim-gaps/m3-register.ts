/**
 * Milestone 3 registration: real plan content, true elevations and sections, PDF fills.
 *
 * Installs window.__obsViewExt, which three anchored lines (added by the installer) in
 * modules/views/generators/{plan,section,elevation}.ts call:
 *   planFilter(planView, def)  drop the base generator's geometry for elements that now get proper symbols
 *   plan(def, scene)           add poche, room tags, symbols, door marks
 *   section(def) / elevation(def)  replace the bounding-rectangle projections with real ones
 * and window.__obsM3FillPolygon, used by the PDF exporter (see m3-pdf-fill.ts).
 */
import { ctx } from "../../core/context";
import { notify } from "../../core/notify";
import { roomsStore } from "../rooms/rooms";
import { getView, listViews, resolveViewColorScheme, resolveViewPlanOptions, updateView, vgSourceViewId } from "../views/store";
import { elementSolids, type SolidElement } from "./m3-solids";
import { cutSolids, capEntities, datumEntities, elevationFrame, entitiesBounds, projectSolids, sectionFrame, DEFAULT_STYLES } from "./m3-project";
import { DEFAULT_PLAN_OPTIONS, planExtras, type PlanArea, type PlanExtras, type PlanOptions, type PlanRoom } from "./m3-plan";
import { schemeUsesAreas } from "../area-plans/types";
import { fillPolygonPdf } from "./m3-pdf-fill";
import { viewTemplatesStore } from "../view-templates/view-templates-store";
import { annotationCategoryVisible } from "../view-templates/vg-apply";

// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsM3: any;

type Any = Record<string, any>;
const authoring = (): Any | null => ((ctx.features as Any).authoring ?? null);
/** localStorage key for the persisted PlanOptions (exported so the plan
 * workspace can migrate its legacy poche key into this one store). */
export const PLAN_OPTIONS_STORAGE_KEY = "obs.m3.planOptions";
const KEY = PLAN_OPTIONS_STORAGE_KEY;

export function getPlanOptions(): PlanOptions {
  try { return { ...DEFAULT_PLAN_OPTIONS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...DEFAULT_PLAN_OPTIONS }; }
}
/**
 * The plan options one view renders with (Batch 1b): its stored
 * per-view overrides (dependent-inherited) over the global
 * switches. A def with no store entry answers with its own field
 * over the global switches, like colorSchemeFieldFor.
 */
export function planOptionsFor(def: Any): PlanOptions {
  const global = getPlanOptions();
  if (def?.id && getView(def.id)) return resolveViewPlanOptions(def.id, global);
  return { ...global, ...(def?.planOptions ?? {}) };
}

export function setPlanOption<K extends keyof PlanOptions>(k: K, v: PlanOptions[K]): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...getPlanOptions(), [k]: v })); } catch { /* */ }
}

function elements(): SolidElement[] { return (authoring()?.getElements?.() ?? []) as SolidElement[]; }
function levels(): Array<{ name: string; elevation: number }> {
  return ((authoring()?.getLevels?.() ?? []) as Any[]).map((l) => ({ name: String(l.name), elevation: Number(l.elevation) || 0 })).sort((a, b) => a.elevation - b.elevation);
}
function levelElevation(levelId: string | null): number {
  if (!levelId) return 0;
  return Number(((authoring()?.getLevels?.() ?? []) as Any[]).find((l) => l.id === levelId)?.elevation) || 0;
}

/** Same view range arithmetic as modules/drawings/plan-generator.ts. */
function planBand(def: Any): { cut: number; low: number; high: number } {
  const pl = def.plan;
  const lowDepth = Math.max(Math.abs(pl.bottomDepth ?? 0), Math.abs(pl.viewDepth ?? pl.bottomDepth ?? 0));
  const highDepth = Math.max(pl.cutHeight, Math.abs(pl.topHeight ?? pl.cutHeight));
  return { cut: pl.levelElevation + pl.cutHeight, low: pl.levelElevation - lowDepth, high: pl.levelElevation + highDepth };
}

function roomsFor(def: Any): PlanRoom[] {
  const elev = def.plan.levelElevation;
  return roomsStore.listRooms()
    .filter((r) => Math.abs(levelElevation(r.levelId) - elev) < 0.05)
    .map((r) => ({ id: r.id, name: r.name, number: r.number, area: r.area, levelId: r.levelId, boundary: r.boundary, labelPoint: r.properties?.labelPoint as [number, number] | undefined, department: r.department, occupancy: r.occupancy, phaseId: r.phaseId, properties: r.properties }));
}

/** Areas on the view's level, filtered exactly like rooms (Batch 3
 *  Wave 3): the workspace used to draw every area on every level. */
function areasFor(def: Any): PlanArea[] {
  const elev = def.plan.levelElevation;
  return roomsStore.listAreas()
    .filter((a) => Math.abs(levelElevation(a.levelId) - elev) < 0.05)
    .map((a) => ({ id: a.id, name: a.name, number: a.number, area: a.area, levelId: a.levelId, boundary: a.boundary, areaType: a.areaType, phaseId: a.phaseId, properties: a.properties }));
}

/**
 * The spatial records a colour scheme colours for one plan view —
 * areas for by-area-type, rooms otherwise, level-filtered the same
 * way the fill is. The colour legend reads this so its rows/colours
 * are computed from the identical source as the fill it explains.
 * A null def means project scope: every record, no level filter.
 */
export function colorFillSpatialFor(def: Any | null, schemeId: string): Any[] {
  if (schemeUsesAreas(schemeId)) {
    return def?.plan ? areasFor(def) : roomsStore.listAreas();
  }
  return def?.plan ? roomsFor(def) : roomsStore.listRooms();
}

/**
 * The view's own colour-scheme field, resolved through dependent
 * inheritance. A def that is in the store resolves from the store
 * (the PW passes a synthetic def carrying only the view id); a def
 * with no store entry (a test fixture) answers with its own field.
 */
export function colorSchemeFieldFor(def: Any): { schemeId: string } | null | undefined {
  if (def?.id && getView(def.id)) return resolveViewColorScheme(def.id);
  return def?.colorScheme;
}

/** The view's VG answer for one annotation category. A def with no id
 *  (a caller that has no view identity) keeps the old all-visible answer. */
function vgCategoryVisible(def: Any, category: string): boolean {
  if (!def?.id) return true;
  // Dependent views inherit VG from their primary (vgSourceViewId),
  // like the annotation layer — reading the dependent's own (absent)
  // binding answered default-visible for a category the primary hides.
  const vgId = getView(def.id) ? vgSourceViewId(def.id) : def.id;
  const vg = viewTemplatesStore.getEffectiveVg(
    vgId,
    vgId === def.id ? def.templateId ?? null : getView(vgId)?.templateId ?? null,
  );
  return annotationCategoryVisible(vg, category);
}

export function computePlanExtras(def: Any): PlanExtras | null {
  if (!def?.plan) return null;
  const b = planBand(def);
  // Per-view VG: door/window marks + room tags follow the Tags category,
  // room boundaries + colour fill follow Rooms. PlanOptions remains the
  // second, global AND gate inside planExtras.
  return planExtras({ elements: elements(), rooms: roomsFor(def), areas: areasFor(def), colorScheme: colorSchemeFieldFor(def), cutElevation: b.cut, bandLow: b.low, bandHigh: b.high, scale: def.scale || 100, kind: def.kind === "rcp" ? "rcp" : "plan", options: planOptionsFor(def), tagsVisible: vgCategoryVisible(def, "Tags"), roomsVisible: vgCategoryVisible(def, "Rooms"), areasVisible: vgCategoryVisible(def, "Areas") });
}

/**
 * R2 — same extras as computePlanExtras, for callers that have a level and
 * a view range but no ViewDef (the interactive main plan canvas, which
 * renders a PlanView directly instead of going through the view pipeline).
 */
export function computePlanExtrasForPlan(input: {
  levelElevation: number; cutHeight: number; topHeight?: number;
  bottomDepth?: number; viewDepth?: number; scale?: number;
  /** The plan view this canvas is showing, so its VG (Tags / Rooms)
   *  applies to the merged extras exactly as on a sheet. */
  viewId?: string; templateId?: string | null;
  /** Ceiling plan opened in the workspace (Batch 2b): extras follow
   *  the RCP band/symbols instead of the floor plan's. */
  kind?: "plan" | "rcp";
}): PlanExtras | null {
  return computePlanExtras({
    id: input.viewId,
    templateId: input.templateId ?? null,
    plan: {
      levelElevation: input.levelElevation,
      cutHeight: input.cutHeight,
      topHeight: input.topHeight,
      bottomDepth: input.bottomDepth,
      viewDepth: input.viewDepth,
    },
    scale: input.scale ?? 100,
    kind: input.kind ?? "plan",
  });
}

const POCHE: Record<string, string> = { wall: "#6b7280", slab: "#6b7280", roof: "#6b7280", column: "#6b7280", footing: "#6b7280" };
const pocheFor = (type: string) => POCHE[type] ?? "#9ca3af";
const LIGHT = { ...DEFAULT_STYLES, outline: { color: "#374151", widthPt: 0.18, dash: null }, crease: { color: "#6b7280", widthPt: 0.12, dash: null } };

function finishScene(scene: Any, extra: Any[]): void {
  const b = entitiesBounds([...scene.layers.project, ...scene.layers.cut, ...extra]);
  if (b) scene.bounds = b;
  scene.generatedAt = Date.now();
}

async function sectionScene(def: Any): Promise<Any | null> {
  if (!def.section) return null;
  const solids = elementSolids(elements());
  if (!solids.length) return null;
  const frame = sectionFrame(def.section.cutLine, def.section.lookDir === "left" ? "left" : "right");
  const { far, caps } = cutSolids(solids, frame);
  const scene: Any = { bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 10 }, layers: { cut: [], project: [], overhead: [], below: [], grid: [], annotation: [], symbols: [] }, generatedAt: Date.now() };
  scene.layers.project.push(...projectSolids(far, frame, { styles: LIGHT, farClip: def.section.farClip ?? 60 }));
  scene.layers.cut.push(...capEntities(caps, pocheFor));
  const b = entitiesBounds([...scene.layers.project, ...scene.layers.cut]);
  if (!b) return null;
  const lv = levels().filter((l) => l.elevation >= (def.section.bottom ?? -1e9) - 0.01 && l.elevation <= (def.section.top ?? 1e9) + 0.01);
  // Level datums are the Levels annotation category. (These hooks are
  // not the live section/elevation path today; gating them here means
  // datums cannot come back ungated when they are wired.)
  if (vgCategoryVisible(def, "Levels")) {
    scene.layers.annotation.push(...datumEntities(lv, b.minX - 0.5, b.maxX + 0.5));
  }
  finishScene(scene, scene.layers.annotation);
  return scene;
}

async function elevationScene(def: Any): Promise<Any | null> {
  if (!def.elevation) return null;
  const solids = elementSolids(elements());
  if (!solids.length) return null;
  const frame = elevationFrame(def.elevation.direction);
  const scene: Any = { bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 10 }, layers: { cut: [], project: [], overhead: [], below: [], grid: [], annotation: [], symbols: [] }, generatedAt: Date.now() };
  scene.layers.project.push(...projectSolids(solids, frame, { farClip: def.elevation.farClip ?? 100 }));
  const b = entitiesBounds(scene.layers.project);
  if (!b) return null;
  if (vgCategoryVisible(def, "Levels")) {
    scene.layers.annotation.push(...datumEntities(levels().filter((l) => l.elevation >= b.minZ - 0.5 && l.elevation <= b.maxZ + 0.5), b.minX - 0.5, b.maxX + 0.5));
  }
  finishScene(scene, scene.layers.annotation);
  return scene;
}

/** Force every saved view to regenerate (sheets cache scenes by view update time). */
export async function refreshViews(): Promise<void> {
  for (const v of listViews()) updateView(v.id, { updatedAt: Date.now() });
  // Sheets cache rendered scenes for 15 s (features/sheets-2d-panel.ts),
  // so bumping the views alone would leave a toggle invisible on a sheet
  // until the cache expired. Invalidate the sheet caches too — the panel's
  // invalidateCache also re-renders the visible sheet, because the panel
  // otherwise only re-renders on sheet changes and a toggle changes no
  // sheet. The panel may not be open (or the call may come from a test),
  // so this is optional-chained.
  (ctx.features as Any)?.sheets2dPanel?.invalidateCache?.();
  // The 2D Plan Workspace renders from its own merged PlanView
  // (features/plan-view-panel.ts) and only regenerates on model changes —
  // a toggle changes no model, so without this the workspace would stay
  // stale until the next edit. The panel's regenerate handle no-ops while
  // the workspace is closed (and re-renders its properties panel, so the
  // shared Wall Poché checkbox tracks the palette toggle). Optional-
  // chained like the sheets panel: the call may come from a test.
  void (ctx.features as Any)?.planViewPanel?.regenerate?.();
}

let installed = false;
export function setupM3(): { ok: boolean; detail: string } {
  if (installed) return { ok: true, detail: "already installed" };
  installed = true;
  const w = window as Any;
  w.__obsViewExt = {
    planFilter(planView: Any, def: Any) {
      const extras = computePlanExtras(def);
      def.__m3 = extras;
      // Poche is the exception: the base generator already draws
      // material-aware poche fills into planView.fills, so the toggle
      // gates the BASE fills here instead of M3 emitting its own
      // flat-colour poche on top of them (planExtras emits no poche —
      // wiring it as-is would double-draw the same spans, and the M3
      // fills would sit underneath the base fills, invisible when on
      // and still present when off). This runs before the early return
      // so the toggle works even when nothing needs suppressing.
      if (!planOptionsFor(def).poche) planView.fills = [];
      if (!extras || !extras.suppressIds.size) return;
      planView.segments = planView.segments.filter((s: Any) => !s.source || !extras.suppressIds.has(s.source));
    },
    plan(def: Any, scene: Any) {
      const x: PlanExtras | null = def.__m3 ?? computePlanExtras(def);
      delete def.__m3;
      if (!x) return;
      scene.layers.cut.unshift(...x.under);
      scene.layers.cut.push(...x.cut);
      scene.layers.overhead.push(...x.overhead);
      scene.layers.symbols.push(...x.symbols);
      const b = entitiesBounds([...scene.layers.cut, ...scene.layers.overhead, ...scene.layers.symbols]);
      if (b) scene.bounds = { minX: Math.min(scene.bounds.minX, b.minX), minZ: Math.min(scene.bounds.minZ, b.minZ), maxX: Math.max(scene.bounds.maxX, b.maxX), maxZ: Math.max(scene.bounds.maxZ, b.maxZ) };
    },
    section: sectionScene,
    elevation: elevationScene,
  };
  w.__obsM3FillPolygon = fillPolygonPdf;
  obsM3 = { getPlanOptions, setPlanOption, refreshViews };
  return { ok: true, detail: "plan content, true sections / elevations, PDF fills" };
}

export function togglePlanOption(k: keyof PlanOptions, label: string): void {
  const cur = getPlanOptions();
  const next = !cur[k];
  setPlanOption(k, next as never);
  void refreshViews();
  notify("info", `${label}: ${next ? "on" : "off"}`, { timeout: 1500 });
}
