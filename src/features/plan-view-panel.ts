// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsPlanSelectedEls: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsPlanSelectedEl: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsAuthoredSelectionBridge: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsSnapDebug: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsPlanTagMode: any;
// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsPlanSyncTimer: any;
/**
 * Full-screen plan view overlay.
 *
 * - Level dropdown (uses user levels or fallback set)
 * - Cut height slider (BIM default 1.2 m)
 * - SVG rendering at world scale
 * - Wheel zoom, middle-mouse (or Shift+left) pan, left click selection/placement
 * - Print / Export SVG / Close
 */
import * as THREE from "three";
import { escapeHtml } from "../core/html-escape";
import { domT } from "../core/dom-translate";
import { t as i18nT } from "../core/i18n";
import { constrainOrtho, pointAtLength, angleDeg, isLengthChar } from "./plan-draw-math";
import { getCropRegion, setCropRegion, setActiveView as setCropActiveView, onCropChanged, getActiveCropView, dragCropHandle, snapCrop, getAnnotationCropRect, setAnnotationCrop } from "./crop-region";
import {
  PLAN_VIEW_SCALE_OPTIONS,
  PLAN_CROP_FALLBACK_VIEW_ID,
  UNDERLAY_OPACITY,
  UNDERLAY_STROKE,
  UNDERLAY_STROKE_WIDTH,
  greyUnderlaySegments,
  normalizePlanScale,
  paperMmToWorldForScale,
  resolveUnderlayLevel,
} from "../modules/views/plan-view-controls";
import { annotationSourceViewId, ensurePlanViewForLevel, getView, listViews, reconcilePlanViews, resolveViewColorScheme, resolveViewOrientation, resolveViewPhase, resolveViewPlanOptions, updateView, vgSourceViewId } from "../modules/views/store";
import {
  levelIndexForPlanView, planWorkspaceRefusal, planWorkspaceTitle,
  resolvePlanWorkspaceBinding, workspaceOverrideAfterLevelChange,
} from "../modules/views/plan-workspace-view";
import { listSchemeOptions } from "../modules/area-plans/types";
import {
  elevationMarkerAt, elevationMarkerEntities, elevationMarkers,
} from "../modules/views/elevation-marker";
import { applyCropToPlanGeometry, resolvePlanCrop, rectToViewDefCrop, viewDefCropToRect } from "../modules/drawings/plan-crop";
import { dropSegmentsInsideFills, fragmentCutFills, projectedBoundaryEdges } from "../modules/drawings/plan-fragment-fill";
import { scopeBoxesForView } from "../modules/scope-box/scope-box";
import { refPlanesStore } from "../modules/ref-planes/ref-planes";
import { MODULE_STATE_CHANGED_EVENT } from "../modules/projects/module-state";
import { ctx } from "../core/context";

// A dimension to a grid resolves against the live grid, which lives in the
// authoring store: hand the geometry module a lookup once, through the same
// dynamic import the rest of this panel uses, so a moved grid takes its
// dimensions with it and a deleted one leaves them orphaned.
// Spot coordinate frame (Batch 5 Wave 2): same survey lookup the
// annotation layer registers, so the canvas label and the sheet
// label state the same frame. No georeference => null => the label
// reads model X/Z/EL labelled "(model)".
void import("../modules/gis/point-coordinate-system")
  .then((m) => setSpotSurveyLookup((x, y, z) => {
    const r = m.inspectPoint(m.setupFromLiveState(), [x, y, z]);
    const survey = r.survey.viaGeoref ?? r.survey.viaBaseSurvey;
    return survey
      ? { easting: survey.easting, northing: survey.northing, elevation: survey.elevation, unit: survey.unit, source: survey.source }
      : null;
  }))
  .catch(() => { /* no GIS setup in this build: spot coordinate reads (model) */ });
void import("./authoring")
  .then((m) => setPlanGridLookup((id) => {
    const g = m.getGrids().find((x) => x.id === id);
    return g ? { start: g.start, end: g.end } : null;
  }))
  .catch(() => { /* no grid store in this build: grid refs resolve to orphaned */ });
import { getElementTriangles, getNoTriangleReason } from "../modules/clash/geometry";
import { extractElementGeometry } from "../modules/native-twin/geometry-extract";
import { probeElementTriangles, triangleSignature } from "../modules/drawings/plan-element-probe";
import { selection } from "./selection";
import {
  applyClickToMany,
  applyClickToSet,
  PreviousSelectionStore,
  resolveClickMode,
} from "./selection-semantics";
import { buildTagAll, elementAnchor, leaderEnd, pointInBox, textBox, type TagMode } from "../modules/views/plan-tags";
import {
  areaAtPoint, chainLineForPoints, chainSegments, insulationBattingPoints,
  roomAtPoint, slopeLabel, slopeOfElement,
  TAG_MODE_DEFS, type AnnotateTagMode, type ChainKind,
} from "../modules/views/annotate-distinctions";
import { dimLineEnds, distToSegment, moveDimLineTo } from "../modules/views/plan-dim-geometry";
import { ORPHAN_DIM_COLOR, ORPHAN_DIM_TEXT, distanceToSegment, planAngularDegrees, planAngularSpan, planChainPoints, planDimLineEnds, planDimOrphaned, planDimPoints, planRadialRadius, resolvePlanRef, resolveSectionMarkerDirection, setPlanGridLookup } from "../modules/views/plan-annotation-geometry";
import {
  listDimensionTypes, getDimensionType, updateDimensionType,
  onDimensionTypesChange, formatDimensionAngle, dimensionDisplayText,
  arcLengthMetres, arcIsMajor, circleThroughPoints, chainSegmentPairs,
  chainSegmentsEqual, insertChainReference, removeChainReference,
  ordinateLabel, effectiveDimensionUnit,
  type DimensionType,
} from "../modules/views/dimension-types";
import { openDimensionTypesDialog } from "../modules/views/dimension-types-dialog";
import {
  listTextTypes, getTextType, onTextTypesChange, resolveNoteStyle,
  wrapNoteText, alignAnchor, DEFAULT_TEXT_TYPE_ID,
  type TextAlign, type LeaderArrow,
} from "../modules/views/text-types";
import { openTextTypesDialog } from "../modules/views/text-types-dialog";
import {
  listTagTypes, getTagType, onTagTypesChange, tagTypeForPlacement,
  tagTypeLabel, tagBoxMm, TAG_TYPE_CATEGORIES,
  type TagOrientation,
} from "../modules/views/tag-types";
import { openTagTypesDialog } from "../modules/views/tag-types-dialog";
import { resolvePlanTag } from "../modules/views/plan-annotation-geometry";
import {
  planSpotLabel, planSlopeLabel, setSpotSurveyLookup,
} from "../modules/views/spot-annotations";
import { setPlanAnnotationProvider } from "../modules/views/plan-annotation-source";
import {
  computePlanTempDims,
  formatPlanTempDim,
  parsePlanTempDimInput,
  setPlanTempDimUnits,
  type PlanTempDim,
} from "./plan-temp-dimensions";
import { history as planHistory } from "./history";
import { createRafCoalescer } from "../core/raf-coalescer";
import { pauseRenderLoop } from "../core/renderer-lifecycle";
import { buildAutoDimensions, buildRangeDimension } from "../modules/views/auto-dim-chains";
import { resolveElementRef } from "../modules/views/element-snap-points";
import { getNorthState, onNorthChanged, planRotationDeg, setNorthState, formatNorthAngle } from "../modules/north/north";
import { listAllRevisions, listCloudsVisibleInView, onRevisionStoreChange, revisionShortLabel } from "../modules/revisions/model";
import { cloudPolygonToPolyline, revisionDeltaTag } from "../modules/revisions/cloud-renderer";
import { edgeMidpoint, insertVertex, removeVertex, moveVertex, isValidBoundary } from "../modules/views/boundary-edit";
import { toolState, type ActiveTool } from "../modules/views/tools";
import { getDetailCallouts, detailCalloutLabel, getTags as getCanonicalTags, rekeyCanonicalAnnotationViewId } from "../modules/views/annotations";
import {
  getDetailItems, detailItemEntities, detailItemCategory, moveDetailItem,
  updateDetailItem, removeDetailItem, setDetailItems,
  resolveViewReferenceLabel, repeatingDetailCount,
  type DetailItem,
} from "../modules/views/detail-items";
import { listComponents } from "../modules/detail-components/types";
import {
  hiddenAnnotationIdSet, hiddenMarkerKeys, elevationMarkerKey,
  calloutMarkerKey, hideAnnotationInView, hideMarkerInView,
  hiddenCount, unhideAllInView,
} from "../modules/views/annotation-visibility";
import { sectionMarkerKey } from "../modules/views/plan-annotation-geometry";
import { listSheets, rekeySheetViewportViewId } from "../modules/sheets/sheets";
import { verbForTool, PLAN_MODIFY_VERBS } from "../modules/plan/plan-modify";
import { findPlanSnap as findPlanFeatureSnap, snapSvgMarkup, type PlanSnapHit } from "../modules/views/plan-snap";
import { resolveDoubleClickAction } from "../modules/double-click/double-click-dispatch";
import {
  createPlanSnapOverride,
  isOverrideFirstKey,
  resolveOverrideKeys,
  planSnapOverrideLabel,
  PLAN_SNAP_OVERRIDE_ENTRIES,
  type PlanSnapOverrideKind,
} from "../modules/views/plan-snap-override";
import {
  generatePlanView,
  listAvailableLevels,
} from "../modules/drawings/plan-generator";
import { mergePlanExtras } from "../modules/drawings/plan-extras-view";
import { computePlanExtrasForPlan, getPlanOptions, setPlanOption, refreshViews, PLAN_OPTIONS_STORAGE_KEY } from "../modules/bim-gaps/m3-register";
import {
  computePlanDockLayout,
  parsePlanDockMode,
  planDockSideLabel,
  planDockToggleLabel,
  togglePlanDockMode,
  togglePlanDockSide,
  PLAN_DOCK_DEFAULT_WIDTH_PX,
  PLAN_DOCK_MODE_KEY,
  type PlanDockMode,
} from "../modules/views/plan-dock";
import { PlanLiveSync } from "../modules/views/plan-live-sync";
import type { PlanCrop, PlanView } from "../modules/drawings/plan-types";
import { POCHE_PATTERN_LINE } from "../modules/drawings/plan-poche";
import { getPattern as getTilePattern } from "../modules/views/hatch-patterns";
import { getSchema, type PropertyField } from "./property-schema";
import {
  addRegion, getRegions, removeRegion, updateRegion, moveRegion, hitTestRegion,
  planRegionCutPlaneAt, planRegionHighestCut,
  serializeRegions, loadRegions, regionsToEntities, setLegacyRegionViewResolver,
  type Region2D,
} from "../modules/filled-regions/types";
import { getPattern } from "../modules/detail-patterns/hatch-patterns";
import { isViewOnly } from "../modules/collaboration/share-session";
import { viewTemplatesStore } from "../modules/view-templates/view-templates-store";
import { annotationCategoryGraphics, annotationCategoryVisible, lineWeightToPt, resolveElementVisibility, resolveFragmentVisibility, VG_TRANSPARENT_OPACITY } from "../modules/view-templates/vg-apply";
import { patternDash } from "../modules/object-styles/types";
import { objectStylesStore } from "../modules/object-styles/store";
import { generateFillPatternGeometry } from "../modules/fill-patterns/types";
import { fillPatternsStore } from "../modules/fill-patterns/store";
import { clipLinesToPolygon } from "../modules/filled-regions/polygon";
import { setActiveViewIdForDialogs } from "../modules/view-templates/active-view";
import {
  keynoteAnchorFromElements, keynoteTagGeometry, keynoteTagsFromAssignments,
  KEYNOTE_TAG_INK,
} from "../modules/keynotes/render";
import { getKeynoteTagMode, setKeynoteTagMode } from "../modules/keynotes/types";
import { getToolKeynote } from "../modules/keynotes/tool-state";
import { phasesStore } from "../modules/phases/phases";
import { designOptionsStore } from "../modules/design-options/design-options";
import { GRID_BUBBLE_RADIUS_MM, isGridBubbleHidden, setGridBubbleHidden } from "../modules/grid-bubbles/types";

/** Matchline stroke: the drawing-convention heavy dash, dark red-brown. */
const MATCHLINE_COLOR = "#7c2d12";
const SCOPE_BOX_COLOR = "#2563eb";
const REFERENCE_PLANE_COLOR = "#0d9488";
import type { VisibilityGraphicsState } from "../modules/view-templates/types";

/* -------------------------------------------------------------------------
   State
   ------------------------------------------------------------------------- */
let currentPlan: PlanView | null = null;
/** Keynote tag style lives in the keynotes store (getKeynoteTagMode), so
 *  the sheet draws the same tag this canvas draws. */
let currentZoom = 1;
/**
 * The view's paper scale as a multiplier on the drawing: 1:100 is 1, 1:50 is 2,
 * 1:200 is 0.5. A plan drawn at 1:20 is five times the size of the same plan at
 * 1:100, which is what the View Scale control means.
 */
function paperZoom(): number {
  const s = Number(planViewScale);
  return Number.isFinite(s) && s > 0 ? s / 100 : 1;
}
/**
 * What the viewBox is divided by and what the status bar reports: the wheel zoom
 * times the paper scale. At 1:100 this is the wheel zoom alone, so the default
 * scale behaves exactly as before; at 1:20 a fit-sized wheel zoom draws five
 * times larger. Every world-per-pixel conversion goes through this, so hit
 * tolerances, annotation sizes and the crop frame stay consistent with it.
 */
function effectiveZoom(): number {
  return currentZoom / paperZoom();
}
let panX = 0, panY = 0;
let generating = false;
let cancelHandle: { cancelled: boolean } | null = null;

/* -------------------------------------------------------------------------
   DOM
   ------------------------------------------------------------------------- */
const overlay = document.createElement("div");
overlay.className = "obs-plan-overlay";
/** Under the ribbon so Architecture / Annotate / Dimension tabs stay usable (BIM-style). */
overlay.style.cssText =
  "position:fixed;left:0;right:0;bottom:0;top:88px;z-index:200;display:none;flex-direction:column;" +
  "background:#1a1d27;color:var(--text-primary,#e8eaf0);" +
  "font:13px system-ui,sans-serif;user-select:none;border-top:1px solid #2a2e3a";
overlay.addEventListener("mousedown", (e) => e.stopPropagation());

/* -- Header -- */
const header = document.createElement("div");
header.style.cssText =
  "display:flex;align-items:center;gap:10px;padding:8px 12px;" +
  "background:var(--bg-surface,#12141b);border-bottom:1px solid var(--border-default,#2a2e3a);" +
  "height:44px;flex:none";

/* -- Main canvas -- */
const canvasWrap = document.createElement("div");
canvasWrap.style.cssText =
  "flex:1;position:relative;overflow:hidden;background:#f7f7f5;" +
  "cursor:grab";

const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
svg.style.cssText = "width:100%;height:100%;display:block";
svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
canvasWrap.appendChild(svg);

/* -- Footer -- */
const footer = document.createElement("div");
footer.style.cssText =
  "display:flex;align-items:center;gap:12px;padding:6px 12px;" +
  "background:var(--bg-surface,#12141b);border-top:1px solid var(--border-default,#2a2e3a);" +
  "height:30px;flex:none;font:11px system-ui";

/* -- Loading overlay -- */
const loading = document.createElement("div");
loading.style.cssText =
  "position:absolute;inset:0;display:none;align-items:center;justify-content:center;" +
  "flex-direction:column;gap:12px;background:rgba(11,13,18,0.85);color:#e8eaf0;z-index:10";
const loadingText = document.createElement("div");
loadingText.style.cssText = "font:14px system-ui";
loadingText.textContent = "Generating plan…";
const loadingBar = document.createElement("div");
loadingBar.style.cssText =
  "width:300px;height:6px;background:#1e2029;border-radius:3px;overflow:hidden";
const loadingBarInner = document.createElement("div");
loadingBarInner.style.cssText = "height:100%;width:0%;background:#38bdf8;transition:width .15s";
loadingBar.appendChild(loadingBarInner);
const cancelBtn = document.createElement("button");
cancelBtn.textContent = "Cancel";
cancelBtn.style.cssText =
  "padding:6px 14px;background:var(--danger-dim,#ef444422);color:#fca5a5;" +
  "border:1px solid #ef4444;border-radius:5px;cursor:pointer;font:12px system-ui";
cancelBtn.onclick = () => { if (cancelHandle) cancelHandle.cancelled = true; };
loading.append(loadingText, loadingBar, cancelBtn);
canvasWrap.appendChild(loading);

canvasWrap.appendChild(loading);

/* -- BIM-style Properties panel (left of plan) -- */
const planBody = document.createElement("div");
planBody.style.cssText = "flex:1;display:flex;min-height:0;overflow:hidden";

const planProps = document.createElement("div");
planProps.style.cssText =
  "width:280px;flex:none;display:flex;flex-direction:column;" +
  "background:#f3f4f6;color:#111827;border-inline-end:1px solid #d1d5db;" +
  "font:12px system-ui,sans-serif";
const planPropsHeader = document.createElement("div");
planPropsHeader.style.cssText =
  "padding:10px 12px;font-weight:700;border-bottom:1px solid #d1d5db;" +
  "background:#e5e7eb;display:flex;align-items:center;gap:8px";
planPropsHeader.innerHTML = `<span style="flex:1">Properties</span>`;
const planPropsBody = document.createElement("div");
planPropsBody.style.cssText = "flex:1;overflow-y:auto;padding:0";
const planPropsFooter = document.createElement("div");
planPropsFooter.style.cssText =
  "padding:8px;border-top:1px solid #d1d5db;background:#e5e7eb;display:flex;justify-content:flex-end";
const applyBtn = document.createElement("button");
applyBtn.textContent = "Apply";
applyBtn.style.cssText =
  "padding:5px 14px;background:#2563eb;color:#fff;border:none;border-radius:4px;cursor:pointer;font:12px system-ui";
planPropsFooter.appendChild(applyBtn);
planProps.append(planPropsHeader, planPropsBody, planPropsFooter);

/** Active Floor Plan selection. Ctrl+LeftClick adds without clearing prior items; Shift+LeftClick removes. */
let planSelectedId: string | null = null;
const planSelectedIds = new Set<string>();
/** Selection before the last plan change (Revit "Select Previous", Ctrl+Left). */
const planPreviousSelection = new PreviousSelectionStore<string>();
/** True while Select Previous is applying, so the restore is not re-noted. */
let restoringPlanPrevious = false;

/** The authored elements rendered in the current plan (Visible-in-View set for Select All Instances). */
function planVisibleAuthoredIds(): Set<string> {
  const out = new Set<string>();
  if (!currentPlan) return out;
  for (const s of currentPlan.segments ?? []) if (s.source) out.add(s.source);
  for (const a of currentPlan.arcs ?? []) if (a.source) out.add(a.source);
  for (const f of currentPlan.fills ?? []) if (f.source) out.add(f.source);
  return out;
}
/** Snapshot of the authored elements used for snapping and tagging (refreshed on regenerate and on a timer). */
let authoredCache: any[] = [];
let authoredRefreshTimer: ReturnType<typeof setInterval> | null = null;

type DimensionUnit = "mm" | "cm" | "m" | "ft" | "in" | "ft-in";
type DimensionTick = "diagonal" | "dot" | "arrow";
/** Canvas adapter over a dimension type (Batch 5 Wave 1). The three
 *  global presets are seed types in the project registry now; a placed
 *  dimension names its type (typeId) and renders in that type, so
 *  changing the active type affects new dimensions only and editing a
 *  type restyles only its dimensions. */
interface DimensionStyle {
  id: string;
  name: string;
  unit: DimensionUnit;
  precision: number;
  textSize: number;
  color: string;
  tick: DimensionTick;
  offsetMm: number;
  lineWeightPt: number;
}

const DIM_STYLE_KEY = "obs.bim.dimension-styles.v1";
function loadDimensionStyleId(): string {
  try { return localStorage.getItem(DIM_STYLE_KEY) ?? "bim-aligned"; } catch { return "bim-aligned"; }
}
let activeDimensionStyleId = loadDimensionStyleId();
const projectDimUnit = (): DimensionUnit =>
  ["ft", "in", "ft-in"].includes(units.getConfig().length) ? "ft-in" : "mm";
function styleFromType(type: DimensionType): DimensionStyle {
  return {
    id: type.id,
    name: type.name,
    unit: effectiveDimensionUnit(type, projectDimUnit()),
    precision: type.precision,
    textSize: type.textSizePt,
    color: type.color,
    tick: type.tick,
    offsetMm: type.offsetMm,
    lineWeightPt: type.lineWeightPt,
  };
}
/** The active type (new dimensions), or a named type when given. */
const getDimensionStyle = (typeId?: string): DimensionStyle =>
  styleFromType(getDimensionType(typeId ?? activeDimensionStyleId));
/** The type a placed dimension names; pre-type records follow the
 *  active type until load migration stamps them. */
const styleForDim = (d: { typeId?: string }): DimensionStyle =>
  getDimensionStyle(d.typeId ?? activeDimensionStyleId);

/**
 * Batch 1 — scale, view range and detail level are properties of the
 * VIEW, not of this panel. The globals below are only the live mirror
 * the renderer reads: syncPerViewFromViewDef() adopts the current
 * level's ViewDef values on a level switch (the crop-sync pattern), and
 * every control writes back to that ViewDef (scale/detail immediately,
 * view range debounced). Two levels can therefore hold different
 * scales, ranges and detail levels, and the sheet — which reads the
 * ViewDef — draws what the workspace showed.
 *
 * Legacy scale migration, exactly: the old global scale lived in
 * localStorage `obs.bim.plan-scale.v1`. It is read once here and held
 * for the FIRST per-view adoption after this change. If that first
 * view's stored scale is still the default 1:100 and the legacy value
 * is a listed scale other than 100, the legacy value seeds that one
 * view (written to its ViewDef). Either way the legacy key is then
 * removed and never seeds another view: from the first adoption on,
 * ViewDef.scale wins everywhere.
 */
const PLAN_SCALE_KEY = "obs.bim.plan-scale.v1";
let legacyPlanScale: number | null = (() => {
  try {
    const raw = localStorage.getItem(PLAN_SCALE_KEY);
    if (raw === null) return null;
    // G9: only a listed scale is accepted as a migration seed.
    const n = normalizePlanScale(Number(raw), 0);
    return n > 0 ? n : null;
  } catch { return null; }
})();
let planViewScale = 100;
let planDetailLevel: "Coarse" | "Medium" | "Fine" = "Medium";
let planDisplayModel = true;
/** Wall poché (Revit cut-fill) on floor plans — single source of truth is
 * PlanOptions.poche (modules/bim-gaps/m3-register.ts), shared with the
 * palette toggle, so the workspace checkbox and the toggle can never
 * disagree. One-time migration of the workspace's old local key
 * (obs.bim.plan-poche.v1): if the M3 options never stored an explicit
 * poche value, the legacy value wins; the legacy key is removed either
 * way, so from here on there is exactly one poche switch. */
try {
  const legacyPoche = localStorage.getItem("obs.bim.plan-poche.v1");
  if (legacyPoche !== null) {
    let hasExplicitPoche = false;
    try { hasExplicitPoche = Object.prototype.hasOwnProperty.call(JSON.parse(localStorage.getItem(PLAN_OPTIONS_STORAGE_KEY) || "{}"), "poche"); } catch { /* */ }
    if (!hasExplicitPoche) setPlanOption("poche", legacyPoche !== "0");
    localStorage.removeItem("obs.bim.plan-poche.v1");
  }
} catch { /* poche defaults on */ }
let planCropView = false;
/**
 * Batch 2b — the workspace can be bound to one specific plan / RCP
 * view (a duplicate or dependent opened from the Project Browser)
 * instead of the level's canonical plan. While bound:
 *  - annoViewId() returns that view: crop, scale, view range, plan
 *    options, phase, orientation, VG, hidden lists and grid bubbles
 *    resolve from it and write back to it;
 *  - annoSourceViewId() returns its annotation source (the primary
 *    for a dependent, itself otherwise): annotation records draw
 *    from, and edits write into, that record set — the same records
 *    the sheet projects for this view.
 * Picking a Level by hand clears the binding (canonical plan for
 * that level); the header names the open view while bound.
 */
let workspaceOverrideViewId: string | null = null;

/** The bound override view, or null (clearing a stale/invalid one). */
function workspaceOverrideView() {
  if (!workspaceOverrideViewId) return null;
  try {
    const view = getView(workspaceOverrideViewId);
    if (view && !planWorkspaceRefusal(view)) return view;
  } catch { /* store unavailable */ }
  workspaceOverrideViewId = null;
  return null;
}

/**
 * R14 — the live crop region is keyed by the bound view's id: the
 * override view when one is open (its own crop), else the current
 * level's canonical plan ViewDef id (`plan-level-0`, …), NOT the old
 * hard-coded "plan-view-1", which matched no seeded view. The
 * "plan-view-1" fallback survives only as PLAN_CROP_FALLBACK_VIEW_ID
 * for when no level is selected.
 */
function currentPlanCropViewId(): string {
  const override = workspaceOverrideView();
  if (override) return override.id;
  try {
    const levels = listAvailableLevels();
    const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
    if (selected?.id) return `plan-${selected.id}`;
  } catch { /* fall through to the fallback */ }
  return PLAN_CROP_FALLBACK_VIEW_ID;
}
/**
 * Annotations belong to the plan they were drawn on.
 *
 * These records used to be project-global: a dimension drawn on Level 0 also
 * drew on Level 1, and there was no way to say which view's sheet it belonged
 * to. New records carry the view id. Records saved before this carry none and
 * keep drawing in every plan, so opening an older project does not make its
 * dimensions disappear. The default comparison is the annotation
 * SOURCE id: on a dependent view the primary's records are the ones
 * on screen.
 */
function annoInView(rec: { viewId?: string }, view: string = annoSourceViewId()): boolean {
  return !rec.viewId || rec.viewId === view;
}
/**
 * The view this workspace is bound to: the override view when one is
 * open (Batch 2b), else the canonical plan view of the level on
 * screen — the one a sheet names, created on demand for the level
 * being opened. View properties (scale, range, VG, …) resolve from
 * and write to this id. Annotation records use annoSourceViewId().
 */
function annoViewId(): string {
  const override = workspaceOverrideView();
  if (override) return override.id;
  try {
    const levels = listAvailableLevels();
    const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
    if (selected?.id) return ensurePlanViewForLevel(selected).id;
  } catch { /* fall through to the crop id */ }
  return currentPlanCropViewId();
}
/**
 * The view whose annotation this workspace draws and edits: the
 * bound view itself, or — for a dependent — its primary, so
 * detailing placed here appears on the primary, the dependent and
 * their sheets alike, with no copy step.
 */
function annoSourceViewId(): string {
  const viewId = annoViewId();
  try { return annotationSourceViewId(viewId); } catch { return viewId; }
}
/**
 * Drop the specific-view binding (manual Level change): the workspace
 * returns to the picked level's canonical plan. Returns whether a
 * binding was actually cleared, so callers can say so.
 */
function clearWorkspaceOverride(): boolean {
  if (!workspaceOverrideViewId) return false;
  workspaceOverrideViewId = workspaceOverrideAfterLevelChange(workspaceOverrideViewId);
  // Re-adopt crop/scale/range from the canonical view even when its
  // id happens to equal the view just unbound.
  lastCropSyncViewId = null;
  lastPerViewSyncViewId = null;
  try { updateWorkspaceTitle(); } catch { /* header not built yet */ }
  return true;
}

/** The current binding, resolved against the live store (header/UI). */
function workspaceBinding() {
  let views: ReturnType<typeof listViews> = [];
  try { views = listViews(); } catch { /* store unavailable */ }
  // Fallback only: annoViewId() already returns the canonical plan
  // when the override is missing/stale, which is exactly the view the
  // resolver should land on in that case.
  return resolvePlanWorkspaceBinding({
    overrideViewId: workspaceOverrideViewId,
    canonicalViewId: annoViewId(),
    views,
  });
}
/** Scope boxes cropping this workspace: the bound view's plus, for a
 *  dependent, its primary's — application is inherited, matching the
 *  scene generator's crop. */
function scopeBoxesForWorkspace() {
  const bound = annoViewId();
  const source = annoSourceViewId();
  return [...new Map(
    [...scopeBoxesForView(bound), ...(source !== bound ? scopeBoxesForView(source) : [])]
      .map((b) => [b.id, b]),
  ).values()];
}

/**
 * This plan view's effective VG (template + local overrides, with the
 * ViewDef's templateId as fallback for an unbound view) — the same
 * resolution the sheet and Views panel use, so a category (model or
 * annotation) hidden there is hidden here (Batch 4 Wave 1). A
 * dependent inherits its primary's binding (vgSourceViewId) until a
 * VG write on the dependent gives it its own.
 */
function planVgFor(viewId: string): VisibilityGraphicsState {
  let vgId = viewId;
  let templateId: string | null = null;
  try {
    vgId = vgSourceViewId(viewId);
    templateId = getView(vgId)?.templateId ?? null;
  } catch { /* store unavailable */ }
  return viewTemplatesStore.getEffectiveVg(vgId, templateId);
}

/**
 * A V/G line weight (the BIM 1-16 pen ladder) as a canvas stroke width.
 *
 * The canvas ladder is not the paper pen ladder: the cut edge already draws at
 * STYLE.cut.width, and a 2.5 pt section pen at that same scale would swamp the
 * drawing. So a weight is read as a multiple of the cut width — weight 3 (the
 * ladder's default) is the cut width, heavier pens climb from there — clamped
 * to 0.5-2.5x so an override stays a line, not a bar.
 */
function vgWeightWidth(weight: number | null | undefined): number | null {
  // Screen ratio derived from the same line-weight-by-scale table the
  // scene path prints from (Batch 4 Wave 2), at this view's scale:
  // weight 3 is the cut width, heavier pens climb from there, clamped
  // to 0.5-2.5x so an override stays a line, not a bar. The canvas
  // itself is screen-space, so the ratio — not the paper width — is
  // what transfers; editing the table still moves the canvas.
  const pt = lineWeightToPt(weight, planViewScale);
  if (pt === null) return null;
  const base = lineWeightToPt(3, planViewScale) ?? 0.18;
  const ratio = Math.min(2.5, Math.max(0.5, pt / base));
  return STYLE.cut.width * ratio;
}

/**
 * This view's Visibility/Graphics as the plan generator wants it, so the live
 * canvas paints what the sheet and the Views panel paint (Batch 4 Wave 1):
 * model-category visibility gating (including showModel, phase/design-option
 * and filter hides), cut-vs-projection, halftone, category line/surface
 * colour and weight, transparency, and a filter's emphasize override — the
 * same resolveElementVisibility answer generators/plan.ts uses.
 */
function planVgVisibility(viewId: string) {
  const vg = planVgFor(viewId);
  const cache = new Map<string, ReturnType<typeof resolveElementVisibility>>();
  const resolve = (el: any, subcategory?: string | null) => {
    const key = subcategory ? `${el.id}|${subcategory}` : el.id;
    let r = cache.get(key);
    if (!r) {
      const viewPhase = resolveViewPhase(viewId);
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a, viewPhase),
        phaseGraphics: (a) => phasesStore.phaseGraphicsFor(a, viewPhase),
        discipline: getView(viewId)?.discipline,
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      }, subcategory);
      cache.set(key, r);
    }
    return r;
  };
  return {
    isVisible: (el: any) => resolve(el).visible,
    halftone: (el: any) => resolve(el).halftone,
    cut: (el: any) => resolve(el).cut !== "projection",
    // Same cascade stamp generators/plan.ts passes (Wave 2): object
    // style < VG < subcategory < filter, cut and projection fields.
    style: (el: any, subcategory?: string | null) => {
      const r = resolve(el, subcategory);
      return {
        lineColor: r.lineColor ?? null, surfaceColor: r.surfaceColor ?? null,
        lineWeight: r.lineWeight ?? null, linePattern: r.linePattern ?? null,
        cutLineColor: r.cutLineColor ?? null, cutLineWeight: r.cutLineWeight ?? null,
        cutLinePattern: r.cutLinePattern ?? null,
        surfacePattern: r.surfacePattern ?? null,
        cutPattern: r.cutPattern ?? null,
        objectSurfacePattern: r.objectSurfacePattern ?? null,
        objectCutPattern: r.objectCutPattern ?? null,
        transparent: !!r.transparent, halftone: r.halftone,
        ...(r.opacity !== undefined ? { opacity: r.opacity } : {}),
      };
    },
    partVisible: (el: any, subcategory: string | null) => resolve(el, subcategory).visible,
    // Linked fragments (Wave 4): same category VG + per-link
    // override the sheet path resolves.
    fragment: ({ modelId, itemId, category }: any) =>
      resolveFragmentVisibility(vg, modelId, itemId, category),
  };
}
/** View id the live crop was last synced from the store for (level switches only). */
let lastCropSyncViewId: string | null = null;
/**
 * Adopt the stored crop for the current level into the live region, once
 * per level switch. A stored crop means Crop View was on for that level;
 * the live region takes its bounds (custom) and becomes the active view
 * so the View tab crop buttons act on it. A null stored crop leaves the
 * live region alone (default auto-fit on first use). The Annotation Crop
 * toggle is restored from the stored annotationCrop the same way.
 */
function syncCropFromViewDef(): void {
  const viewId = currentPlanCropViewId();
  if (viewId === lastCropSyncViewId) return;
  lastCropSyncViewId = viewId;
  let def: ReturnType<typeof getView> = null;
  try { def = getView(viewId); } catch { /* store unavailable — live region only */ }
  if (!def) return;
  const stored = viewDefCropToRect(def.crop);
  if (stored) {
    setCropRegion(viewId, {
      minX: stored.minX, minY: stored.minZ, maxX: stored.maxX, maxY: stored.maxZ,
      enabled: true, custom: true,
    });
    setCropActiveView(viewId);
  }
  const storedAnno = viewDefCropToRect(def.annotationCrop ?? null);
  planAnnotationCrop = !!storedAnno;
  if (storedAnno) {
    setAnnotationCrop(viewId, {
      minX: storedAnno.minX, minY: storedAnno.minZ, maxX: storedAnno.maxX, maxY: storedAnno.maxZ,
    });
  }
}
/**
 * Persist a live crop change back to the store, debounced so a handle drag
 * (one setCropRegion per pointer move) does not write localStorage on every
 * pixel. The stored crop is the live region's rect while Crop View is on,
 * null while it is off — stored and live stay the same crop.
 */
let cropPersistTimer: ReturnType<typeof setTimeout> | null = null;
function persistCropToViewDef(viewId: string): void {
  if (cropPersistTimer) clearTimeout(cropPersistTimer);
  cropPersistTimer = setTimeout(() => {
    cropPersistTimer = null;
    try {
      const def = getView(viewId);
      if (!def) return;
      const r = getCropRegion(viewId);
      updateView(viewId, { crop: r.enabled ? rectToViewDefCrop({ minX: r.minX, minZ: r.minY, maxX: r.maxX, maxZ: r.maxY }) : null });
    } catch { /* store unavailable — live region only */ }
  }, 300);
}
try {
  onCropChanged((viewId) => { try { persistCropToViewDef(viewId); } catch { /* */ } });
} catch { /* crop module unavailable in this context */ }

/** Drop the sheets panel's cached scenes (15 s scene cache + annotation
 *  scale cache) after a per-view change, so an open sheet redraws with
 *  the new scale/range/detail instead of serving the old drawing. Same
 *  invalidation path the Views panel uses for annotation commits. */
function invalidateSheetSceneCache(): void {
  try {
    const sheets = ctx.features.sheets2dPanel as { invalidateCache?: () => void } | undefined;
    sheets?.invalidateCache?.();
  } catch { /* sheets panel not booted */ }
}

/** View id the live scale/range/detail were last adopted from. */
let lastPerViewSyncViewId: string | null = null;
/**
 * Adopt the current level's ViewDef scale, view range and VG detail
 * level into the live globals, once per level switch — the crop-sync
 * pattern (syncCropFromViewDef). External edits to the same view (Views
 * panel scale, VG dialog) are picked up on the next level switch or
 * reopen, exactly like the crop.
 */
function syncPerViewFromViewDef(): void {
  const viewId = annoViewId();
  if (viewId === lastPerViewSyncViewId) return;
  lastPerViewSyncViewId = viewId;
  let def: ReturnType<typeof getView> = null;
  try { def = getView(viewId); } catch { /* store unavailable — live globals only */ }
  if (!def) return;

  // Scale + one-time legacy migration (see the PLAN_SCALE_KEY comment).
  if (legacyPlanScale !== null) {
    const seed = legacyPlanScale;
    legacyPlanScale = null;
    try { localStorage.removeItem(PLAN_SCALE_KEY); } catch { /* */ }
    if (def.scale === 100 && seed !== 100) {
      planViewScale = seed;
      try { updateView(viewId, { scale: seed }); } catch { /* */ }
    } else {
      planViewScale = Number.isFinite(def.scale) && def.scale > 0 ? def.scale : 100;
    }
  } else {
    planViewScale = Number.isFinite(def.scale) && def.scale > 0 ? def.scale : 100;
  }
  try { scaleSelect.value = String(planViewScale); } catch { /* header not built yet */ }

  // View range: cut/top/bottom/depth are the view's PlanConfig. A
  // debounced write still pending for this view (edited, switched away
  // and back inside 300 ms) is newer than the stored config, so it wins.
  const range = pendingRangeValues.get(viewId) ?? def.plan;
  if (range) {
    if (Number.isFinite(range.cutHeight)) cutHeight = range.cutHeight;
    if (Number.isFinite(range.topHeight)) planViewRangeTop = range.topHeight;
    if (Number.isFinite(range.bottomDepth)) planViewRangeBottom = range.bottomDepth;
    if (Number.isFinite(range.viewDepth)) planViewRangeDepth = range.viewDepth;
    try {
      cutSlider.value = String(cutHeight);
      cutLabel.textContent = `Cut: ${fmtLength(cutHeight)}`;
    } catch { /* header not built yet */ }
  }

  // Detail level: the view's effective VG (template + local overrides).
  try {
    const level = planVgFor(viewId).detailLevel;
    planDetailLevel = level === "coarse" ? "Coarse" : level === "fine" ? "Fine" : "Medium";
  } catch { /* VG store unavailable — keep the live value */ }

  // The properties panel may have rendered with the previous level's
  // values (level onchange renders before regenerate adopts): refresh
  // it when it is showing view properties.
  try {
    if (planPropsHeader.textContent?.includes("View Properties")) renderPlanViewProperties();
  } catch { /* panel not built yet */ }
}

/** Write a scale change to the current view (ViewDef.scale wins; the
 *  legacy global key is never written again). Caller re-renders. */
function setPlanViewScale(scale: number): void {
  planViewScale = normalizePlanScale(scale, 100);
  try { scaleSelect.value = String(planViewScale); } catch { /* */ }
  try { updateView(annoViewId(), { scale: planViewScale }); } catch { /* store unavailable */ }
  invalidateSheetSceneCache();
}

/**
 * Persist a view-range edit back to ViewDef.plan, debounced per view so
 * a slider drag does not write on every step and a level switch inside
 * the debounce window still writes the view that was edited (values are
 * captured at edit time, not read back from the globals).
 */
const pendingRangeWrites = new Map<string, ReturnType<typeof setTimeout>>();
const pendingRangeValues = new Map<string, { cutHeight: number; topHeight: number; bottomDepth: number; viewDepth: number }>();
function persistPlanRangeToViewDef(): void {
  const viewId = annoViewId();
  const range = {
    cutHeight,
    topHeight: planViewRangeTop,
    bottomDepth: planViewRangeBottom,
    viewDepth: planViewRangeDepth,
  };
  pendingRangeValues.set(viewId, range);
  const prev = pendingRangeWrites.get(viewId);
  if (prev) clearTimeout(prev);
  pendingRangeWrites.set(viewId, setTimeout(() => {
    pendingRangeWrites.delete(viewId);
    pendingRangeValues.delete(viewId);
    try {
      const def = getView(viewId);
      if (!def?.plan) return;
      updateView(viewId, { plan: { ...def.plan, ...range } });
      invalidateSheetSceneCache();
    } catch { /* store unavailable — live globals only */ }
  }, 300));
}

/**
 * Write a detail-level change to the view's local VG. Returns false —
 * and changes nothing — when the view's assigned template includes
 * (controls) detail level: the commit strip would discard the local
 * write, so claiming the change would be a false success no renderer
 * shows (Batch 1 Include semantics; locked templates include all).
 */
function setPlanDetailLevel(level: "Coarse" | "Medium" | "Fine"): boolean {
  const viewId = annoViewId();
  try {
    const fallbackTemplateId = getView(viewId)?.templateId ?? null;
    if (viewTemplatesStore.isIncludeGroupControlled(viewId, "detailLevel", fallbackTemplateId)) {
      const name = viewTemplatesStore.getAssignedTemplate(viewId, fallbackTemplateId)?.name;
      footerStatus(`Detail Level is controlled by template «${name ?? "assigned"}» — edit the template to change it`);
      return false;
    }
    const vg = planVgFor(viewId);
    vg.detailLevel = level === "Coarse" ? "coarse" : level === "Fine" ? "fine" : "medium";
    viewTemplatesStore.setViewLocalVg(viewId, vg);
  } catch { /* VG store unavailable — live value only */ }
  planDetailLevel = level;
  // Sheets/Views panels invalidate + re-render on this event; the source
  // marker keeps this panel from regenerating itself (a stroke-weight
  // change only needs renderPlan, which the caller does).
  try {
    window.dispatchEvent(new CustomEvent("obs:vg-changed", {
      detail: { viewId, source: "plan-workspace" },
    }));
  } catch { /* */ }
  invalidateSheetSceneCache();
  return true;
}

/**
 * Annotation Crop toggle (R14 — now real). Revit only allows it while Crop
 * View is on, so enabling it with Crop View off is refused and the
 * checkbox reverts. Enabling stores the annotation boundary (the current
 * model crop rect, unless an explicit one was set) on the view; disabling
 * clears it. The boundary clips annotation only — see renderPlan.
 */
function setPlanAnnotationCrop(v: boolean): void {
  const id = currentPlanCropViewId();
  const crop = getCropRegion(id);
  if (v && !crop.enabled) {
    planAnnotationCrop = false;
    try { renderPlanViewProperties(); } catch { /* */ }
    return;
  }
  planAnnotationCrop = v;
  if (v) {
    const rect = getAnnotationCropRect(id) ?? { minX: crop.minX, minY: crop.minY, maxX: crop.maxX, maxY: crop.maxY };
    setAnnotationCrop(id, rect);
    try { updateView(id, { annotationCrop: rectToViewDefCrop({ minX: rect.minX, minZ: rect.minY, maxX: rect.maxX, maxZ: rect.maxY }) }); } catch { /* */ }
  } else {
    setAnnotationCrop(id, null);
    try { updateView(id, { annotationCrop: null }); } catch { /* */ }
  }
  if (currentPlan) renderPlan(currentPlan);
}
/** Typed length while drawing a linear element (BIM authoring convention-style temporary dimension entry). */
let planTypedLength = "";
let planAnnotationCrop = false;
/**
 * G9 — Revit Underlay. "Below" renders the level directly beneath the
 * current one, greyed, underneath the live plan. "None" draws nothing.
 * (The old "Link drawing" entry was removed from this select: it never did
 * anything — the linked drawing has its own header button + visibility
 * toggle — and leaving a dead option in the list is what G9 is closing.)
 * The underlay plan is generated in regenerateNow() and cached here so
 * renderPlan() (sync) can draw it; the cache key covers level + cut params.
 */
let planUnderlay: "None" | "Below" = "None";
let underlayPlan: PlanView | null = null;
let underlayPlanKey = "";
let underlayPlanLevelName = "";
// R10 — Revit out-of-the-box floor-plan view-range defaults (metres,
// relative to the associated level): Top 2.3, Bottom 0, View Depth 0
// (same as Bottom). Cut stays 1.2 (already Revit's default).
let planViewRangeBottom = 0;
let planViewRangeTop = 2.3;
let planViewRangeDepth = 0;

/**
 * A plan property row's text. A number rounds to three decimals before it is
 * printed: a computed length carries float noise (9.550000190734863) and a
 * properties row is not the place to show it. Same rule as the property
 * palette, so both panels read the same number.
 */
function planFieldText(v: unknown): string {
  if (typeof v === "number" && Number.isFinite(v)) return String(Math.round(v * 1000) / 1000);
  return String(v ?? "");
}

function planFieldValue(field: PropertyField, el: any, typeKey: string): string {
  if (el) {
    if (typeof field.compute === "function") {
      try {
        const v = field.compute(el);
        if (v !== undefined && v !== null) return planFieldText(v);
      } catch { /* fall through to stored value */ }
    }
    if (field.target === "root") return planFieldText((el as any)[field.key] ?? "");
    if (field.target === "params") return planFieldText((el.params as any)?.[field.key] ?? "");
    return planFieldText((el.properties as any)?.[field.key] ?? "");
  }
  // Defaults from placement options / tool. "width" is the same plan width
  // the tool places with: the point-tool schemas (door / window / opening /
  // column / footing / equipment) call it Width while the linear ones call it
  // Thickness, and a blank Width field would claim the tool has no size.
  if (field.key === "thickness" || field.key === "width") return planFieldText(planWidth);
  if (field.key === "height") return planFieldText(planHeight);
  if (field.key === "elevation") return planFieldText(planElevOffset);
  return field.default != null ? planFieldText(field.default) : "";
}

function renderPlanViewProperties() {
  planPropsBody.innerHTML = "";
  // Name the bound view (Batch 2b): duplicate/dependent/RCP opened
  // here is not the canonical plan, and the panel must not imply it is.
  const binding = workspaceBinding();
  planPropsHeader.innerHTML = `<span style="flex:1">${escapeHtml(
    binding.view ? `${planWorkspaceTitle(binding.view, binding.primary)} · View Properties` : "Floor Plan · View Properties",
  )}</span>`;

  const section = (title: string) => {
    const h = document.createElement("div");
    h.style.cssText = "padding:7px 12px;background:#dbeafe;color:#1e3a8a;font-weight:700;font-size:11px;border-bottom:1px solid #bfdbfe";
    h.textContent = title;
    planPropsBody.appendChild(h);
  };
  const row = (label: string, control: HTMLElement, unit = "") => {
    const r = document.createElement("div");
    r.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:30px";
    const l = document.createElement("div"); l.textContent = label; l.style.cssText = "padding:6px 10px;color:#374151;background:#f9fafb;display:flex;align-items:center";
    // The unit suffix stays its own node: the label is a dictionary entry and
    // "Cut Plane (m)" as one string is not. Latin units read the same in every
    // language, so only the name is translated.
    if (unit) {
      const u = document.createElement("span");
      u.textContent = unit;
      u.style.cssText = "color:#6b7280;margin-inline-start:4px";
      l.appendChild(u);
    }
    const c = document.createElement("div"); c.style.cssText = "padding:3px 6px;background:#fff;display:flex;align-items:center"; c.appendChild(control);
    r.append(l,c); planPropsBody.appendChild(r);
  };
  const select = (opts: [string,string][], value: string, onChange: (v:string)=>void) => {
    const s = document.createElement("select"); s.style.cssText = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";
    for (const [v,l] of opts) { const o=document.createElement("option"); o.value=v; o.textContent=l; o.selected=v===value; s.appendChild(o); }
    s.onchange=()=>onChange(s.value); return s;
  };
  const num = (value:number, step=0.1, onChange:(v:number)=>void) => {
    const i=document.createElement("input"); i.type="number"; i.step=String(step); i.value=String(value); i.style.cssText="width:100%;box-sizing:border-box;border:1px solid #d1d5db;padding:4px;font:12px system-ui"; i.onchange=()=>onChange(Number(i.value)); return i;
  };
  // View Range values are stored in metres; show and edit them in the project's length unit.
  const lenNum = (valueM:number, step:number, onChange:(m:number)=>void) => {
    const i=num(Math.round(units.lengthToDisplay(valueM)*10000)/10000, step, ()=>{});
    i.title=`${i18nT("Length in")} ${units.lengthUnitSuffix()}`;
    i.onchange=()=>{ const v=Number(i.value); if(Number.isFinite(v)) onChange(units.lengthFromDisplay(v)); };
    return i;
  };
  const check = (value:boolean,onChange:(v:boolean)=>void) => {
    const i=document.createElement("input"); i.type="checkbox"; i.checked=value; i.onchange=()=>onChange(i.checked); return i;
  };

  section("Identity");
  {
    const viewLabel = document.createElement("span");
    viewLabel.style.cssText = "font:12px system-ui;color:#111827;line-height:1.4";
    viewLabel.textContent = binding.view
      ? binding.isOverride
        ? `${binding.view.name}${binding.isDependent && binding.primary ? ` — dependent of ${binding.primary.name}; annotation shared with primary` : ""}`
        : `${binding.view.name} (canonical plan for this level)`
      : "Canonical plan for this level";
    viewLabel.title = binding.isOverride
      ? "This workspace is bound to this view: crop, scale, graphics and grid bubbles are its own. Changing Level returns to the canonical plan."
      : "Open a duplicate or dependent plan from the Project Browser (right-click → Open in Plan Workspace) to edit it here.";
    row("View", viewLabel);
  }
  row("Level", levelSelect.cloneNode(true) as HTMLElement);
  const liveLevel = planPropsBody.lastElementChild?.querySelector("select") as HTMLSelectElement | null;
  if (liveLevel) {
    liveLevel.value = levelSelect.value;
    // R14: the Crop View / Annotation Crop checkboxes are per-level now
    // (live crop id follows the selected level), so refresh the panel too.
    liveLevel.onchange = () => {
      levelSelect.value = liveLevel.value;
      // Manual Level change: back to that level's canonical plan.
      if (clearWorkspaceOverride()) footerStatus("Level changed — Plan Workspace back on the level's canonical plan view");
      void regenerate(); renderPlanViewProperties();
    };
  }
  row("View Scale", select([...PLAN_VIEW_SCALE_OPTIONS] as [string, string][], String(planViewScale), v=>{ setPlanViewScale(Number(v)); if(currentPlan) renderPlan(currentPlan); }));
  row("Detail Level", select([["Coarse","Coarse"],["Medium","Medium"],["Fine","Fine"]], planDetailLevel, v=>{ if(setPlanDetailLevel(v as "Coarse" | "Medium" | "Fine")){ if(currentPlan) renderPlan(currentPlan); } else renderPlanViewProperties(); }));

  section("Graphics");
  // Display Model is a workspace display preference only: it hides the
  // model on this canvas without touching the view, its VG or any sheet
  // (VG Show Model is the per-view switch). Labelled via title so the
  // two are never confused.
  row("Display Model", (()=>{ const c=check(planDisplayModel, v=>{planDisplayModel=v; if(currentPlan) renderPlan(currentPlan);}); c.title="Workspace display preference only — hides the model on this canvas; does not change the view or sheets (use VG Show Model for that)"; return c; })());
  // Batch 1b: plan display options are per-view. Each checkbox
  // writes this view's own override; a view that never set one
  // follows the global switch (palette/ribbon toggles), and the
  // checkbox shows the effective value either way.
  {
    const viewId = annoViewId();
    const effective = resolveViewPlanOptions(viewId, getPlanOptions());
    const setViewOption = (k: "poche" | "roomTags" | "doorTags" | "roomBoundaries", v: boolean) => {
      const own = { ...(getView(viewId)?.planOptions ?? {}), [k]: v };
      updateView(viewId, { planOptions: own });
      void refreshViews();
      renderPlanViewProperties();
    };
    row("Wall Poché", check(effective.poche, v => setViewOption("poche", v)));
    row("Room Tags", check(effective.roomTags, v => setViewOption("roomTags", v)));
    row("Door/Window Tags", check(effective.doorTags, v => setViewOption("doorTags", v)));
    row("Room Boundaries", check(effective.roomBoundaries, v => setViewOption("roomBoundaries", v)));
  }
  // Colour scheme is per-view (Batch 3 Wave 3): this select writes the
  // plan view's own colorScheme — a scheme, explicit None (off for
  // this view, the turn-off the ribbon never had), or Default (no
  // per-view setting; the global Color Fill switch decides).
  {
    const viewId = annoViewId();
    const field = resolveViewColorScheme(viewId);
    const globalOpts = getPlanOptions();
    const globalLabel = globalOpts.colorFill
      ? (listSchemeOptions().find((s) => s.id === globalOpts.colorFillScheme)?.label ?? globalOpts.colorFillScheme)
      : "off";
    const value = field === undefined ? "inherit" : field === null ? "none" : field.schemeId;
    row("Color Scheme", select(
      [["inherit", `Default (${globalLabel})`], ["none", "None"],
        ...listSchemeOptions().map((s): [string, string] => [s.id, s.label])],
      value,
      v => {
        updateView(viewId, {
          colorScheme: v === "inherit" ? undefined : v === "none" ? null : { schemeId: v },
        });
        void refreshViews();
        renderPlanViewProperties();
      },
    ));
  }
  // Batch 1b: phase, orientation and discipline are view
  // properties. Phase "Default" = the global current phase/filter;
  // picking a phase or filter writes this view's own pair.
  {
    const viewId = annoViewId();
    const viewPhase = resolveViewPhase(viewId);
    const phases = phasesStore.list();
    const currentId = viewPhase?.phaseId ?? phasesStore.getCurrent()?.id ?? "";
    const currentFilter = viewPhase?.filter ?? phasesStore.getFilter();
    row("Phase", select(
      [["", "Default (global)"], ...phases.map((ph): [string, string] => [ph.id, ph.name])],
      viewPhase ? viewPhase.phaseId : "",
      v => {
        updateView(viewId, {
          phase: v ? { phaseId: v, filter: currentFilter } : undefined,
        });
        void refreshViews();
        renderPlanViewProperties();
      },
    ));
    row("Phase Filter", select(
      [["show-complete", "Show Complete"], ["show-all", "Show All"],
       ["show-new", "Show New"], ["show-previous", "Show Previous"],
       ["show-previous-and-new", "Show Previous + New"], ["show-demo", "Show Demolished"]],
      currentFilter,
      v => {
        updateView(viewId, {
          phase: { phaseId: currentId, filter: v as never },
        });
        void refreshViews();
        renderPlanViewProperties();
      },
    ));
    const viewOrientation = resolveViewOrientation(viewId);
    row("Orientation", select(
      [["", "Default (project)"], ["project", "Project North"], ["true", "True North"]],
      viewOrientation ?? "",
      v => {
        updateView(viewId, {
          orientation: v === "project" || v === "true" ? v : undefined,
        });
        applyPlanOrientation();
        renderPlanViewProperties();
      },
    ));
    row("Discipline", select(
      [["", "Unassigned"], ["ARC", "Architectural"], ["STR", "Structural"],
       ["MEP", "MEP"], ["COORD", "Coordination"]],
      getView(viewId)?.discipline ?? "",
      v => {
        updateView(viewId, { discipline: v as never });
        void refreshViews();
        renderPlanViewProperties();
      },
    ));
  }
  row("Crop View", check(getCropRegion(currentPlanCropViewId()).enabled, v=>{planCropView=v; const id=currentPlanCropViewId(); setCropRegion(id,{enabled:v}); if(v) setCropActiveView(id); if(currentPlan) renderPlan(currentPlan);}));
  row("Annotation Crop", check(planAnnotationCrop, v=>{ setPlanAnnotationCrop(v); }));
  row("Underlay", select([["None","None"],["Below","Below"]], planUnderlay, v=>{ planUnderlay=v as "None" | "Below"; void refreshUnderlayAndRender(); }));

  section("View Range");
  const sfx = `(${units.lengthUnitSuffix()})`;
  row("Cut Plane", lenNum(cutHeight,0.05,v=>{ if(Number.isFinite(v)){cutHeight=v; cutSlider.value=String(v); cutLabel.textContent=`Cut: ${fmtLength(v)}`; persistPlanRangeToViewDef(); void regenerate(); }}), sfx);
  row("Bottom", lenNum(planViewRangeBottom,0.05,v=>{ planViewRangeBottom=Math.max(-20,v); persistPlanRangeToViewDef(); void regenerate(); }), sfx);
  row("Top", lenNum(planViewRangeTop,0.05,v=>{ planViewRangeTop=Math.max(0.05,v); persistPlanRangeToViewDef(); void regenerate(); }), sfx);
  row("View Depth", lenNum(planViewRangeDepth,0.1,v=>{ planViewRangeDepth=Math.max(0.1,v); persistPlanRangeToViewDef(); void regenerate(); }), sfx);

  section("Annotations");
  row("Dimension Type", dimTypeSelect.cloneNode(true) as HTMLElement);
  const liveDim = planPropsBody.lastElementChild?.querySelector("select") as HTMLSelectElement | null;
  if (liveDim) {
    liveDim.value=activeDimensionStyleId; liveDim.onchange=()=>{setActiveDimensionType(liveDim.value);renderPlanViewProperties();};
  }
  row("Dimension Units", unitSelect.cloneNode(true) as HTMLElement);
  const liveUnit = planPropsBody.lastElementChild?.querySelector("select") as HTMLSelectElement | null;
  if (liveUnit) { liveUnit.value=getDimensionStyle().unit; liveUnit.onchange=()=>{updateDimensionType(activeDimensionStyleId,{unit:liveUnit.value as DimensionUnit});}; }
  {
    const typesBtn = document.createElement("button");
    typesBtn.textContent = "Dimension Types\u2026";
    typesBtn.title = "Create, duplicate, rename and edit dimension types";
    typesBtn.style.cssText = "width:100%;padding:6px 10px;border-radius:6px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui";
    typesBtn.onclick = () => openDimensionTypesDialog({
      selectedTypeId: activeDimensionStyleId,
      usageCount: (id) => planDims.filter((d) => (d.typeId ?? activeDimensionStyleId) === id).length,
      projectUnit: projectDimUnit(),
    });
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:8px 12px;border-bottom:1px solid #e5e7eb";
    wrap.appendChild(typesBtn);
    planPropsBody.appendChild(wrap);
  }
  row("Text Type", textTypeSelect.cloneNode(true) as HTMLElement);
  const liveText = planPropsBody.lastElementChild?.querySelector("select") as HTMLSelectElement | null;
  if (liveText) {
    liveText.value = activeTextTypeId;
    liveText.onchange = () => { setActiveTextType(liveText.value); renderPlanViewProperties(); };
  }
  {
    const textBtn = document.createElement("button");
    textBtn.textContent = "Text Types\u2026";
    textBtn.title = "Create, duplicate, rename and edit text types";
    textBtn.style.cssText = "width:100%;padding:6px 10px;border-radius:6px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui";
    textBtn.onclick = () => openTextTypesDialog({
      selectedTypeId: activeTextTypeId,
      usageCount: (id) => planNotes.filter((n) => (n.typeId ?? DEFAULT_TEXT_TYPE_ID) === id).length,
    });
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:8px 12px;border-bottom:1px solid #e5e7eb";
    wrap.appendChild(textBtn);
    planPropsBody.appendChild(wrap);
  }
  row("Tag Type", tagTypeSelect.cloneNode(true) as HTMLElement);
  const liveTag = planPropsBody.lastElementChild?.querySelector("select") as HTMLSelectElement | null;
  if (liveTag) {
    liveTag.value = activeTagTypeId;
    liveTag.onchange = () => { setActiveTagType(liveTag.value); renderPlanViewProperties(); };
  }
  {
    const tagBtn = document.createElement("button");
    tagBtn.textContent = "Tag Types…";
    tagBtn.title = "Create, duplicate, rename and edit tag types";
    tagBtn.style.cssText = "width:100%;padding:6px 10px;border-radius:6px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui";
    tagBtn.onclick = () => openTagTypesDialog({
      selectedTypeId: activeTagTypeId === "auto" ? undefined : activeTagTypeId,
      usageCount: (id) => planTags.filter((t) => t.typeId === id).length,
    });
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:8px 12px;border-bottom:1px solid #e5e7eb";
    wrap.appendChild(tagBtn);
    planPropsBody.appendChild(wrap);
  }

  // Per-view hiding (Batch 5 Wave 4): say how much ink this view
  // hides and offer the way back, here where the view is edited.
  section("Hidden in this view");
  {
    const viewId = annoViewId();
    const n = hiddenCount(getView(viewId));
    const label = document.createElement("span");
    label.textContent = n ? `${n} item(s) hidden` : "Nothing hidden";
    label.style.cssText = "font:12px system-ui;color:#374151";
    const cell = document.createElement("span");
    cell.style.cssText = "display:flex;align-items:center";
    cell.appendChild(label);
    if (n) {
      const b = document.createElement("button");
      b.textContent = "Unhide All";
      b.style.cssText = "padding:5px 10px;border-radius:5px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui;margin-inline-start:8px";
      b.onclick = () => {
        const count = unhideAllInView(viewId);
        markPlanDimsDirty();
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(`Unhid ${count} item(s) in this view`);
      };
      cell.appendChild(b);
    }
    row("Markers / annotation", cell);
  }

  // Per-view grid-bubble visibility (Batch 2b): hide one grid end's
  // bubble in THIS view only — the grid line still draws, other views
  // (and a dependent's primary) are untouched. VG Grids still gates
  // the whole grid; the global grid-bubbles toggle still removes
  // bubbles from every drawing.
  section("Grid Bubbles");
  {
    const viewId = annoViewId();
    const hidden = getView(viewId)?.hiddenGridBubbles;
    // Grids in the current drawing: segments carry the grid id, bubble
    // texts carry the label. A hidden bubble's text is still in the
    // generated plan (filtering is per-view at draw time), so its
    // checkbox stays reachable to bring it back.
    const grids = new Map<string, string>();
    for (const seg of currentPlan?.segments ?? []) {
      if (seg.kind === "grid" && seg.gridId && !grids.has(seg.gridId)) {
        grids.set(seg.gridId, seg.gridId);
      }
    }
    for (const t of currentPlan?.texts ?? []) {
      if (t.kind === "grid" && t.gridId) grids.set(t.gridId, t.text);
    }
    if (!grids.size) {
      const none = document.createElement("span");
      none.textContent = currentPlan ? "No grids in this view" : "Generate the plan to list its grids";
      none.style.cssText = "font:12px system-ui;color:#374151";
      row("Grids", none);
    }
    for (const [gridId, label] of grids) {
      const cell = document.createElement("span");
      cell.style.cssText = "display:flex;align-items:center;gap:10px;font:12px system-ui;color:#374151";
      for (const end of ["start", "end"] as const) {
        const wrap = document.createElement("label");
        wrap.style.cssText = "display:flex;align-items:center;gap:4px;cursor:pointer";
        wrap.title = `Show grid ${label} ${end} bubble in this view`;
        const box = check(!isGridBubbleHidden(hidden, gridId, end), (shown) => {
          updateView(viewId, {
            hiddenGridBubbles: setGridBubbleHidden(
              getView(viewId)?.hiddenGridBubbles, gridId, end, !shown,
            ),
          });
          invalidateSheetSceneCache();
          if (currentPlan) renderPlan(currentPlan);
          renderPlanViewProperties();
          footerStatus(shown
            ? `Grid ${label} ${end} bubble shown in this view`
            : `Grid ${label} ${end} bubble hidden in this view only — grid line still draws`);
        });
        wrap.append(box, document.createTextNode(end === "start" ? "Start" : "End"));
        cell.appendChild(wrap);
      }
      row(`Grid ${label}`, cell);
    }
    const hiddenCountBubbles = hidden?.length ?? 0;
    if (hiddenCountBubbles) {
      const b = document.createElement("button");
      b.textContent = "Unhide All Bubbles";
      b.style.cssText = "padding:5px 10px;border-radius:5px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui";
      b.onclick = () => {
        updateView(viewId, { hiddenGridBubbles: undefined });
        invalidateSheetSceneCache();
        if (currentPlan) renderPlan(currentPlan);
        renderPlanViewProperties();
        footerStatus(`Unhid ${hiddenCountBubbles} grid bubble(s) in this view`);
      };
      row("Hidden bubbles", b);
    }
  }
  const note=document.createElement("div"); note.style.cssText="padding:10px;color:#6b7280;line-height:1.45"; note.textContent="BIM-style view properties: selection stays model-specific, dimensions and annotations are view-specific, and the active plan keeps its level/cut/graphics state."; planPropsBody.appendChild(note);
}

/**
 * "Override Graphics in View" for the plan selection (Wave 4): the
 * per-element override editor, writing this plan view's local VG.
 * The obs:vg-changed broadcast regenerates the plan and sheets.
 */
function appendElementOverrideButton(elementIds: string[]): void {
  const wrap = document.createElement("div");
  wrap.style.cssText = "padding:10px 12px;border-top:1px solid #e5e7eb";
  const btn = document.createElement("button");
  btn.textContent = "Override Graphics in View…";
  btn.title = "Per-element graphic override for this view only (above filters and category overrides)";
  btn.style.cssText = "width:100%;padding:7px 10px;border-radius:6px;border:1px solid #bfdbfe;background:#eff6ff;color:#1e3a8a;cursor:pointer;font:600 12px system-ui";
  btn.onclick = async () => {
    const m = await import("../modules/view-templates/element-override-dialog");
    m.openElementOverrideDialog({
      viewId: annoViewId(),
      elementIds,
      elementLabel: elementIds.length === 1
        ? (obsPlanSelectedEl?.name ?? elementIds[0])
        : `${elementIds.length} elements`,
    });
  };
  wrap.appendChild(btn);
  planPropsBody.appendChild(wrap);
}

/** Live measured label of a placed dimension (no override applied). */
function dimMeasuredText(d: PlanDimension): string {
  const style = styleForDim(d);
  const els = planDimResolveElements();
  if (planDimOrphaned(d as any, els)) return ORPHAN_DIM_TEXT;
  switch (d.style) {
    case "chain": {
      const lengths = dimChainLengths(d);
      const showEq = !!d.eq && chainSegmentsEqual(lengths);
      return lengths.map((l) => showEq ? "EQ" : formatPlanDimension(l, style)).join(" · ");
    }
    case "angular": {
      const span = planAngularSpan(d as any, els);
      return span
        ? formatDimensionAngle(span.deg, getDimensionType(d.typeId ?? activeDimensionStyleId))
        : ORPHAN_DIM_TEXT;
    }
    case "radial":
    case "diameter": {
      const r = planRadialRadius(d as any, els);
      if (r == null) return ORPHAN_DIM_TEXT;
      return d.style === "radial"
        ? `R ${formatPlanDimension(r, style)}`
        : `Ø ${formatPlanDimension(r * 2, style)}`;
    }
    case "arc": {
      if (d.vx == null || d.vz == null) return "ARC ? (no centre stored - re-place with 3 picks)";
      const { p1, p2 } = planDimPoints(d as any, els);
      const len = arcLengthMetres({ x: d.vx, z: d.vz }, p1, p2, !!d.arcMajor);
      return len == null ? ORPHAN_DIM_TEXT : `ARC ${formatPlanDimension(len, style)}`;
    }
    case "ordinate": {
      const { p1, p2 } = planDimPoints(d as any, els);
      return ordinateLabel(p1, p2, d.ordinateAxis ?? "x",
        getDimensionType(d.typeId ?? activeDimensionStyleId), projectDimUnit());
    }
    case "elevation":
    case "coordinate":
      // Live-bound (Batch 5 Wave 2): recomputed from the bound
      // element/level and the survey frame, never the frozen label.
      return planSpotLabel(
        d.style, d, { x: d.x1, z: d.z1, elev: d.value, label: d.label },
        els, listAvailableLevels(),
        (m) => formatPlanDimension(m, style), undefined, ORPHAN_DIM_TEXT,
      ).text;
    case "slope":
      return planSlopeLabel(d, { label: d.label }, els, ORPHAN_DIM_TEXT).text;
    default:
      return dimShowsEq(d) ? "EQ" : formatPlanDimension(dimLength(d), style);
  }
}

/**
 * Properties of the selected placed dimension (Batch 5 Wave 1):
 * type assignment, text override with reset, EQ, lock, chain
 * reference add/remove, ordinate axis, text position reset, delete.
 * Every edit is one undo step and reaches sheets through the unified
 * annotation layer (the record itself is what the sheet projects).
 */
function renderDimensionProperties(d: PlanDimension): void {
  planPropsBody.innerHTML = "";
  const kindName = d.style === "chain"
    ? `${d.chainKind === "baseline" ? "Baseline" : "Chain"} dimension (${d.refs?.length ?? 0} references)`
    : `${d.style[0].toUpperCase()}${d.style.slice(1)} dimension`;
  planPropsHeader.innerHTML = `<span style="flex:1">${escapeHtml(kindName)}${d.locked ? " · Locked" : ""}</span>`;

  const section = (title: string) => {
    const h = document.createElement("div");
    h.style.cssText = "padding:7px 12px;background:#dbeafe;color:#1e3a8a;font-weight:700;font-size:11px;border-bottom:1px solid #bfdbfe";
    h.textContent = title;
    planPropsBody.appendChild(h);
  };
  const row = (label: string, control: HTMLElement) => {
    const r = document.createElement("div");
    r.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:30px";
    const l = document.createElement("div");
    l.textContent = label;
    l.style.cssText = "padding:6px 10px;color:#374151;background:#f9fafb;display:flex;align-items:center";
    const c = document.createElement("div");
    c.style.cssText = "padding:3px 6px;background:#fff;display:flex;align-items:center;gap:6px";
    c.appendChild(control);
    r.append(l, c);
    planPropsBody.appendChild(r);
    return c;
  };
  const btn = (label: string, onclick: () => void, danger = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = `padding:5px 10px;border-radius:5px;border:1px solid ${danger ? "#fecaca" : "#bfdbfe"};background:${danger ? "#fef2f2" : "#eff6ff"};color:${danger ? "#b91c1c" : "#1e3a8a"};cursor:pointer;font:600 12px system-ui`;
    b.onclick = onclick;
    return b;
  };
  const note = (text: string) => {
    const n = document.createElement("div");
    n.style.cssText = "padding:8px 12px;color:#6b7280;line-height:1.5;font-size:12px";
    n.textContent = text;
    planPropsBody.appendChild(n);
  };
  const commit = (label: string, mutate: () => void) => {
    const beforeSnap = dimSnapshot();
    mutate();
    recordDims(label, beforeSnap);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
  };

  section("Dimension");
  const measured = document.createElement("span");
  measured.textContent = dimMeasuredText(d);
  measured.style.cssText = "font:600 13px system-ui;color:#111827";
  row("Measured", measured);

  const typeSel = document.createElement("select");
  typeSel.style.cssText = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";
  for (const t of listDimensionTypes()) {
    const o = document.createElement("option");
    o.value = t.id; o.textContent = t.name;
    o.selected = t.id === (d.typeId ?? activeDimensionStyleId);
    typeSel.appendChild(o);
  }
  typeSel.onchange = () => commit("Change dimension type", () => {
    for (const m of dimMembers(d)) m.typeId = typeSel.value;
  });
  const typeCell = row("Type", typeSel);
  typeCell.appendChild(btn("Types…", () => openDimensionTypesDialog({
    selectedTypeId: d.typeId ?? activeDimensionStyleId,
    usageCount: (id) => planDims.filter((x) => (x.typeId ?? activeDimensionStyleId) === id).length,
    projectUnit: projectDimUnit(),
    onAssign: (typeId) => commit("Change dimension type", () => {
      for (const m of dimMembers(d)) m.typeId = typeId;
    }),
  })));

  if (d.style === "ordinate") {
    const axisSel = document.createElement("select");
    axisSel.style.cssText = typeSel.style.cssText;
    for (const [v, l] of [["x", "X (east-west)"], ["z", "Z (north-south)"]] as Array<[string, string]>) {
      const o = document.createElement("option");
      o.value = v; o.textContent = l; o.selected = v === (d.ordinateAxis ?? "x");
      axisSel.appendChild(o);
    }
    axisSel.onchange = () => commit("Change ordinate axis", () => {
      d.ordinateAxis = axisSel.value as "x" | "z";
    });
    row("Ordinate axis", axisSel);
  }

  section("Text");
  const overrideInput = document.createElement("input");
  overrideInput.type = "text";
  overrideInput.value = d.textOverride ?? "";
  overrideInput.placeholder = "Measured value";
  overrideInput.title = "Text shown instead of the measured value. It prints with a * marker so it cannot pass for a measurement.";
  overrideInput.style.cssText = "width:100%;box-sizing:border-box;border:1px solid #d1d5db;padding:4px;font:12px system-ui";
  overrideInput.onchange = () => commit("Edit dimension text", () => {
    const txt = overrideInput.value.trim();
    if (txt) d.textOverride = txt; else delete d.textOverride;
  });
  const overrideCell = row("Text override", overrideInput);
  if (d.textOverride) {
    overrideCell.appendChild(btn("Reset", () => commit("Reset dimension text", () => {
      delete d.textOverride;
    })));
    note("Override prints with a * marker on the plan, sheets and PDF.");
  }
  if (d.textOffset && (d.textOffset.dx || d.textOffset.dz)) {
    row("Text position", btn("Reset position", () => commit("Reset dimension text position", () => {
      delete d.textOffset;
    })));
  } else {
    note("Drag the dimension text to move it; drag the line to move the dimension.");
  }

  section("Chain / lock");
  if (d.style === "chain" || d.chainId) {
    const eqCheck = document.createElement("input");
    eqCheck.type = "checkbox";
    eqCheck.checked = !!d.eq;
    eqCheck.onchange = () => {
      commit("Toggle EQ", () => {
        for (const m of dimMembers(d)) m.eq = eqCheck.checked;
      });
      footerStatus(eqCheck.checked
        ? (dimShowsEq(d) ? "EQ display on - segments are equal" : "EQ display on - shows EQ while segments match; it does not hold them equal")
        : "EQ display off");
    };
    row("EQ display", eqCheck);
    if (d.eq && !dimShowsEq(d)) {
      note("Segments are not equal, so real values show. EQ is display only - it does not constrain the geometry.");
    }
  }
  const lockCheck = document.createElement("input");
  lockCheck.type = "checkbox";
  lockCheck.checked = !!d.locked;
  lockCheck.onchange = () => commit(lockCheck.checked ? "Lock dimension" : "Unlock dimension", () => {
    for (const m of dimMembers(d)) m.locked = lockCheck.checked;
  });
  row("Locked", lockCheck);
  if (d.locked) note("Locked: references cannot be moved, removed or deleted until unlocked.");

  if (d.style === "chain" && d.refs) {
    section("References");
    d.refs.forEach((r, i) => {
      const label = document.createElement("span");
      label.textContent = `${i + 1}. ${r.ref?.elementId ? String(r.ref.elementId) : "picked point"}`;
      label.style.cssText = "font:12px system-ui;color:#374151;flex:1";
      const cell = row(`Reference ${i + 1}`, label);
      cell.appendChild(btn("Remove", () => {
        const beforeSnap = dimSnapshot();
        const err = removeChainReference(d.refs!, i, !!d.locked);
        if (err) { footerStatus(err); return; }
        if (d.segmentOverrides) d.segmentOverrides = d.segmentOverrides.slice(0, Math.max(0, (d.refs!.length - 1)));
        recordDims("Remove chain reference", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(`Reference removed - chain now has ${d.refs!.length} references`);
      }, true));
    });
    const addWrap = document.createElement("div");
    addWrap.style.cssText = "padding:8px 12px";
    addWrap.appendChild(btn("Add reference…", () => {
      if (d.locked) {
        footerStatus("This dimension is locked - unlock it before changing its references.");
        return;
      }
      planDimAddRefFor = d;
      footerStatus("Add reference: click a model boundary to insert it into the chain (Esc cancels)");
    }));
    planPropsBody.appendChild(addWrap);
  }

  section("Edit");
  const delWrap = document.createElement("div");
  delWrap.style.cssText = "padding:8px 12px;display:flex;gap:8px";
  delWrap.appendChild(btn(d.chainId ? "Delete segment" : "Delete dimension", () => {
    if (d.locked) {
      footerStatus("This dimension is locked - unlock it before deleting.");
      return;
    }
    const beforeSnap = dimSnapshot();
    const i = planDims.indexOf(d);
    if (i >= 0) planDims.splice(i, 1);
    planDimSel = null;
    recordDims("Delete dimension", beforeSnap);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus("Dimension deleted - Ctrl+Z undo");
  }, true));
  if (d.chainId) {
    delWrap.appendChild(btn("Delete whole chain", () => {
      const members = dimMembers(d);
      if (members.some((m) => m.locked)) {
        footerStatus("This chain is locked - unlock it before deleting.");
        return;
      }
      const beforeSnap = dimSnapshot();
      const gone = new Set(members);
      for (let i = planDims.length - 1; i >= 0; i--) if (gone.has(planDims[i])) planDims.splice(i, 1);
      planDimSel = null;
      recordDims("Delete dimension chain", beforeSnap);
      if (currentPlan) renderPlan(currentPlan);
      renderPlanProperties();
      footerStatus(`Deleted ${gone.size} dimension(s) - Ctrl+Z undo`);
    }, true));
  }
  planPropsBody.appendChild(delWrap);
}

/**
 * Properties of the selected text note (Batch 5 Wave 2): content,
 * type assignment, alignment and wrap-width overrides, leader
 * add/remove + arrow style, delete. Every edit is one undo step and
 * reaches sheets through the unified annotation layer (the record
 * itself is what the sheet projects). Drag moves the note.
 */
function renderNoteProperties(n: PlanNote): void {
  planPropsBody.innerHTML = "";
  const style = resolveNoteStyle(n);
  planPropsHeader.innerHTML = `<span style="flex:1">Text note · ${escapeHtml(getTextType(style.typeId).name)}</span>`;

  const section = (title: string) => {
    const h = document.createElement("div");
    h.style.cssText = "padding:7px 12px;background:#dbeafe;color:#1e3a8a;font-weight:700;font-size:11px;border-bottom:1px solid #bfdbfe";
    h.textContent = title;
    planPropsBody.appendChild(h);
  };
  const row = (label: string, control: HTMLElement) => {
    const r = document.createElement("div");
    r.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:30px";
    const l = document.createElement("div");
    l.textContent = label;
    l.style.cssText = "padding:6px 10px;color:#374151;background:#f9fafb;display:flex;align-items:center";
    const c = document.createElement("div");
    c.style.cssText = "padding:3px 6px;background:#fff;display:flex;align-items:center;gap:6px";
    c.appendChild(control);
    r.append(l, c);
    planPropsBody.appendChild(r);
    return c;
  };
  const btn = (label: string, onclick: () => void, danger = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = `padding:5px 10px;border-radius:5px;border:1px solid ${danger ? "#fecaca" : "#bfdbfe"};background:${danger ? "#fef2f2" : "#eff6ff"};color:${danger ? "#b91c1c" : "#1e3a8a"};cursor:pointer;font:600 12px system-ui`;
    b.onclick = onclick;
    return b;
  };
  const note = (text: string) => {
    const el = document.createElement("div");
    el.style.cssText = "padding:8px 12px;color:#6b7280;line-height:1.5;font-size:12px";
    el.textContent = text;
    planPropsBody.appendChild(el);
  };
  const commit = (label: string, mutate: () => void) => {
    const beforeAnno = annoSnapshot();
    mutate();
    recordAnno(label, beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
  };
  const selCss = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";

  section("Text");
  const textInput = document.createElement("textarea");
  textInput.value = n.text;
  textInput.rows = 3;
  textInput.style.cssText = "width:100%;box-sizing:border-box;border:1px solid #d1d5db;padding:4px;font:12px system-ui";
  textInput.onchange = () => {
    const txt = textInput.value.trim();
    if (!txt) { footerStatus("A note needs text - delete it instead"); renderPlanProperties(); return; }
    commit("Edit note text", () => { n.text = txt; });
  };
  row("Content", textInput);

  const typeSel = document.createElement("select");
  typeSel.style.cssText = selCss;
  for (const t of listTextTypes()) {
    const o = document.createElement("option");
    o.value = t.id; o.textContent = t.name;
    o.selected = t.id === style.typeId;
    typeSel.appendChild(o);
  }
  typeSel.onchange = () => commit("Change note type", () => { n.typeId = typeSel.value; });
  const typeCell = row("Type", typeSel);
  typeCell.appendChild(btn("Types…", () => openTextTypesDialog({
    selectedTypeId: style.typeId,
    usageCount: (id) => planNotes.filter((x) => (x.typeId ?? DEFAULT_TEXT_TYPE_ID) === id).length,
    onAssign: (typeId) => commit("Change note type", () => { n.typeId = typeId; }),
  })));

  const alignSel = document.createElement("select");
  alignSel.style.cssText = selCss;
  const typeAlign = getTextType(style.typeId).align;
  for (const [v, l] of [
    ["", `Type default (${typeAlign})`],
    ["left", "Left"], ["centre", "Centre"], ["right", "Right"],
  ] as Array<[string, string]>) {
    const o = document.createElement("option");
    o.value = v; o.textContent = l;
    o.selected = v === (n.align ?? "");
    alignSel.appendChild(o);
  }
  alignSel.onchange = () => commit("Change note alignment", () => {
    if (alignSel.value) n.align = alignSel.value as TextAlign;
    else delete n.align;
  });
  row("Alignment", alignSel);

  const widthInput = document.createElement("input");
  widthInput.type = "number";
  widthInput.min = "5"; widthInput.max = "500"; widthInput.step = "1";
  widthInput.value = n.widthMm ? String(n.widthMm) : "";
  widthInput.placeholder = "No wrap";
  widthInput.title = "Wrap width in paper mm. Empty = unwrapped.";
  widthInput.style.cssText = selCss;
  widthInput.onchange = () => commit("Change note wrap width", () => {
    const v = Number(widthInput.value);
    if (Number.isFinite(v) && v >= 5) n.widthMm = Math.min(500, v);
    else delete n.widthMm;
  });
  row("Wrap width (mm)", widthInput);

  section("Leader");
  if (n.leaderTarget) {
    const arrowSel = document.createElement("select");
    arrowSel.style.cssText = selCss;
    const typeArrow = getTextType(style.typeId).leaderArrow;
    for (const [v, l] of [
      ["", `Type default (${typeArrow})`],
      ["arrow", "Arrow"], ["dot", "Dot"], ["none", "None"],
    ] as Array<[string, string]>) {
      const o = document.createElement("option");
      o.value = v; o.textContent = l;
      o.selected = v === (n.leaderArrow ?? "");
      arrowSel.appendChild(o);
    }
    arrowSel.onchange = () => commit("Change leader arrow", () => {
      if (arrowSel.value) n.leaderArrow = arrowSel.value as LeaderArrow;
      else delete n.leaderArrow;
    });
    row("Leader arrow", arrowSel);
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:8px 12px;display:flex;gap:8px";
    wrap.appendChild(btn("Move leader target…", () => {
      planNoteLeaderFor = n;
      footerStatus("Click the new leader target point (Esc cancels)");
    }));
    wrap.appendChild(btn("Remove leader", () => commit("Remove note leader", () => {
      delete n.leaderTarget;
    }), true));
    planPropsBody.appendChild(wrap);
  } else {
    const wrap = document.createElement("div");
    wrap.style.cssText = "padding:8px 12px";
    wrap.appendChild(btn("Add leader…", () => {
      planNoteLeaderFor = n;
      footerStatus("Click the point the leader arrow should end at (Esc cancels)");
    }));
    planPropsBody.appendChild(wrap);
    note("Or place text with the Leader toggle on: first click is the target, second is the text.");
  }

  section("Edit");
  const delWrap = document.createElement("div");
  delWrap.style.cssText = "padding:8px 12px";
  delWrap.appendChild(btn("Delete note", () => {
    const beforeAnno = annoSnapshot();
    const i = planNotes.indexOf(n);
    if (i >= 0) planNotes.splice(i, 1);
    planAnnoSel = null;
    recordAnno("Delete note", beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus("Note deleted - Ctrl+Z undo");
  }, true));
  planPropsBody.appendChild(delWrap);
  note("Drag the note to move it. Edits reach sheets and PDF through the annotation layer.");
}

/**
 * Properties of the selected tag (Batch 5 Wave 3): live label, type
 * assignment, orientation override, leader add/remove, delete.
 * Every edit is one undo step and reaches sheets through the unified
 * annotation layer (the record itself is what the sheet projects).
 * Drag moves the tag; double-click edits the Mark / free text.
 */
function renderTagProperties(t: PlanTag): void {
  planPropsBody.innerHTML = "";
  const r = resolvePlanTagHere(t);
  const typeName = t.typeId ? getTagType(t.typeId).name : "legacy (no type)";
  planPropsHeader.innerHTML = `<span style="flex:1">Tag · ${escapeHtml(typeName)}</span>`;

  const section = (title: string) => {
    const h = document.createElement("div");
    h.style.cssText = "padding:7px 12px;background:#dbeafe;color:#1e3a8a;font-weight:700;font-size:11px;border-bottom:1px solid #bfdbfe";
    h.textContent = title;
    planPropsBody.appendChild(h);
  };
  const row = (label: string, control: HTMLElement) => {
    const rr = document.createElement("div");
    rr.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:30px";
    const l = document.createElement("div");
    l.textContent = label;
    l.style.cssText = "padding:6px 10px;color:#374151;background:#f9fafb;display:flex;align-items:center";
    const c = document.createElement("div");
    c.style.cssText = "padding:3px 6px;background:#fff;display:flex;align-items:center;gap:6px";
    c.appendChild(control);
    rr.append(l, c);
    planPropsBody.appendChild(rr);
    return c;
  };
  const btn = (label: string, onclick: () => void, danger = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = `padding:5px 10px;border-radius:5px;border:1px solid ${danger ? "#fecaca" : "#bfdbfe"};background:${danger ? "#fef2f2" : "#eff6ff"};color:${danger ? "#b91c1c" : "#1e3a8a"};cursor:pointer;font:600 12px system-ui`;
    b.onclick = onclick;
    return b;
  };
  const note = (text: string) => {
    const el = document.createElement("div");
    el.style.cssText = "padding:8px 12px;color:#6b7280;line-height:1.5;font-size:12px";
    el.textContent = text;
    planPropsBody.appendChild(el);
  };
  const commit = (label: string, mutate: () => void) => {
    const beforeAnno = annoSnapshot();
    mutate();
    recordAnno(label, beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
  };
  const selCss = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";

  section("Tag");
  const labelEl = document.createElement("span");
  labelEl.textContent = r.orphaned ? "? (element deleted)" : r.text;
  labelEl.style.cssText = `font:600 12px system-ui;color:${r.orphaned ? "#b45309" : "#111827"}`;
  row("Label", labelEl);

  const typeSel = document.createElement("select");
  typeSel.style.cssText = selCss;
  if (!t.typeId) {
    const o = document.createElement("option");
    o.value = ""; o.textContent = "Legacy (mode label)"; o.selected = true;
    typeSel.appendChild(o);
  }
  for (const ty of listTagTypes()) {
    const o = document.createElement("option");
    o.value = ty.id; o.textContent = ty.name;
    o.selected = ty.id === t.typeId;
    typeSel.appendChild(o);
  }
  typeSel.onchange = () => {
    if (!typeSel.value) return;
    commit("Change tag type", () => { t.typeId = typeSel.value; });
  };
  const typeCell = row("Type", typeSel);
  typeCell.appendChild(btn("Types…", () => openTagTypesDialog({
    selectedTypeId: t.typeId,
    usageCount: (id) => planTags.filter((x) => x.typeId === id).length,
    onAssign: (typeId) => commit("Change tag type", () => { t.typeId = typeId; }),
  })));

  const orientSel = document.createElement("select");
  orientSel.style.cssText = selCss;
  const typeOrient = t.typeId ? getTagType(t.typeId).orientation : "horizontal";
  for (const [v, l] of [
    ["", `Type default (${typeOrient})`],
    ["horizontal", "Horizontal"], ["vertical", "Vertical"],
  ] as Array<[string, string]>) {
    const o = document.createElement("option");
    o.value = v; o.textContent = l;
    o.selected = v === (t.orientation ?? "");
    orientSel.appendChild(o);
  }
  orientSel.onchange = () => commit("Change tag orientation", () => {
    if (orientSel.value) t.orientation = orientSel.value as TagOrientation;
    else delete t.orientation;
  });
  row("Orientation", orientSel);

  section("Leader");
  const leaderWrap = document.createElement("div");
  leaderWrap.style.cssText = "padding:8px 12px;display:flex;gap:8px";
  if (t.elementId && t.mode !== "custom") {
    leaderWrap.appendChild(btn(t.leader ? "Remove leader" : "Add leader", () => {
      commit(t.leader ? "Remove tag leader" : "Add tag leader", () => {
        t.leader = !t.leader;
      });
    }, !!t.leader));
  } else {
    note("A free-text tag has no element to lead to.");
  }
  planPropsBody.appendChild(leaderWrap);

  section("Edit");
  const delWrap = document.createElement("div");
  delWrap.style.cssText = "padding:8px 12px";
  delWrap.appendChild(btn("Delete tag", () => {
    const beforeAnno = annoSnapshot();
    const i = planTags.indexOf(t);
    if (i >= 0) planTags.splice(i, 1);
    planAnnoSel = null;
    recordAnno("Delete tag", beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus("Tag deleted - Ctrl+Z undo");
  }, true));
  planPropsBody.appendChild(delWrap);
  note(r.orphaned
    ? "The element this tag named is gone. Delete the tag, or undo the element deletion."
    : "Drag the tag to move it. Double-click edits the Mark (or free text). Edits reach sheets and PDF through the annotation layer.");
}


/** Detail-item history (Batch 5 Wave 4): snapshot the view's item
 *  list, restore wholesale on undo/redo — same shape as dims/anno. */
function detailItemsSnapshot(viewId: string): string {
  return JSON.stringify(getDetailItems(viewId));
}
function recordDetailItems(label: string, viewId: string, before: string): void {
  const after = detailItemsSnapshot(viewId);
  if (before === after) return;
  const restore = (json: string) => {
    try { setDetailItems(viewId, JSON.parse(json)); } catch { /* */ }
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
  };
  try {
    planHistory.push({
      label, apply: () => restore(after), revert: () => restore(before),
    });
  } catch { /* history optional */ }
  markPlanDimsDirty();
}

/** Topmost canonical detail item under the point, or null. Hidden
 *  items and VG-off categories are not pickable, as drawn. */
function hitDetailItemHere(wx: number, wz: number): DetailItem | null {
  const viewId = annoViewId();
  const vg = planVgFor(viewId);
  const hidden = hiddenAnnotationIdSet(getView(viewId));
  const tol = Math.max(paperMmToWorld(2), worldPerPixel() * 6);
  const ctx = {
    trueNorthAngle: getNorthState().trueNorthAngle,
    viewReferenceLabel: (targetId: string) =>
      resolveViewReferenceLabel(targetId, listSheets(),
        (id) => getView(id)?.name ?? null),
  };
  // Records are the annotation source's (primary's on a dependent);
  // VG and the hidden list above are the bound view's own.
  const items = getDetailItems(annoSourceViewId());
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (hidden.has(item.id)) continue;
    if (!annotationCategoryVisible(vg, detailItemCategory(item))) continue;
    for (const e of detailItemEntities(item, planViewScale, ctx)) {
      if (e.kind === "line") {
        if (distanceToSegment(wx, wz, [e.x1, e.z1], [e.x2, e.z2]) <= tol) return item;
      } else if (e.kind === "polyline") {
        for (let j = 0; j + 1 < e.points.length; j++) {
          if (distanceToSegment(wx, wz, e.points[j], e.points[j + 1]) <= tol) return item;
        }
        if (e.closed && e.points.length > 2
          && distanceToSegment(wx, wz, e.points[e.points.length - 1], e.points[0]) <= tol) {
          return item;
        }
      } else if (e.kind === "circle") {
        if (Math.abs(Math.hypot(wx - e.cx, wz - e.cz) - e.r) <= tol) return item;
      } else if (e.kind === "text") {
        if (Math.hypot(wx - e.x, wz - e.z) <= tol * 2) return item;
      }
    }
  }
  return null;
}

let planDetailDrag: {
  id: string; viewId: string; before: string; original: DetailItem;
  startX: number; startZ: number; moved: boolean; sx: number; sy: number;
} | null = null;

/**
 * Selected detail item properties (Batch 5 Wave 4): component /
 * rotation / scale, repeating spacing / count, break style / size,
 * north-arrow size, view-reference target, drafting-dimension
 * offset — plus Hide in this view and Delete. Every edit is one
 * history command and reaches sheets/PDF through the annotation
 * layer, the same record the Views Panel edits.
 */
function renderDetailItemProperties(item: DetailItem): void {
  // Hide-in-view writes the bound view's list; the item record itself
  // lives in the annotation source's set (primary's on a dependent).
  const viewId = annoViewId();
  const sourceId = annoSourceViewId();
  planPropsBody.innerHTML = "";
  const kindName = {
    "line": "Detail line",
    "component": "Detail component",
    "repeating": "Repeating detail",
    "break-line": "Break line",
    "north-arrow": "North arrow",
    "view-reference": "View reference",
    "drafting-dimension": "Drafting dimension",
  }[item.kind];
  planPropsHeader.innerHTML =
    `<span style="flex:1">${escapeHtml(kindName)}</span>`;
  const section = (title: string) => {
    const h = document.createElement("div");
    h.style.cssText = "padding:7px 12px;background:#dbeafe;color:#1e3a8a;font-weight:700;font-size:11px;border-bottom:1px solid #bfdbfe";
    h.textContent = title;
    planPropsBody.appendChild(h);
  };
  const row = (label: string, control: HTMLElement) => {
    const r = document.createElement("div");
    r.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:30px";
    const l = document.createElement("div");
    l.textContent = label;
    l.style.cssText = "padding:6px 10px;color:#374151;background:#f9fafb;display:flex;align-items:center";
    const c = document.createElement("div");
    c.style.cssText = "padding:3px 6px;background:#fff;display:flex;align-items:center;gap:6px";
    c.appendChild(control);
    r.append(l, c);
    planPropsBody.appendChild(r);
    return c;
  };
  const btn = (label: string, onclick: () => void, danger = false) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.style.cssText = `padding:5px 10px;border-radius:5px;border:1px solid ${danger ? "#fecaca" : "#bfdbfe"};background:${danger ? "#fef2f2" : "#eff6ff"};color:${danger ? "#b91c1c" : "#1e3a8a"};cursor:pointer;font:600 12px system-ui`;
    b.onclick = onclick;
    return b;
  };
  const note = (text: string) => {
    const n = document.createElement("div");
    n.style.cssText = "padding:8px 12px;color:#6b7280;line-height:1.5;font-size:12px";
    n.textContent = text;
    planPropsBody.appendChild(n);
  };
  const commit = (label: string, mutate: () => void) => {
    const before = detailItemsSnapshot(sourceId);
    mutate();
    recordDetailItems(label, sourceId, before);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
  };
  const numInput = (
    value: number, valid: (v: number) => boolean, range: string,
    apply: (v: number) => void,
  ) => {
    const input = document.createElement("input");
    input.type = "number";
    input.value = String(value);
    input.style.cssText = "width:100%;box-sizing:border-box;border:1px solid #d1d5db;padding:4px;font:12px system-ui";
    input.onchange = () => {
      const v = Number(input.value);
      if (!Number.isFinite(v) || !valid(v)) {
        footerStatus(`Not changed: enter ${range}`);
        input.value = String(value);
        return;
      }
      apply(v);
    };
    return input;
  };

  section(kindName);
  if (item.kind === "component" || item.kind === "repeating") {
    const compSel = document.createElement("select");
    compSel.style.cssText = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";
    for (const c of listComponents()) {
      const o = document.createElement("option");
      o.value = c.id; o.textContent = c.name;
      o.selected = c.id === item.componentId;
      compSel.appendChild(o);
    }
    compSel.onchange = () => commit("Change detail component", () => {
      updateDetailItem(sourceId, item.id,
        { componentId: compSel.value } as Partial<DetailItem>);
    });
    row("Component", compSel);
    row("Rotation (deg)", numInput(
      item.rotation, () => true, "a number of degrees",
      (v) => commit("Rotate detail component", () => {
        updateDetailItem(sourceId, item.id, { rotation: v } as Partial<DetailItem>);
      }),
    ));
    row("Scale (x true mm)", numInput(
      item.scale, (v) => v > 0 && v <= 100, "a scale above 0 and at most 100",
      (v) => commit("Scale detail component", () => {
        updateDetailItem(sourceId, item.id, { scale: v } as Partial<DetailItem>);
      }),
    ));
  }
  if (item.kind === "repeating") {
    row("Spacing (mm)", numInput(
      item.spacingMm, (v) => v >= 1 && v <= 100000,
      "a spacing of at least 1 mm",
      (v) => commit("Change repeating spacing", () => {
        updateDetailItem(sourceId, item.id, { spacingMm: v } as Partial<DetailItem>);
      }),
    ));
    const countInput = document.createElement("input");
    countInput.type = "number";
    countInput.value = item.count ? String(item.count) : "";
    countInput.placeholder = "Fill to end";
    countInput.title = "Exact copy count; empty fills the run to its end";
    countInput.style.cssText = "width:100%;box-sizing:border-box;border:1px solid #d1d5db;padding:4px;font:12px system-ui";
    countInput.onchange = () => {
      const text = countInput.value.trim();
      if (!text) {
        commit("Repeating detail fills run", () => {
          updateDetailItem(sourceId, item.id,
            { count: undefined } as Partial<DetailItem>);
        });
        return;
      }
      const v = Number(text);
      if (!Number.isInteger(v) || v < 1 || v > 500) {
        footerStatus("Not changed: enter a whole count from 1 to 500, or empty to fill");
        countInput.value = item.count ? String(item.count) : "";
        return;
      }
      commit("Change repeating count", () => {
        updateDetailItem(sourceId, item.id, { count: v } as Partial<DetailItem>);
      });
    };
    row("Count", countInput);
    note(`${repeatingDetailCount(item)} copies drawn. Spacing is frame millimetres along the run.`);
  }
  if (item.kind === "break-line") {
    const styleSel = document.createElement("select");
    styleSel.style.cssText = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";
    for (const [value, label] of [["zigzag", "Zigzag"], ["s", "S break"]] as const) {
      const o = document.createElement("option");
      o.value = value; o.textContent = label;
      o.selected = item.style === value;
      styleSel.appendChild(o);
    }
    styleSel.onchange = () => commit("Change break style", () => {
      updateDetailItem(sourceId, item.id,
        { style: styleSel.value } as Partial<DetailItem>);
    });
    row("Style", styleSel);
    row("Size (paper mm)", numInput(
      item.sizeMm ?? 3, (v) => v >= 0.5 && v <= 30, "a size from 0.5 to 30 mm",
      (v) => commit("Change break size", () => {
        updateDetailItem(sourceId, item.id, { sizeMm: v } as Partial<DetailItem>);
      }),
    ));
  }
  if (item.kind === "north-arrow") {
    row("Diameter (paper mm)", numInput(
      item.sizeMm ?? 16, (v) => v >= 4 && v <= 80,
      "a diameter from 4 to 80 mm",
      (v) => commit("Resize north arrow", () => {
        updateDetailItem(sourceId, item.id, { sizeMm: v } as Partial<DetailItem>);
      }),
    ));
    note("The needle follows True North live; drag to move it. It prints on sheets and in PDF.");
  }
  if (item.kind === "view-reference") {
    const targetSel = document.createElement("select");
    targetSel.style.cssText = "width:100%;border:1px solid #d1d5db;padding:4px;font:12px system-ui;background:#fff";
    if (!getView(item.targetViewId)) {
      const o = document.createElement("option");
      o.value = item.targetViewId; o.textContent = "(view deleted)";
      o.selected = true;
      targetSel.appendChild(o);
    }
    for (const v of listViews()) {
      if (v.id === viewId) continue;
      const o = document.createElement("option");
      o.value = v.id; o.textContent = v.name;
      o.selected = v.id === item.targetViewId;
      targetSel.appendChild(o);
    }
    targetSel.onchange = () => commit("Retarget view reference", () => {
      updateDetailItem(sourceId, item.id,
        { targetViewId: targetSel.value } as Partial<DetailItem>);
    });
    row("References", targetSel);
    const label = resolveViewReferenceLabel(
      item.targetViewId, listSheets(), (id) => getView(id)?.name ?? null,
    );
    note(label.deleted
      ? "The referenced view was deleted; the bubble prints dashed until retargeted or deleted."
      : label.crossRef !== "not on sheet"
        ? `Prints "${label.crossRef}" — updates live if the view moves sheets.`
        : "The referenced view is not on a sheet yet; the bubble says so until it is placed.");
  }
  if (item.kind === "drafting-dimension") {
    row("Offset (paper mm)", numInput(
      item.offsetMm, (v) => v !== 0 && Math.abs(v) <= 100,
      "a non-zero offset within 100 mm",
      (v) => commit("Change dimension offset", () => {
        updateDetailItem(sourceId, item.id,
          { offsetMm: v } as Partial<DetailItem>);
      }),
    ));
    note("Measures the frame distance at true size, never the paper distance.");
  }
  if (item.kind === "line") {
    note("Drag to move. Detail lines print on sheets and in PDF under VG Detail Items.");
  }

  section("Edit");
  const wrap = document.createElement("div");
  wrap.style.cssText = "padding:8px 12px;display:flex;gap:8px;flex-wrap:wrap";
  wrap.appendChild(btn("Hide in this view", () => {
    hideAnnotationInView(viewId, item.id);
    planDetailItemSel = null;
    markPlanDimsDirty();
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus("Hidden in this view only - Unhide All in view properties brings it back");
  }));
  wrap.appendChild(btn("Delete", () => {
    commit("Delete detail item", () => {
      removeDetailItem(sourceId, item.id);
    });
    planDetailItemSel = null;
    renderPlanProperties();
    footerStatus("Detail item deleted - Ctrl+Z undo");
  }, true));
  planPropsBody.appendChild(wrap);
}

function renderPlanProperties() {
  // A selected detail item owns the panel (Batch 5 Wave 4).
  if (planDetailItemSel && !isPlanOverrideToolActive()) {
    const item = getDetailItems(annoSourceViewId())
      .find((i) => i.id === planDetailItemSel);
    if (item) { renderDetailItemProperties(item); return; }
    planDetailItemSel = null;
  }
  // A selected placed dimension owns the panel (Batch 5 Wave 1):
  // type, override, EQ, lock and chain references edit here.
  if (planDimSel && planDims.includes(planDimSel) && !isPlanOverrideToolActive()) {
    renderDimensionProperties(planDimSel);
    return;
  }
  // A selected text note owns the panel (Batch 5 Wave 2): content,
  // type, alignment, wrap width and leader edit here.
  if (planAnnoSel?.kind === "note" && planNotes.includes(planAnnoSel.obj as PlanNote)
    && !isPlanOverrideToolActive()) {
    renderNoteProperties(planAnnoSel.obj as PlanNote);
    return;
  }
  // A selected tag owns the panel (Batch 5 Wave 3): type,
  // orientation and leader edit here. Before this a selected tag
  // fell through to the element/view properties and could only be
  // dragged, double-clicked or deleted.
  if (planAnnoSel?.kind === "tag" && planTags.includes(planAnnoSel.obj as PlanTag)
    && !isPlanOverrideToolActive()) {
    renderTagProperties(planAnnoSel.obj as PlanTag);
    return;
  }
  planPropsBody.innerHTML = "";
  let typeKey = planLinearType as string;
  let el: any = null;
  if (planMode === "point") typeKey = planPointType;
  if (planMode === "dim" || planMode === "tag" || planMode === "text") typeKey = "wall";
  if (planSelectedId) {
    try {
      // dynamic import avoided — getElements from window cache via async earlier
    } catch { /* */ }
  }
  // Use sync path via stored selection. Multi-select shows a compact summary.
  const selectedEls = ((obsPlanSelectedEls ?? []) as any[]).filter((x) => planSelectedIds.has(x.id));
  const sel = obsPlanSelectedEl;
  if (selectedEls.length > 1) {
    planPropsHeader.innerHTML = `<span style="flex:1">${selectedEls.length} elements selected</span>`;
    const info = document.createElement("div");
    info.style.cssText = "padding:12px;color:#374151;line-height:1.5";
    info.innerHTML = `<b>Multiple selection</b><br>Ctrl + Left Click adds/removes elements.<br><span style="color:#6b7280">Use Properties after reducing to one element for instance parameters.</span>`;
    planPropsBody.appendChild(info);
    appendElementOverrideButton([...planSelectedIds]);
    return;
  }
  if (sel) {
    el = sel;
    typeKey = el.type;
  }

  // G9: with nothing selected and no placement tool active, the panel
  // shows the VIEW's properties (Level, View Scale, Underlay, View
  // Range) — as Revit does. Previously the view panel only appeared in
  // pan/navigate modes, so in the normal Select mode the Underlay control
  // was unreachable. Placement tools (linear/point/dim/tag/text/region —
  // the same set isPlanOverrideToolActive covers) keep showing their type
  // defaults while armed.
  if (!el && !isPlanOverrideToolActive()) {
    renderPlanViewProperties();
    return;
  }

  const schema = getSchema(typeKey);
  // The header is "Basic Wall (type defaults)" or "Basic Wall · Wall 1": the
  // schema label goes through domT, the element's own name never does.
  const schemaLabel = schema?.label ? domT(schema.label) : typeKey;
  const title = el
    ? `${schemaLabel} · ${el.name ?? el.id}`
    : `${schemaLabel} (${domT("type defaults")})`;
  planPropsHeader.innerHTML = `<span style="flex:1">${escapeHtml(title)}</span>`;

  if (!schema) {
    planPropsBody.innerHTML = `<div style="padding:12px;color:#6b7280">No schema for ${escapeHtml(typeKey)}</div>`;
    return;
  }

  for (const group of schema.groups) {
    const fields = schema.fields.filter((f) => f.group === group);
    if (!fields.length) continue;
    const gh = document.createElement("div");
    gh.style.cssText =
      "padding:6px 12px;background:#dbeafe;color:#1e3a8a;font-weight:600;font-size:11px;border-bottom:1px solid #bfdbfe";
    gh.textContent = domT(group);
    planPropsBody.appendChild(gh);

    for (const field of fields) {
      const row = document.createElement("div");
      row.style.cssText =
        "display:grid;grid-template-columns:1fr 1fr;gap:0;border-bottom:1px solid #e5e7eb;min-height:28px";
      const lab = document.createElement("div");
      lab.style.cssText = "padding:5px 10px;color:#374151;display:flex;align-items:center;background:#f9fafb";
      lab.textContent = domT(field.label) + (field.unit ? ` (${field.unit})` : "");
      const cell = document.createElement("div");
      cell.style.cssText = "padding:2px 6px;display:flex;align-items:center;background:#fff";

      let input: HTMLElement;
      const val = planFieldValue(field, el, typeKey);
      if (field.readOnly) {
        const ro = document.createElement("div");
        ro.textContent = val === "" ? "\u2014" : val;
        ro.style.cssText = "width:100%;padding:3px 4px;font:12px system-ui;color:#6b7280;background:#f3f4f6;min-height:18px";
        input = ro;
      } else if (field.type === "select" && field.options) {
        const sel = document.createElement("select");
        sel.style.cssText = "width:100%;border:1px solid #e5e7eb;padding:3px;font:12px system-ui;background:#fff";
        for (const o of field.options) {
          const opt = document.createElement("option");
          opt.value = o.value;
          opt.textContent = o.label;
          if (o.value === val) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.onchange = () => applyPlanField(field, sel.value, el, typeKey);
        input = sel;
      } else if (field.type === "boolean") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = val === "true" || val === "1";
        cb.onchange = () => applyPlanField(field, cb.checked ? "true" : "false", el, typeKey);
        input = cb;
      } else if (field.type === "color") {
        const c = document.createElement("input");
        c.type = "color";
        c.value = val && val.startsWith("#") ? val : "#94a3b8";
        c.oninput = () => applyPlanField(field, c.value, el, typeKey);
        input = c;
      } else {
        const inp = document.createElement("input");
        inp.type = field.type === "number" ? "number" : "text";
        if (field.step) inp.step = String(field.step);
        if (field.min != null) inp.min = String(field.min);
        inp.value = val;
        inp.style.cssText = "width:100%;border:1px solid transparent;padding:3px 4px;font:12px system-ui;background:transparent";
        inp.onfocus = () => { inp.style.borderColor = "#2563eb"; inp.style.background = "#eff6ff"; };
        inp.onblur = () => {
          inp.style.borderColor = "transparent";
          inp.style.background = "transparent";
          applyPlanField(field, inp.value, el, typeKey);
        };
        inp.onchange = () => applyPlanField(field, inp.value, el, typeKey);
        input = inp;
      }
      cell.appendChild(input);
      row.append(lab, cell);
      planPropsBody.appendChild(row);
    }
  }
  if (el) appendElementOverrideButton([el.id]);
}

async function applyPlanField(field: PropertyField, raw: string, el: any, typeKey: string) {
  try {
    if (!el) {
      // Type defaults ? placement options
      if (field.key === "thickness" || field.key === "width") {
        planWidth = Number(raw) || planWidth;
        syncPlanLenInputs();
      }
      if (field.key === "height") {
        planHeight = Number(raw) || planHeight;
        syncPlanLenInputs();
      }
      if (field.key === "elevation") {
        planElevOffset = Number(raw) || 0;
        syncPlanLenInputs();
      }
      // Persist type defaults
      try {
        const auth = await import("./authoring");
        if ((auth as any).setTypeDefault) {
          (auth as any).setTypeDefault(typeKey, field.key, field.type === "number" ? Number(raw) : raw, field.target);
        }
      } catch { /* */ }
      return;
    }
    // Edit selected element
    if (field.key === "bendRadius" && el.type === "fitting") {
      const auth = await import("./authoring");
      const ok = (auth as any).setElbowBendRadius?.(el.id, Number(raw));
      if (ok === false) footerStatus("Bend radius too large for the connected runs");
      await regenerate();
      renderPlanProperties();
      return;
    }
    if (field.target === "root") (el as any)[field.key] = field.type === "number" ? Number(raw) : raw;
    else if (field.target === "params") {
      (el.params as any)[field.key] = field.type === "number" ? Number(raw) : raw;
      if (field.key === "thickness") planWidth = Number(raw) || planWidth;
      if (field.key === "height") planHeight = Number(raw) || planHeight;
    } else {
      if (!el.properties) el.properties = {};
      el.properties[field.key] = field.type === "number" ? Number(raw) : raw;
    }
    const auth = await import("./authoring");
    auth.rebuildAuthored?.();
    await regenerate();
  } catch (err) {
    console.warn("[plan] apply field", err);
  }
}

applyBtn.onclick = () => {
  renderPlanProperties();
  footerStatus("Properties applied");
};

/** Replace the plan selection with `ids` and sync it to the authored selection. */
function setPlanSelectedIds(ids: readonly string[]): void {
  // Remember the selection before this change for Select Previous.
  // No-op when nothing actually changes, and never while a restore is applying.
  if (!restoringPlanPrevious) {
    const changed =
      ids.length !== planSelectedIds.size || ids.some((id) => !planSelectedIds.has(id));
    if (changed) planPreviousSelection.note([...planSelectedIds]);
  }
  planSelectedIds.clear();
  for (const id of ids) planSelectedIds.add(id);
  planSelectedId = planSelectedIds.size === 1 ? [...planSelectedIds][0] : null;
  const selected = (authoredCache as any[]).filter((x) => planSelectedIds.has(x.id));
  obsPlanSelectedEl = selected.length === 1 ? selected[0] : null;
  obsPlanSelectedEls = selected;
  try {
    obsAuthoredSelectionBridge?.(selected.map((x) => x.id));
  } catch { /* selection bridge optional */ }
  renderPlanProperties();
  requestPlanRender();
}

function setPlanSelectedElement(el: any | null, mode: "replace" | "add" | "toggle" | "remove" = "replace") {
  // The plan canvas shares the same category policy as 3D picking.
  if (el && !selection.matchesAuthoredCategoryFilter(el.type, el.properties)) el = null;
  if (el) { planDimSel = null; planAnnoSel = null; }
  // Revit click semantics (shared rule): Ctrl/Cmd adds, Shift removes,
  // plain click replaces. Ctrl no longer toggles off an already-selected
  // element — that now belongs to Shift, matching Revit and the 3D path.
  if (mode === "replace") {
    setPlanSelectedIds(el?.id ? [el.id] : []);
  } else if (el?.id) {
    setPlanSelectedIds([...applyClickToSet(planSelectedIds, el.id, mode)]);
  }
}

/**
 * Revit "Select Previous" for the plan: restore the plan selection in
 * place before the last change (swap, so a second press toggles back).
 * Returns false when there is nothing to restore. Exposed as
 * ctx.features.planSelectPrevious so the global Ctrl+Left command delegates here
 * while the plan is open.
 */
function selectPlanPrevious(): boolean {
  const prev = planPreviousSelection.restore([...planSelectedIds]);
  if (!prev) {
    footerStatus("Select Previous: no previous selection");
    return false;
  }
  restoringPlanPrevious = true;
  try {
    setPlanSelectedIds(prev);
  } finally {
    restoringPlanPrevious = false;
  }
  footerStatus(
    planSelectedIds.size > 1
      ? `Previous selection restored · ${planSelectedIds.size} elements selected`
      : planSelectedIds.size === 1
        ? `Previous selection restored · 1 element selected`
        : "Previous selection restored · nothing selected",
  );
  return true;
}

/** Mirror the current authored selection back into the plan set (after Filter / Select All Instances). */
async function syncPlanSelectionFromAuthored(): Promise<void> {
  try {
    const m = await import("./authoring");
    const ids = m.getSelectedIds().filter((id) => (authoredCache as any[]).some((x) => x.id === id));
    setPlanSelectedIds(ids);
  } catch { /* authoring bridge is optional */ }
}

/** Filter dialog over the current (mixed) selection; mirrors the result into the plan. */
async function openPlanFilterDialog(): Promise<void> {
  try {
    const { openSelectionFilterDialog } = await import("./selection-filter-dialog");
    const kept = await openSelectionFilterDialog();
    if (kept == null) return;
    await syncPlanSelectionFromAuthored();
    footerStatus(
      planSelectedIds.size > 1 ? `Filter applied · ${planSelectedIds.size} elements selected`
      : planSelectedIds.size === 1 ? "Filter applied · 1 element selected"
      : "Filter applied · nothing selected",
    );
  } catch (err) {
    console.warn("[plan] filter dialog failed", err);
  }
}

/** Select All Instances, restricted to the elements visible in this plan view when known. */
async function selectPlanAllInstances(): Promise<void> {
  try {
    const { selectAllInstancesCombined } = await import("./selection-filter-dialog");
    const visible = planVisibleAuthoredIds();
    const authoredIds = new Set((authoredCache as any[]).map((x) => x.id));
    const visibleAuthored = new Set([...visible].filter((id) => authoredIds.has(id)));
    const visibleFragments = new Set([...visible].filter((id) => !authoredIds.has(id)));
    // No rendered-source ids (e.g. before the first render): fall back to
    // entire-project scope rather than selecting nothing.
    const n = visibleAuthored.size || visibleFragments.size
      ? await selectAllInstancesCombined({ scope: "view", visibleAuthoredIds: visibleAuthored, visibleFragmentKeys: visibleFragments })
      : await selectAllInstancesCombined({ scope: "project" });
    if (!n) return;
    await syncPlanSelectionFromAuthored();
    footerStatus(
      planSelectedIds.size > 1 ? `Select All Instances · ${planSelectedIds.size} elements selected`
      : planSelectedIds.size === 1 ? "Select All Instances · 1 element selected"
      : "Select All Instances · nothing selected",
    );
  } catch (err) {
    console.warn("[plan] select all instances failed", err);
  }
}

obsAuthoredSelectionBridge = (ids: string[]) => {
  try { void import("./authoring").then((m) => m.setSelectedAuthored(ids, "replace")); } catch { /* optional */ }
};

function nearestAuthoredAt(hit: { x: number; z: number }): { element: any | null; distance: number } {
  const els = authoredCache as any[];
  let best: any = null;
  let bestD = 1.25; // meters — generous so thick ducts/walls are easy to click
  for (const el of els) {
    if (!selection.matchesAuthoredCategoryFilter(el?.type ?? "", el?.properties)) continue;
    const p = el?.params ?? {};
    const half = Math.max(0.04, Number(p.thickness ?? p.width ?? 0.2) * 0.55);
    if (p.start && p.end) {
      const ax = p.start[0], az = p.start[1], bx = p.end[0], bz = p.end[1];
      const dx = bx - ax, dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      let t = ((hit.x - ax) * dx + (hit.z - az) * dz) / l2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + t * dx, pz = az + t * dz;
      const d = Math.hypot(hit.x - px, hit.z - pz) - half;
      if (d < bestD) { bestD = d; best = el; }
    } else if (p.point) {
      const d = Math.hypot(hit.x - p.point[0], hit.z - p.point[1]) - half;
      if (d < bestD) { bestD = d; best = el; }
    } else if (Array.isArray(p.polygon) && p.polygon.length) {
      // Point in / near polygon bbox
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const v of p.polygon) {
        if (v[0] < minX) minX = v[0]; if (v[0] > maxX) maxX = v[0];
        if (v[1] < minZ) minZ = v[1]; if (v[1] > maxZ) maxZ = v[1];
      }
      if (hit.x >= minX - half && hit.x <= maxX + half && hit.z >= minZ - half && hit.z <= maxZ + half) {
        const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
        const d = Math.hypot(hit.x - cx, hit.z - cz);
        if (d < bestD) { bestD = d; best = el; }
      }
    }
  }
  if (bestD > 0.85) return { element: null, distance: bestD };
  return { element: best, distance: Math.max(0, bestD) };
}



function linearBoundaryCandidate(el: any, point: { x: number; z: number }) {
  const p = el?.params ?? {};
  if (!p.start || !p.end) return null;
  const [ax, az] = p.start, [bx, bz] = p.end;
  const dx = bx - ax, dz = bz - az;
  const L = Math.hypot(dx, dz);
  if (L < 1e-6) return null;
  const ux = dx / L, uz = dz / L;
  const nx = -uz, nz = ux;
  const half = Math.max(0.01, Number(p.thickness ?? p.width ?? 0.2) / 2);
  const qx = point.x - ax, qz = point.z - az;
  const tRaw = (qx * ux + qz * uz) / L;
  const nRaw = qx * nx + qz * nz;
  const t = Math.max(0, Math.min(1, tRaw));
  const sideT = Math.max(0, Math.min(1, tRaw));
  const sideLeft = { x: ax + ux * (sideT * L) + nx * half, z: az + uz * (sideT * L) + nz * half };
  const sideRight = { x: ax + ux * (sideT * L) - nx * half, z: az + uz * (sideT * L) - nz * half };
  const startN = Math.max(-half, Math.min(half, nRaw));
  const startPt = { x: ax + nx * startN, z: az + nz * startN };
  const endPt = { x: bx + nx * startN, z: bz + nz * startN };
  const cands = [
    { point: sideLeft, distance: Math.hypot(point.x - sideLeft.x, point.z - sideLeft.z), ref: { elementId: String(el.id), kind: "linear-side" as const, t: sideT, side: "left" as const } },
    { point: sideRight, distance: Math.hypot(point.x - sideRight.x, point.z - sideRight.z), ref: { elementId: String(el.id), kind: "linear-side" as const, t: sideT, side: "right" as const } },
    { point: startPt, distance: Math.hypot(point.x - startPt.x, point.z - startPt.z), ref: { elementId: String(el.id), kind: "linear-cap" as const, t: 0, n: startN, side: "start" as const } },
    { point: endPt, distance: Math.hypot(point.x - endPt.x, point.z - endPt.z), ref: { elementId: String(el.id), kind: "linear-cap" as const, t: 1, n: startN, side: "end" as const } },
  ];
  cands.sort((a,b)=>a.distance-b.distance);
  return cands[0] ?? null;
}

function pointBoundaryCandidate(el: any, point: { x: number; z: number }) {
  const p = el?.params ?? {};
  if (!p.point) return null;
  const cx = Number(p.point[0]), cz = Number(p.point[1]);
  const halfW = Math.max(0.01, Number(p.width ?? p.thickness ?? 0.3) / 2);
  const halfD = Math.max(0.01, Number(p.depth ?? p.thickness ?? p.width ?? 0.3) / 2);
  const cands = [
    { point: {x: cx-halfW,z: cz}, distance: Math.hypot(point.x-(cx-halfW),point.z-cz), ref: {elementId:String(el.id),kind:"point-edge" as const,dx:-halfW,dz:0,side:"left" as const}},
    { point: {x: cx+halfW,z: cz}, distance: Math.hypot(point.x-(cx+halfW),point.z-cz), ref: {elementId:String(el.id),kind:"point-edge" as const,dx:halfW,dz:0,side:"right" as const}},
    { point: {x: cx,z: cz-halfD}, distance: Math.hypot(point.x-cx,point.z-(cz-halfD)), ref: {elementId:String(el.id),kind:"point-edge" as const,dx:0,dz:-halfD,side:"bottom" as const}},
    { point: {x: cx,z: cz+halfD}, distance: Math.hypot(point.x-cx,point.z-(cz+halfD)), ref: {elementId:String(el.id),kind:"point-edge" as const,dx:0,dz:halfD,side:"top" as const}},
    { point: {x: cx-halfW,z: cz-halfD}, distance: Math.hypot(point.x-(cx-halfW),point.z-(cz-halfD)), ref: {elementId:String(el.id),kind:"point-corner" as const,dx:-halfW,dz:-halfD}},
    { point: {x: cx+halfW,z: cz-halfD}, distance: Math.hypot(point.x-(cx+halfW),point.z-(cz-halfD)), ref: {elementId:String(el.id),kind:"point-corner" as const,dx:halfW,dz:-halfD}},
    { point: {x: cx+halfW,z: cz+halfD}, distance: Math.hypot(point.x-(cx+halfW),point.z-(cz+halfD)), ref: {elementId:String(el.id),kind:"point-corner" as const,dx:halfW,dz:halfD}},
    { point: {x: cx-halfW,z: cz+halfD}, distance: Math.hypot(point.x-(cx-halfW),point.z-(cz+halfD)), ref: {elementId:String(el.id),kind:"point-corner" as const,dx:-halfW,dz:halfD}},
  ];
  cands.sort((a,b)=>a.distance-b.distance);
  return cands[0] ?? null;
}

let __synthSnapCache: { at: number; els: any[] } | null = null;

/** Tab cycles through overlapping snap points under the cursor (reset when the cursor moves away). */
let planSnapCycle = 0;
let planSnapCycleAt: { x: number; z: number } | null = null;

/**
 * G3 — Tab-cycle through overlapping elements at hover in select mode.
 * The stack is built from `authoredElementsAt` (same acceptance threshold
 * as `nearestAuthoredAt`, so Tab cycles exactly what a click could pick).
 * `planTabCycleId` is the amber pre-highlight drawn by renderPlan; it is
 * not a selection until the user clicks, which then selects the cycled
 * element instead of the topmost hit.
 */
const planTabCycle = createSelectionCycle();
let planTabCyclePoint: { x: number; z: number } | null = null;
let planTabCycleId: string | null = null;

function resetPlanTabCycle(): boolean {
  if (planTabCycle.count === 0 && !planTabCycleId) return false;
  planTabCycle.reset();
  planTabCyclePoint = null;
  planTabCycleId = null;
  return true;
}

/** The authored element the cycle currently pre-highlights, if Tab moved it off the top hit. */
function planTabCycleCurrentElement(): any | null {
  const cur = planTabCycle.cycled ? planTabCycle.current() : null;
  if (!cur?.authoredId) return null;
  return (authoredCache as any[]).find((x) => String(x.id) === cur.authoredId) ?? null;
}
function resetSnapCycleIfMoved(p: { x: number; z: number }): void {
  const tol = worldPerPixel() * 6;
  if (!planSnapCycleAt || Math.hypot(planSnapCycleAt.x - p.x, planSnapCycleAt.z - p.z) > tol) {
    planSnapCycle = 0;
    planSnapCycleAt = { x: p.x, z: p.z };
  }
}

/**
 * Authored elements for the feature snapper (dim boundaries + G14
 * override snaps): live authoring elements, the authored cache, or —
 * for plan-only models — synthetic wall elements rebuilt from the plan
 * segments. Extracted verbatim from findDimensionBoundary so both
 * callers share one source (and one synth cache).
 */
function getPlanSnapElements(): any[] {
  const auth: any = (ctx.features as any).authoring;
  let els: any[] = [];
  try {
    if (auth?.getElements) els = auth.getElements();
  } catch { /* */ }
  if (!els.length) {
    els = authoredCache as any[];
  }

  if (!els.length && currentPlan && currentPlan.segments.length) {
    if (!__synthSnapCache || __synthSnapCache.at !== currentPlan.generatedAt) {
      const synth: any[] = [];
      let sid = 0;
      // Identity comes from the model, not from the segment's position in the
      // list. Every plan segment carries the element it was cut from
      // (`PlanSegment.source`), so a synthetic wall is that element: picking it
      // selects the real object, and a saved dimension reference names a real
      // object instead of list slot 97, which moved whenever the cut changed.
      // A wall cut into several pieces gets `source#k` per piece, and keeps the
      // old `synth-N` slot as an alias so projects saved before this still
      // resolve.
      const seen = new Map<string, number>();
      for (const seg of currentPlan.segments) {
        // A grid line is a boundary a dimension can measure to: the reference names
      // the grid by id, so the dimension follows it when the grid moves.
        const src = seg.source ? String(seg.source) : "";
        const k = src ? (seen.get(src) ?? 0) : 0;
        if (src) seen.set(src, k + 1);
        const slot = "synth-" + sid++;
        synth.push({
          id: src ? (k === 0 ? src : src + "#" + k) : slot,
          sourceId: src || undefined,
          aliases: [slot],
          type: "wall",
          name: "IFC segment",
          params: {
            start: [seg.x1, seg.z1],
            end: [seg.x2, seg.z2],
            height: 0,
            thickness: 0.15,
            elevation: 0,
          },
        });
      }
      __synthSnapCache = { at: currentPlan.generatedAt, els: synth };
    }
    els = __synthSnapCache.els;
  }

  if (els.length) {
    authoredCache = els;
  }
  return els;
}

/** Feature-snap tolerance in world metres, as findDimensionBoundary computes it. */
function planFeatureTolerance(): number {
  const view = currentPlan;
  const zoomW = view ? ((view.bounds.maxX - view.bounds.minX) + 6) / effectiveZoom() : 20;
  const pixelWorldTol = zoomW / 800;
  return Math.max(0.15, pixelWorldTol * 14);
}

/**
 * G14 override snap for placement modes: the feature snapper restricted
 * to the armed override kind. Null when no override is armed or when no
 * candidate of that kind is within tolerance (Revit: with an override
 * active, only that snap type is considered — anything else is no snap).
 */
function findPlanOverrideSnap(w: { x: number; z: number }): { x: number; z: number; kind: string; label?: string } | null {
  const kind = planSnapOverride.active as PlanSnapOverrideKind | null;
  if (!kind) return null;
  const els = getPlanSnapElements();
  if (!els.length) return null;
  const hit = findPlanFeatureSnap(els, w.x, w.z, planFeatureTolerance(), 0, kind);
  if (!hit) return null;
  return { x: hit.x, z: hit.z, kind: hit.kind, label: hit.label };
}

function findDimensionBoundary(point: { x: number; z: number }) {
  const els = getPlanSnapElements();

  if (!els.length) return null;

  const featureTol = planFeatureTolerance();

  const hit = findPlanFeatureSnap(els, point.x, point.z, featureTol, planSnapCycle, planSnapOverride.active as PlanSnapOverrideKind | undefined);
  if (hit && hit.ref) {
    return {
      point: { x: hit.x, z: hit.z },
      ref: hit.ref,
      distance: hit.distance,
      kind: hit.kind,
      label: hit.label,
      color: hit.color,
      alt: hit.alt,
    };
  }
  // G14: with an override armed, the untyped boundary fallback must NOT
  // fire — it would snap to a point that is not of the override kind.
  if (planSnapOverride.active) return null;

  let best: { point: { x: number; z: number }; ref: PlanDimensionRef; distance: number } | null = null;
  const tol = Math.max(0.18, 0.008 * Math.max(currentPlan?.bounds.maxX ?? 10, currentPlan?.bounds.maxZ ?? 10));
  for (const el of els) {
    if (!el?.id) continue;
    const c = el.params?.start && el.params?.end
      ? linearBoundaryCandidate(el, point)
      : pointBoundaryCandidate(el, point);
    if (!c || c.distance > tol) continue;
    if (!best || c.distance < best.distance) best = c as any;
  }
  if (!best && currentPlan) {
    for (const seg of currentPlan.segments) {
      // A grid line is a boundary a dimension can measure to: the reference names
      // the grid by id, so the dimension follows it when the grid moves.
      const ax = seg.x1, az = seg.z1, bx = seg.x2, bz = seg.z2;
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      let t = ((point.x - ax) * dx + (point.z - az) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const q = { x: ax + t * dx, z: az + t * dz };
      const d = Math.hypot(point.x - q.x, point.z - q.z);
      if (d <= tol && (!best || d < best.distance)) {
        best = {
          point: q,
          distance: d,
          ref: (seg.kind === "grid" && seg.gridId
            ? { kind: "grid-line", elementId: seg.gridId, x: q.x, z: q.z }
            : { kind: "static-boundary", x: q.x, z: q.z }) as any,
        };
      }
    }
  }
  // A wall the user can select has to be a wall they can dimension. The
  // tolerances above are about 0.2 m in world units, while the rest of the
  // panel picks with findNearestSegment's 0.8 m radius, so a click that
  // selected a wall was refused here with "dimensions cannot terminate in
  // empty space". Fall back to that same pick radius, measured on the element
  // list this function already holds, and snap to the nearest side of the
  // element the click landed on, keeping the element reference so the
  // dimension still follows the wall.
  if (!best) {
    const pickRadius = 0.8;
    let near: { el: any; d: number } | null = null;
    for (const el of els) {
      const p = el?.params;
      if (!p?.start || !p?.end) continue;
      const [ax, az] = p.start, [bx, bz] = p.end;
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      let t = ((point.x - ax) * dx + (point.z - az) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(point.x - (ax + t * dx), point.z - (az + t * dz));
      if (d <= pickRadius && (!near || d < near.d)) near = { el, d };
    }
    if (near) {
      const c = linearBoundaryCandidate(near.el, point);
      if (c) best = { point: c.point, distance: c.distance, ref: c.ref as any };
    }
  }
  return best;
}
function capturePlanDimensionRef(point: {x:number;z:number}): PlanDimensionRef | undefined {
  return findDimensionBoundary(point)?.ref;
}

/**
 * The element set a stored plan-dimension reference resolves against.
 *
 * Placement picks references against getPlanSnapElements() (authored elements,
 * else the synthetic walls the plan frame builds from its own cut segments).
 * Resolution has to read that same set: on a linked-IFC-only project there are
 * no authored elements, so resolving against authoredCache alone left every
 * dimension that was placed against a synthetic segment unresolved after a
 * reopen, and #743 then marked a live dimension as orphaned.
 */
function planDimResolveElements(): any[] {
  return getPlanSnapElements();
}

function resolvePlanDimensionRef(ref?: PlanDimensionRef): {x:number;z:number} | null {
  // One implementation, shared with the sheet: resolvePlanRef in plan-dim-geometry.
  return resolvePlanRef(ref as any, planDimResolveElements());
}

/** Dimension every column and wall: X and Y chains `offset` away from the model, plus overall rows. */
/** Picks for the interactive Auto Dimension (first edge, last edge). */
let planAutoPick: { p1?: { x: number; z: number; ref?: PlanDimensionRef }; p2?: { x: number; z: number; ref?: PlanDimensionRef }; axis?: "x" | "z" } | null = null;

function finishAutoRange(linePos?: number): void {
  const pk = planAutoPick;
  if (!pk?.p1 || !pk.p2 || !pk.axis) return;
  // Placement set, not the authored store: a linked-IFC plan has no authored
  // elements, so reading only that found nothing to dimension.
  const els: any[] = getPlanSnapElements();
  const res = buildRangeDimension(els, { axis: pk.axis, p1: pk.p1 as any, p2: pk.p2 as any, linePos, offset: 0.5, stack: 0.5 });
  planAutoPick = null;
  if (!res.length) { footerStatus("Auto Dimension: nothing between those edges - pick the first edge again"); return; }
  const beforeSnap = dimSnapshot();
  const cMain = newChainId(), cAll = newChainId();
  for (const r of res) {
    planDims.push({
      viewId: annoSourceViewId(),
      typeId: activeDimensionStyleId,
      x1: r.x1, z1: r.z1, x2: r.x2, z2: r.z2, style: "linear", offsetMm: getDimensionStyle().offsetMm,
      ref1: r.ref1 as PlanDimensionRef, ref2: r.ref2 as PlanDimensionRef,
      axis: r.axis, linePos: r.linePos, chainId: r.overall ? cAll : cMain,
    });
  }
  recordDims("Auto dimension", beforeSnap);
  if (currentPlan) renderPlan(currentPlan);
  const n = res.filter((r) => !r.overall).length;
  footerStatus(`${domT("Auto Dimension:")} ${n} ${domT("dimension(s) + overall - pick the next first edge (Esc = Select)")}`);
}

function handleAutoDimClick(w: { x: number; z: number }): void {
  const hit = findDimensionBoundary(w);
  const pt = hit ? { x: hit.point.x, z: hit.point.z, ref: hit.ref as PlanDimensionRef } : { x: w.x, z: w.z };
  if (!planAutoPick || (!planAutoPick.p1)) {
    planAutoPick = { p1: pt };
    planDrawStart = { x: pt.x, z: pt.z };
    footerStatus("Auto Dimension: pick the LAST edge");
    return;
  }
  if (!planAutoPick.p2) {
    const dx = pt.x - planAutoPick.p1.x, dz = pt.z - planAutoPick.p1.z;
    if (Math.hypot(dx, dz) < 0.02) { footerStatus("Auto Dimension: last edge is the same as the first - pick another"); return; }
    planAutoPick.p2 = pt;
    planAutoPick.axis = Math.abs(dx) >= Math.abs(dz) ? "x" : "z";
    footerStatus(`${domT("Auto Dimension")} (${planAutoPick.axis === "x" ? domT("horizontal") : domT("vertical")}): ${domT("click to place the dimension line, or Enter for 50 cm outside")}`);
    return;
  }
  finishAutoRange(planAutoPick.axis === "x" ? w.z : w.x);
  planDrawStart = null;
}

async function runAutoDimension(): Promise<void> {
  try {
    const raw = await promptLine("Auto Dimension", "Distance from the outermost column / wall (cm)", "50");
    if (raw == null) return;
    const cm = parseFloat(raw);
    if (!Number.isFinite(cm) || cm < 0) { footerStatus("Auto Dimension: invalid distance"); return; }
    const els: any[] = getPlanSnapElements();
    // The label has to fit in the gap it measures, so the chain is built with
    // the annotation text height it will print at: gaps too narrow for a
    // readable number are left to the overall dimension, and the rows are
    // spaced for two rows of text.
    const res = buildAutoDimensions(els, {
      offset: cm / 100, stack: cm / 100, categories: ["column", "wall"],
      textHeight: paperMmToWorld(getDimensionStyle().textSize),
    });
    if (!res.length) { footerStatus("Auto Dimension: no columns or walls found"); return; }
    const beforeSnap = dimSnapshot();
    for (let i = planDims.length - 1; i >= 0; i--) if (planDims[i].auto) planDims.splice(i, 1);
    const cids: Record<string, string> = {};
    for (const r of res) {
      const key = r.axis + (r.overall ? "o" : "");
      planDims.push({
        viewId: annoSourceViewId(),
        typeId: activeDimensionStyleId,
        x1: r.x1, z1: r.z1, x2: r.x2, z2: r.z2, style: "linear", offsetMm: getDimensionStyle().offsetMm,
        ref1: r.ref1 as PlanDimensionRef, ref2: r.ref2 as PlanDimensionRef,
        axis: r.axis, linePos: r.linePos, auto: true, chainId: (cids[key] ??= newChainId()),
      });
    }
    recordDims("Dimension all", beforeSnap);
    if (currentPlan) renderPlan(currentPlan);
    const nx = res.filter((r) => r.axis === "x" && !r.overall).length, nz = res.filter((r) => r.axis === "z" && !r.overall).length;
    footerStatus(`${domT("Auto Dimension:")} ${nx} X + ${nz} Y ${domT("dimensions at")} ${cm} cm ${domT("(plus overall rows)")}`);
    planMode = "select";
  } catch (err) {
    console.warn("[plan] auto dimension", err);
  }
}

function formatPlanDimension(meters: number, style = getDimensionStyle()): string {
  if (style.unit === "ft-in") return units.formatLength(meters, { unit: "ft-in" });
  const factor = style.unit === "m" ? 1
    : style.unit === "cm" ? 100
    : style.unit === "in" ? 1 / 0.0254
    : style.unit === "ft" ? 1 / 0.3048
    : 1000;
  const value = meters * factor;
  const suffix = style.unit === "in" ? '"' : style.unit === "ft" ? "'" : (style.unit === "mm" ? "" : ` ${style.unit}`);
  return value.toFixed(style.precision) + suffix;
}

/** BIM-like annotation paper scale: a 2.5 mm text at 1:100 is 0.25 m in model space. */
function paperMmToWorld(mm: number): number {
  // G9: single source of truth lives in plan-view-controls (unit-tested);
  // the renderer honours every listed scale through this factor.
  return paperMmToWorldForScale(mm, planViewScale);
}

function dimensionWorldTextSize(style = getDimensionStyle()): number {
  return paperMmToWorld(style.textSize);
}

function dimensionWorldStroke(style = getDimensionStyle()): number {
  const weightFactor = Math.min(4, Math.max(0.4, style.lineWeightPt / 0.18));
  return Math.max(0.0015, paperMmToWorld(style.textSize * 0.18) * weightFactor);
}

function makeSvgText(x: number, y: number, text: string, style: DimensionStyle, _dimScale: number): SVGTextElement {
  const lab = document.createElementNS("http://www.w3.org/2000/svg", "text");
  lab.setAttribute("x", String(x)); lab.setAttribute("y", String(y));
  lab.setAttribute("fill", style.color);
  lab.setAttribute("font-size", String(dimensionWorldTextSize(style)));
  lab.setAttribute("font-family", "Arial, system-ui, sans-serif");
  lab.setAttribute("font-weight", "500");
  lab.setAttribute("text-anchor", "middle");
  lab.setAttribute("dominant-baseline", "middle");
  lab.textContent = text;
  return lab;
}

/** G13 — the HTML input for an in-progress plan temp-dim edit (lives in
 *  canvasWrap, not in the SVG, so a plan re-render cannot destroy it). */
let planTempDimEdit: { spec: PlanTempDim; input: HTMLInputElement } | null = null;

function cancelPlanTempDimEdit(): void {
  if (!planTempDimEdit) return;
  const { input } = planTempDimEdit;
  // Clear state FIRST: removing a focused input fires blur synchronously,
  // which re-enters cancelPlanTempDimEdit (same guard as temp-dimensions-edit.ts).
  planTempDimEdit = null;
  input.onblur = null;
  try { input.remove(); } catch { /* already detached */ }
}

/**
 * G13 — open the in-place editor for a plan temp-dim label. The label shows
 * its value with explicit units ("4.000 m"), so the typed value round-trips
 * through parsePlanTempDimInput. Commit routes through
 * authoring.commitTempDimEdit — the same function the 3D editable overlay
 * calls — so the edit gets validation, one history step and constraint
 * re-solve instead of a second edit path.
 */
function beginPlanTempDimEdit(lab: SVGTextElement, spec: PlanTempDim): void {
  cancelPlanTempDimEdit();
  const wrapRect = canvasWrap.getBoundingClientRect();
  const r = lab.getBoundingClientRect();
  const input = document.createElement("input");
  input.type = "text";
  input.className = "obs-plan-temp-dim-input";
  input.setAttribute("data-obs-plan-temp-dim-input", spec.id);
  input.value = spec.label;
  input.style.cssText =
    `position:absolute;left:${r.left - wrapRect.left + r.width / 2}px;` +
    `top:${r.top - wrapRect.top + r.height / 2}px;transform:translate(-50%,-50%);width:110px;` +
    `background:#0c0e13;border:1px solid #38bdf8;border-radius:4px;color:#f8fafc;` +
    `font:600 11px/1.2 var(--font-mono,monospace);padding:3px 6px;z-index:30;`;
  input.onkeydown = async (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      const v = parsePlanTempDimInput(input.value);
      if (v === null) {
        input.style.borderColor = "#ef4444";
        input.focus(); input.select();
        window.setTimeout(() => { input.style.borderColor = "#38bdf8"; }, 450);
        return;
      }
      let ok = false;
      try {
        const auth = await import("./authoring");
        const elev = Number((obsPlanSelectedEl?.params as any)?.elevation ?? 0);
        ok = auth.commitTempDimEdit?.({
          id: spec.id,
          elementId: spec.elementId,
          param: spec.param,
          kind: spec.param === "length" ? "length" : spec.param === "width" ? "width" : "offset",
          a: new THREE.Vector3(spec.a.x, elev, spec.a.z),
          b: new THREE.Vector3(spec.b.x, elev, spec.b.z),
          value: spec.value,
          label: spec.label,
          editable: true,
        }, v) ?? false;
      } catch (err) {
        console.warn("[plan] temp-dim commit failed", err);
      }
      if (!ok) {
        input.style.borderColor = "#ef4444";
        input.focus(); input.select();
        window.setTimeout(() => { input.style.borderColor = "#38bdf8"; }, 450);
        return;
      }
      cancelPlanTempDimEdit();
      footerStatus(`Temporary dimension ${spec.label} → ${formatPlanTempDim(v)}`);
      await regenerate();
      renderPlanProperties();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      cancelPlanTempDimEdit();
    }
  };
  input.onblur = () => cancelPlanTempDimEdit();
  canvasWrap.appendChild(input);
  input.focus(); input.select();
  planTempDimEdit = { spec, input };
  footerStatus(`Temporary dimension ${spec.label} — type a value + Enter, Esc cancels`);
}

/**
 * G13 — make a plan temp-dim SVG label click-to-edit. The label must swallow
 * its own mouse events: without stopPropagation the canvasWrap mousedown
 * handler would start a box selection (and the mouseup would deselect the
 * element, since the label sits ~1.6 m off the wall at 1:100 and
 * nearestAuthoredAt finds nothing there).
 */
function attachPlanTempDimLabel(lab: SVGTextElement, spec: PlanTempDim): void {
  lab.setAttribute("data-obs-plan-temp-dim", spec.id);
  lab.setAttribute("data-temp-dim-param", spec.param);
  lab.setAttribute("data-temp-dim-element", String(spec.elementId));
  lab.style.cursor = "text";
  lab.style.pointerEvents = "all";
  const swallow = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  lab.addEventListener("mousedown", swallow);
  lab.addEventListener("pointerdown", swallow);
  lab.addEventListener("dblclick", swallow);
  lab.addEventListener("click", (e) => { swallow(e); beginPlanTempDimEdit(lab, spec); });
  // NOTE: no <title> child here on purpose — a <title> inside the <text>
  // concatenates into its textContent ("4.000 mTemporary dimension…"),
  // which breaks exact label assertions and screen-reader text.
}

function renderTemporaryDimensions(g: SVGGElement, dimScale: number, b: any) {
  const el = obsPlanSelectedEl;
  if (!el || !el.params) return;
  const style = getDimensionStyle();
  const p = el.params;
  const drawTemp = (x1:number,z1:number,x2:number,z2:number,offset:number,spec?: PlanTempDim) => {
    const dx=x2-x1, dz=z2-z1, len=Math.hypot(dx,dz); if(len<1e-6)return;
    const ux=dx/len, uz=dz/len, nx=-uz, nz=ux;
    const a0x=x1+nx*offset,a0z=z1+nz*offset,a1x=x2+nx*offset,a1z=z2+nz*offset;
    const a=screen(a0x,a0z), bb=screen(a1x,a1z);
    const sw=dimensionWorldStroke(style);
    const wl1=document.createElementNS("http://www.w3.org/2000/svg","line");
    const p0=screen(x1,z1), q0=screen(a0x,a0z);
    wl1.setAttribute("x1",String(p0.x));wl1.setAttribute("y1",String(p0.y));wl1.setAttribute("x2",String(q0.x));wl1.setAttribute("y2",String(q0.y));wl1.setAttribute("stroke",style.color);wl1.setAttribute("stroke-width",String(sw*0.65));wl1.setAttribute("opacity","0.6");g.appendChild(wl1);
    const wl2=wl1.cloneNode() as SVGLineElement; const p1=screen(x2,z2), q1=screen(a1x,a1z);
    wl2.setAttribute("x1",String(p1.x));wl2.setAttribute("y1",String(p1.y));wl2.setAttribute("x2",String(q1.x));wl2.setAttribute("y2",String(q1.y)); g.appendChild(wl2);
    const dl=document.createElementNS("http://www.w3.org/2000/svg","line"); dl.setAttribute("x1",String(a.x));dl.setAttribute("y1",String(a.y));dl.setAttribute("x2",String(bb.x));dl.setAttribute("y2",String(bb.y));dl.setAttribute("stroke",style.color);dl.setAttribute("stroke-width",String(sw));dl.setAttribute("stroke-dasharray","0.16 0.12");dl.setAttribute("opacity","0.72");g.appendChild(dl);
    const mid=screen((a0x+a1x)/2+nx*0.14,(a0z+a1z)/2+nz*0.14);
    // G13: editable temp dims carry explicit units ("4.000 m") so the label
    // round-trips through the edit parser; the 3D overlay labels do the
    // same. Non-editable (depth) keeps the plan dimension style.
    const lab = makeSvgText(mid.x, mid.y, spec ? spec.label : formatPlanDimension(len), style, dimScale);
    if (spec) attachPlanTempDimLabel(lab, spec);
    g.appendChild(lab);
  };
  if(p.start && p.end){
    const len = Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1]);
    const lengthSpec: PlanTempDim = {
      id: `${el.id}:plan-length`, elementId: el.id, param: "length", kind: "length",
      a: { x: p.start[0], z: p.start[1] }, b: { x: p.end[0], z: p.end[1] },
      value: len, label: formatPlanTempDim(len), editable: true,
    };
    drawTemp(p.start[0],p.start[1],p.end[0],p.end[1],paperMmToWorld(16),lengthSpec);
  } else if (p.point) {
    const x=p.point[0],z=p.point[1];
    const w=Number(p.width ?? p.thickness ?? 0.3), d=Number(p.depth ?? p.thickness ?? 0.3);
    const widthSpec: PlanTempDim = {
      id: `${el.id}:plan-width`, elementId: el.id, param: "width", kind: "width",
      a: { x: x - w / 2, z }, b: { x: x + w / 2, z },
      value: w, label: formatPlanTempDim(w), editable: true,
    };
    drawTemp(x-w/2,z,x+w/2,z,paperMmToWorld(16),widthSpec);
    drawTemp(x,z-d/2,x,z+d/2,paperMmToWorld(20));
  }
  // G13 — dimensions to the nearest references (Revit: shown on selection,
  // editable in place). The length/width above are the element's own dims;
  // these are the witness dims to neighbouring elements. End gaps sit on a
  // second offset line so they cannot collide with the length dim.
  try {
    const gaps = computePlanTempDims(el, authoredEls().filter((o: any) => o?.id !== el.id))
      .filter((d) => d.param === "gapStart" || d.param === "gapEnd" || d.param === "gapPerp" || d.param === "gapPoint");
    for (const d of gaps) {
      const offset = d.param === "gapPerp" || d.param === "gapPoint"
        ? paperMmToWorld(6)
        : paperMmToWorld(28);
      drawTemp(d.a.x, d.a.z, d.b.x, d.b.z, offset, d);
    }
  } catch (err) {
    console.warn("[plan] temp-dim references", err);
  }
  void b;
}


/* -------------------------------------------------------------------------
   Header controls
   ------------------------------------------------------------------------- */
const levelSelect = document.createElement("select");
levelSelect.className = "obs-input";
levelSelect.style.cssText =
  "padding:5px 9px;background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);" +
  "border-radius:4px;color:var(--text-primary,#e8eaf0);font:12px system-ui;min-width:160px";

const cutSlider = document.createElement("input");
cutSlider.type = "range";
cutSlider.min = "0.5";
cutSlider.max = "3";
cutSlider.step = "0.1";
cutSlider.value = "1.2";
cutSlider.style.cssText = "width:120px";

const cutLabel = document.createElement("span");
cutLabel.style.cssText = "font:11px system-ui;color:var(--text-tertiary,#6b7280);min-width:80px;white-space:nowrap";
cutLabel.textContent = `Cut: ${fmtLength(1.2)}`; // not a hard-coded "1.20 m": the project may be Imperial

let cutHeight = 1.2;

function compactSelect(options: Array<[string, string]>, width = 150): HTMLSelectElement {
  const sel = document.createElement("select");
  sel.style.cssText = `padding:5px 7px;background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);border-radius:4px;color:var(--text-primary,#e8eaf0);font:11px system-ui;max-width:${width}px`;
  for (const [value, label] of options) {
    const o = document.createElement("option"); o.value = value; o.textContent = label; sel.appendChild(o);
  }
  return sel;
}

const scaleSelect = compactSelect([...PLAN_VIEW_SCALE_OPTIONS] as [string, string][], 90);
scaleSelect.value = String(planViewScale);
scaleSelect.title = "View Scale";
scaleSelect.onchange = () => {
  setPlanViewScale(Number(scaleSelect.value));
  renderPlanProperties();
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(`View Scale 1:${planViewScale} · annotation/dimension graphics updated`);
};

const dimTypeSelect = compactSelect(listDimensionTypes().map((d) => [d.id, d.name] as [string, string]), 190);
dimTypeSelect.value = activeDimensionStyleId;
dimTypeSelect.title = "Dimension Type for new dimensions (placed dimensions keep their type)";
/** Rebuild the type picker from the registry (types created/renamed/
 *  deleted in the dialog or restored with a project). */
function refreshDimTypeSelect(): void {
  const types = listDimensionTypes();
  if (!types.some((t) => t.id === activeDimensionStyleId)) {
    activeDimensionStyleId = types[0]?.id ?? "bim-aligned";
  }
  dimTypeSelect.innerHTML = "";
  for (const t of types) {
    const o = document.createElement("option");
    o.value = t.id; o.textContent = t.name;
    dimTypeSelect.appendChild(o);
  }
  dimTypeSelect.value = activeDimensionStyleId;
  unitSelect.value = getDimensionStyle().unit;
}
function setActiveDimensionType(id: string): void {
  activeDimensionStyleId = id;
  try { localStorage.setItem(DIM_STYLE_KEY, activeDimensionStyleId); } catch { /* */ }
  dimTypeSelect.value = activeDimensionStyleId;
  unitSelect.value = getDimensionStyle().unit;
  planDimPendingRefs = null;
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(`Dimension type for new dimensions: ${getDimensionStyle().name} (placed dimensions keep their type)`);
}
dimTypeSelect.onchange = () => setActiveDimensionType(dimTypeSelect.value);
const dimTypesBtn = document.createElement("button");
dimTypesBtn.textContent = "Types\u2026";
dimTypesBtn.title = "Dimension Types - create, duplicate, rename and edit types";
dimTypesBtn.style.cssText = "padding:5px 8px;background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);border-radius:4px;color:var(--text-primary,#e8eaf0);font:11px system-ui;cursor:pointer;white-space:nowrap";
dimTypesBtn.onclick = () => openDimensionTypesDialog({
  selectedTypeId: planDimSel?.typeId ?? activeDimensionStyleId,
  usageCount: (id) => planDims.filter((d) => (d.typeId ?? activeDimensionStyleId) === id).length,
  projectUnit: projectDimUnit(),
  onAssign: planDimSel ? (typeId) => {
    const beforeSnap = dimSnapshot();
    for (const m of dimMembers(planDimSel!)) m.typeId = typeId;
    recordDims("Change dimension type", beforeSnap);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus(`Dimension type: ${getDimensionType(typeId).name}`);
  } : undefined,
});
// A type edit restyles its dimensions everywhere: refresh the picker,
// the canvas and the properties panel. (Sheets read the registry at
// render time through the annotation layer.)
onDimensionTypesChange(() => {
  refreshDimTypeSelect();
  if (currentPlan) renderPlan(currentPlan);
  renderPlanProperties();
});

// ── Text types (Batch 5 Wave 2) ─────────────────────────────────────
// The active text type stamps new notes; placed notes keep theirs.
// The Leader toggle arms leader placement: first click is the leader
// target (the point being annotated), second click is the text.
let activeTextTypeId = DEFAULT_TEXT_TYPE_ID;
try {
  const saved = localStorage.getItem("obs-plan-text-type");
  if (saved && listTextTypes().some((t) => t.id === saved)) activeTextTypeId = saved;
} catch { /* */ }
let planTextLeader = false;
let planTextLeaderTarget: { x: number; z: number } | null = null;
/** Note awaiting a leader-target click (Add leader in Properties). */
let planNoteLeaderFor: PlanNote | null = null;
const textTypeSelect = compactSelect(listTextTypes().map((t) => [t.id, t.name] as [string, string]), 150);
textTypeSelect.value = activeTextTypeId;
textTypeSelect.title = "Text Type for new notes (placed notes keep their type)";
function refreshTextTypeSelect(): void {
  const types = listTextTypes();
  if (!types.some((t) => t.id === activeTextTypeId)) {
    activeTextTypeId = types[0]?.id ?? DEFAULT_TEXT_TYPE_ID;
  }
  textTypeSelect.innerHTML = "";
  for (const t of types) {
    const o = document.createElement("option");
    o.value = t.id; o.textContent = t.name;
    textTypeSelect.appendChild(o);
  }
  textTypeSelect.value = activeTextTypeId;
}
function setActiveTextType(id: string): void {
  activeTextTypeId = id;
  try { localStorage.setItem("obs-plan-text-type", id); } catch { /* */ }
  textTypeSelect.value = id;
  footerStatus(`Text type for new notes: ${getTextType(id).name} (placed notes keep their type)`);
}
textTypeSelect.onchange = () => setActiveTextType(textTypeSelect.value);
const textTypesBtn = document.createElement("button");
textTypesBtn.textContent = "Types\u2026";
textTypesBtn.title = "Text Types - create, duplicate, rename and edit types";
textTypesBtn.style.cssText = dimTypesBtn.style.cssText;
textTypesBtn.onclick = () => openTextTypesDialog({
  selectedTypeId: activeTextTypeId,
  usageCount: (id) => planNotes.filter((n) => (n.typeId ?? DEFAULT_TEXT_TYPE_ID) === id).length,
});
const textLeaderLabel = document.createElement("label");
textLeaderLabel.style.cssText = "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8;cursor:pointer;white-space:nowrap;padding:0 4px";
textLeaderLabel.title = "Text leader - click the point to annotate first, then click where the text goes";
const textLeaderInput = document.createElement("input");
textLeaderInput.type = "checkbox";
textLeaderInput.checked = false;
textLeaderInput.style.cssText = "margin:0;cursor:pointer;accent-color:#38bdf8";
textLeaderInput.onchange = () => {
  planTextLeader = textLeaderInput.checked;
  planTextLeaderTarget = null;
  footerStatus(planTextLeader
    ? "Text leader ON - with the Text tool, click the point to annotate, then where the text goes"
    : "Text leader OFF - text places without a leader");
};
textLeaderLabel.append(textLeaderInput, document.createTextNode("Leader"));
onTextTypesChange(() => {
  refreshTextTypeSelect();
  if (currentPlan) renderPlan(currentPlan);
  renderPlanProperties();
});

// ── Tag types (Batch 5 Wave 3) ──────────────────────────────────────
// The active tag type stamps new tags ("auto" = each element's
// category type); placed tags keep theirs. The Leader toggle
// overrides the type's leader default for placement.
let activeTagTypeId = "auto";
try {
  const saved = localStorage.getItem("obs-plan-tag-type");
  if (saved && (saved === "auto" || listTagTypes().some((t) => t.id === saved))) {
    activeTagTypeId = saved;
  }
} catch { /* */ }
let planTagLeader: boolean | null = null;
const tagTypeSelect = compactSelect(
  [["auto", "By category"], ...listTagTypes().map((t) => [t.id, t.name] as [string, string])],
  150,
);
tagTypeSelect.value = activeTagTypeId;
tagTypeSelect.title = "Tag Type for new tags (placed tags keep their type)";
function refreshTagTypeSelect(): void {
  const types = listTagTypes();
  if (activeTagTypeId !== "auto" && !types.some((t) => t.id === activeTagTypeId)) {
    activeTagTypeId = "auto";
  }
  tagTypeSelect.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = "By category";
  tagTypeSelect.appendChild(auto);
  for (const t of types) {
    const o = document.createElement("option");
    o.value = t.id; o.textContent = t.name;
    tagTypeSelect.appendChild(o);
  }
  tagTypeSelect.value = activeTagTypeId;
}
function setActiveTagType(id: string): void {
  activeTagTypeId = id;
  try { localStorage.setItem("obs-plan-tag-type", id); } catch { /* */ }
  tagTypeSelect.value = id;
  footerStatus(id === "auto"
    ? "Tag type for new tags: by category (placed tags keep their type)"
    : `Tag type for new tags: ${getTagType(id).name} (placed tags keep their type)`);
}
tagTypeSelect.onchange = () => setActiveTagType(tagTypeSelect.value);
const tagTypesBtn = document.createElement("button");
tagTypesBtn.textContent = "Types…";
tagTypesBtn.title = "Tag Types - create, duplicate, rename and edit types";
tagTypesBtn.style.cssText = dimTypesBtn.style.cssText;
tagTypesBtn.onclick = () => openTagTypesDialog({
  selectedTypeId: planAnnoSel?.kind === "tag"
    ? (planAnnoSel.obj as PlanTag).typeId
    : activeTagTypeId === "auto" ? undefined : activeTagTypeId,
  usageCount: (id) => planTags.filter((t) => t.typeId === id).length,
  onAssign: planAnnoSel?.kind === "tag" ? (typeId) => {
    const tag = planAnnoSel!.obj as PlanTag;
    const beforeAnno = annoSnapshot();
    tag.typeId = typeId;
    recordAnno("Change tag type", beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    footerStatus(`Tag type: ${getTagType(typeId).name}`);
  } : undefined,
});
const tagLeaderLabel = document.createElement("label");
tagLeaderLabel.style.cssText = textLeaderLabel.style.cssText;
tagLeaderLabel.title = "Tag leader - off places tags without a leader";
const tagLeaderInput = document.createElement("input");
tagLeaderInput.type = "checkbox";
tagLeaderInput.checked = true;
tagLeaderInput.style.cssText = "margin:0;cursor:pointer;accent-color:#38bdf8";
tagLeaderInput.onchange = () => {
  planTagLeader = tagLeaderInput.checked;
  footerStatus(planTagLeader
    ? "Tag leader ON - placed tags get a leader to their element"
    : "Tag leader OFF - tags place without a leader");
};
tagLeaderLabel.append(tagLeaderInput, document.createTextNode("Leader"));
onTagTypesChange(() => {
  refreshTagTypeSelect();
  if (currentPlan) renderPlan(currentPlan);
  renderPlanProperties();
});

const chainDimLabel = document.createElement("label");
chainDimLabel.style.cssText = "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8;cursor:pointer;white-space:nowrap;padding:0 4px";
chainDimLabel.title = "Chain dimension - previous end becomes next start";
const chainDimInput = document.createElement("input");
chainDimInput.type = "checkbox";
chainDimInput.checked = false;
chainDimInput.style.cssText = "margin:0;cursor:pointer;accent-color:#38bdf8";
chainDimInput.onchange = () => {
  planDimChain = chainDimInput.checked;
  planDimChainKind = "continuous";
  planDimChainPts = [];
  planDrawStart = null; planDimStartRef = null; planDimPendingRefs = null;
  footerStatus(planDimChain ? "Chain dimension ON - pick all boundaries, then click empty space to place the chain" : "Chain dimension OFF");
};
chainDimLabel.append(chainDimInput, document.createTextNode("Chain"));

const unitSelect = compactSelect([["mm", "mm"], ["cm", "cm"], ["m", "m"], ["ft", "ft"], ["in", "in"], ["ft-in", "ft-in"]], 60);
unitSelect.value = getDimensionStyle().unit;
unitSelect.title = "Units of the active dimension type (edits that type only)";
unitSelect.onchange = () => {
  // Editing the unit edits the TYPE: only dimensions naming it restyle.
  updateDimensionType(activeDimensionStyleId, { unit: unitSelect.value as DimensionUnit });
};

const btn = (label: string, onclick: () => void, primary = false) => {
  const b = document.createElement("button");
  b.textContent = label;
  b.style.cssText =
    `padding:6px 12px;border-radius:5px;cursor:pointer;font:12px system-ui;` +
    (primary
      ? "background:var(--accent,#38bdf8);color:#0b0d12;border:1px solid var(--accent,#38bdf8)"
      : "background:var(--bg-elevated,#181a23);color:var(--text-primary,#e8eaf0);border:1px solid var(--border-default,#2a2e3a)");
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
};

const renderBtn = btn("? Regenerate", () => void regenerate(), true);
const filterSelBtn = btn("Filter…", () => { void openPlanFilterDialog(); });
const prevSelBtn = btn("Select Previous", () => { selectPlanPrevious(); });
const allInstBtn = btn("Select All Instances", () => { void selectPlanAllInstances(); });
filterSelBtn.title = "Filter the current selection by category";
prevSelBtn.title = "Restore the previous selection (Ctrl+Left)";
allInstBtn.title = "Select all instances of the selected element's type visible in this view";
const cadBtn = btn("?? Link drawing", () => void linkCadUnderlay());
const clearCadBtn = btn("Clear CAD", () => clearCadUnderlay());
const printBtn = btn("?? Print", () => printPlan());
const exportBtn = btn("? SVG", () => exportSvg());
const closeBtn = btn("? Close", () => togglePlanView());
const aiPlanBtn = btn("AI", () => togglePlanAi(), false);
aiPlanBtn.title = "Open the AI engine (same agent as 3D) docked in this Floor Plan";
aiPlanBtn.style.background = "linear-gradient(135deg,#6366f1,#8b5cf6)";
aiPlanBtn.style.color = "#fff";
aiPlanBtn.style.fontWeight = "700";
/** G12 (a) — dock the plan beside the 3D view instead of a full overlay. */
const dockBtn = btn("Dock", () => setPlanDockMode(togglePlanDockMode(planDockMode)));
dockBtn.setAttribute("data-obs-plan-dock", "true");
dockBtn.title = "Dock the plan beside the 3D view";
const dockSideBtn = btn("Bottom", () => setPlanDockMode(togglePlanDockSide(planDockMode)));
dockSideBtn.setAttribute("data-obs-plan-dock-side", "true");
dockSideBtn.title = "Move the docked plan to the bottom edge";

/* -- Plan modeling state (tools come from ribbon tabs only) -- */
type PlanMode = "pan" | "select" | "navigate" | "move" | "linear" | "point" | "dim" | "tag" | "text" | "region" | "room" | "fillet" | "refplane";
type LinearKind = "wall" | "beam" | "strip" | "duct" | "pipe" | "cable-tray" | "conduit" | "mline" | "brace" | "truss" | "insulation";
type PointKind = "column" | "footing" | "equipment" | "door" | "window" | "opening";

let planMode: PlanMode = "select";
let planViewUserAdjusted = false;
/** 2D box selection (window / crossing) */
let planBoxDragging = false;
let planBoxStart: { x: number; y: number; wx: number; wz: number } | null = null;
let planBoxCur: { x: number; y: number } | null = null;
let planBoxOverlay: SVGRectElement | null = null;
/** Move tool drag */
let planMoveDragging = false;
// Copy tool: armed by the ribbon/command, one drag from base point to target places a copy.
let planCopyArmed = false;
// Rotate tool: three clicks (centre, start ray, end ray); the angle between the rays is applied.
let planRotateArmed = false;
// Mirror tool: two clicks define the axis; mirrored copies of the selection are placed.
let planMirrorArmed = false;
// Offset tool: select line elements, click once; copies are placed on the clicked side at the click distance.
let planOffsetArmed = false;
let planFilletFirst: { id: string; x: number; z: number } | null = null;
let planFilletRadius = 0.6;
let planArrayArmed = false;
let planArrayStart: { x: number; z: number } | null = null;
const PLAN_ARRAY_COPIES = 3;
let planMirrorStart: { x: number; z: number } | null = null;
let planRotatePts: { x: number; z: number }[] = [];
let planCopyStart: { x: number; z: number } | null = null;
let planMoveLast: { x: number; z: number } | null = null;

let planLinearType: LinearKind = "wall";
let planPointType: PointKind = "column";
let planPointPreset: string | null = null;
let planDrawStart: { x: number; z: number } | null = null;
let planDimStartRef: PlanDimensionRef | null = null;
/** Continuous path like BIM Place Duct / Wall (click—click—click—). */
let planChain: { x: number; z: number }[] = [];
let planCursor: { x: number; z: number } | null = null;
let __planCursorOverlay: HTMLDivElement | null = null;
let __planCursorSvg: SVGSVGElement | null = null;
let __lastSnapKind = "";
let planSnap: { x: number; z: number; kind: string; label?: string; ref?: PlanDimensionRef } | null = null;
/** G14 snap overrides: one-shot, armed by right-click menu or two-letter keys. */
const planSnapOverride = createPlanSnapOverride();
/** G14 two-letter override key buffer: first letter ("s") while a plan tool is active. */
let planOverrideKeyFirst: string | null = null;
let planOverrideKeyTimer: number | null = null;
function clearPlanOverrideKeyBuffer(): void {
  planOverrideKeyFirst = null;
  if (planOverrideKeyTimer != null) {
    window.clearTimeout(planOverrideKeyTimer);
    planOverrideKeyTimer = null;
  }
}
/** Modes in which a snap override can be armed (placement + dim tools). */
function isPlanOverrideToolActive(): boolean {
  return planMode === "linear" || planMode === "point" || planMode === "dim" ||
    planMode === "tag" || planMode === "text" || planMode === "region";
}
function planOverrideFooterSuffix(): string {
  const kind = planSnapOverride.active;
  return kind ? `  · Snap override: ${planSnapOverrideLabel(kind)} (next pick only)` : "";
}
/** Placement options bar (BIM Modify | Place —). */
let planWidth = 0.3;   // m — duct/wall thickness in plan
let planHeight = 0.3;  // m — extrusion height
let planElevOffset = 0; // m above level

type PlanBoundaryKind = "linear-side" | "linear-cap" | "point-edge" | "point-corner" | "static-boundary" | "polygon-vertex" | "hosted" | "grid-line";

export interface PlanDimensionRef {
  elementId?: string;
  x?: number;
  z?: number;
  kind: PlanBoundaryKind;
  /** For linear-side/linear-cap references: normalized position along element. */
  t?: number;
  /** For linear-cap references: offset across the end cap, in world metres. */
  n?: number;
  /** For point-edge/corner references: local boundary offset. */
  dx?: number;
  dz?: number;
  side?: "left" | "right" | "start" | "end" | "top" | "bottom";
  /** polygon-vertex: vertex index; hosted: -1 left jamb, 0 centre, 1 right jamb. */
  index?: number;
}
/** BIM dimension kinds — placement sequence differs per style. */
type PlanDimKind =
  | "aligned"      // 2 refs: distance along connecting line
  | "linear"       // 2 refs: force H or V
  | "angular"      // 2 segments: interior angle at intersection
  | "radial"       // center + edge: R = radius
  | "diameter"     // edge through center: Ø = 2R
  | "arc"          // 2 points along arc length
  | "auto"         // pick first + last edge: dimension every wall / column / door / window between
  | "elevation"    // 1 click: spot elevation
  | "coordinate"   // 1 click: spot X / Z
  | "chain"        // one record, many references (Batch 5 Wave 1)
  | "ordinate"     // origin + target: X/Z distance from the origin
  | "slope";       // 1 click on a sloped run: slope % + 1:N (G7 — distinct from spot elevation)

interface PlanDimension {
  /** Stable record id (Batch 5 Wave 4), stamped by
   *  ensurePlanAnnoIds; per-view hiding keys on it. */
  id?: string;
  /** Plan view this dimension belongs to (`plan-<levelId>`). Absent on records
   *  saved before view scoping, which keep drawing in every plan. */
  viewId?: string;
  x1: number; z1: number; x2: number; z2: number;
  style: PlanDimKind;
  /** Stored in paper mm so changing the view scale also changes annotation scale. */
  offsetMm?: number;
  ref1?: PlanDimensionRef;
  ref2?: PlanDimensionRef;
  /** Angular dimensions: the two edges measured, so the angle follows a design
   *  change instead of freezing at placement. */
  segRef1?: { elementId?: string };
  segRef2?: { elementId?: string };
  /** Angular: degrees; Radial/Diameter: radius metres; Arc: arc length metres */
  value?: number;
  /** Spot labels override numeric format */
  label?: string;
  /** Angular vertex (intersection) when known */
  vx?: number;
  vz?: number;
  /** Auto-dimension chains: "x" = horizontal line at z=linePos, "z" = vertical line at x=linePos. */
  axis?: "x" | "z";
  linePos?: number;
  /** Fixed dimension line (chain placement): endpoints are projections onto this infinite line. */
  fixedLine?: { ox: number; oz: number; ux: number; uz: number };
  auto?: boolean;
  /** Segments placed together (chain) share an id: selecting one drags the whole chain. */
  chainId?: string;
  /** Text typed by the user instead of the measured value. Rendered
   *  with the " *" override marker on every surface. */
  textOverride?: string;
  /** Equality display: segments of the chain show "EQ" while they are all equal (BIM authoring convention). */
  eq?: boolean;
  /** Dimension type id (Batch 5 Wave 1). Absent on pre-type records;
   *  load migration stamps the then-active type, which is the type
   *  they were drawn in under the old global preset. */
  typeId?: string;
  /** Moved text: world-metre offset from the default label position. */
  textOffset?: { dx: number; dz: number };
  /** Locked: references cannot be moved, removed or deleted. */
  locked?: boolean;
  /** Chain (style "chain"): every reference of the one record, in
   *  drawing order. Add/remove reference edits this list. */
  refs?: Array<{ x: number; z: number; ref?: PlanDimensionRef }>;
  chainKind?: "continuous" | "baseline";
  /** Per-segment text overrides for a chain, by segment index. */
  segmentOverrides?: Array<string | null>;
  /** Ordinate (style "ordinate"): axis measured origin (x1,z1) to
   *  target (x2,z2). */
  ordinateAxis?: "x" | "z";
  /** Angular: stored segment endpoints per edge, so the arc spans
   *  the measured directions even without live segRefs. */
  seg1?: [number, number, number, number];
  seg2?: [number, number, number, number];
  /** Arc: vx/vz is the centre; true = reflex arc. */
  arcMajor?: boolean;
  /** Spot binding (Batch 5 Wave 2): element the spot follows, or the
   *  level a free spot's elevation follows (+ offset above it). The
   *  label recomputes live; `label`/`value` are placement snapshots
   *  kept only so legacy readers and the stale marker have a value. */
  spotElementId?: string;
  spotLevelId?: string;
  spotLevelOffset?: number;
  /** Slope binding: element whose live slope this record reports. */
  slopeElementId?: string;
}
const planDims: PlanDimension[] = [];
let planDimSel: PlanDimension | null = null;
let planDimDrag: {
  members: PlanDimension[]; before: string; moved: boolean; sx: number; sy: number;
  mode: "line" | "text"; startWorld?: { x: number; z: number };
  startTextOffset?: { dx: number; dz: number };
} | null = null;
const newChainId = () => "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function dimSnapshot(): string { return JSON.stringify(planDims); }
function restoreDims(json: string): void {
  planDims.length = 0;
  try { planDims.push(...(JSON.parse(json) as PlanDimension[])); } catch { /* */ }
  for (const d of planDims) d.typeId ??= activeDimensionStyleId;
  planDimSel = null;
  if (currentPlan) renderPlan(currentPlan);
}
/** Register an undo step for a dimension change that already happened. */
function recordDims(label: string, before: string): void {
  const after = dimSnapshot();
  if (before === after) return;
  try {
    planHistory.push({ label, apply: () => restoreDims(after), revert: () => restoreDims(before) });
  } catch { /* history optional */ }
  markPlanDimsDirty();
}
function markPlanDimsDirty(): void { try { import("../modules/projects/projects").then((m: any) => m.markDirty?.()); } catch { /* */ } }

/** Persist plan dimensions in the project document. */
/**
 * The plan's annotation records, read-only.
 *
 * Dimensions were reachable (planDims above) but tags, notes and section
 * callouts were not, so nothing outside the panel - a test, a probe, another
 * panel - could tell whether a tag had actually been placed or what it said.
 * The sheet and the PDF already read them through planAnnotationSet(); this is
 * the same records, as plain copies, on the feature surface.
 */
(ctx.features as any).planAnnotations = {
  dims: () => JSON.parse(JSON.stringify(planDims)),
  tags: () => JSON.parse(JSON.stringify(planTags)),
  notes: () => JSON.parse(JSON.stringify(planNotes)),
  callouts: () => JSON.parse(JSON.stringify(planCallouts)),
};

(ctx.features as any).planDims = {
  serialize: () => JSON.parse(JSON.stringify(planDims)),
  load: (arr: unknown) => {
    planDims.length = 0;
    if (Array.isArray(arr)) planDims.push(...(arr as PlanDimension[]));
    // Pre-type records were drawn in the then-active global preset;
    // stamp it so they keep their look when the active type changes.
    for (const d of planDims) d.typeId ??= activeDimensionStyleId;
    planDimSel = null;
    if (currentPlan) renderPlan(currentPlan);
  },
};

try {
  const pend = (ctx.features as any).pendingPlanDims;
  if (Array.isArray(pend)) { planDims.push(...(pend as PlanDimension[])); for (const d of planDims) d.typeId ??= activeDimensionStyleId; (ctx.features as any).pendingPlanDims = undefined; }
} catch { /* */ }

function resolvedDimPoints(d: PlanDimension): { p1: { x: number; z: number }; p2: { x: number; z: number } } {
  // Shared with the sheet so both resolve the same reference to the same point,
  // against the element set the dimension was placed on.
  return planDimPoints(d as any, planDimResolveElements());
}
function dimEndsFor(d: PlanDimension) {
  // Shared with the sheet, so a dimension cannot land differently on its sheet.
  return planDimLineEnds(d as any, planDimResolveElements(), planViewScale, DIM_OFFSET_MM);
}
function worldPerPixel(): number {
  const rect = canvasWrap.getBoundingClientRect();
  if (!currentPlan || rect.width < 1) return 0.02;
  const b = currentPlan.bounds;
  return (((b.maxX - b.minX) + 6) / effectiveZoom()) / rect.width;
}
/** Topmost dimension within ~7 px of a world point. */
function hitDimension(wx: number, wz: number): PlanDimension | null {
  const tol = worldPerPixel() * 7;
  const annoView = annoSourceViewId();
  if (!annotationCategoryVisible(planVgFor(annoViewId()), "Dimensions")) return null;
  const pt = { x: wx, z: wz };
  for (let i = planDims.length - 1; i >= 0; i--) {
    const d = planDims[i];
    if (!annoInView(d, annoView)) continue;
    if (d.style === "chain") {
      const proj = chainProjectedPoints(d);
      for (let i = 0; i + 1 < proj.length; i++) {
        if (distToSegment(pt, proj[i], proj[i + 1]) <= tol) return d;
      }
      for (const q of proj) {
        if (Math.hypot(pt.x - q.x, pt.z - q.z) <= tol * 2) return d;
      }
      continue;
    }
    if (d.style === "ordinate") {
      const { p1, p2 } = resolvedDimPoints(d);
      const off = paperMmToWorld(d.offsetMm ?? DIM_OFFSET_MM);
      const end = (d.ordinateAxis ?? "x") === "x"
        ? { x: p2.x, z: p2.z + off } : { x: p2.x + off, z: p2.z };
      if (distToSegment(pt, p2, end) <= tol) return d;
      if (Math.hypot(pt.x - p1.x, pt.z - p1.z) <= tol * 2) return d;
      continue;
    }
    if (d.style === "angular") {
      const vx = d.vx ?? d.x1, vz = d.vz ?? d.z1;
      const r = paperMmToWorld(12);
      if (Math.abs(Math.hypot(pt.x - vx, pt.z - vz) - r) <= tol) return d;
      if (Math.hypot(pt.x - vx, pt.z - vz) <= tol * 2) return d;
      continue;
    }
    const ends = dimEndsFor(d);
    if (ends) {
      if (distToSegment(pt, ends.a, ends.b) <= tol) return d;
      const mid = { x: (ends.a.x + ends.b.x) / 2 + (d.textOffset?.dx ?? 0), z: (ends.a.z + ends.b.z) / 2 + (d.textOffset?.dz ?? 0) };
      if (Math.hypot(pt.x - mid.x, pt.z - mid.z) <= tol * 3) return d;
    } else if (d.style === "radial" || d.style === "diameter" || d.style === "arc") {
      const { p1, p2 } = resolvedDimPoints(d);
      if (distToSegment(pt, p1, p2) <= tol) return d;
      if (d.style === "arc" && d.vx != null && d.vz != null) {
        const r = Math.hypot(p1.x - d.vx, p1.z - d.vz);
        if (Math.abs(Math.hypot(pt.x - d.vx, pt.z - d.vz) - r) <= tol) return d;
      }
    } else if (Math.hypot(pt.x - d.x1, pt.z - d.z1) <= tol * 2) return d;
  }
  return null;
}
/** Length of a linear / aligned dimension along its dimension line. */
function dimLength(d: PlanDimension): number {
  const e = dimEndsFor(d);
  return e ? Math.hypot(e.b.x - e.a.x, e.b.z - e.a.z) : 0;
}
/** Chain reference points projected onto the chain's dimension line. */
function chainProjectedPoints(d: PlanDimension): Array<{ x: number; z: number; t: number }> {
  const pts = planChainPoints(d as any, planDimResolveElements());
  if (!pts.length) return [];
  let ux = 1, uz = 0;
  let origin = pts[0];
  if (d.fixedLine) {
    ux = d.fixedLine.ux; uz = d.fixedLine.uz;
    origin = { x: d.fixedLine.ox, z: d.fixedLine.oz };
  } else {
    const last = pts[pts.length - 1];
    const dx = last.x - pts[0].x, dz = last.z - pts[0].z;
    const L = Math.hypot(dx, dz) || 1;
    ux = dx / L; uz = dz / L;
    const off = paperMmToWorld(d.offsetMm ?? DIM_OFFSET_MM);
    origin = { x: pts[0].x - uz * off, z: pts[0].z + ux * off };
  }
  return pts.map((q) => {
    const t = (q.x - origin.x) * ux + (q.z - origin.z) * uz;
    return { x: origin.x + ux * t, z: origin.z + uz * t, t };
  });
}
/** Live segment lengths of a one-record chain, in segment order. */
function dimChainLengths(d: PlanDimension): number[] {
  const proj = chainProjectedPoints(d);
  return chainSegmentPairs(proj.length, d.chainKind ?? "continuous")
    .map(([i, j]) => Math.abs(proj[j].t - proj[i].t));
}
/** True when EQ display is on and every segment is the same length
 *  (within 1 mm). One-record chains and legacy chainId segments. */
function dimShowsEq(d: PlanDimension): boolean {
  if (!d.eq) return false;
  if (d.style === "chain") return chainSegmentsEqual(dimChainLengths(d));
  if (!d.chainId) return false;
  const segs = planDims.filter((x) => x.chainId === d.chainId);
  if (segs.length < 2) return false;
  return chainSegmentsEqual(segs.map((x) => dimLength(x)));
}
function dimMembers(d: PlanDimension): PlanDimension[] {
  return d.chainId ? planDims.filter((x) => x.chainId === d.chainId) : [d];
}
let planDimStyle: PlanDimKind = "aligned";
let planDimChain = false;
/** G7: which chain the Chain checkbox / Continuous / Baseline buttons build —
// Continuous chains segments end-to-end; Baseline measures every target
// from the first picked boundary (the common origin). */
let planDimChainKind: ChainKind = "continuous";
interface PlanDimPending {
  ref1: PlanDimensionRef;
  ref2: PlanDimensionRef;
  x1: number; z1: number; x2: number; z2: number;
  kind: PlanDimKind;
}
let planDimPendingRefs: PlanDimPending | null = null;
/** Chain dimension: boundaries picked so far. Nothing is drawn as a dimension until the line location is clicked. */
let planDimChainPts: { x: number; z: number; ref: PlanDimensionRef }[] = [];

function cancelDimChain(): void {
  planDimChainPts = [];
  if (currentPlan) renderPlan(currentPlan);
}

/** Commit the picked chain as ONE dimension record with every
 *  reference (Batch 5 Wave 1): add/remove reference, EQ and lock act
 *  on the record, and the sheet projects the same record. Legacy
 *  chainId segment records still render and edit as before.
 *  `at` = clicked location; undefined = default paper offset. */
function finishDimChain(at?: { x: number; z: number }): void {
  const pts = planDimChainPts;
  if (pts.length < 2) { footerStatus("Chain: pick at least two boundaries first"); return; }
  const linear = planDimStyle === "linear";
  const line = chainLineForPoints(pts, linear, at, paperMmToWorld(getDimensionStyle().offsetMm));
  const segs = chainSegments(pts, planDimChainKind, line);
  if (!segs.length) { footerStatus("Chain: those boundaries project to one point - pick boundaries along the chain direction"); return; }
  const beforeSnap = dimSnapshot();
  planDims.push({
    viewId: annoSourceViewId(),
    typeId: activeDimensionStyleId,
    x1: pts[0].x, z1: pts[0].z,
    x2: pts[pts.length - 1].x, z2: pts[pts.length - 1].z,
    style: "chain",
    chainKind: planDimChainKind,
    refs: pts.map((q) => ({ x: q.x, z: q.z, ref: q.ref })),
    offsetMm: getDimensionStyle().offsetMm,
    fixedLine: { ...line },
  });
  recordDims(planDimChainKind === "baseline" ? "Baseline dimension" : "Chain dimension", beforeSnap);
  planDimChainPts = [];
  planDrawStart = null; planDimStartRef = null; planDimPendingRefs = null;
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(`${planDimChainKind === "baseline" ? domT("Baseline") : domT("Chain")}: ${segs.length} ${domT("segment(s) placed as one dimension - pick the first boundary of the next chain (Esc = Select)")}`);
}
/** Arc placement picks: start, on-arc, end. */
let planDimArcPts: Array<{ x: number; z: number; ref: PlanDimensionRef }> = [];
/** Ordinate placement: the origin every target measures from. */
let planDimOrdinateOrigin: { x: number; z: number; ref?: PlanDimensionRef } | null = null;
/** Add-reference pick armed for a selected chain (properties panel). */
let planDimAddRefFor: PlanDimension | null = null;
/** Angular placement: first segment endpoints */
let planDimSeg1: { x1: number; z1: number; x2: number; z2: number } | null = null;
/** Authored element the first angular edge came from (undefined for traced/IFC segments). */
let planDimSeg1ElementId: string | undefined;
const DIM_OFFSET_MM = 12; // paper-space offset from geometry; converted by view scale

interface PlanTag {
  id?: string;
  /** Plan view this tag belongs to; absent on records saved before view scoping. */
  viewId?: string;
  x: number;
  z: number;
  text: string;
  elementId?: string;
  leader?: boolean;
  mode?: TagMode;
  /** Tag type id (Batch 5 Wave 3). Absent = pre-type record,
   *  resolved through its stored mode until a type is assigned. */
  typeId?: string;
  /** Per-tag orientation override (else the type's). */
  orientation?: TagOrientation;
}
interface PlanNote {
  id?: string;
  viewId?: string; x: number; z: number; text: string; width?: number;
  /** Text type id (Batch 5 Wave 2). Absent = pre-type note, drawn in
   *  the 2.5 mm seed exactly as before. */
  typeId?: string;
  /** Per-note alignment override (else the type's). */
  align?: TextAlign;
  /** Wrap width, paper mm. Absent = unwrapped. */
  widthMm?: number;
  /** Leader target (world x, z); present = leader drawn. */
  leaderTarget?: [number, number];
  /** Leader arrow override (else the type's). */
  leaderArrow?: LeaderArrow;
}
/** A section marker drawn in this plan: where the cut runs and which way it looks. */
interface PlanCallout {
  id?: string;
  viewId?: string;
  start: [number, number];
  end: [number, number];
  label: string;
  direction: "left" | "right";
  /** The section view this marker created (Batch 3 Wave 2): the
   *  arrow direction resolves from that view's lookDir at render,
   *  and double-clicking the marker opens it. Absent on older
   *  records — stored direction, no navigation. */
  linkedViewId?: string;
}

const planTags: PlanTag[] = [];
const planNotes: PlanNote[] = [];
const planCallouts: PlanCallout[] = [];

// The sheet, the single PDF and the batch plot render through
// buildAnnotationLayer; hand it the records this panel owns so a dimension
// drawn here is drawn there too, from the same geometry functions.
/** Stamp stable ids on plan annotation records that lack them
 *  (Batch 5 Wave 4): per-view hiding keys on the id, so a record
 *  must keep one identity across renders, saves and undo snapshots
 *  (the snapshot serializes the stamped id). */
let planAnnoIdSeq = 0;
function ensurePlanAnnoIds(): void {
  const stamp = (rec: { id?: string }, prefix: string) => {
    if (!rec.id) {
      planAnnoIdSeq += 1;
      rec.id = `${prefix}-${Date.now().toString(36)}-${planAnnoIdSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    }
  };
  for (const d of planDims) stamp(d, "plan-dim");
  for (const t of planTags) stamp(t, "plan-tag");
  for (const n of planNotes) stamp(n, "plan-note");
  for (const c of planCallouts) stamp(c, "plan-callout");
}
setPlanAnnotationProvider(() => {
  ensurePlanAnnoIds();
  return {
  dims: planDims as any, tags: planTags as any, notes: planNotes as any, callouts: planCallouts as any,
  // The sheet and the PDF resolve a stored reference against this set. It has
  // to be the placement set (authored elements, else the plan frame's synthetic
  // walls), not the authored store, which is empty on a linked-IFC-only project.
  elements: getPlanSnapElements() as any,
  // Room/area tags resolve live against the rooms store (Batch 5
  // Wave 3) — without this the sheet printed their frozen text.
  rooms: ((ctx.features as any).rooms?.listRooms?.() ?? []) as any,
  areas: ((ctx.features as any).rooms?.listAreas?.() ?? []) as any,
  };
});

// ── Annotation editing: select / drag / edit / delete / undo / save ──
type PlanAnno = { kind: "tag"; obj: PlanTag } | { kind: "note"; obj: PlanNote };
let planAnnoSel: PlanAnno | null = null;
let planAnnoDrag: { sel: PlanAnno; dx: number; dz: number; before: string; moved: boolean; sx: number; sy: number } | null = null;

function annoSnapshot(): string { return JSON.stringify({ tags: planTags, notes: planNotes, callouts: planCallouts }); }
function restoreAnno(json: string): void {
  try {
    const o = JSON.parse(json);
    planTags.length = 0; planTags.push(...(o.tags ?? []));
    planNotes.length = 0; planNotes.push(...(o.notes ?? []));
    planCallouts.length = 0; planCallouts.push(...(o.callouts ?? []));
  } catch { /* */ }
  planAnnoSel = null;
  if (currentPlan) renderPlan(currentPlan);
}
function recordAnno(label: string, before: string): void {
  const after = annoSnapshot();
  if (before === after) return;
  try { planHistory.push({ label, apply: () => restoreAnno(after), revert: () => restoreAnno(before) }); } catch { /* */ }
  try { import("../modules/projects/projects").then((m: any) => m.markDirty?.()); } catch { /* */ }
}
(ctx.features as any).planAnno = {
  serialize: () => JSON.parse(annoSnapshot()),
  load: (o: any) => {
    planTags.length = 0; planNotes.length = 0; planCallouts.length = 0;
    if (o && typeof o === "object") {
      planTags.push(...(o.tags ?? []));
      planNotes.push(...(o.notes ?? []));
      planCallouts.push(...(o.callouts ?? []));
    }
    planAnnoSel = null;
    if (currentPlan) renderPlan(currentPlan);
  },
};
try {
  const pend = (ctx.features as any).pendingPlanAnno;
  if (pend) {
    planTags.push(...(pend.tags ?? []));
    planNotes.push(...(pend.notes ?? []));
    planCallouts.push(...(pend.callouts ?? []));
    (ctx.features as any).pendingPlanAnno = undefined;
  }
} catch { /* */ }

// ── Filled / masking regions (BIM: Annotate > Detail > Region) ──
// Regions are keyed by the plan ViewDef id (annoViewId) — the id a sheet
// names and the plan generator looks the cut plane up by. They used to
// be keyed `plan:<levelName>`, which no sheet surface could resolve, so
// regions never reached the sheet and the cut never reached the
// generator. Legacy records under the old key migrate on load/render
// (filled-regions/types + views/region-migration).
setLegacyRegionViewResolver((levelName) => {
  try {
    const levels = listAvailableLevels();
    const level = levels.find((l) => l.name === levelName)
      ?? levels.find((l) => l.name.trim().toLowerCase() === levelName.trim().toLowerCase());
    return level ? ensurePlanViewForLevel(level).id : null;
  } catch { return null; }
});
interface RegionDraftState {
  type: "filled" | "masking" | "plan-region" | "revision-cloud";
  pts: { x: number; z: number }[];
  /** Revision-cloud capture: called with the closed polygon and the view it was drawn in. */
  onComplete?: (pts: [number, number][], viewId: string) => void;
  /** View the capture was started in — the cloud binds to this view only. */
  captureViewId?: string;
}
/** Cut plane (absolute metres) the next plan region will cut at. */
let pendingRegionCutPlane: number | null = null;
let regionDraft: RegionDraftState | null = null;
let planRegionSel: string | null = null;
/** Selected canonical detail item (Batch 5 Wave 4): repeating
 *  detail, break line, north arrow, view reference, component. */
let planDetailItemSel: string | null = null;
let planRegionDrag: { id: string; viewId: string; lastW: { x: number; z: number }; before: string; moved: boolean } | null = null;
let pendingRegionPattern: { pattern: string; patternScale: number; patternRotation: number } =
  { pattern: "ANSI31", patternScale: 1, patternRotation: 0 };

function regionSnapshot(): string { return JSON.stringify(serializeRegions()); }
function restoreRegions(json: string): void {
  try { loadRegions(JSON.parse(json)); } catch { /* */ }
  planRegionSel = null;
  planRegionDrag = null;
  if (currentPlan) renderPlan(currentPlan);
}
function recordRegions(label: string, before: string): void {
  const after = regionSnapshot();
  if (before === after) return;
  try { planHistory.push({ label, apply: () => restoreRegions(after), revert: () => restoreRegions(before) }); } catch { /* */ }
  markPlanDimsDirty();
}
(ctx.features as any).planRegions = {
  serialize: () => serializeRegions(),
  load: (arr: unknown) => {
    loadRegions(Array.isArray(arr) ? arr : []);
    planRegionSel = null;
    if (currentPlan) renderPlan(currentPlan);
  },
};
try {
  const pr = (ctx.features as any).pendingPlanRegions;
  if (Array.isArray(pr)) { loadRegions(pr); (ctx.features as any).pendingPlanRegions = undefined; }
} catch { /* */ }

/** Close the current region polygon: create the region, keep the tool active (BIM repeat). */
function finishRegionDraft(): void {
  const d = regionDraft;
  if (!d) return;
  if (d.pts.length < 3) {
    footerStatus(d.type === "revision-cloud"
      ? "Revision cloud: at least 3 points needed — keep clicking, or Esc to cancel"
      : "Region: at least 3 points needed — keep clicking, or Esc to cancel");
    return;
  }
  if (d.type === "revision-cloud") {
    const pts = d.pts.map((p) => [p.x, p.z] as [number, number]);
    const viewId = d.captureViewId ?? annoSourceViewId();
    const done = d.onComplete;
    regionDraft = null;
    planMode = "select";
    canvasWrap.style.cursor = "default";
    if (currentPlan) renderPlan(currentPlan);
    done?.(pts, viewId);
    if (currentPlan) renderPlan(currentPlan);
    footerStatus("Revision cloud placed in this view");
    return;
  }
  const viewId = annoSourceViewId();
  const before = regionSnapshot();
  const filled = d.type === "filled";
  if (d.type === "plan-region") {
    const cut = pendingRegionCutPlane ?? ((currentPlan?.level?.elevation ?? 0) + 2.4);
    const pr = addRegion({
      viewId,
      type: "plan-region",
      boundary: d.pts.map((p) => [p.x, p.z] as [number, number]),
      cutPlane: cut,
      lineWeightMm: 0.35,
      lineColor: "#7c3aed",
    });
    recordRegions("Add plan region", before);
    regionDraft = { type: d.type, pts: [] };
    // A region changes no model, so the cached plan geometry is still cut at the
    // view's own plane: regenerate, or the workspace would disagree with the sheet.
    void regenerate();
    if (currentPlan) renderPlan(currentPlan);
    footerStatus(`${domT("Plan region placed")} (${pr.id}) — ${domT("cut plane")} ${cut.toFixed(2)} m — ${domT("draw next, Enter/Esc to end")}`);
    return;
  }
  const r = addRegion({
    viewId,
    type: d.type,
    boundary: d.pts.map((p) => [p.x, p.z] as [number, number]),
    pattern: filled ? pendingRegionPattern.pattern : undefined,
    patternScale: filled ? pendingRegionPattern.patternScale : undefined,
    patternRotation: filled ? pendingRegionPattern.patternRotation : undefined,
    color: filled ? "#1f2937" : undefined,
    background: filled ? "rgba(148,163,184,0.16)" : undefined,
    maskOpacity: filled ? undefined : 1,
    lineWeightMm: 0.35,
    lineColor: filled ? "#1f2937" : "#e2e8f0",
  });
  recordRegions(filled ? "Add filled region" : "Add masking region", before);
  regionDraft = { type: d.type, pts: [] };
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(`${filled ? domT("Filled") : domT("Masking")} ${domT("region placed")} (${r.id}) — ${domT("draw next, Enter/Esc to end")}`);
}

function selectRegion(id: string | null): void {
  planRegionSel = id;
  if (currentPlan) renderPlan(currentPlan);
}

/** True when a region was selected and the pattern was applied to it. */
function applyPatternToSelectedRegion(pattern: string, scale: number, rotation: number): boolean {
  if (!planRegionSel) return false;
  const viewId = annoSourceViewId();
  const before = regionSnapshot();
  const updated = updateRegion(viewId, planRegionSel, {
    pattern, patternScale: Math.max(0.1, scale), patternRotation: ((rotation % 360) + 360) % 360,
    type: "filled",
  });
  if (!updated) return false;
  recordRegions("Region pattern", before);
  if (currentPlan) renderPlan(currentPlan);
  return true;
}

// One annotation text height for the plan: tags and notes follow the same
// dimension text size the ribbon's DIM control sets, so a tag is not a size
// larger than the note beside it and changing the annotation size moves all of
// them together. Paper millimetres, converted at the view scale, which is what
// keeps text the same size on paper when the view scale changes.
const TAG_H = () => paperMmToWorld(getDimensionStyle().textSize);
// Notes size from their TEXT TYPE (Batch 5 Wave 2), not the active
// dimension style — changing dimension size no longer restyles notes.
const NOTE_H = (n?: PlanNote) => paperMmToWorld(resolveNoteStyle(n ?? {}).sizeMm);
function authoredEls(): any[] { return authoredCache as any[]; }
/**
 * Tag resolution shared with the sheet projection (Batch 5 Wave 3):
 * typed tags read their type's label parameter live, pre-type tags
 * their stored mode, room/area tags the rooms store, and a deleted
 * target orphans as "?" instead of printing frozen placement text.
 * The canvas and the sheet call the same resolver, so they cannot
 * disagree about what a tag says.
 */
function resolvePlanTagHere(t: PlanTag) {
  const store: any = (ctx.features as any).rooms;
  return resolvePlanTag(t as any, authoredEls(), {
    rooms: store?.listRooms?.() ?? [],
    areas: store?.listAreas?.() ?? [],
    levels: listAvailableLevels(),
    viewId: t.viewId ?? annoSourceViewId(),
  });
}
function liveTagText(t: PlanTag): string {
  return resolvePlanTagHere(t).text;
}
function annoBox(a: PlanAnno) {
  if (a.kind === "tag") {
    const r = resolvePlanTagHere(a.obj);
    const h = paperMmToWorld(r.style.textSizeMm);
    const box = textBox(a.obj.x, a.obj.z, r.text, h);
    if (r.style.rotation % 180 !== 0) {
      // Vertical text runs south of its origin on paper.
      const w = box.maxX - box.minX;
      return { minX: a.obj.x - h * 0.6, maxX: a.obj.x + h * 0.6, minZ: a.obj.z - w, maxZ: a.obj.z + h * 0.4 };
    }
    if (r.style.shape !== "none") {
      const { wMm, hMm } = tagBoxMm(r.text, r.style);
      const w = paperMmToWorld(wMm), hh = paperMmToWorld(hMm);
      return { minX: a.obj.x - w * 0.1, maxX: a.obj.x + w * 1.1, minZ: a.obj.z - hh / 2, maxZ: a.obj.z + hh / 2 };
    }
    return box;
  }
  return textBox(a.obj.x, a.obj.z,
    wrapNoteText(a.obj.text, a.obj.widthMm,
      resolveNoteStyle(a.obj).sizeMm, resolveNoteStyle(a.obj).widthFactor).join("\n"),
    NOTE_H(a.obj));
}
function hitAnnotation(wx: number, wz: number): PlanAnno | null {
  const pad = worldPerPixel() * 5;
  const annoView = annoSourceViewId();
  // A hidden category is not hit-testable either: clicking where a tag
  // would be must not select an invisible tag.
  const vg = planVgFor(annoViewId());
  for (let i = annotationCategoryVisible(vg, "TextNotes") ? planNotes.length - 1 : -1; i >= 0; i--) {
    if (!annoInView(planNotes[i], annoView)) continue;
    const a: PlanAnno = { kind: "note", obj: planNotes[i] };
    if (pointInBox(wx, wz, annoBox(a), pad)) return a;
  }
  for (let i = annotationCategoryVisible(vg, "Tags") ? planTags.length - 1 : -1; i >= 0; i--) {
    if (!annoInView(planTags[i], annoView)) continue;
    const a: PlanAnno = { kind: "tag", obj: planTags[i] };
    if (pointInBox(wx, wz, annoBox(a), pad)) return a;
  }
  return null;
}
async function runTagAll(): Promise<void> {
  const res = await openFormModal({
    title: "Tag All",
    submitLabel: "Tag",
    fields: [
      {
        kind: "select", key: "category", label: "Category", default: "all",
        options: [
          ["all", "All categories"],
          ...TAG_TYPE_CATEGORIES
            .filter((c) => !["generic", "material", "multi"].includes(c.id))
            .map((c) => [c.id, c.label] as [string, string]),
        ],
      },
      {
        kind: "select", key: "mode", label: "Label", default: "1",
        options: [["1", "Mark / Name"], ["2", "Size"], ["3", "Elevation"], ["4", "Material"]],
      },
    ],
  });
  if (!res) return;
  const mode: TagMode = ({ "1": "category", "2": "size", "3": "elevation", "4": "material" } as Record<string, TagMode>)[String(res.mode).trim()] ?? "category";
  const category = String(res.category ?? "all");
  const viewId = annoSourceViewId();
  // In view = on this plan's level (elements with no level draw in
  // every plan, so they count as in view), or in the selection.
  const levels = listAvailableLevels();
  const level = levels[Number(levelSelect.value) || 0] ?? levels[0];
  // Room/Area Tag All reads the rooms store (rooms are not authored
  // elements); explicit category only — "All categories" stays the
  // element set it always tagged.
  const roomStore: any = (ctx.features as any).rooms;
  const els = category === "room" || category === "area"
    ? ((category === "room" ? roomStore?.listRooms?.() : roomStore?.listAreas?.()) ?? [])
        .filter((r: any) => !level?.id || !r.levelId || r.levelId === level.id)
        .map((r: any) => ({
          ...r, type: category,
          params: { polygon: (r.boundary ?? []).map((pt: any) => [pt.x, pt.z]) },
        }))
    : authoredEls().filter((el: any) =>
        !level?.id || !el.levelId || el.levelId === level.id);
  const only = category === "room" || category === "area"
    ? undefined
    : planSelectedIds.size ? [...planSelectedIds] : undefined;
  const typeOf = (el: any) => mode === "category"
    ? tagTypeForPlacement(el.type ?? "generic", activeTagTypeId)
    : tagTypeForPlacement(mode, activeTagTypeId);
  // Already tagged in THIS view on either store (the sheet draws
  // both): a tag on another plan no longer blocks Tag All here,
  // which the old all-views existing list did.
  const existing = [
    ...planTags.filter((t) => annoInView(t, viewId)),
    ...getCanonicalTags(viewId).map((t) => ({
      x: Number.NaN, z: Number.NaN, text: "", elementId: t.ref.elementId,
      mode: "category" as TagMode, typeId: t.typeId,
    })),
  ];
  const before = annoSnapshot();
  const added = buildTagAll(els, existing as any, {
    mode: category === "room" || category === "area" ? category : mode,
    categories: category === "all" ? undefined : [category],
    only,
    typeId: (el) => typeOf(el).id,
    label: (el) => tagTypeLabel(typeOf(el), el, { levels, viewId }),
    leader: planTagLeader ?? true,
  });
  if (!added.length) {
    footerStatus(`Tag All: nothing new to tag${only ? " in the selection" : ""} in this view`);
    return;
  }
  for (const t of added as PlanTag[]) {
    t.viewId ??= viewId;
    if (planTagLeader === null && t.typeId) t.leader = getTagType(t.typeId).leader;
  }
  planTags.push(...(added as PlanTag[]));
  recordAnno("Tag all", before);
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(`${domT("Tag All:")} ${added.length} ${domT("tag(s) placed")}${only ? domT(" (selection)") : ""} ${domT("- drag a tag to move it, double-click to edit, Delete to remove")}`);
}

const SNAP_TOL = 0.35; // meters

/** Nearest authored linear segment for Angular / Arc dimension picks. */
function findNearestSegment(point: { x: number; z: number }, tol = 0.8): {
  x1: number; z1: number; x2: number; z2: number; elementId?: string; distance: number;
} | null {
  const els = authoredCache as any[];
  let best: { x1: number; z1: number; x2: number; z2: number; elementId?: string; distance: number } | null = null;
  for (const el of els) {
    const p = el?.params;
    if (!p?.start || !p?.end) continue;
    const ax = p.start[0], az = p.start[1], bx = p.end[0], bz = p.end[1];
    const dx = bx - ax, dz = bz - az;
    const L2 = dx * dx + dz * dz || 1;
    let t = ((point.x - ax) * dx + (point.z - az) * dz) / L2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx, pz = az + t * dz;
    const d = Math.hypot(point.x - px, point.z - pz);
    if (d <= tol && (!best || d < best.distance)) {
      best = { x1: ax, z1: az, x2: bx, z2: bz, elementId: String(el.id), distance: d };
    }
  }
  // Fallback: plan segments (IFC cut)
  if (currentPlan) {
    for (const s of currentPlan.segments) {
      const dx = s.x2 - s.x1, dz = s.z2 - s.z1;
      const L2 = dx * dx + dz * dz || 1;
      let t = ((point.x - s.x1) * dx + (point.z - s.z1) * dz) / L2;
      t = Math.max(0, Math.min(1, t));
      const px = s.x1 + t * dx, pz = s.z1 + t * dz;
      const d = Math.hypot(point.x - px, point.z - pz);
      if (d <= tol && (!best || d < best.distance)) {
        best = { x1: s.x1, z1: s.z1, x2: s.x2, z2: s.z2, distance: d };
      }
    }
  }
  return best;
}

function segmentAngleDeg(s1: { x1: number; z1: number; x2: number; z2: number },
                         s2: { x1: number; z1: number; x2: number; z2: number }): {
  deg: number; vx: number; vz: number;
} {
  const a1 = Math.atan2(s1.z2 - s1.z1, s1.x2 - s1.x1);
  const a2 = Math.atan2(s2.z2 - s2.z1, s2.x2 - s2.x1);
  let deg = Math.abs((a2 - a1) * 180 / Math.PI);
  if (deg > 180) deg = 360 - deg;
  // Approximate vertex: midpoint of closest endpoints
  const ends1 = [{ x: s1.x1, z: s1.z1 }, { x: s1.x2, z: s1.z2 }];
  const ends2 = [{ x: s2.x1, z: s2.z1 }, { x: s2.x2, z: s2.z2 }];
  let bestD = Infinity, vx = (s1.x1 + s1.x2) / 2, vz = (s1.z1 + s1.z2) / 2;
  for (const p of ends1) for (const q of ends2) {
    const d = Math.hypot(p.x - q.x, p.z - q.z);
    if (d < bestD) { bestD = d; vx = (p.x + q.x) / 2; vz = (p.z + q.z) / 2; }
  }
  return { deg, vx, vz };
}

function findNearestPointElement(point: { x: number; z: number }, tol = 1.0): {
  x: number; z: number; elev: number; elementId?: string; distance: number;
} | null {
  const els = authoredCache as any[];
  let best: { x: number; z: number; elev: number; elementId?: string; distance: number } | null = null;
  for (const el of els) {
    const p = el?.params;
    if (p?.point) {
      const d = Math.hypot(point.x - p.point[0], point.z - p.point[1]);
      if (d <= tol && (!best || d < best.distance)) {
        best = { x: p.point[0], z: p.point[1], elev: Number(p.elevation ?? p.point[2] ?? 0), elementId: String(el.id), distance: d };
      }
    } else if (p?.start && p?.end) {
      const mx = (p.start[0] + p.end[0]) / 2, mz = (p.start[1] + p.end[1]) / 2;
      const d = Math.hypot(point.x - mx, point.z - mz);
      if (d <= tol && (!best || d < best.distance)) {
        best = { x: mx, z: mz, elev: Number(p.elevation ?? 0), elementId: String(el.id), distance: d };
      }
    }
  }
  return best;
}


function collectSnapPoints(): { x: number; z: number; kind: string }[] {
  const pts: { x: number; z: number; kind: string }[] = [];
  if (!currentPlan) return pts;
  for (const s of currentPlan.segments) {
    pts.push({ x: s.x1, z: s.z1, kind: "End" });
    pts.push({ x: s.x2, z: s.z2, kind: "End" });
    pts.push({ x: (s.x1 + s.x2) / 2, z: (s.z1 + s.z2) / 2, kind: "Mid" });
  }
  // Grid 1 m
  const b = currentPlan.bounds;
  if (isFinite(b.minX)) {
    for (let x = Math.floor(b.minX) - 2; x <= Math.ceil(b.maxX) + 2; x++) {
      for (let z = Math.floor(b.minZ) - 2; z <= Math.ceil(b.maxZ) + 2; z++) {
        pts.push({ x, z, kind: "Grid" });
      }
    }
  }
  return pts;
}

function findPlanSnap(wx: number, wz: number): { x: number; z: number; kind: string } | null {
  const priority: Record<string, number> = { End: 0, Mid: 1, Ortho: 2, Grid: 3 };
  let best: { x: number; z: number; kind: string } | null = null;
  let bestScore = 1e9;
  const consider = (p: { x: number; z: number; kind: string }, tol: number) => {
    const d = Math.hypot(p.x - wx, p.z - wz);
    if (d > tol) return;
    const score = (priority[p.kind] ?? 5) * 10 + d;
    if (score < bestScore) { bestScore = score; best = p; }
  };
  for (const p of collectSnapPoints()) {
    const tol = p.kind === "Grid" ? 0.15 : SNAP_TOL;
    if (p.kind === "Grid") continue; // only grid near cursor via separate pass
    consider(p, tol);
  }
  // Ortho to start
  if (planDrawStart) {
    consider({ x: planDrawStart.x, z: wz, kind: "Ortho" }, SNAP_TOL);
    consider({ x: wx, z: planDrawStart.z, kind: "Ortho" }, SNAP_TOL);
  }
  // Grid only if nothing better
  if (!best) {
    const gx = Math.round(wx);
    const gz = Math.round(wz);
    consider({ x: gx, z: gz, kind: "Grid" }, 0.2);
  }
  return best;
}

const spacer = document.createElement("div");
spacer.style.cssText = "flex:1";

const toolHint = document.createElement("span");
toolHint.style.cssText = "font:11px system-ui;color:#94a3b8;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
toolHint.textContent = "Use Architecture / Annotate tabs to model · snaps ON";

/* BIM-like placement options: Width / Height / Elevation */
function numInput(label: string, value: number, onChange: (v: number) => void, step = 0.05) {
  const wrap = document.createElement("label");
  wrap.style.cssText = "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8";
  const span = document.createElement("span");
  span.textContent = label;
  const inp = document.createElement("input");
  inp.type = "number";
  inp.step = String(step);
  inp.value = String(value);
  inp.style.cssText =
    "width:64px;padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;font:11px system-ui";
  inp.oninput = () => {
    const v = Number(inp.value);
    if (Number.isFinite(v) && v > 0) onChange(v);
  };
  wrap.append(span, inp);
  return wrap;
}
/* Length fields show and accept the project length unit (mm, m, ft-in ...)
   instead of fixed mm: the display goes through units.formatLength and input
   through units.parseLengthInput, so an Imperial project sees e.g. 8" or
   0'-8" instead of 200 "mm". */
function lenInput(label: string, get: () => number, set: (m: number) => void, allowZero = false) {
  const wrap = document.createElement("label");
  wrap.style.cssText = "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8";
  const span = document.createElement("span");
  const inp = document.createElement("input");
  inp.type = "text";
  inp.inputMode = "decimal";
  inp.style.cssText =
    "width:92px;padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;font:11px system-ui";
  const sync = () => {
    span.textContent = label;
    inp.value = units.formatLength(get());
  };
  inp.onchange = () => {
    const m = units.parseLengthInput(inp.value);
    if (m != null && (allowZero ? Number.isFinite(m) : m > 0)) set(m);
    sync(); // normalize the display, and recover from an unparseable entry
  };
  sync();
  wrap.append(span, inp);
  (wrap as unknown as { syncLen: () => void }).syncLen = sync;
  return wrap;
}
const widthInp = lenInput("W", () => planWidth, (m) => { planWidth = m; });
const heightInp = lenInput("H", () => planHeight, (m) => { planHeight = m; });
const elevInp = lenInput("Elev", () => planElevOffset, (m) => { planElevOffset = m; }, true);
const syncPlanLenInputs = () => {
  for (const w of [widthInp, heightInp, elevInp]) (w as unknown as { syncLen?: () => void }).syncLen?.();
};
const slopeInp = (() => {
  const w = numInput("Slope", 0, () => {}, 0.1);
  const inp = w.querySelector("input") as HTMLInputElement;
  inp.min = "-100"; inp.title = "Slope % for pipes/ducts/trays/conduits while drawing (+ rises toward the end, 0 = flat)";
  const apply = () => { void import("./authoring").then((a) => a.setDrawSlope(Number(inp.value) || 0)); };
  inp.oninput = apply; inp.onchange = apply;
  (w.querySelector("span") as HTMLElement).textContent = "Slope(%)";
  return w;
})();


/* -- Project North / True North: orientation switch, rotated view and north arrow -- */
const orientSelect = document.createElement("select");
orientSelect.title = "Plan orientation: Project North keeps the model's own up; True North turns the plan so real north is up";
orientSelect.style.cssText = "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;font:11px system-ui";
for (const [v, l] of [["project", "Project North"], ["true", "True North"]]) {
  const o = document.createElement("option"); o.value = v; o.textContent = l; orientSelect.appendChild(o);
}
orientSelect.onchange = () => {
  // Batch 1b: orientation is a property of this view, not the
  // project. The project planOrientation remains the default for
  // views that never set their own.
  updateView(annoViewId(), {
    orientation: orientSelect.value === "true" ? "true" : "project",
  });
  applyPlanOrientation();
};
const trueNorthBtn = document.createElement("button");
trueNorthBtn.style.cssText = "padding:3px 8px;background:#1e2430;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;font:11px system-ui;cursor:pointer;white-space:nowrap";
trueNorthBtn.title = "Set the angle between Project North and True North";
trueNorthBtn.onclick = () => { void import("./north-ui").then((m) => m.promptTrueNorth()); };

const northArrow = document.createElement("div");
northArrow.style.cssText = "position:absolute;right:12px;top:12px;width:64px;z-index:45;pointer-events:none;text-align:center;font:700 9px system-ui,sans-serif;color:#334155";
northArrow.title = "Red = True North · Blue = Project North";
northArrow.innerHTML =
  '<svg width="64" height="64" viewBox="-36 -36 72 72" xmlns="http://www.w3.org/2000/svg">' +
  '<circle r="29" fill="rgba(255,255,255,.85)" stroke="#94a3b8" stroke-width="1"/>' +
  '<g id="obs-pn-proj"><polygon points="0,-27 4,-8 -4,-8" fill="#2563eb"/><text y="-28.5" font-size="6.5" text-anchor="middle" fill="#2563eb" font-family="system-ui">PN</text></g>' +
  '<g id="obs-pn-true"><polygon points="0,-23 6,0 0,-5 -6,0" fill="#dc2626" stroke="#fff" stroke-width=".7"/><polygon points="0,23 4,0 0,5 -4,0" fill="#cbd5e1"/>' +
  '<text y="-12" font-size="9" text-anchor="middle" fill="#fff" font-family="system-ui" font-weight="700">N</text></g></svg><div id="obs-pn-label"></div>';
canvasWrap.appendChild(northArrow);

/**
 * The compass angle is a word plus a number. Written as one string the words
 * could never be translated, so the words and the angle are separate nodes and
 * only the angle node is rewritten as north changes.
 *
 * Built on first use, not at module load: this module is imported by code that
 * runs where there is no document (the Cloudflare build), and a top-level
 * createElement there fails the whole build.
 */
let trueNorthValue: HTMLSpanElement | null = null;
function ensureTrueNorthNodes(): void {
  if (trueNorthValue) return;
  const words = document.createElement("span");
  words.textContent = "True N:";
  const value = document.createElement("span");
  value.textContent = "0°";
  trueNorthBtn.replaceChildren(words, " ", value);
  trueNorthValue = value;
}

function applyPlanOrientation(): void {
  const st = getNorthState();
  const viewOrientation = resolveViewOrientation(annoViewId());
  const rot = planRotationDeg(st, viewOrientation);
  orientSelect.value = viewOrientation ?? st.planOrientation;
  ensureTrueNorthNodes();
  const angleText = formatNorthAngle(st.trueNorthAngle);
  if (trueNorthValue && trueNorthValue.textContent !== angleText) trueNorthValue.textContent = angleText;
  const t = rot === 0 ? "" : `rotate(${rot}deg)`;
  for (const el of [svg as unknown as HTMLElement, __planCursorSvg as unknown as HTMLElement | null]) {
    if (!el) continue;
    el.style.transformOrigin = "50% 50%";
    el.style.transform = t;
  }
  // arrows: project north is up when the plan is shown in project orientation; true north sits angle clockwise of it
  northArrow.querySelector("#obs-pn-proj")?.setAttribute("transform", `rotate(${rot})`);
  northArrow.querySelector("#obs-pn-true")?.setAttribute("transform", `rotate(${rot + st.trueNorthAngle})`);
  const lbl = northArrow.querySelector("#obs-pn-label");
  if (lbl) lbl.textContent = (viewOrientation ?? st.planOrientation) === "true" ? "True North up" : "Project North up";
}
onNorthChanged(applyPlanOrientation);
applyPlanOrientation();

/* Wall options — Location Line + Join (BIM Place Wall) */
const locSelect = document.createElement("select");
locSelect.title = "Location Line";
locSelect.style.cssText =
  "padding:3px 6px;background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;font:11px system-ui;max-width:140px";
const LOC_OPTS: [string, string][] = [
  ["wall-centerline", "Wall Centerline"],
  ["core-centerline", "Core Centerline"],
  ["finish-exterior", "Finish: Exterior"],
  ["finish-interior", "Finish: Interior"],
  ["core-exterior", "Core: Exterior"],
  ["core-interior", "Core: Interior"],
];
for (const [v, l] of LOC_OPTS) {
  const o = document.createElement("option");
  o.value = v; o.textContent = l;
  locSelect.appendChild(o);
}
locSelect.onchange = () => {
  void import("./authoring").then((m) => {
    m.setWallLocationLine?.(locSelect.value as any);
  });
};

const joinSelect = document.createElement("select");
joinSelect.title = "End / Join connection";
joinSelect.style.cssText = locSelect.style.cssText;
const JOIN_OPTS: [string, string][] = [
  ["allow", "Join: Allow"],
  ["disallow", "Join: Disallow"],
  ["extended", "Join: Extended"],
  ["chamfer", "Join: Chamfer"],
  ["butt", "Join: Butt"],
];
for (const [v, l] of JOIN_OPTS) {
  const o = document.createElement("option");
  o.value = v; o.textContent = l;
  joinSelect.appendChild(o);
}
joinSelect.onchange = () => {
  void import("./authoring").then((m) => {
    m.setWallJoinStatus?.(joinSelect.value as any);
  });
};

const chainChk = document.createElement("label");
chainChk.style.cssText = "display:flex;align-items:center;gap:4px;font:11px system-ui;color:#94a3b8";
const chainInput = document.createElement("input");
chainInput.type = "checkbox";
chainInput.checked = true;
chainInput.onchange = () => {
  void import("./authoring").then((m) => m.setWallChain?.(chainInput.checked));
};
chainChk.append(chainInput, document.createTextNode("Chain"));

const wallOptsWrap = document.createElement("div");
wallOptsWrap.style.cssText = "display:none;align-items:center;gap:6px";
// BIM Place Wall options order: Location Line ? Join Status ? Chain
wallOptsWrap.append(locSelect, joinSelect, chainChk);
locSelect.title = "Location Line (BIM)";
joinSelect.title = "Wall Join Status";
chainChk.title = "Chain · continuous wall path";

function showWallOpts(on: boolean) {
  wallOptsWrap.style.display = on ? "flex" : "none";
}

/* Professional international 2D modeling toolbar layout (BIM / ArchiCAD / desktop drafting software style)
 * Groups: Identity | Level & Cut | Drawing scale & units | Active tool hint | Element params | Underlay & export
 */
function makeGroupLabel(text: string): HTMLElement {
  const w = document.createElement("span");
  w.style.cssText = "font:600 10px system-ui;letter-spacing:.4px;text-transform:uppercase;color:var(--text-tertiary,#6b7280);margin-inline-end:2px;";
  w.textContent = text;
  return w;
}
function makeGroup(label: string, ...els: (HTMLElement | null)[]): HTMLElement {
  const g = document.createElement("div");
  // flex:0 0 auto keeps a group whole: without it the groups shrink and their
  // own contents squeeze instead of moving to the next row.
  g.style.cssText = "display:flex;align-items:center;gap:6px;padding:0 8px;border-inline-end:1px solid var(--border-subtle,#2a2e3a);min-height:36px;max-width:100%;box-sizing:border-box;flex:0 0 auto;flex-wrap:wrap;";
  if (label) g.appendChild(makeGroupLabel(label));
  for (const el of els) if (el) g.appendChild(el);
  return g;
}

// The toolbar wraps instead of scrolling sideways. At 1280 wide its groups
// measure ~2700px, and a horizontal scroll hid the trailing half - including
// the plan's own close button, which sat 1400px off-screen in RTL with nothing
// on screen to say so. A row that wraps is visible; a row that scrolls is not.
header.style.cssText =
  "display:flex;align-items:center;flex-wrap:wrap;gap:0;padding:0 4px 0 8px;" +
  "background:var(--bg-surface,#12141b);border-bottom:1px solid var(--border-default,#2a2e3a);" +
  "min-height:40px;flex:none;overflow:visible;row-gap:2px;";

const titleEl = document.createElement("div");
titleEl.style.cssText = "font:700 12px system-ui;color:var(--text-primary,#e8eaf0);padding:0 10px 0 4px;white-space:nowrap;border-inline-end:1px solid var(--border-subtle,#2a2e3a);min-height:36px;display:flex;align-items:center;";
titleEl.textContent = "Floor Plan";
titleEl.title = "2D Floor Plan · international BIM drafting environment";

header.append(
  titleEl,
  makeGroup("Level", levelSelect, cutSlider, cutLabel),
  makeGroup("Scale", scaleSelect, unitSelect),
  makeGroup("Dim", dimTypeSelect, dimTypesBtn, chainDimLabel),
  makeGroup("Text", textTypeSelect, textTypesBtn, textLeaderLabel),
  makeGroup("Tag", tagTypeSelect, tagTypesBtn, tagLeaderLabel),
  makeGroup("North", orientSelect, trueNorthBtn),
  makeGroup("", toolHint),
  makeGroup("Params", widthInp, heightInp, elevInp, slopeInp, wallOptsWrap),
  makeGroup("Select", filterSelBtn, prevSelBtn, allInstBtn),
  spacer,
  makeGroup("", cadBtn, clearCadBtn, renderBtn, printBtn, exportBtn, aiPlanBtn, dockBtn, dockSideBtn, closeBtn),
);
// Remove trailing border on last group. The separator is border-inline-end,
// so clearing the physical right border did nothing under RTL.
const lastG = header.lastElementChild as HTMLElement | null;
if (lastG) lastG.style.borderInlineEnd = "none";

/**
 * Name the open view in the header (Batch 2b): a bound duplicate /
 * dependent / RCP says exactly which view it is — and, for a
 * dependent, that annotation is shared with its primary. The Level
 * control is labelled as the way back to the canonical plan.
 */
function updateWorkspaceTitle(): void {
  const binding = workspaceBinding();
  if (binding.isOverride && binding.view) {
    titleEl.textContent = planWorkspaceTitle(binding.view, binding.primary);
    titleEl.title = "Plan Workspace bound to this view — its crop, scale, graphics and grid bubbles are this view's own"
      + (binding.isDependent
        ? "; annotation is shared with the primary, so edits here appear there too"
        : "")
      + ". Changing Level returns to that level's canonical plan.";
    levelSelect.title = "Level — changing it returns to that level's canonical plan view";
  } else {
    titleEl.textContent = binding.view
      ? planWorkspaceTitle(binding.view, null)
      : "Floor Plan";
    titleEl.title = "2D Floor Plan · international BIM drafting environment";
    levelSelect.title = "Level";
  }
}

canvasWrap.style.background = "#ffffff";
overlay.style.background = "#1a1d27";

/* -- drawing / DWG underlay for tracing & modeling --------------------------- */
let cadUnderlayUrl: string | null = null;
let cadUnderlayOpacity = 0.45;
let cadUnderlayVisible = true;
let cadImageEl: SVGImageElement | null = null;

// Import the underlay snap module to store entity data for snap querying.
// This enables the "trace over DWG" workflow: walls snap to DWG endpoints.
import { storeUnderlayFromDxf, clearUnderlayData, setUnderlaySnapEnabled, isUnderlaySnapEnabled } from "./cad-underlay-snap";
import { notify, uiAlert } from "../core/notify";
import { isReviewMode } from "../modules/review/review-state";
import { promptLine, openFormModal, showTableDialog } from "./form-modal";
import { openAiChatInHost, closeAiChat, isAiChatVisible, isAiChatPlanHosted, releaseAiChatToDefaultHost } from "./ai-chat";
import { shortcuts } from "./shortcuts";
import { registerEscapeScope } from "../core/escape-all";
import { createSelectionCycle, authoredElementsAt, planHitsToCandidates, formatCycleStatus } from "../modules/selection/selection-cycle";
import { createPlanCommandLine, planHelpRows, type PlanCommandLine } from "./plan-command-line";
import { resolveCommand, parsePointEntry } from "../modules/plan/plan-commands";
import { fmtLength, units } from "../core/units";

// Temporary-dimension labels and typed edits follow the project's length unit.
setPlanTempDimUnits((m) => units.formatLength(m), (raw) => units.parseLength(raw));


async function loadCadFileAsUnderlay(file: File) {
  if (cadUnderlayUrl) URL.revokeObjectURL(cadUnderlayUrl);
  const ext = (file.name.split(".").pop() ?? "").toLowerCase();
  if (ext === "dxf") {
    const text = await file.text();
    // Store entity data for snap querying (lines, polylines, circles).
    const snapCount = storeUnderlayFromDxf(text);
    console.log(`[plan] Drawing underlay: ${snapCount} snap points stored for tracing`);
    const svgContent = dxfToSvgUnderlay(text);
    const blob = new Blob([svgContent], { type: "image/svg+xml" });
    cadUnderlayUrl = URL.createObjectURL(blob);
  } else if (ext === "svg" || file.type.includes("svg")) {
    cadUnderlayUrl = URL.createObjectURL(file);
  } else {
    cadUnderlayUrl = URL.createObjectURL(file);
  }
  cadUnderlayVisible = true;
  applyCadUnderlay();
  footerStatus(`Drawing underlay linked: ${file.name} — trace walls/columns on top (snap enabled)`);
}

async function linkCadVector(file: File): Promise<boolean> {
  if (!/\.(dwg|dxf)$/i.test(file.name)) return false;
  const m = await import("../modules/cad-link");
  m.setupCadLinks();
  await m.linkCadFileInteractive(file);
  return true;
}

async function linkCadUnderlay() {
  try {
    const pending = (ctx.features as any).pendingCadFile as File | undefined;
    if (pending && await linkCadVector(pending)) { (ctx.features as any).pendingCadFile = null; return; }
    if (pending) {
      try {
        (ctx.features as any).pendingCadFile = null;
        await loadCadFileAsUnderlay(pending);
        return;
      } catch (err) {
        console.error("[plan] pending drawing link failed", err);
      }
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".dwg,.dxf,.svg,.png,.jpg,.jpeg,.webp,.gif,image/*";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        if (await linkCadVector(file)) return;
        await loadCadFileAsUnderlay(file);
      } catch (err) {
        console.error("[plan] drawing link failed", err);
        uiAlert("Could not load drawing underlay. Use SVG, PNG, JPG, or DXF.");
      }
    };
    input.click();
  } catch (err) {
    console.error("[plan] drawing picker failed", err);
  }
}

try {
  (ctx.features as any).autoLinkCad = async (file: File) => {
    if (await linkCadVector(file)) return;
    await loadCadFileAsUnderlay(file);
  };
} catch { /* */ }

function clearCadUnderlay() {
  try {
    if (cadUnderlayUrl) URL.revokeObjectURL(cadUnderlayUrl);
    cadUnderlayUrl = null;
    cadImageEl?.remove();
    cadImageEl = null;
    clearUnderlayData();
    footerStatus("Drawing underlay cleared (snap data removed)");
  } catch { /* */ }
}

try {
  window.addEventListener("obs:cad-links-changed", (ev) => {
    const added = (ev as CustomEvent).detail?.kind === "added";
    try {
      if (added) { planViewUserAdjusted = false; currentZoom = paperZoom(); panX = 0; panY = 0; }
      if (currentPlan && svg) renderPlan(currentPlan);
      // Plan not generated yet (opened on an empty model): build it so the drawing shows.
      else if (added && svg.isConnected) void regenerate();
    } catch { /* plan not open */ }
  });
} catch { /* */ }

try {
  // A registered module store changing (a keynote assigned from the ribbon's
  // dialog, a tag removed, a group edited) has to reach the canvas: the tag
  // loop in renderPlan reads those stores on every pass, so without this the
  // assignment was recorded, the toast said it was, and the plan still showed
  // the drawing from before. Coalesced to one repaint per frame.
  let moduleRepaintQueued = false;
  window.addEventListener(MODULE_STATE_CHANGED_EVENT, () => {
    if (moduleRepaintQueued) return;
    moduleRepaintQueued = true;
    const run = () => {
      moduleRepaintQueued = false;
      try { if (currentPlan && svg) renderPlan(currentPlan); } catch { /* plan not open */ }
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  });
} catch { /* */ }

function applyCadUnderlay() {
  if (!cadUnderlayUrl || !currentPlan) return;
  if (!cadUnderlayVisible) {
    cadImageEl?.remove();
    cadImageEl = null;
    return;
  }
  try {
    cadImageEl?.remove();
    const b = currentPlan.bounds;
    const pad = planCropView ? 0.5 : 3;
    const vbMinX = b.minX - pad;
    const vbMinY = -(b.maxZ + pad);
    const vbW = (b.maxX - b.minX) + 2 * pad;
    const vbH = (b.maxZ - b.minZ) + 2 * pad;

    const img = document.createElementNS("http://www.w3.org/2000/svg", "image");
    // The underlay URL is always one of our own blob: object URLs; refuse
    // anything else rather than hand a foreign scheme to an SVG <image>.
    if (!cadUnderlayUrl.startsWith("blob:")) return;
    img.setAttribute("href", cadUnderlayUrl);
    img.setAttribute("x", String(vbMinX));
    img.setAttribute("y", String(vbMinY));
    img.setAttribute("width", String(Math.max(vbW, 1)));
    img.setAttribute("height", String(Math.max(vbH, 1)));
    img.setAttribute("opacity", String(cadUnderlayOpacity));
    img.setAttribute("preserveAspectRatio", "xMidYMid meet");
    // Insert behind geometry
    if (svg.firstChild) svg.insertBefore(img, svg.firstChild);
    else svg.appendChild(img);
    cadImageEl = img;
  } catch (err) {
    console.warn("[plan] apply underlay failed", err);
  }
}

/** Toggle underlay visibility on/off. Returns the new state. */
export function toggleUnderlayVisibility(): boolean {
  cadUnderlayVisible = !cadUnderlayVisible;
  applyCadUnderlay();
  footerStatus(`Drawing underlay: ${cadUnderlayVisible ? "visible" : "hidden"}`);
  return cadUnderlayVisible;
}

/** Toggle snap-to-underlay on/off. Returns the new state. */
export function toggleUnderlaySnap(): boolean {
  const newState = !isUnderlaySnapEnabled();
  setUnderlaySnapEnabled(newState);
  footerStatus(`Drawing underlay snap: ${newState ? "ON" : "OFF"}`);
  return newState;
}

/** Minimal DXF ? SVG converter for LINE and LWPOLYLINE (modeling underlay). */
function dxfToSvgUnderlay(dxf: string): string {
  const lines: string[] = [];
  const rows = dxf.split(/\r?\n/);
  let i = 0;
  const num = () => { i++; return parseFloat(rows[i] ?? "0") || 0; };
  const str = () => { i++; return (rows[i] ?? "").trim(); };

  while (i < rows.length) {
    const code = (rows[i] ?? "").trim();
    if (code === "0") {
      const entity = str();
      if (entity === "LINE") {
        let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
        while (i < rows.length - 1) {
          const c = (rows[++i] ?? "").trim();
          if (c === "0") { i--; break; }
          if (c === "10") x1 = num();
          else if (c === "20") y1 = num();
          else if (c === "11") x2 = num();
          else if (c === "21") y2 = num();
          else i++;
        }
        lines.push(`<line x1="${x1}" y1="${-y1}" x2="${x2}" y2="${-y2}" stroke="#334155" stroke-width="0.05"/>`);
      } else if (entity === "LWPOLYLINE" || entity === "POLYLINE") {
        const pts: [number, number][] = [];
        let closed = false;
        while (i < rows.length - 1) {
          const c = (rows[++i] ?? "").trim();
          if (c === "0") { i--; break; }
          if (c === "10") {
            const x = num();
            // expect 20 next
            let y = 0;
            if ((rows[i + 1] ?? "").trim() === "20") { i++; y = num(); }
            pts.push([x, y]);
          } else if (c === "70") {
            closed = (num() & 1) === 1;
          } else i++;
        }
        if (pts.length >= 2) {
          const d = pts.map((p, idx) => `${idx === 0 ? "M" : "L"}${p[0]} ${-p[1]}`).join(" ") + (closed ? " Z" : "");
          lines.push(`<path d="${d}" fill="none" stroke="#334155" stroke-width="0.05"/>`);
        }
      }
    }
    i++;
  }

  // Bounds
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const L of lines) {
    const nums = L.match(/-?\d+\.?\d*/g)?.map(Number) ?? [];
    for (let k = 0; k + 1 < nums.length; k += 2) {
      minX = Math.min(minX, nums[k]); maxX = Math.max(maxX, nums[k]);
      minY = Math.min(minY, nums[k + 1]); maxY = Math.max(maxY, nums[k + 1]);
    }
  }
  if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 10; maxY = 10; }
  const pad = 1;
  return `<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX - pad} ${minY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}">
    <rect x="${minX - pad}" y="${minY - pad}" width="${maxX - minX + 2 * pad}" height="${maxY - minY + 2 * pad}" fill="#f8fafc"/>
    ${lines.join("\n")}
  </svg>`;
}

/**
 * Last message handed to footerStatus, so the plan renderer can restore it.
 *
 * renderPlan rebuilds the footer (footer.innerHTML = "") on every frame; without
 * this, a status written immediately before a re-render — e.g. the aligned
 * dimension's "Click to place the dimension line (third point = position)"
 * after the second boundary pick, whose handler calls renderPlan right after
 * footerStatus — is wiped before the user can read it, making multi-pick tools
 * appear to silently exit. Persisted across rebuilds and consumed only by a
 * new footerStatus or an explicit clear.
 */
let lastFooterStatus = "";

function footerStatus(msg: string) {
  lastFooterStatus = msg;
  try {
    const el = footer.querySelector("[data-status]") as HTMLElement | null;
    if (el) el.textContent = msg;
    else {
      const s = document.createElement("span");
      s.dataset.status = "1";
      s.style.cssText = "color:#94a3b8;margin-inline-start:8px";
      s.textContent = msg;
      footer.appendChild(s);
    }
  } catch { /* */ }
}

levelSelect.onchange = () => {
  // Manual Level change clears a specific-view binding (Batch 2b):
  // picking a level means that level's canonical plan.
  if (clearWorkspaceOverride()) footerStatus("Level changed — Plan Workspace back on the level's canonical plan view");
  void regenerate(); renderPlanViewProperties();
};
cutSlider.oninput = () => {
  cutHeight = Number(cutSlider.value);
  cutLabel.textContent = `Cut: ${fmtLength(cutHeight)}`;
};
cutSlider.onchange = () => { persistPlanRangeToViewDef(); void regenerate(); };
// Project units hydrate after this panel is built (boot order), so keep the label in step with the unit config.
units.onChange(() => { cutLabel.textContent = `Cut: ${fmtLength(cutHeight)}`; syncPlanLenInputs(); unitSelect.value = getDimensionStyle().unit; });

function divider() {
  const d = document.createElement("div");
  d.style.cssText = "width:1px;height:22px;background:var(--border-default,#2a2e3a);";
  return d;
}

/* -------------------------------------------------------------------------
   SVG rendering
   ------------------------------------------------------------------------- */
const STYLE = {
  // Line weight hierarchy, in the order a drawing set reads it: cut edges are
  // the heaviest, then fine detail, then the overhead and below bands, then the
  // beyond band. The ratios matter more than the absolute numbers.
  cut:       { stroke: "#111827", width: 2.8, dash: "" },
  fine:      { stroke: "#111827", width: 0.55, dash: "" },
  overhead:  { stroke: "#6b7280", width: 0.7, dash: "6 4" },
  below:     { stroke: "#9ca3af", width: 0.5, dash: "3 4" },
  // R10 — Revit <Beyond> line style for the Bottom-to-View-Depth band:
  // lighter and more sparsely dashed than below, so the bands read
  // cut > below > beyond.
  beyond:    { stroke: "#c3c8d0", width: 0.4, dash: "2 5" },
  grid:      { stroke: "#b91c1c", width: 1.0, dash: "24 4 4 4" },
  dimension: { stroke: "#1d4ed8", width: 0.55, dash: "" },
  title:     { stroke: "#333",    width: 0.5, dash: "" },
};

function screen(x: number, z: number) {
  // Flip Z so north points up
  return { x, y: -z };
}

/** Map client mouse position ? world XZ on the plan. */
function clientToWorld(clientX: number, clientY: number): { x: number; z: number } | null {
  try {
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const inv = ctm.inverse();
    const sp = pt.matrixTransform(inv);
    // screen y is -worldZ
    return { x: sp.x, z: -sp.y };
  } catch {
    return null;
  }
}

function clientToPlan(e: { clientX: number; clientY: number }): { x: number; z: number } | null {
  const m = svg.getScreenCTM();
  if (!m) return null;
  const pt = svg.createSVGPoint();
  pt.x = e.clientX; pt.y = e.clientY;
  const p = pt.matrixTransform(m.inverse());
  return { x: p.x, z: -p.y };
}

/** Crop rectangle + drag handles, drawn in the plan SVG at true world coordinates. */
function renderCropUi(crop: ReturnType<typeof getCropRegion>, zoomedW: number): void {
  const NS = "http://www.w3.org/2000/svg";
  const ui = document.createElementNS(NS, "g");
  ui.setAttribute("data-obs-crop-ui", "1");
  const lw = Math.max(zoomedW / 900, 0.003);
  const rect = document.createElementNS(NS, "rect");
  rect.setAttribute("x", String(crop.minX));
  rect.setAttribute("y", String(-crop.maxY));
  rect.setAttribute("width", String(crop.maxX - crop.minX));
  rect.setAttribute("height", String(crop.maxY - crop.minY));
  rect.setAttribute("fill", "none");
  rect.setAttribute("stroke", "#0ea5e9");
  rect.setAttribute("stroke-width", String(lw));
  rect.setAttribute("stroke-dasharray", `${lw * 6} ${lw * 4}`);
  rect.setAttribute("pointer-events", "none");
  ui.appendChild(rect);
  svg.appendChild(ui);
  if (getActiveCropView() !== currentPlanCropViewId()) return;

  const hs = Math.max(zoomedW / 110, 0.01);
  const cx = (crop.minX + crop.maxX) / 2, cz = (crop.minY + crop.maxY) / 2;
  const defs: Array<[string, number, number, string]> = [
    ["nw", crop.minX, crop.maxY, "nwse-resize"], ["n", cx, crop.maxY, "ns-resize"], ["ne", crop.maxX, crop.maxY, "nesw-resize"],
    ["e", crop.maxX, cz, "ew-resize"], ["se", crop.maxX, crop.minY, "nwse-resize"], ["s", cx, crop.minY, "ns-resize"],
    ["sw", crop.minX, crop.minY, "nesw-resize"], ["w", crop.minX, cz, "ew-resize"],
  ];
  for (const [handle, x, z, cursor] of defs) {
    const h = document.createElementNS(NS, "rect");
    h.setAttribute("x", String(x - hs / 2));
    h.setAttribute("y", String(-z - hs / 2));
    h.setAttribute("width", String(hs));
    h.setAttribute("height", String(hs));
    h.setAttribute("fill", "#0ea5e9");
    h.setAttribute("stroke", "#075985");
    h.setAttribute("stroke-width", String(lw));
    h.style.cursor = cursor;
    h.addEventListener("pointerdown", (ev) => startCropDrag(ev, handle as any));
    ui.appendChild(h);
  }
  // Drag the body of a thin invisible strip along each edge = move whole region.
  const body = document.createElementNS(NS, "rect");
  body.setAttribute("x", String(crop.minX)); body.setAttribute("y", String(-crop.maxY));
  body.setAttribute("width", String(crop.maxX - crop.minX)); body.setAttribute("height", String(crop.maxY - crop.minY));
  body.setAttribute("fill", "transparent");
  body.setAttribute("pointer-events", "stroke");
  body.setAttribute("stroke", "transparent");
  body.setAttribute("stroke-width", String(hs));
  body.style.cursor = "move";
  body.addEventListener("pointerdown", (ev) => startCropDrag(ev, "move"));
  ui.insertBefore(body, ui.children[1]);
}

function startCropDrag(ev: PointerEvent, handle: Parameters<typeof dragCropHandle>[1]): void {
  ev.preventDefault();
  ev.stopPropagation();
  const p0 = clientToPlan(ev);
  if (!p0) return;
  const start = { ...getCropRegion(currentPlanCropViewId()) };
  const move = (e: PointerEvent) => {
    const p = clientToPlan(e);
    if (!p) return;
    const r = dragCropHandle(start, handle, p.x - p0.x, p.z - p0.z, 1);
    setCropRegion(currentPlanCropViewId(), {
      minX: snapCrop(r.minX), maxX: snapCrop(r.maxX), minY: snapCrop(r.minY), maxY: snapCrop(r.maxY),
    });
  };
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

try {
  onCropChanged(() => { try { if (currentPlan) renderPlan(currentPlan); } catch { /* plan not open */ } });
} catch { /* */ }


/** BIM authoring convention-style Edit Boundary: drag vertices, drag edge midpoints to add vertices, Shift+click a vertex to delete it. */
function renderBoundaryUi(elId: string, zoomedW: number): void {
  const NS = "http://www.w3.org/2000/svg";
  const find = () => (authoredCache as any[]).find((x) => x.id === elId);
  const el0 = find();
  if (!el0?.params?.polygon || el0.properties?.pinned) return;
  const hs = Math.max(zoomedW / 130, 0.01);
  const lw = Math.max(zoomedW / 900, 0.003);
  const ui = document.createElementNS(NS, "g");
  ui.setAttribute("data-obs-boundary-ui", "1");
  svg.appendChild(ui);

  const draw = (poly: Array<[number, number]>) => {
    ui.innerHTML = "";
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", poly.map((q, k) => `${k ? "L" : "M"}${q[0]} ${-q[1]}`).join(" ") + " Z");
    path.setAttribute("fill", "rgba(37,99,235,0.08)");
    path.setAttribute("stroke", "#2563eb");
    path.setAttribute("stroke-width", String(lw * 2));
    path.setAttribute("pointer-events", "none");
    ui.appendChild(path);
    poly.forEach((_, k) => {
      const m = edgeMidpoint(poly, k);
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", String(m[0])); c.setAttribute("cy", String(-m[1])); c.setAttribute("r", String(hs * 0.38));
      c.setAttribute("fill", "#ffffff"); c.setAttribute("stroke", "#2563eb"); c.setAttribute("stroke-width", String(lw));
      c.style.cursor = "copy";
      const t = document.createElementNS(NS, "title"); t.textContent = "Drag to add a vertex"; c.appendChild(t);
      c.addEventListener("pointerdown", (ev) => begin(ev, insertVertex(poly, k, m), k + 1, true));
      ui.appendChild(c);
    });
    poly.forEach((q, k) => {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", String(q[0] - hs / 2)); r.setAttribute("y", String(-q[1] - hs / 2));
      r.setAttribute("width", String(hs)); r.setAttribute("height", String(hs));
      r.setAttribute("fill", "#2563eb"); r.setAttribute("stroke", "#ffffff"); r.setAttribute("stroke-width", String(lw));
      r.style.cursor = "move";
      const t = document.createElementNS(NS, "title"); t.textContent = "Drag to move \u00b7 Shift+click to delete"; r.appendChild(t);
      r.addEventListener("pointerdown", (ev) => {
        if (ev.shiftKey) {
          ev.preventDefault(); ev.stopPropagation();
          const next = removeVertex(poly, k);
          if (!next) { footerStatus("A boundary needs at least 3 vertices"); return; }
          void commit(next, "Delete boundary vertex");
          return;
        }
        begin(ev, poly, k, false);
      });
      ui.appendChild(r);
    });
  };

  const commit = async (poly: Array<[number, number]>, label: string) => {
    const { setElementPolygon } = await import("./authoring");
    if (!isValidBoundary(poly)) { footerStatus("Boundary would cross itself \u2014 change reverted"); void regenerate(); return; }
    if (setElementPolygon(elId, poly, label)) footerStatus(`${label} \u00b7 Ctrl+Z to undo`);
    authoredCache = (await import("./authoring")).getElements();
    void regenerate();
  };

  const begin = (ev: PointerEvent, startPoly: Array<[number, number]>, idx: number, inserted: boolean) => {
    ev.preventDefault(); ev.stopPropagation();
    let poly = startPoly;
    draw(poly);
    let moved = inserted;
    const move = (e: PointerEvent) => {
      const w = clientToWorld(e.clientX, e.clientY);
      if (!w) return;
      const sn = findPlanSnap(w.x, w.z);
      const pt: [number, number] = sn ? [sn.x, sn.z] : [Math.round(w.x * 100) / 100, Math.round(w.z * 100) / 100];
      poly = moveVertex(poly, idx, pt);
      moved = true;
      draw(poly);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (moved) void commit(poly, inserted ? "Add boundary vertex" : "Move boundary vertex");
      else draw(poly);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  draw((el0.params.polygon as Array<[number, number]>).map((q) => [q[0], q[1]] as [number, number]));
}

/**
 * rAF-coalesced plan render for pointer-driven hot paths (pan, dim/anno/
 * region/element drags). renderPlan rebuilds the whole SVG, so at mousemove
 * event rate (~60-120 Hz) the old direct calls produced multiple full
 * rebuilds per displayed frame. The coalescer renders at most once per
 * animation frame — visually identical, measurably cheaper.
 */
const planRenderCoalescer = createRafCoalescer();
function schedulePlanRender(): void {
  if (!currentPlan) return;
  planRenderCoalescer.request(() => {
    if (currentPlan) renderPlan(currentPlan);
  });
}

/**
 * G5: re-render the plan, but never synchronously rebuild the SVG between
 * a mousedown and its mouseup. renderPlan() clears svg.innerHTML, which
 * destroys the node under the pointer, so the browser pairs the mouseup
 * with a different node and never fires click/dblclick — double-clicking
 * a note or tag to edit it silently did nothing. While a mousedown
 * gesture is held, the render is deferred to the next frame instead.
 */
let planRenderHeld = false;
function requestPlanRender(): void {
  if (!currentPlan) return;
  if (planRenderHeld) { schedulePlanRender(); return; }
  renderPlan(currentPlan);
}

function renderPlan(plan: PlanView) {
  svg.innerHTML = "";
  // Per-category annotation visibility for this view, resolved once per
  // render. Every annotation kind below (grids, areas, regions, dims,
  // tags, notes, callouts, clouds) consults catVis; model geometry,
  // selection, temp dims and the CAD underlay stay ungated.
  const vgViewId = annoViewId();
  // Annotation records are the source's (primary's on a dependent);
  // VG, hidden lists and grid bubbles are the bound view's own.
  const annoSourceId = annoSourceViewId();
  // Tell the Visibility/Graphics dialog which view it is editing: it used to
  // fall back to a literal "default" view, so a rule added there was saved to a
  // view this canvas never draws.
  setActiveViewIdForDialogs(vgViewId);
  const vg = planVgFor(vgViewId);
  const catVis = (cat: string) => annotationCategoryVisible(vg, cat);
  // Per-view hiding (Batch 5 Wave 4): markers/annotation hidden in
  // THIS plan view do not draw here, matching the sheet projection.
  ensurePlanAnnoIds();
  const pwHiddenIds = hiddenAnnotationIdSet(getView(vgViewId));
  const pwHiddenMarkers = hiddenMarkerKeys(getView(vgViewId));
  // Detail level paints from the view's VG directly (Batch 4 Wave 1):
  // planDetailLevel is only the properties-panel mirror, adopted on level
  // switch / VG change — reading vg here means a VG-dialog edit paints on
  // the next render even if the mirror has not been re-adopted yet.
  const vgDetailWeight = vg.detailLevel === "coarse" ? 0.8
    : vg.detailLevel === "fine" ? 1.15 : 1;

  // Annotation category graphics (Batch 4 Wave 1): restyle the SVG nodes
  // a category's paint loop just appended, by its VG row — halftone
  // (grey, thinner), transparent (35% opacity), line colour, surface
  // colour (non-text fills), line weight (relative pen scale, clamped
  // like vgWeightWidth). No graphic override = nodes untouched, exactly
  // as before. Selection ink (blue/amber) is never recoloured: picking
  // feedback must stay readable whatever the view's VG says.
  const annoMark = (parent: Element): number => parent.childNodes.length;
  const applyAnnoGraphics = (parent: Element, start: number, cat: string, subcategory?: string): void => {
    const gfx = annotationCategoryGraphics(vg, cat, subcategory);
    if (!gfx) return;
    const pt = lineWeightToPt(gfx.lineWeight, planViewScale);
    const pattern = gfx.halftone ? undefined
      : patternDash(objectStylesStore.getState(), gfx.linePattern);
    const widthFactor = gfx.halftone ? 0.75
      : pt !== null ? Math.min(2.5, Math.max(0.5, pt / 0.25)) : 1;
    const ink = gfx.halftone ? "#9ca3af" : gfx.lineColor;
    const fade = (el: Element, attr: string): void => {
      const cur = Number(el.getAttribute(attr));
      const base = Number.isFinite(cur) && el.hasAttribute(attr) ? cur : 1;
      el.setAttribute(attr, String(Math.min(
        base, VG_TRANSPARENT_OPACITY, gfx.opacity ?? 1,
      )));
    };
    const restyle = (node: Node): void => {
      if (node.nodeType !== 1) return;
      const el = node as Element;
      const stroke = el.getAttribute("stroke");
      const fill = el.getAttribute("fill");
      const selectionInk = stroke === "#2563eb" || stroke === "#f59e0b"
        || fill === "#2563eb" || fill === "#f59e0b";
      if (!selectionInk) {
        if (stroke && stroke !== "none" && stroke !== "transparent") {
          if (ink) el.setAttribute("stroke", ink);
          const w = Number(el.getAttribute("stroke-width"));
          if (widthFactor !== 1 && Number.isFinite(w) && w > 0) {
            el.setAttribute("stroke-width", String(w * widthFactor));
          }
          if (pattern !== undefined) {
            if (pattern) {
              el.setAttribute("stroke-dasharray",
                pattern.map((n) => n * 8 * (zoomedW / 1200)).join(" "));
            } else {
              el.removeAttribute("stroke-dasharray");
            }
          }
          if (gfx.transparent || gfx.opacity != null) fade(el, "stroke-opacity");
        }
        if (fill && fill !== "none" && fill !== "transparent") {
          if (el.tagName.toLowerCase() === "text") {
            if (ink) el.setAttribute("fill", ink);
            // Text fades only under Transparent; halftone greys it, as in
            // the scene path (halftoneEntities keeps text opacity).
            if (gfx.transparent || gfx.opacity != null) fade(el, "fill-opacity");
          } else {
            if (gfx.surfaceColor && !gfx.halftone) {
              el.setAttribute("fill", gfx.surfaceColor);
            }
            // Fills fade under halftone or transparent (scene parity).
            if (gfx.transparent || gfx.halftone || gfx.opacity != null) fade(el, "fill-opacity");
          }
        }
      }
      for (const child of Array.from(el.childNodes)) restyle(child);
    };
    for (let i = start; i < parent.childNodes.length; i++) {
      restyle(parent.childNodes[i]);
    }
  };

  let b = plan.bounds;
  // Empty model: show a usable paper area
  if (!isFinite(b.minX) || b.maxX - b.minX < 0.1) {
    b = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
  }
  // Linked drawing (true world coordinates) extends the visible area, like BIM authoring convention.
  const cadApi: any = (ctx.features as any).cadLinks;
  const planElev = (plan as any).level?.elevation ?? (plan as any).elevation;
  // Linked-model VG (Wave 4): a CAD link hidden in this view neither
  // draws nor extends the fit bounds.
  const cadLinkOv = (id: string) => vg.linkedOverrides?.[`cad:${id}`];
  const cadItems: any[] = cadApi
    ? cadApi.getPlanItems(typeof planElev === "number" ? planElev : undefined)
      .filter((it: any) => cadLinkOv(it.link.id)?.visible !== false)
    : [];
  let cadBounds: { minX: number; minZ: number; maxX: number; maxZ: number } | null = null;
  for (const it of cadItems) {
    const cb = it.geo.bounds;
    if (!cb) continue;
    cadBounds = cadBounds
      ? { minX: Math.min(cadBounds.minX, cb.minX), minZ: Math.min(cadBounds.minZ, cb.minZ),
          maxX: Math.max(cadBounds.maxX, cb.maxX), maxZ: Math.max(cadBounds.maxZ, cb.maxZ) }
      : { ...cb };
  }
  if (cadBounds) {
    const empty = !isFinite(plan.bounds.minX) || plan.bounds.maxX - plan.bounds.minX < 0.1;
    b = empty ? { ...cadBounds } : {
      minX: Math.min(b.minX, cadBounds.minX), maxX: Math.max(b.maxX, cadBounds.maxX),
      minZ: Math.min(b.minZ, cadBounds.minZ), maxZ: Math.max(b.maxZ, cadBounds.maxZ),
    };
  }
  // Crop region (BIM authoring convention "Crop View"): fit to the model on first use, keep it in view.
  const crop = getCropRegion(currentPlanCropViewId());
  if (crop.enabled) {
    const pb = plan.bounds;
    if (!crop.custom && isFinite(pb.minX) && pb.maxX - pb.minX >= 0.1) {
      crop.minX = pb.minX - 1; crop.maxX = pb.maxX + 1; crop.minY = pb.minZ - 1; crop.maxY = pb.maxZ + 1;
    }
    b = {
      minX: Math.min(b.minX, crop.minX), maxX: Math.max(b.maxX, crop.maxX),
      minZ: Math.min(b.minZ, crop.minY), maxZ: Math.max(b.maxZ, crop.maxY),
    };
  }
  // Elevation markers stand where their view stands (a default
  // origin is 15 m out): include them in the fit or they draw
  // outside the viewBox and can never be seen or double-clicked.
  // An enabled crop wins — cropping is the user saying what the
  // frame is. Hiding the Elevations VG category restores the
  // model-only fit.
  if (!crop.enabled && catVis("Elevations")) {
    for (const m of elevationMarkers(listViews())) {
      b = {
        minX: Math.min(b.minX, m.x - 1), maxX: Math.max(b.maxX, m.x + 1),
        minZ: Math.min(b.minZ, m.z - 1), maxZ: Math.max(b.maxZ, m.z + 1),
      };
    }
  }
  const pad = 3;
  const vbMinX = b.minX - pad;
  const vbMinY = -(b.maxZ + pad);
  const vbW = (b.maxX - b.minX) + 2 * pad;
  const vbH = (b.maxZ - b.minZ) + 2 * pad;

  // Apply zoom + pan by modifying viewBox
  const cx = vbMinX + vbW / 2;
  const cy = vbMinY + vbH / 2;
  const zoomedW = vbW / effectiveZoom();
  const zoomedH = vbH / effectiveZoom();
  const finalMinX = cx - zoomedW / 2 + panX;
  const finalMinY = cy - zoomedH / 2 + panY;
  // Geometry remains in model units; annotation dimensions use the active paper scale.
  const dimScale = zoomedW / 30;
  const annotationWorldScale = paperMmToWorld(1);

  svg.setAttribute(
    "viewBox",
    `${finalMinX} ${finalMinY} ${zoomedW} ${zoomedH}`,
  );

  // -- Linked drawing vectors (behind the model) --
  if (cadApi) {
    const NS = "http://www.w3.org/2000/svg";
    const cg = document.createElementNS(NS, "g");
    cg.setAttribute("data-obs-cad-link", "1");
    cg.setAttribute("pointer-events", "none");
    const lw = Math.max(zoomedW / 1500, 0.002);
    for (const it of cadItems) {
      // Per-link override (Wave 4): halftone greys the link ink,
      // line colour replaces it, transparency fades it. CAD links
      // draw only here, so this is where their VG applies.
      const lov = cadLinkOv(it.link.id);
      const linkOpacity = Math.min(
        cadUnderlayOpacity,
        lov?.transparent ? VG_TRANSPARENT_OPACITY : 1,
        lov?.transparency != null ? 1 - lov.transparency / 100 : 1,
      );
      const linkStroke = (rgb: number): string => lov?.halftone
        ? "#9ca3af"
        : lov?.lineColor ?? ("#" + rgb.toString(16).padStart(6, "0"));
      for (const grp of it.geo.groups) {
        if (!it.isLayerVisible(grp.layer)) continue;
        let d = "";
        const sg = grp.segs;
        for (let i = 0; i < sg.length; i += 6) {
          d += `M${sg[i]} ${-sg[i + 2]}L${sg[i + 3]} ${-sg[i + 5]}`;
        }
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", linkStroke(grp.rgb));
        path.setAttribute("stroke-width", String(lw));
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("opacity", String(linkOpacity));
        cg.appendChild(path);
      }
      for (const t of it.geo.texts) {
        if (!it.isLayerVisible(t.layer)) continue;
        const el = document.createElementNS(NS, "text");
        el.setAttribute("x", String(t.x));
        el.setAttribute("y", String(-t.z));
        el.setAttribute("font-size", String(t.height));
        el.setAttribute("font-family", "system-ui, sans-serif");
        el.setAttribute("fill", linkStroke(t.rgb));
        el.setAttribute("opacity", String(linkOpacity));
        if (t.rotation) el.setAttribute("transform", `rotate(${-t.rotation} ${t.x} ${-t.z})`);
        el.textContent = t.value;
        cg.appendChild(el);
      }
    }
    svg.appendChild(cg);
  }

  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  svg.appendChild(g);
  // R14: Annotation Crop is a second clipPath on the annotation group only
  // (created below, before the dimensions section). The model group keeps
  // the model crop clip; the annotation group gets the annotation clip
  // only while Annotation Crop is on — with it off, annotation is not
  // clipped by the crop region at all (Revit behaviour).
  const annoCropRect = planAnnotationCrop ? getAnnotationCropRect(currentPlanCropViewId()) : null;
  if (crop.enabled) {
    const NSC = "http://www.w3.org/2000/svg";
    const defs = document.createElementNS(NSC, "defs");
    const cp = document.createElementNS(NSC, "clipPath");
    cp.setAttribute("id", "obs-plan-crop-clip");
    const cr = document.createElementNS(NSC, "rect");
    cr.setAttribute("x", String(crop.minX));
    cr.setAttribute("y", String(-crop.maxY));
    cr.setAttribute("width", String(crop.maxX - crop.minX));
    cr.setAttribute("height", String(crop.maxY - crop.minY));
    cp.appendChild(cr); defs.appendChild(cp);
    if (annoCropRect) {
      const acp = document.createElementNS(NSC, "clipPath");
      acp.setAttribute("id", "obs-plan-anno-crop-clip");
      const ar = document.createElementNS(NSC, "rect");
      ar.setAttribute("x", String(annoCropRect.minX));
      ar.setAttribute("y", String(-annoCropRect.maxY));
      ar.setAttribute("width", String(annoCropRect.maxX - annoCropRect.minX));
      ar.setAttribute("height", String(annoCropRect.maxY - annoCropRect.minY));
      acp.appendChild(ar); defs.appendChild(acp);
    }
    svg.insertBefore(defs, svg.firstChild);
    g.setAttribute("clip-path", "url(#obs-plan-crop-clip)");
    svg.querySelector("[data-obs-cad-link]")?.setAttribute("clip-path", "url(#obs-plan-crop-clip)");
    renderCropUi(crop, zoomedW);
  }

  // -- G9 Underlay "Below": the level underneath, greyed, beneath the live view --
  // Geometry is kept exactly (same coordinates); only the presentation is
  // greyed, and the layer never receives pointer events. It sits before `g`,
  // so the live plan's poché fills and segments draw over it. When Crop View
  // is on it is clipped by the same crop region as the live view.
  if (planDisplayModel && planUnderlay === "Below" && underlayPlan) {
    const NSU = "http://www.w3.org/2000/svg";
    const ug = document.createElementNS(NSU, "g");
    ug.setAttribute("data-obs-underlay", underlayPlanLevelName);
    ug.setAttribute("pointer-events", "none");
    if (crop.enabled) ug.setAttribute("clip-path", "url(#obs-plan-crop-clip)");
    const usw = UNDERLAY_STROKE_WIDTH * (zoomedW / 1200);
    for (const s of greyUnderlaySegments(underlayPlan.segments)) {
      if (s.kind === "grid" && !catVis("Grids")) continue;
      const p1 = screen(s.x1, s.z1);
      const p2 = screen(s.x2, s.z2);
      const line = document.createElementNS(NSU, "line");
      line.setAttribute("x1", String(p1.x));
      line.setAttribute("y1", String(p1.y));
      line.setAttribute("x2", String(p2.x));
      line.setAttribute("y2", String(p2.y));
      line.setAttribute("stroke", s.stroke);
      line.setAttribute("stroke-width", String(usw));
      line.setAttribute("stroke-opacity", String(s.opacity));
      line.setAttribute("stroke-linecap", "round");
      line.setAttribute("pointer-events", "none");
      line.setAttribute("data-obs-underlay-seg", "1");
      ug.appendChild(line);
    }
    for (const a of underlayPlan.arcs) {
      const steps = a.kind === "door-swing" ? 24 : 72;
      let d = "";
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const ang = a.start + (a.end - a.start) * t;
        const p = screen(a.cx + Math.cos(ang) * a.r, a.cz + Math.sin(ang) * a.r);
        d += `${i === 0 ? "M" : "L"}${p.x} ${p.y} `;
      }
      const path = document.createElementNS(NSU, "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", UNDERLAY_STROKE);
      path.setAttribute("stroke-width", String(usw));
      path.setAttribute("stroke-opacity", String(UNDERLAY_OPACITY));
      path.setAttribute("pointer-events", "none");
      path.setAttribute("data-obs-underlay-seg", "1");
      ug.appendChild(path);
    }
    svg.insertBefore(ug, g);
  }

  // -- Colour fill (Batch 3 Wave 3): translucent room/area fills under
  // everything, painted on their own — NOT gated by Wall Poché (the
  // poché toggle used to kill the colour fill with it, and the merged
  // fill had lost its opacity, so it painted solid here while sheets
  // showed it translucent).
  if (planDisplayModel) {
    const NSC = "http://www.w3.org/2000/svg";
    for (const f of (plan.fills ?? [])) {
      if (!f.points || f.points.length < 3) continue;
      if (f.opacity === undefined || f.opacity >= 1) continue;
      const poly = document.createElementNS(NSC, "polygon");
      poly.setAttribute("points", f.points.map(([x, z]) => `${x},${-z}`).join(" "));
      // VG surface colour / halftone / transparent paint here too, as on
      // the sheet (generators/plan.ts fill mapping).
      poly.setAttribute("fill", f.surfaceColor ?? f.color);
      poly.setAttribute("fill-opacity", String(Math.min(
        f.opacity,
        f.halftone || f.transparent ? VG_TRANSPARENT_OPACITY : 1,
        f.vgOpacity ?? 1,
      )));
      poly.setAttribute("pointer-events", "none");
      poly.setAttribute("data-obs-color-fill", f.source ?? "1");
      g.appendChild(poly);
    }
  }

  // -- Wall poché (Revit cut-fill): filled cut faces under the outline --
  // Gated on the shared PlanOptions.poche (same switch as the palette
  // toggle) — the fills stay in the merged plan, so a re-render alone
  // would flip them, but the toggle path regenerates (refreshViews), which
  // also re-applies the other four toggles' merges.
  if (resolveViewPlanOptions(annoViewId(), getPlanOptions()).poche && planDisplayModel) {
    const NSP = "http://www.w3.org/2000/svg";
    // Paper-true pattern scale: pattern tiles are defined in paper mm at 1:1,
    // so a brick tile reads the same size at 1:50 and 1:200 (like regions).
    const k = paperMmToWorld(1);
    const defs = document.createElementNS(NSP, "defs");
    // Pattern defs are keyed by pattern + ink: a VG surface colour (or
    // halftone grey) recolours the hatch lines, so one shared def per
    // pattern would paint every category with the first one's colour.
    // Foreground ink: halftone grey, else VG surface colour, else
    // the material foreground colour, else the classic poché ink.
    const pocheInk = (f: (typeof plan.fills)[number]): string =>
      f.halftone ? "#9ca3af" : (f.surfaceColor ?? f.patternColor ?? POCHE_PATTERN_LINE);
    const bgInk = (f: (typeof plan.fills)[number]): string =>
      f.halftone ? "#9ca3af" : (f.backgroundColor ?? f.color);
    const patternDefId = (pattern: string, ink: string): string =>
      `obs-poche-${pattern}-${ink.replace(/[^a-z0-9]/gi, "")}`;
    const seenPatterns = new Set<string>();
    const ensureTileDef = (pattern: string | null | undefined, ink: string): boolean => {
      if (!pattern) return false;
      const id = patternDefId(pattern, ink);
      if (seenPatterns.has(id)) return true;
      const tileDef = getTilePattern(pattern);
      if (!tileDef) return false;
      const tw = tileDef.tile[0] * k, th = tileDef.tile[1] * k;
      if (!(tw > 0) || !(th > 0)) return false;
      seenPatterns.add(id);
      const pat = document.createElementNS(NSP, "pattern");
      pat.setAttribute("id", id);
      pat.setAttribute("width", String(tw));
      pat.setAttribute("height", String(th));
      pat.setAttribute("patternUnits", "userSpaceOnUse");
      for (const seg of tileDef.segments) {
        const ln = document.createElementNS(NSP, "line");
        ln.setAttribute("x1", String((seg[0] / tileDef.tile[0]) * tw));
        ln.setAttribute("y1", String((seg[1] / tileDef.tile[1]) * th));
        ln.setAttribute("x2", String((seg[2] / tileDef.tile[0]) * tw));
        ln.setAttribute("y2", String((seg[3] / tileDef.tile[1]) * th));
        ln.setAttribute("stroke", ink);
        ln.setAttribute("stroke-width", String(Math.max(tileDef.strokeWidth * k, 0.002)));
        pat.appendChild(ln);
      }
      for (const d of tileDef.dots ?? []) {
        const c = document.createElementNS(NSP, "circle");
        c.setAttribute("cx", String((d[0] / tileDef.tile[0]) * tw));
        c.setAttribute("cy", String((d[1] / tileDef.tile[1]) * th));
        c.setAttribute("r", String(Math.max(d[2] * k, 0.002)));
        c.setAttribute("fill", ink);
        pat.appendChild(c);
      }
      defs.appendChild(pat);
      return true;
    };
    for (const f of (plan.fills ?? [])) {
      ensureTileDef(f.pattern, pocheInk(f));
      ensureTileDef(f.backgroundPattern, bgInk(f));
    }
    if (defs.childElementCount) svg.insertBefore(defs, svg.firstChild);
    // Registry patterns without a tile (detail/user) draw as lines
    // clipped to the fill polygon, paper-true at this view's scale.
    const drawClippedPattern = (
      f: (typeof plan.fills)[number], pattern: string, ink: string, fade: number | null,
    ) => {
      const geo = generateFillPatternGeometry(
        pattern, f.points, Math.max(1, k * 1000), fillPatternsStore.list(),
      );
      const clipped = clipLinesToPolygon(
        geo.lines.map((l) => ({ x1: l.x0, y1: l.y0, x2: l.x1, y2: l.y1 })),
        f.points.map(([x, z]) => ({ x, y: z })),
      );
      for (const l of clipped) {
        const ln = document.createElementNS(NSP, "line");
        ln.setAttribute("x1", String(l.x1));
        ln.setAttribute("y1", String(-l.y1));
        ln.setAttribute("x2", String(l.x2));
        ln.setAttribute("y2", String(-l.y2));
        ln.setAttribute("stroke", ink);
        ln.setAttribute("stroke-width", String(Math.max(0.18 * k, 0.002)));
        if (fade !== null) ln.setAttribute("stroke-opacity", String(fade));
        ln.setAttribute("pointer-events", "none");
        ln.setAttribute("data-obs-poche", f.source ?? "1");
        g.appendChild(ln);
      }
      for (const dot of geo.dots) {
        const c = document.createElementNS(NSP, "circle");
        c.setAttribute("cx", String(dot.x));
        c.setAttribute("cy", String(-dot.y));
        c.setAttribute("r", String(Math.max(dot.radius, 0.002)));
        c.setAttribute("fill", ink);
        if (fade !== null) c.setAttribute("fill-opacity", String(fade));
        c.setAttribute("pointer-events", "none");
        g.appendChild(c);
      }
    };
    for (const f of (plan.fills ?? [])) {
      if (!f.points || f.points.length < 3) continue;
      // Colour fills painted above, translucent and poché-independent.
      if (f.opacity !== undefined && f.opacity < 1) continue;
      const ptsAttr = f.points.map(([x, z]) => `${x},${-z}`).join(" ");
      const fgTile = !!(f.pattern && seenPatterns.has(patternDefId(f.pattern, pocheInk(f))));
      const bgTile = !!(f.backgroundPattern
        && seenPatterns.has(patternDefId(f.backgroundPattern, bgInk(f))));
      // Halftone / transparent fade the whole fill (tint + hatch/solid),
      // matching the scene fill opacity; surface colour is the solid ink.
      const fillFadeValue = Math.min(
        f.halftone || f.transparent ? VG_TRANSPARENT_OPACITY : 1,
        f.vgOpacity ?? 1,
      );
      const fillFade = fillFadeValue < 1 ? fillFadeValue : null;
      const appendPoly = (fill: string, stroke: string) => {
        const poly = document.createElementNS(NSP, "polygon");
        poly.setAttribute("points", ptsAttr);
        poly.setAttribute("fill", fill);
        if (fillFade !== null) poly.setAttribute("fill-opacity", String(fillFade));
        // The fill is stroked with its own colour at a hairline weight. Two bands
        // that meet share an edge but not their last millimetres, and the page
        // showed through the junction as a white wedge; the same stroke also
        // closes the gap between the fill and the outline drawn on its boundary.
        poly.setAttribute("stroke", stroke);
        if (f.transparent || f.vgOpacity !== undefined) {
          poly.setAttribute("stroke-opacity", String(Math.min(
            f.transparent ? VG_TRANSPARENT_OPACITY : 1, f.vgOpacity ?? 1,
          )));
        }
        poly.setAttribute("stroke-width", "0.03");
        poly.setAttribute("stroke-linejoin", "round");
        poly.setAttribute("pointer-events", "none");
        poly.setAttribute("data-obs-poche", f.source ?? "1");
        g.appendChild(poly);
      };
      // Background layer: explicit background colour, or the heuristic
      // tint under a foreground pattern (the pre-Wave-3 wash). An
      // explicit background colour of null means no tint.
      const solid = !f.pattern && !f.backgroundPattern;
      const tint = solid
        ? (f.surfaceColor ?? f.backgroundColor ?? f.color)
        : f.backgroundColor !== undefined ? f.backgroundColor : f.color;
      if (tint) appendPoly(tint, f.lineColor ?? tint);
      if (f.backgroundPattern) {
        if (bgTile) appendPoly(`url(#${patternDefId(f.backgroundPattern, bgInk(f))})`, bgInk(f));
        else drawClippedPattern(f, f.backgroundPattern, bgInk(f), fillFade);
      }
      if (f.pattern) {
        if (fgTile) appendPoly(`url(#${patternDefId(f.pattern, pocheInk(f))})`, f.lineColor ?? f.color);
        else drawClippedPattern(f, f.pattern, pocheInk(f), fillFade);
      }
      // Solid fill: the tint polygon above already is the fill.
    }
  }

  // -- Segments --
  const gridGfx = annotationCategoryGraphics(vg, "Grids", "Line");
  if (planDisplayModel) for (const s of plan.segments) {
    if (s.kind === "grid" && !annotationCategoryVisible(vg, "Grids", "Line")) continue;
    const st = STYLE[s.kind] ?? STYLE.cut;
    // V/G graphic override (category line colour / weight / transparent,
    // or a filter's emphasize): the generator stamped it on the segment,
    // paint it here. Halftone wins on ink/weight (grey, thin, solid) as
    // in the scene path; grid segments restyle by the Grids.Line
    // annotation row instead of a model stamp. Cut segments paint the
    // cut fields (Wave 2), overhead/below keep their band dash.
    const isGrid = s.kind === "grid";
    const isCut = s.kind === "cut";
    const halftone = isGrid ? !!gridGfx?.halftone : !!s.halftone;
    const segStroke = halftone ? "#9ca3af"
      : isGrid ? (gridGfx?.lineColor ?? st.stroke)
      : ((isCut ? s.cutLineColor ?? s.lineColor : s.lineColor) ?? st.stroke);
    const segWeightWidth = halftone ? 0.9 * vgDetailWeight
      : vgWeightWidth(isGrid ? gridGfx?.lineWeight
        : isCut ? s.cutLineWeight ?? s.lineWeight : s.lineWeight);
    const segOpacityValue = Math.min(
      (isGrid ? gridGfx?.transparent : s.transparent)
        ? VG_TRANSPARENT_OPACITY : 1,
      isGrid ? (gridGfx?.opacity ?? 1) : (s.vgOpacity ?? 1),
    );
    const segOpacity = segOpacityValue < 1 ? segOpacityValue : null;
    // Line pattern (Wave 2): cut-band pattern replaces the dash;
    // grid pattern comes from the Grids.Line row / object style.
    const segPatternDash = halftone ? undefined
      : isGrid ? patternDash(objectStylesStore.getState(), gridGfx?.linePattern)
      : isCut ? patternDash(objectStylesStore.getState(), s.cutLinePattern ?? s.linePattern)
      : undefined;
    const detailWeight = vgDetailWeight;
    const p1 = screen(s.x1, s.z1);
    const p2 = screen(s.x2, s.z2);
    // G7: insulation runs render as batting (sine wave along the centreline)
    // instead of a plain line — the visible difference from a detail line.
    if (s.lineStyle === "insulation") {
      const scale = zoomedW / 1200;
      const center = document.createElementNS("http://www.w3.org/2000/svg", "line");
      center.setAttribute("x1", String(p1.x)); center.setAttribute("y1", String(p1.y));
      center.setAttribute("x2", String(p2.x)); center.setAttribute("y2", String(p2.y));
      center.setAttribute("stroke", segStroke);
      if (segOpacity !== null) center.setAttribute("stroke-opacity", String(segOpacity));
      center.setAttribute("stroke-width", String(Math.max((segWeightWidth ?? st.width * detailWeight) * scale * 0.45, 0.002)));
      center.setAttribute("stroke-linecap", "round");
      center.setAttribute("data-obs-insulation", "center");
      g.appendChild(center);
      const wave = insulationBattingPoints(s.x1, s.z1, s.x2, s.z2);
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", wave.map((q, i) => { const sp = screen(q.x, q.z); return `${i === 0 ? "M" : "L"}${sp.x} ${sp.y}`; }).join(" "));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", segStroke);
      if (segOpacity !== null) path.setAttribute("stroke-opacity", String(segOpacity));
      path.setAttribute("stroke-width", String(Math.max((segWeightWidth ?? st.width * detailWeight) * scale * 0.6, 0.002)));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("data-obs-insulation", "batting");
      g.appendChild(path);
      continue;
    }
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(p1.x));
    line.setAttribute("y1", String(p1.y));
    line.setAttribute("x2", String(p2.x));
    line.setAttribute("y2", String(p2.y));
    line.setAttribute("stroke", segStroke);
    if (segOpacity !== null) line.setAttribute("stroke-opacity", String(segOpacity));
    // Make strokes visibly consistent regardless of zoom (screen-space)
    const scale = zoomedW / 1200;
    line.setAttribute("stroke-width", String((segWeightWidth ?? st.width * detailWeight) * scale));
    if (segPatternDash !== undefined) {
      // Pattern dash is paper mm; the canvas dash unit is screen px at
      // the STYLE ratios, so scale mm by the same factor the band
      // dashes use (grid dash 24px ≈ 3mm paper → 8px per mm).
      if (segPatternDash) {
        line.setAttribute("stroke-dasharray",
          segPatternDash.map((n) => n * 8 * scale).join(" "));
      }
    } else if (st.dash && !halftone) {
      const dash = st.dash.split(" ").map((n) => Number(n) * scale).join(" ");
      line.setAttribute("stroke-dasharray", dash);
    }
    line.setAttribute("stroke-linecap", "round");
    g.appendChild(line);
  }

  // -- Area boundaries: drawn by the M3 plan extras merge
  // (withPlanExtras), level-filtered and gated by the Areas VG
  // category, exactly as on sheets/PDF (Batch 3 Wave 3). This canvas
  // used to draw every area in the project itself, unfiltered, while
  // sheets drew none — drawing them here too would double-draw.

  // -- Arcs (door swings + MEP elbows) --
  if (planDisplayModel) for (const a of plan.arcs) {
    const isDoor = a.kind === "door-swing";
    const steps = isDoor ? 24 : 72;
    let d = "";
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const ang = a.start + (a.end - a.start) * t;
      const x = a.cx + Math.cos(ang) * a.r;
      const z = a.cz + Math.sin(ang) * a.r;
      const p = screen(x, z);
      d += `${i === 0 ? "M" : "L"}${p.x} ${p.y} `;
    }
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    // Halftone / transparent / line colour / weight paint on arcs too
    // (door swings and MEP elbows alike — the elbow used to ignore the
    // stamp entirely, so a halftoned duct kept a solid black elbow).
    if (a.transparent || a.vgOpacity !== undefined) {
      path.setAttribute("stroke-opacity", String(Math.min(
        a.transparent ? VG_TRANSPARENT_OPACITY : 1, a.vgOpacity ?? 1,
      )));
    }
    // Cut fields + pattern from the stamp (Wave 2): a Doors.Swing
    // override or object style paints the swing here exactly as on
    // the sheet; unset fields keep the canvas ink below.
    const arcColor = a.cutLineColor ?? a.lineColor;
    const arcWeight = a.cutLineWeight ?? a.lineWeight;
    const arcDash = a.halftone ? undefined
      : patternDash(objectStylesStore.getState(), a.cutLinePattern ?? a.linePattern);
    if (isDoor) {
      path.setAttribute("stroke", a.halftone ? "#9ca3af" : (arcColor ?? "#555"));
      path.setAttribute("stroke-width", String(((a.halftone ? 0.9 * vgDetailWeight : vgWeightWidth(arcWeight)) ?? 0.9) * (zoomedW / 1200)));
      if (arcDash !== undefined) {
        if (arcDash) {
          path.setAttribute("stroke-dasharray",
            arcDash.map((n) => n * 8 * (zoomedW / 1200)).join(" "));
        }
      } else if (!a.halftone) {
        path.setAttribute("stroke-dasharray", `${(0.5 * (zoomedW / 1200))} ${(0.5 * (zoomedW / 1200))}`);
      }
    } else {
      // MEP fitting: solid, matching the duct edge thickness
      // Same weight as the duct outline so the elbow reads as part of the run.
      path.setAttribute("stroke", a.halftone ? "#9ca3af" : (arcColor ?? STYLE.cut.stroke));
      path.setAttribute("stroke-width", String((a.halftone ? 0.9 * vgDetailWeight : (vgWeightWidth(arcWeight) ?? STYLE.cut.width)) * (zoomedW / 1200)));
      if (arcDash) {
        path.setAttribute("stroke-dasharray",
          arcDash.map((n) => n * 8 * (zoomedW / 1200)).join(" "));
      }
      path.setAttribute("stroke-linecap", "butt");
    }
    g.appendChild(path);
  }

  // -- Keynote tags -- a number in a paper-sized bubble with a leader back to
  // the element it describes. A keynote is a tag on the drawing, not a property:
  // the number is what a 1:100 plan can carry, and the description lives in the
  // keynote legend.
  const keynotesMark = annoMark(g);
  if (planDisplayModel && catVis("Keynotes")) {
    // Shared with the annotation layer, so the sheet anchors a tag to
    // the same point this canvas does.
    const keynoteAnchor = (id: string): [number, number] | null =>
      keynoteAnchorFromElements((authoredCache as any[] | null) ?? [], id);
    const keynoteTagMode = getKeynoteTagMode();
    const kApi: any = (ctx.features as any).keynotes;
    const assignments = kApi?.getAssignments ? kApi.getAssignments(annoSourceId) : [];
    // Paper-sized bubble: 4 mm radius on the sheet whatever the view scale, so a
    // tag reads the same at 1:50 and 1:200, like every other annotation.
    const tagRadius = paperMmToWorld(4);
    const tags = keynoteTagsFromAssignments(assignments, keynoteAnchor);
    for (const tag of keynoteTagGeometry(tags, { mode: keynoteTagMode, radiusM: tagRadius })) {
      if (tag.leader) {
        const l1 = screen(tag.leader.x1, tag.leader.z1);
        const l2 = screen(tag.leader.x2, tag.leader.z2);
        const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
        ln.setAttribute("x1", String(l1.x)); ln.setAttribute("y1", String(l1.y));
        ln.setAttribute("x2", String(l2.x)); ln.setAttribute("y2", String(l2.y));
        ln.setAttribute("stroke", KEYNOTE_TAG_INK);
        ln.setAttribute("stroke-width", String(Math.max(zoomedW / 1500, 0.002)));
        ln.setAttribute("pointer-events", "none");
        ln.setAttribute("data-obs-keynote-leader", tag.id);
        g.appendChild(ln);
      }
      const c = screen(tag.bubble.cx, tag.bubble.cz);
      const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      ring.setAttribute("cx", String(c.x)); ring.setAttribute("cy", String(c.y));
      ring.setAttribute("r", String(tag.bubble.r));
      ring.setAttribute("fill", "#ffffff");
      ring.setAttribute("stroke", KEYNOTE_TAG_INK);
      ring.setAttribute("stroke-width", String(Math.max(zoomedW / 1500, 0.002)));
      ring.setAttribute("pointer-events", "none");
      ring.setAttribute("data-obs-keynote-tag", tag.id);
      g.appendChild(ring);
      const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
      label.setAttribute("x", String(c.x)); label.setAttribute("y", String(c.y));
      label.setAttribute("font-size", String(tag.bubble.r * (keynoteTagMode === "code" ? 0.5 : 1.15)));
      label.setAttribute("font-family", "system-ui, sans-serif");
      label.setAttribute("text-anchor", "middle");
      label.setAttribute("dominant-baseline", "central");
      label.setAttribute("fill", KEYNOTE_TAG_INK);
      label.setAttribute("pointer-events", "none");
      label.setAttribute("data-obs-keynote-label", tag.id);
      label.textContent = tag.label;
      g.appendChild(label);
    }
  }

  applyAnnoGraphics(g, keynotesMark, "Keynotes");

  // -- Selected element feedback: BIM authoring convention-style blue outline of the whole element --
  if (planDisplayModel && (planSelectedIds.size || planTabCycleId)) {
    const SVGNS = "http://www.w3.org/2000/svg";
    const hs = Math.max(zoomedW / 1200, 1e-6);
    const hl = (ids: Set<string>, color: string, w: number, op: number) => {
      for (const s of plan.segments) {
        if (!s.source || !ids.has(s.source)) continue;
        const p1 = screen(s.x1, s.z1), p2 = screen(s.x2, s.z2);
        const ln = document.createElementNS(SVGNS, "line");
        ln.setAttribute("x1", String(p1.x)); ln.setAttribute("y1", String(p1.y));
        ln.setAttribute("x2", String(p2.x)); ln.setAttribute("y2", String(p2.y));
        ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", String(w * hs));
        ln.setAttribute("stroke-opacity", String(op)); ln.setAttribute("stroke-linecap", "round");
        ln.setAttribute("pointer-events", "none"); ln.setAttribute("data-obs-sel-hl", "1");
        g.appendChild(ln);
      }
      for (const a of plan.arcs) {
        if (!a.source || !ids.has(a.source)) continue;
        let d = "";
        for (let i = 0; i <= 48; i++) {
          const ang = a.start + (a.end - a.start) * (i / 48);
          const pt = screen(a.cx + Math.cos(ang) * a.r, a.cz + Math.sin(ang) * a.r);
          d += `${i === 0 ? "M" : "L"}${pt.x} ${pt.y} `;
        }
        const pa = document.createElementNS(SVGNS, "path");
        pa.setAttribute("d", d); pa.setAttribute("fill", "none");
        pa.setAttribute("stroke", color); pa.setAttribute("stroke-width", String(w * hs));
        pa.setAttribute("stroke-opacity", String(op)); pa.setAttribute("pointer-events", "none");
        pa.setAttribute("data-obs-sel-hl", "1");
        g.appendChild(pa);
      }
    };
    hl(planSelectedIds, "#2563eb", 3.2, 0.9);
    // G3: Tab-cycled pre-highlight — amber, distinct from the blue selection.
    // A cycled element that is already selected shows blue only.
    if (planTabCycleId && !planSelectedIds.has(planTabCycleId)) {
      hl(new Set([planTabCycleId]), "#f59e0b", 3.2, 0.95);
    }
  }

  // -- Selected element feedback (BIM-style blue selection) --
  const selectedPlans = ((obsPlanSelectedEls ?? []) as any[]).filter((x) => planSelectedIds.has(x.id));
  for (const selectedPlan of selectedPlans) {
    if (!selectedPlan?.params) continue;
    const pp = selectedPlan.params;
    const points: Array<[number,number]> = pp.start && pp.end
      ? [[pp.start[0],pp.start[1]],[pp.end[0],pp.end[1]]]
      : pp.point ? [[pp.point[0],pp.point[1]]]
      : pp.polygon ? pp.polygon as Array<[number,number]> : [];
    for (const [x,z] of points) {
      const sp=screen(x,z); const r=0.12*dimScale;
      const c=document.createElementNS("http://www.w3.org/2000/svg","circle"); c.setAttribute("cx",String(sp.x));c.setAttribute("cy",String(sp.y));c.setAttribute("r",String(r));c.setAttribute("fill","none");c.setAttribute("stroke","#2563eb");c.setAttribute("stroke-width",String(Math.max(0.02,0.05*dimScale))); g.appendChild(c);
    }
  }

  // G3: amber marker for a Tab-cycled point element (columns etc. have no
  // cut segments for the outline above to draw over).
  if (planTabCycleId && !planSelectedIds.has(planTabCycleId)) {
    const cycledEl = (authoredCache as any[]).find((x) => x.id === planTabCycleId);
    const cp = cycledEl?.params;
    if (cp?.point) {
      const sp = screen(cp.point[0], cp.point[1]);
      const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("cx", String(sp.x)); c.setAttribute("cy", String(sp.y));
      c.setAttribute("r", String(0.18 * dimScale)); c.setAttribute("fill", "none");
      c.setAttribute("stroke", "#f59e0b"); c.setAttribute("stroke-width", String(Math.max(0.03, 0.08 * dimScale)));
      c.setAttribute("pointer-events", "none"); c.setAttribute("data-obs-cycle-hl", "1");
      g.appendChild(c);
    }
  }

  // -- Edit Boundary handles for a single selected floor / roof / slab / terrain --
  if (planMode === "select" && selectedPlans.length === 1 && Array.isArray(selectedPlans[0]?.params?.polygon)) {
    renderBoundaryUi(selectedPlans[0].id, zoomedW);
  }

  // -- Text -- (grid bubbles follow Grids; M3 mark/tag texts were gated
  // when the extras were computed, so they are not re-gated here)
  const hiddenBubbles = getView(vgViewId)?.hiddenGridBubbles;
  for (const t of plan.texts) {
    if (t.kind === "grid" && !annotationCategoryVisible(vg, "Grids", "Bubble")) continue;
    // Per-view bubble hiding (Batch 2b): this view's list only; the
    // grid line still draws. Same answer as the scene generator.
    if (t.kind === "grid" && isGridBubbleHidden(hiddenBubbles, t.gridId, t.gridEnd)) continue;
    const gridTextMark = annoMark(g);
    const p = screen(t.x, t.z);
    const el = document.createElementNS("http://www.w3.org/2000/svg", "text");
    el.setAttribute("x", String(p.x));
    el.setAttribute("y", String(p.y));
    el.setAttribute(
      "font-size",
      String((t.size ?? 0.4) * (zoomedW / 30)),
    );
    el.setAttribute("font-family", "system-ui, sans-serif");
    el.setAttribute(
      "text-anchor",
      t.anchor === "end" ? "end" : t.anchor === "middle" ? "middle" : "start",
    );
    el.setAttribute("fill", t.color ?? (t.kind === "grid" ? "#a04a4a" : "#1a1a1a"));
    el.setAttribute("font-weight", t.kind === "grid" ? "600" : "400");
    el.setAttribute("dominant-baseline", "central");
    el.textContent = t.text;
    g.appendChild(el);

    // Grid bubble: a grid head is annotation, so its ring is paper-sized —
    // GRID_BUBBLE_RADIUS_MM on paper at whatever the view scale is — and it
    // follows the same show/hide flag the sheet and the CAD export read.
    if (t.kind === "grid") {
      const r = t.bubble ? paperMmToWorld(t.bubbleRadiusMm ?? GRID_BUBBLE_RADIUS_MM) : (t.size ?? 0.5) * 1.1;
      const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circle.setAttribute("cx", String(p.x));
      circle.setAttribute("cy", String(p.y));
      circle.setAttribute("r", String(r));
      circle.setAttribute("fill", "none");
      circle.setAttribute("stroke", "#a04a4a");
      circle.setAttribute("stroke-width", String(0.06 * (zoomedW / 30)));
      g.appendChild(circle);
      // Move text into bubble
      el.setAttribute("fill", "#a04a4a");
    }
    if (t.kind === "grid") applyAnnoGraphics(g, gridTextMark, "Grids", "Bubble");
  }

  // -- Matchlines -- a heavy dashed line with a label at each end, drawn from
  // the saved store through the plan view. Annotation: it never joins the
  // element list, and its labels follow the view scale like a dimension.
  const matchlinesMark = annoMark(g);
  for (const ml of catVis("Matchlines") ? plan.matchlines ?? [] : []) {
    if (ml.points.length < 2) continue;
    const pts = ml.points.map((q) => screen(q.x, q.z));
    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    poly.setAttribute("points", pts.map((q) => `${q.x},${q.y}`).join(" "));
    poly.setAttribute("fill", "none");
    poly.setAttribute("stroke", MATCHLINE_COLOR);
    // Screen-space dashes: a matchline reads as a heavy dash at any zoom, the
    // way a drawing-convention line does, instead of turning solid when the
    // plan is zoomed out or into hatching when it is zoomed in.
    // The SVG group is scaled, so the dash and the weight are given in the
    // group's own units: 60 / 30 land as a readable heavy dash at the plan's
    // fit zoom instead of collapsing into a solid bar.
    // The SVG group is scaled up (roughly 25x at the fit zoom), so the weight
    // and the dashes are given in the group's own units: 0.1 wide and a
    // 0.4 / 0.2 dash land as a ~2.5 px heavy dash with ~10 / 5 px dashes.
    poly.setAttribute("stroke-width", "0.1");
    poly.setAttribute("stroke-dasharray", "0.4 0.2");
    poly.setAttribute("data-obs-matchline", ml.id);
    g.appendChild(poly);
    const first = ml.points[0];
    const last = ml.points[ml.points.length - 1];
    const dx = last.x - first.x, dz = last.z - first.z;
    const L = Math.hypot(dx, dz) || 1;
    const ux = dx / L, uz = dz / L;
    const off = paperMmToWorld(5);
    const ends: Array<[string, number, number]> = [
      [ml.leftLabel, first.x - ux * off, first.z - uz * off],
      [ml.rightLabel, last.x + ux * off, last.z + uz * off],
    ];
    for (const [label, x, z] of ends) {
      const q = screen(x, z);
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", String(q.x));
      t.setAttribute("y", String(q.y));
      t.setAttribute("font-size", String((3 / 1000) * planViewScale * (zoomedW / 30) * 3));
      t.setAttribute("font-family", "system-ui, sans-serif");
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("dominant-baseline", "central");
      t.setAttribute("fill", MATCHLINE_COLOR);
      t.setAttribute("font-weight", "600");
      t.setAttribute("data-obs-matchline-label", ml.id);
      t.textContent = label;
      g.appendChild(t);
    }
  }

  applyAnnoGraphics(g, matchlinesMark, "Matchlines");

  // -- Datum (Batch 8 Wave 3, audit 75) -- scope-box footprints and
  // reference-plane lines from the plan view, labelled, gated and
  // restyled by their VG categories like matchlines. Annotation:
  // never model geometry, never in the element count.
  for (const [category, kind, color, dash] of [
    ["ScopeBoxes", "scope-box", SCOPE_BOX_COLOR, "0.35 0.18"],
    ["ReferencePlanes", "reference-plane", REFERENCE_PLANE_COLOR, "0.5 0.12 0.08 0.12"],
  ] as const) {
    const datumMark = annoMark(g);
    for (const d of catVis(category) ? plan.datums ?? [] : []) {
      if (d.kind !== kind || d.points.length < 2) continue;
      const pts = d.points.map((q) => screen(q.x, q.z));
      const poly = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
      poly.setAttribute("points",
        [...pts, ...(d.closed ? [pts[0]] : [])].map((q) => `${q.x},${q.y}`).join(" "));
      poly.setAttribute("fill", "none");
      poly.setAttribute("stroke", color);
      poly.setAttribute("stroke-width", "0.06");
      poly.setAttribute("stroke-dasharray", dash);
      poly.setAttribute(kind === "scope-box" ? "data-obs-scope-box" : "data-obs-reference-plane", d.id);
      g.appendChild(poly);
      const lp = screen(d.label.x, d.label.z);
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", String(lp.x));
      t.setAttribute("y", String(lp.y));
      t.setAttribute("font-size", String((3 / 1000) * planViewScale * (zoomedW / 30) * 3));
      t.setAttribute("font-family", "system-ui, sans-serif");
      t.setAttribute("text-anchor", "start");
      t.setAttribute("dominant-baseline", "central");
      t.setAttribute("fill", color);
      t.setAttribute("font-weight", "600");
      t.setAttribute(kind === "scope-box" ? "data-obs-scope-box-label" : "data-obs-reference-plane-label", d.id);
      t.textContent = d.name;
      g.appendChild(t);
    }
    applyAnnoGraphics(g, datumMark, category);
  }

  // -- Paper background + light grid --
  const paper = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  paper.setAttribute("x", String(vbMinX - 50));
  paper.setAttribute("y", String(vbMinY - 50));
  paper.setAttribute("width", String(vbW + 100));
  paper.setAttribute("height", String(vbH + 100));
  paper.setAttribute("fill", "#ffffff");
  g.insertBefore(paper, g.firstChild);

  const gridStep = 1; // 1 m
  for (let x = Math.floor(b.minX) - 2; x <= Math.ceil(b.maxX) + 2; x += gridStep) {
    const p1 = screen(x, b.minZ - 2);
    const p2 = screen(x, b.maxZ + 2);
    const gl = document.createElementNS("http://www.w3.org/2000/svg", "line");
    gl.setAttribute("x1", String(p1.x)); gl.setAttribute("y1", String(p1.y));
    gl.setAttribute("x2", String(p2.x)); gl.setAttribute("y2", String(p2.y));
    gl.setAttribute("stroke", x % 5 === 0 ? "#d1d5db" : "#eceff3");
    gl.setAttribute("stroke-width", String(0.02 * (zoomedW / 30)));
    g.insertBefore(gl, paper.nextSibling);
  }
  for (let z = Math.floor(b.minZ) - 2; z <= Math.ceil(b.maxZ) + 2; z += gridStep) {
    const p1 = screen(b.minX - 2, z);
    const p2 = screen(b.maxX + 2, z);
    const gl = document.createElementNS("http://www.w3.org/2000/svg", "line");
    gl.setAttribute("x1", String(p1.x)); gl.setAttribute("y1", String(p1.y));
    gl.setAttribute("x2", String(p2.x)); gl.setAttribute("y2", String(p2.y));
    gl.setAttribute("stroke", z % 5 === 0 ? "#d1d5db" : "#eceff3");
    gl.setAttribute("stroke-width", String(0.02 * (zoomedW / 30)));
    g.insertBefore(gl, paper.nextSibling);
  }

  // -- Filled / masking regions (BIM Annotate > Detail > Region; above geometry, below dimensions) --
  {
    const NSR = "http://www.w3.org/2000/svg";
    const regionViewId = annoSourceId;
    const strokeScale = zoomedW / 1200;
    // Pattern generators work in paper millimetres; convert via the view scale
    // so the hatch stays paper-true while zooming (1 unit = unitPerMm paper mm).
    const unitPerMm = Math.max(1, planViewScale) / 1000;

    const regionsMark = annoMark(g);
    for (const ent of catVis("DetailItems") ? regionsToEntities(regionViewId, unitPerMm) : []) {
      const reg = ent.region;
      if (!reg.boundary || reg.boundary.length < 3) continue;
      if (pwHiddenIds.has(reg.id)) continue;
      const gEl = document.createElementNS(NSR, "g");
      gEl.setAttribute("data-obs-region", reg.id);
      const regSelected = planRegionSel === reg.id;
      if (regSelected) gEl.setAttribute("data-obs-region-selected", "1");
      const ptsAttr = reg.boundary.map(([x, z]) => `${x},${-z}`).join(" ");
      const selColor = "#f59e0b";

      if (reg.type === "masking") {
        const poly = document.createElementNS(NSR, "polygon");
        poly.setAttribute("points", ptsAttr);
        poly.setAttribute("fill", "#ffffff");
        poly.setAttribute("fill-opacity", String(ent.maskOpacity ?? 1));
        poly.setAttribute("stroke", regSelected ? selColor : reg.lineColor);
        poly.setAttribute("stroke-width", String(Math.max(strokeScale * 0.6, 0.004) * (regSelected ? 1.8 : 1)));
        gEl.appendChild(poly);
      } else {
        if (ent.fillColor) {
          const tint = document.createElementNS(NSR, "polygon");
          tint.setAttribute("points", ptsAttr);
          tint.setAttribute("fill", ent.fillColor);
          gEl.appendChild(tint);
        }
        if (ent.patternLines?.length) {
          // Clip pattern lines with an SVG clipPath (robust for concave polygons).
          const cpId = `obs-region-clip-${reg.id}`;
          let defs = svg.querySelector("defs");
          if (!defs) {
            defs = document.createElementNS(NSR, "defs");
            svg.insertBefore(defs, svg.firstChild);
          }
          const cp = document.createElementNS(NSR, "clipPath");
          cp.setAttribute("id", cpId);
          const cpPoly = document.createElementNS(NSR, "polygon");
          cpPoly.setAttribute("points", ptsAttr);
          cp.appendChild(cpPoly);
          defs.appendChild(cp);
          const lg = document.createElementNS(NSR, "g");
          lg.setAttribute("clip-path", `url(#${cpId})`);
          lg.setAttribute("stroke", reg.color ?? "#1f2937");
          lg.setAttribute("stroke-width", String(Math.max(strokeScale * 0.35, 0.002)));
          lg.setAttribute("stroke-linecap", "round");
          for (const l of ent.patternLines) {
            const ln = document.createElementNS(NSR, "line");
            ln.setAttribute("x1", String(l.x1)); ln.setAttribute("y1", String(-l.y1));
            ln.setAttribute("x2", String(l.x2)); ln.setAttribute("y2", String(-l.y2));
            lg.appendChild(ln);
          }
          gEl.appendChild(lg);
        }
        const bp = document.createElementNS(NSR, "polygon");
        bp.setAttribute("points", ptsAttr);
        bp.setAttribute("fill", "none");
        bp.setAttribute("stroke", regSelected ? selColor : reg.lineColor);
        bp.setAttribute("stroke-width", String(Math.max(strokeScale * 0.6, 0.004) * (regSelected ? 1.8 : 1)));
        gEl.appendChild(bp);
      }

      // Transparent hit target: click selects, drag moves (select mode only)
      const hit = document.createElementNS(NSR, "polygon");
      hit.setAttribute("points", ptsAttr);
      hit.setAttribute("fill", "transparent");
      hit.setAttribute("stroke", "none");
      hit.style.pointerEvents = "all";
      if (planMode === "select") hit.style.cursor = "move";
      hit.addEventListener("mousedown", (ev) => {
        if (planMode !== "select" || ev.button !== 0) return;
        ev.stopPropagation();
        ev.preventDefault();
        const wStart = clientToWorld(ev.clientX, ev.clientY);
        if (!wStart) return;
        selectRegion(reg.id);
        const before = regionSnapshot();
        planRegionDrag = { id: reg.id, viewId: regionViewId, lastW: wStart, before, moved: false };
      });
      gEl.appendChild(hit);
      g.appendChild(gEl);
    }
    applyAnnoGraphics(g, regionsMark, "DetailItems");
    // Canonical detail items bound to this plan (Batch 5 Wave 4):
    // repeating detail, break lines, north arrows, components and
    // view references placed here or in the Views Panel draw from
    // the one record store, VG-gated and hide-filtered, so the
    // canvas, the sheet and the export cannot disagree.
    const detailCtx = {
      trueNorthAngle: getNorthState().trueNorthAngle,
      viewReferenceLabel: (targetId: string) =>
        resolveViewReferenceLabel(targetId, listSheets(),
          (id) => getView(id)?.name ?? null),
    };
    for (const item of getDetailItems(regionViewId)) {
      const cat = detailItemCategory(item);
      if (!catVis(cat) || pwHiddenIds.has(item.id)) continue;
      const itemMark = annoMark(g);
      const selected = planDetailItemSel === item.id;
      for (const e of detailItemEntities(item, planViewScale, detailCtx)) {
        if (e.kind === "text") {
          const c = screen(e.x, e.z);
          const lab = document.createElementNS(NSR, "text");
          lab.setAttribute("x", String(c.x)); lab.setAttribute("y", String(c.y));
          lab.setAttribute("fill", selected ? "#f59e0b" : e.color);
          lab.setAttribute("font-size", String(paperMmToWorld(e.sizePt * 25.4 / 72)));
          lab.setAttribute("font-family", "system-ui,sans-serif");
          lab.setAttribute("text-anchor", e.anchor);
          if (e.rotation) {
            lab.setAttribute("transform", `rotate(${-e.rotation} ${c.x} ${c.y})`);
          }
          lab.setAttribute("paint-order", "stroke");
          lab.setAttribute("stroke", "#ffffff");
          lab.setAttribute("stroke-width", String(paperMmToWorld(0.5)));
          lab.setAttribute("pointer-events", "none");
          lab.setAttribute("data-obs-detail-item", item.id);
          lab.textContent = e.text;
          g.appendChild(lab);
          continue;
        }
        if (e.kind !== "line" && e.kind !== "polyline" && e.kind !== "circle") continue;
        const ink = selected ? "#f59e0b" : e.stroke.color;
        const width = String(paperMmToWorld(Math.max(0.1, e.stroke.widthPt * 25.4 / 72)));
        const dash = e.stroke.dash
          ? e.stroke.dash.map((d) => paperMmToWorld(d)).join(" ") : null;
        let el: SVGElement;
        if (e.kind === "line") {
          const a = screen(e.x1, e.z1), b = screen(e.x2, e.z2);
          el = document.createElementNS(NSR, "line");
          el.setAttribute("x1", String(a.x)); el.setAttribute("y1", String(a.y));
          el.setAttribute("x2", String(b.x)); el.setAttribute("y2", String(b.y));
        } else if (e.kind === "polyline") {
          el = document.createElementNS(NSR, e.closed ? "polygon" : "polyline");
          el.setAttribute("points",
            e.points.map(([x, z]) => { const sp = screen(x, z); return `${sp.x},${sp.y}`; }).join(" "));
          el.setAttribute("fill", e.fill ? e.fill.color : "none");
          if (e.fill) el.setAttribute("fill-opacity", String(e.fill.opacity));
        } else {
          const c = screen(e.cx, e.cz);
          el = document.createElementNS(NSR, "circle");
          el.setAttribute("cx", String(c.x)); el.setAttribute("cy", String(c.y));
          el.setAttribute("r", String(e.r));
          el.setAttribute("fill", e.fill ? e.fill.color : "none");
          if (e.fill) el.setAttribute("fill-opacity", String(e.fill.opacity));
        }
        el.setAttribute("stroke", ink);
        el.setAttribute("stroke-width", width);
        if (dash) el.setAttribute("stroke-dasharray", dash);
        el.setAttribute("pointer-events", "none");
        el.setAttribute("data-obs-detail-item", item.id);
        g.appendChild(el);
      }
      applyAnnoGraphics(g, itemMark, cat);
    }
  }

  // -- Annotation group (R14): dimensions, tags, notes, temp dims and
  // live previews draw here, not in the model group `g`, so Annotation
  // Crop can clip annotation alone. The group paints after `g` (same
  // order as before) and takes the annotation clip only while Annotation
  // Crop is on; with it off there is no clip and annotation may extend
  // past the crop region, as in Revit.
  const ag = document.createElementNS("http://www.w3.org/2000/svg", "g");
  ag.setAttribute("data-obs-annotation", "1");
  if (annoCropRect) ag.setAttribute("clip-path", "url(#obs-plan-anno-crop-clip)");
  svg.appendChild(ag);

  // -- Plan dimensions — BIM style (all kinds) --
  // One view id for the whole render, the same id a new annotation is stamped
  // with, so what the canvas draws and what it stamps cannot drift apart.
  const annoView = annoSourceId;
  const dimensionsMark = annoMark(ag);
  for (const d of catVis("Dimensions") ? planDims : []) {
    if (!annoInView(d, annoView)) continue;
    if (d.id && pwHiddenIds.has(d.id)) continue;
    // Each dimension renders in ITS type (Batch 5 Wave 1): changing
    // the active type no longer restyles placed dimensions.
    const dimStyle = styleForDim(d);
    const sw = dimensionWorldStroke(dimStyle);
    const tox = d.textOffset?.dx ?? 0, toz = d.textOffset?.dz ?? 0;
    // Spot Elevation / Coordinate — live-bound (Batch 5 Wave 2):
    // the marker sits on the bound element/level point and the label
    // recomputes (survey N/E/EL when georeferenced, model X/Z/EL
    // labelled (model) when not). A lost binding orphans in the
    // warning colour; a legacy unbound record keeps its stored label
    // behind the stale "~" prefix. Same resolver as the sheet.
    if (d.style === "elevation" || d.style === "coordinate") {
      const { text: spotText, resolved } = planSpotLabel(
        d.style, d, { x: d.x1, z: d.z1, elev: d.value, label: d.label },
        planDimResolveElements(), listAvailableLevels(),
        (m) => formatPlanDimension(m, dimStyle), undefined, ORPHAN_DIM_TEXT,
      );
      const spotColor = resolved.orphaned ? ORPHAN_DIM_COLOR : dimStyle.color;
      const p = screen(resolved.x, resolved.z);
      const leader = document.createElementNS("http://www.w3.org/2000/svg", "line");
      const ly = p.y - paperMmToWorld(8);
      leader.setAttribute("x1", String(p.x)); leader.setAttribute("y1", String(p.y));
      leader.setAttribute("x2", String(p.x)); leader.setAttribute("y2", String(ly));
      leader.setAttribute("stroke", spotColor); leader.setAttribute("stroke-width", String(sw * 0.8));
      if (resolved.orphaned) leader.setAttribute("stroke-dasharray", "2 1");
      ag.appendChild(leader);
      const cross = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      cross.setAttribute("cx", String(p.x)); cross.setAttribute("cy", String(p.y));
      cross.setAttribute("r", String(paperMmToWorld(1.2)));
      cross.setAttribute("fill", "none"); cross.setAttribute("stroke", spotColor);
      cross.setAttribute("stroke-width", String(sw));
      ag.appendChild(cross);
      {
        const tp = screen(resolved.x + tox, resolved.z + toz);
        ag.appendChild(makeSvgText(tp.x, ly - paperMmToWorld(1) - (tp.y - p.y), dimensionDisplayText(d.textOverride, spotText), { ...dimStyle, color: spotColor }, dimScale));
      }
      continue;
    }
    // Angular: the arc spans the actual angle between the edges
    // (live from segRefs), labelled on the arc (Batch 5 Wave 1) —
    // not the fixed quarter arc this used to draw whatever the angle.
    if (d.style === "angular") {
      const angEls = planDimResolveElements();
      const orphanedAng = planDimOrphaned(d as any, angEls);
      const span = orphanedAng ? null : planAngularSpan(d as any, angEls);
      const angColor = orphanedAng || !span ? ORPHAN_DIM_COLOR : dimStyle.color;
      const vx = d.vx ?? d.x1, vz = d.vz ?? d.z1;
      const r = paperMmToWorld(12);
      const arc = document.createElementNS("http://www.w3.org/2000/svg", "path");
      if (span) {
        const pts: string[] = [];
        const steps = Math.max(8, Math.ceil((span.a1 - span.a0) / (Math.PI / 36)));
        for (let i = 0; i <= steps; i++) {
          const a = span.a0 + ((span.a1 - span.a0) * i) / steps;
          const q = screen(vx + Math.cos(a) * r, vz + Math.sin(a) * r);
          pts.push(`${i === 0 ? "M" : "L"} ${q.x} ${q.y}`);
        }
        arc.setAttribute("d", pts.join(" "));
      } else {
        const c = screen(vx, vz);
        arc.setAttribute("d", `M ${c.x + r} ${c.y} A ${r} ${r} 0 0 1 ${c.x} ${c.y - r}`);
        arc.setAttribute("stroke-dasharray", "2 1");
      }
      arc.setAttribute("fill", "none");
      arc.setAttribute("stroke", angColor);
      arc.setAttribute("stroke-width", String(sw));
      ag.appendChild(arc);
      const angLabel = !span
        ? ORPHAN_DIM_TEXT
        : dimensionDisplayText(d.textOverride, formatDimensionAngle(span.deg, getDimensionType(d.typeId ?? activeDimensionStyleId)));
      const lp = span
        ? screen(vx + Math.cos(span.mid) * (r + paperMmToWorld(3)) + tox, vz + Math.sin(span.mid) * (r + paperMmToWorld(3)) + toz)
        : screen(vx + tox, vz + toz);
      ag.appendChild(makeSvgText(lp.x, lp.y, angLabel, { ...dimStyle, color: angColor }, dimScale));
      continue;
    }
    // Radial / Diameter
    if (d.style === "radial" || d.style === "diameter") {
      // Live geometry: the centre and the edge come from the elements the picks
      // referenced, so a column that moves or grows takes its radius with it,
      // and a centre whose element is gone is marked instead of printing the
      // radius it was placed with.
      const radEls = planDimResolveElements();
      const radPts = planDimPoints(d as any, radEls);
      const radOrphan = planDimOrphaned(d as any, radEls);
      const radius = planRadialRadius(d as any, radEls);
      const radColor = radOrphan ? ORPHAN_DIM_COLOR : dimStyle.color;
      const a = screen(radPts.p1.x, radPts.p1.z);
      const b = screen(radPts.p2.x, radPts.p2.z);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
      line.setAttribute("stroke", radColor); line.setAttribute("stroke-width", String(sw));
      if (radOrphan) line.setAttribute("stroke-dasharray", "2 1");
      else if (d.style === "radial") line.setAttribute("stroke-dasharray", `${paperMmToWorld(2)} ${paperMmToWorld(1.5)}`);
      ag.appendChild(line);
      // radius == null (centre and edge coincide): never surface the frozen
      // label — records saved before the Ø fix carry "? 2000" there. The
      // stored value is the radius for radial, the diameter for diameter
      // (placement stores val = isRad ? r : r * 2), so it recomputes the
      // same text; with no value there is nothing honest but the orphan mark.
      const radLabel = radOrphan ? ORPHAN_DIM_TEXT
        : radius == null
          ? (typeof d.value === "number" && Number.isFinite(d.value) && d.value > 0
            ? (d.style === "radial" ? `R ${formatPlanDimension(d.value)}` : `Ø ${formatPlanDimension(d.value)}`)
            : ORPHAN_DIM_TEXT)
        : d.style === "radial" ? `R ${formatPlanDimension(radius)}`
        : `Ø ${formatPlanDimension(radius * 2)}`;
      const mid = screen((radPts.p1.x + radPts.p2.x) / 2, (radPts.p1.z + radPts.p2.z) / 2);
      ag.appendChild(makeSvgText(mid.x, mid.y - paperMmToWorld(2), radLabel, { ...dimStyle, color: radColor }, dimScale));
      continue;
    }
    // Slope (G7): the sloped run with its slope label at the midpoint —
    // a solid line like a diameter (not dashed like a radius), with the
    // slope % + 1:N instead of a length.
    if (d.style === "slope") {
      // Live slope (Batch 5 Wave 2): endpoints and label recompute
      // from the bound element; a flattened run reads 0.00%, a
      // deleted one orphans, a legacy record reads "~" + stored.
      const { text: slopeText, slope, orphaned: slopeOrphan } = planSlopeLabel(
        d, { label: d.label }, planDimResolveElements(), ORPHAN_DIM_TEXT,
      );
      const slopeColor = slopeOrphan ? ORPHAN_DIM_COLOR : dimStyle.color;
      const a = screen(slope?.x1 ?? d.x1, slope?.z1 ?? d.z1);
      const b = screen(slope?.x2 ?? d.x2, slope?.z2 ?? d.z2);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
      line.setAttribute("stroke", slopeColor); line.setAttribute("stroke-width", String(sw));
      if (slopeOrphan) line.setAttribute("stroke-dasharray", "2 1");
      line.setAttribute("data-obs-dim-style", "slope");
      ag.appendChild(line);
      const mid = screen(((slope?.x1 ?? d.x1) + (slope?.x2 ?? d.x2)) / 2 + tox, ((slope?.z1 ?? d.z1) + (slope?.z2 ?? d.z2)) / 2 + toz);
      ag.appendChild(makeSvgText(mid.x, mid.y - paperMmToWorld(2), dimensionDisplayText(d.textOverride, slopeText), { ...dimStyle, color: slopeColor }, dimScale));
      continue;
    }
    // Arc length: radius x swept angle about the stored centre
    // (Batch 5 Wave 1) — never the chord. A pre-centre record cannot
    // state an arc length and reads "ARC ?" dashed, on canvas and
    // sheet alike, instead of printing its chord as an arc.
    if (d.style === "arc") {
      const arcEls = planDimResolveElements();
      const arcPts = planDimPoints(d as any, arcEls);
      const arcOrphan = planDimOrphaned(d as any, arcEls);
      const centre = d.vx != null && d.vz != null ? { x: d.vx, z: d.vz } : null;
      const arcLen = centre && !arcOrphan
        ? arcLengthMetres(centre, arcPts.p1, arcPts.p2, !!d.arcMajor)
        : null;
      const arcColor = arcOrphan || arcLen == null ? ORPHAN_DIM_COLOR : dimStyle.color;
      if (centre && arcLen != null) {
        const r = Math.hypot(arcPts.p1.x - centre.x, arcPts.p1.z - centre.z);
        const drawR = r + paperMmToWorld(d.offsetMm ?? 0);
        const a1 = Math.atan2(arcPts.p1.z - centre.z, arcPts.p1.x - centre.x);
        const a2 = Math.atan2(arcPts.p2.z - centre.z, arcPts.p2.x - centre.x);
        let sweep = a2 - a1;
        while (sweep > Math.PI) sweep -= Math.PI * 2;
        while (sweep < -Math.PI) sweep += Math.PI * 2;
        if (d.arcMajor) sweep = sweep > 0 ? sweep - Math.PI * 2 : sweep + Math.PI * 2;
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const pts: string[] = [];
        const steps = Math.max(12, Math.ceil(Math.abs(sweep) / (Math.PI / 36)));
        for (let i = 0; i <= steps; i++) {
          const a = a1 + (sweep * i) / steps;
          const q = screen(centre.x + Math.cos(a) * drawR, centre.z + Math.sin(a) * drawR);
          pts.push(`${i === 0 ? "M" : "L"} ${q.x} ${q.y}`);
        }
        path.setAttribute("d", pts.join(" "));
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", arcColor);
        path.setAttribute("stroke-width", String(sw));
        ag.appendChild(path);
        for (const q of [arcPts.p1, arcPts.p2]) {
          const rr = Math.hypot(q.x - centre.x, q.z - centre.z) || 1;
          const w1 = screen(q.x, q.z);
          const w2 = screen(centre.x + ((q.x - centre.x) / rr) * drawR, centre.z + ((q.z - centre.z) / rr) * drawR);
          const wl = document.createElementNS("http://www.w3.org/2000/svg", "line");
          wl.setAttribute("x1", String(w1.x)); wl.setAttribute("y1", String(w1.y));
          wl.setAttribute("x2", String(w2.x)); wl.setAttribute("y2", String(w2.y));
          wl.setAttribute("stroke", arcColor); wl.setAttribute("stroke-width", String(sw * 0.7));
          ag.appendChild(wl);
        }
        const midA = a1 + sweep / 2;
        const lp = screen(
          centre.x + Math.cos(midA) * (drawR + paperMmToWorld(3)) + tox,
          centre.z + Math.sin(midA) * (drawR + paperMmToWorld(3)) + toz,
        );
        ag.appendChild(makeSvgText(lp.x, lp.y,
          dimensionDisplayText(d.textOverride, `ARC ${formatPlanDimension(arcLen, dimStyle)}`),
          { ...dimStyle, color: arcColor }, dimScale));
      } else {
        const a = screen(arcPts.p1.x, arcPts.p1.z);
        const b = screen(arcPts.p2.x, arcPts.p2.z);
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
        line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
        line.setAttribute("stroke", arcColor); line.setAttribute("stroke-width", String(sw));
        line.setAttribute("stroke-dasharray", "2 1");
        ag.appendChild(line);
        const mid = screen((arcPts.p1.x + arcPts.p2.x) / 2 + tox, (arcPts.p1.z + arcPts.p2.z) / 2 + toz);
        ag.appendChild(makeSvgText(mid.x, mid.y - paperMmToWorld(2),
          arcOrphan ? ORPHAN_DIM_TEXT : dimensionDisplayText(d.textOverride, "ARC ?"),
          { ...dimStyle, color: arcColor }, dimScale));
      }
      continue;
    }

    // One-record chain: witness lines, one dimension line, a tick at
    // every reference and a live label per segment (EQ while equal).
    if (d.style === "chain") {
      const els = planDimResolveElements();
      const orphaned = planDimOrphaned(d as any, els);
      const color = orphaned ? ORPHAN_DIM_COLOR : dimStyle.color;
      const pts = planChainPoints(d as any, els);
      const proj = chainProjectedPoints(d);
      if (pts.length >= 2 && proj.length === pts.length) {
        const pairs = chainSegmentPairs(pts.length, d.chainKind ?? "continuous");
        const lengths = pairs.map(([i, j]) => Math.abs(proj[j].t - proj[i].t));
        const showEq = !!d.eq && chainSegmentsEqual(lengths);
        const lineEl = (x1: number, z1: number, x2: number, z2: number, w: number) => {
          const a = screen(x1, z1), b = screen(x2, z2);
          const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
          ln.setAttribute("x1", String(a.x)); ln.setAttribute("y1", String(a.y));
          ln.setAttribute("x2", String(b.x)); ln.setAttribute("y2", String(b.y));
          ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", String(w));
          if (orphaned) ln.setAttribute("stroke-dasharray", "2 1");
          ag.appendChild(ln);
        };
        pts.forEach((q, i) => lineEl(q.x, q.z, proj[i].x, proj[i].z, sw * 0.7));
        const lo = proj.reduce((a, b) => (b.t < a.t ? b : a));
        const hi = proj.reduce((a, b) => (b.t > a.t ? b : a));
        lineEl(lo.x, lo.z, hi.x, hi.z, sw);
        const dxl = hi.x - lo.x, dzl = hi.z - lo.z;
        const ll = Math.hypot(dxl, dzl) || 1;
        const ux = dxl / ll, uz = dzl / ll, nx = -uz, nz = ux;
        const tick = paperMmToWorld(2.5);
        for (const q of proj) {
          if (dimStyle.tick === "dot") {
            const cp = screen(q.x, q.z);
            const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
            c.setAttribute("cx", String(cp.x)); c.setAttribute("cy", String(cp.y));
            c.setAttribute("r", String(sw * 2.2)); c.setAttribute("fill", color);
            ag.appendChild(c);
          } else if (dimStyle.tick === "arrow") {
            const cp = screen(q.x, q.z);
            const size = paperMmToWorld(2.5);
            const left = screen(q.x + ux * size + nx * size * 0.55, q.z + uz * size + nz * size * 0.55);
            const right = screen(q.x + ux * size - nx * size * 0.55, q.z + uz * size - nz * size * 0.55);
            const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
            poly.setAttribute("points", `${cp.x},${cp.y} ${left.x},${left.y} ${right.x},${right.y}`);
            poly.setAttribute("fill", color);
            ag.appendChild(poly);
          } else {
            lineEl(q.x - ux * tick * 0.3 - nx * tick, q.z - uz * tick * 0.3 - nz * tick,
              q.x + ux * tick * 0.3 + nx * tick, q.z + uz * tick * 0.3 + nz * tick, sw * 1.2);
          }
        }
        pairs.forEach(([i, j], seg) => {
          const measured = orphaned ? ORPHAN_DIM_TEXT
            : showEq ? "EQ" : formatPlanDimension(lengths[seg], dimStyle);
          const text = orphaned ? measured
            : dimensionDisplayText(d.segmentOverrides?.[seg] ?? d.textOverride, measured);
          const mid = screen(
            (proj[i].x + proj[j].x) / 2 + nx * paperMmToWorld(2) + tox,
            (proj[i].z + proj[j].z) / 2 + nz * paperMmToWorld(2) + toz,
          );
          ag.appendChild(makeSvgText(mid.x, mid.y, text, { ...dimStyle, color }, dimScale));
        });
        if (d.locked) {
          const lp = screen(hi.x + tox, hi.z + toz);
          ag.appendChild(makeSvgText(lp.x, lp.y - paperMmToWorld(4), "LOCKED", { ...dimStyle, color, textSize: dimStyle.textSize * 0.7 }, dimScale));
        }
      }
      continue;
    }

    // Ordinate: leader from the target, X/Z label from the origin.
    if (d.style === "ordinate") {
      const els = planDimResolveElements();
      const orphaned = planDimOrphaned(d as any, els);
      const color = orphaned ? ORPHAN_DIM_COLOR : dimStyle.color;
      const { p1, p2 } = planDimPoints(d as any, els);
      const axis = d.ordinateAxis ?? "x";
      const off = paperMmToWorld(d.offsetMm ?? DIM_OFFSET_MM);
      const end = axis === "x" ? { x: p2.x, z: p2.z + off } : { x: p2.x + off, z: p2.z };
      const a = screen(p2.x, p2.z), b = screen(end.x, end.z);
      const ln = document.createElementNS("http://www.w3.org/2000/svg", "line");
      ln.setAttribute("x1", String(a.x)); ln.setAttribute("y1", String(a.y));
      ln.setAttribute("x2", String(b.x)); ln.setAttribute("y2", String(b.y));
      ln.setAttribute("stroke", color); ln.setAttribute("stroke-width", String(sw));
      if (orphaned) ln.setAttribute("stroke-dasharray", "2 1");
      ag.appendChild(ln);
      const oc = screen(p1.x, p1.z);
      const circ = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      circ.setAttribute("cx", String(oc.x)); circ.setAttribute("cy", String(oc.y));
      circ.setAttribute("r", String(paperMmToWorld(1.2)));
      circ.setAttribute("fill", "none"); circ.setAttribute("stroke", color);
      circ.setAttribute("stroke-width", String(sw));
      ag.appendChild(circ);
      const label = orphaned ? ORPHAN_DIM_TEXT
        : dimensionDisplayText(d.textOverride,
          ordinateLabel(p1, p2, axis, getDimensionType(d.typeId ?? activeDimensionStyleId), projectDimUnit()));
      const lp = screen(end.x + tox, end.z + toz);
      ag.appendChild(makeSvgText(lp.x, lp.y - paperMmToWorld(2), label, { ...dimStyle, color }, dimScale));
      continue;
    }

    const r1 = resolvePlanDimensionRef(d.ref1);
    const r2 = resolvePlanDimensionRef(d.ref2);
    // A dimension that lost the element it measured keeps its stored points, so
    // it would otherwise draw a clean number for a distance to where the element
    // used to be. Mark it instead: amber, dashed, and "?" in place of the value,
    // the same mark the sheet and the PDF print.
    const orphaned = planDimOrphaned(d as any, planDimResolveElements());
    const dimColor = orphaned ? ORPHAN_DIM_COLOR : dimStyle.color;
    let x1 = r1?.x ?? d.x1, z1 = r1?.z ?? d.z1, x2 = r2?.x ?? d.x2, z2 = r2?.z ?? d.z2;
    const axisDim = (d.axis && d.linePos != null) || !!d.fixedLine;
    if (d.style === "linear" && !axisDim) {
      // Strict horizontal or vertical only (Linear Dimension)
      if (Math.abs(x2 - x1) >= Math.abs(z2 - z1)) z2 = z1;
      else x2 = x1;
    }
    // aligned: keep actual x1,z1,x2,z2 so the dimension line is parallel to the object
    // Auto chains: the dimension line is fixed at linePos (model metres), witness lines run from the elements.
    let a0x: number, a0z: number, a1x: number, a1z: number;
    if (d.fixedLine) {
      const fl = d.fixedLine;
      const proj = (px: number, pz: number) => {
        const t = (px - fl.ox) * fl.ux + (pz - fl.oz) * fl.uz;
        return { x: fl.ox + fl.ux * t, z: fl.oz + fl.uz * t };
      };
      const pa = proj(x1, z1), pb = proj(x2, z2);
      a0x = pa.x; a0z = pa.z; a1x = pb.x; a1z = pb.z;
    } else if (axisDim) {
      if (d.axis === "x") { a0x = x1; a0z = d.linePos!; a1x = x2; a1z = d.linePos!; }
      else { a0x = d.linePos!; a0z = z1; a1x = d.linePos!; a1z = z2; }
    } else {
      const ddx = x2 - x1, ddz = z2 - z1, ll = Math.hypot(ddx, ddz) || 1;
      const offW = paperMmToWorld(d.offsetMm ?? DIM_OFFSET_MM);
      a0x = x1 - (ddz / ll) * offW; a0z = z1 + (ddx / ll) * offW;
      a1x = x2 - (ddz / ll) * offW; a1z = z2 + (ddx / ll) * offW;
    }
    const dx = a1x - a0x, dz = a1z - a0z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const ux = dx / len, uz = dz / len;
    const nx = -uz, nz = ux;
    const sa = screen(a0x, a0z);
    const sb = screen(a1x, a1z);
    // Witness lines from points to dim line
    for (const [px, pz, qx, qz] of [[x1, z1, a0x, a0z], [x2, z2, a1x, a1z]] as number[][]) {
      if (Math.hypot(qx - px, qz - pz) < 1e-6) continue;
      const p = screen(px, pz); const q = screen(qx, qz);
      // slight gap from element
      const gap = 0.0;
      const gx = px + (qx - px) * (gap / Math.max(0.01, Math.hypot(qx - px, qz - pz)));
      const gz = pz + (qz - pz) * (gap / Math.max(0.01, Math.hypot(qx - px, qz - pz)));
      const pg = screen(gx, gz);
      const wl = document.createElementNS("http://www.w3.org/2000/svg", "line");
      wl.setAttribute("x1", String(pg.x)); wl.setAttribute("y1", String(pg.y));
      wl.setAttribute("x2", String(q.x)); wl.setAttribute("y2", String(q.y));
      wl.setAttribute("stroke", dimColor);
      wl.setAttribute("stroke-width", String(sw * 0.7));
      ag.appendChild(wl);
    }
    // Dimension line
    const dl = document.createElementNS("http://www.w3.org/2000/svg", "line");
    dl.setAttribute("x1", String(sa.x)); dl.setAttribute("y1", String(sa.y));
    dl.setAttribute("x2", String(sb.x)); dl.setAttribute("y2", String(sb.y));
    dl.setAttribute("stroke", dimColor);
    dl.setAttribute("stroke-width", String(sw));
    if (orphaned) dl.setAttribute("stroke-dasharray", "2 1");
    ag.appendChild(dl);
    // BIM-like dimension termini: diagonal tick / dot / arrowhead.
    const tick = paperMmToWorld(2.5);
    for (const [cx, cz] of [[a0x, a0z], [a1x, a1z]] as number[][]) {
      if (dimStyle.tick === "dot") {
        const cp = screen(cx,cz); const c=document.createElementNS("http://www.w3.org/2000/svg","circle");
        c.setAttribute("cx",String(cp.x));c.setAttribute("cy",String(cp.y));c.setAttribute("r",String(sw*2.2));c.setAttribute("fill",dimColor);ag.appendChild(c);
      } else if (dimStyle.tick === "arrow") {
        const cp = screen(cx,cz);
        const size = paperMmToWorld(2.5); const left = screen(cx - ux*size + nx*size*0.55, cz - uz*size + nz*size*0.55); const right = screen(cx - ux*size - nx*size*0.55, cz - uz*size - nz*size*0.55);
        const poly=document.createElementNS("http://www.w3.org/2000/svg","polygon");poly.setAttribute("points",`${cp.x},${cp.y} ${left.x},${left.y} ${right.x},${right.y}`);poly.setAttribute("fill",dimColor);ag.appendChild(poly);
      } else {
        const t1 = screen(cx - ux * tick * 0.3 - nx * tick, cz - uz * tick * 0.3 - nz * tick);
        const t2 = screen(cx + ux * tick * 0.3 + nx * tick, cz + uz * tick * 0.3 + nz * tick);
        const tk = document.createElementNS("http://www.w3.org/2000/svg", "line");
        tk.setAttribute("x1", String(t1.x)); tk.setAttribute("y1", String(t1.y));
        tk.setAttribute("x2", String(t2.x)); tk.setAttribute("y2", String(t2.y));
        tk.setAttribute("stroke", dimColor);
        tk.setAttribute("stroke-width", String(sw * 1.2));
        ag.appendChild(tk);
      }
    }
    const mid = screen((a0x + a1x) / 2 + nx * 0.12 + tox, (a0z + a1z) / 2 + nz * 0.12 + toz);
    const dimText = orphaned ? ORPHAN_DIM_TEXT
      : dimensionDisplayText(d.textOverride, dimShowsEq(d) ? "EQ" : formatPlanDimension(len, dimStyle));
    ag.appendChild(makeSvgText(mid.x, mid.y, dimText, { ...dimStyle, color: dimColor }, dimScale));
  }

  applyAnnoGraphics(ag, dimensionsMark, "Dimensions");

  // -- Selected dimension (blue) --
  if (planDimSel && planDims.includes(planDimSel)) {
    for (const m of dimMembers(planDimSel)) {
      const isMain = m === planDimSel;
      const ends = dimEndsFor(m);
      const hp = resolvedDimPoints(m);
      const a = ends ? ends.a : { x: m.x1, z: m.z1 }, b = ends ? ends.b : { x: m.x2, z: m.z2 };
      const sa = screen(a.x, a.z), sb = screen(b.x, b.z);
      const hl = document.createElementNS("http://www.w3.org/2000/svg", "line");
      hl.setAttribute("x1", String(sa.x)); hl.setAttribute("y1", String(sa.y));
      hl.setAttribute("x2", String(sb.x)); hl.setAttribute("y2", String(sb.y));
      hl.setAttribute("stroke", "#2563eb"); hl.setAttribute("stroke-opacity", isMain ? "0.55" : "0.25");
      hl.setAttribute("stroke-width", String(paperMmToWorld(isMain ? 1.4 : 0.9)));
      hl.setAttribute("stroke-linecap", "round"); hl.setAttribute("pointer-events", "none");
      ag.appendChild(hl);
      if (isMain) {
        for (const q of [a, b, hp.p1, hp.p2]) {
          const sp = screen(q.x, q.z);
          const c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          c.setAttribute("cx", String(sp.x)); c.setAttribute("cy", String(sp.y));
          c.setAttribute("r", String(paperMmToWorld(1.1))); c.setAttribute("fill", "#2563eb");
          c.setAttribute("pointer-events", "none");
          ag.appendChild(c);
        }
      }
    }
  }

  // -- Temporary dimensions for selected elements --
  renderTemporaryDimensions(g, dimScale, b);

  // -- Tags (typed, live text, bubble shape, leader) — Batch 5 Wave 3.
  // The tag type governs label parameter, size, colour, shape and
  // orientation; the label resolves live through the same resolver
  // the sheet projection uses, and an orphaned tag draws "?" in
  // orphan ink with no leader instead of its frozen text.
  {
    const SVGNS = "http://www.w3.org/2000/svg";
    const tagsMark = annoMark(ag);
    for (const t of catVis("Tags") ? planTags : []) {
      if (!annoInView(t, annoView)) continue;
      if (t.id && pwHiddenIds.has(t.id)) continue;
      const r = resolvePlanTagHere(t);
      const text = r.text;
      const tagColor = r.orphaned ? "#b45309" : r.style.color;
      const h = paperMmToWorld(r.style.textSizeMm);
      const box = annoBox({ kind: "tag", obj: t });
      if (t.leader && r.anchor && !r.orphaned) {
        const end = leaderEnd(box, r.anchor);
        const sa = screen(r.anchor.x, r.anchor.z), se = screen(end.x, end.z);
        const ln = document.createElementNS(SVGNS, "line");
        ln.setAttribute("x1", String(sa.x)); ln.setAttribute("y1", String(sa.y));
        ln.setAttribute("x2", String(se.x)); ln.setAttribute("y2", String(se.y));
        ln.setAttribute("stroke", tagColor); ln.setAttribute("stroke-width", String(dimensionWorldStroke(getDimensionStyle()) * 0.8));
        ag.appendChild(ln);
        const dot = document.createElementNS(SVGNS, "circle");
        dot.setAttribute("cx", String(sa.x)); dot.setAttribute("cy", String(sa.y));
        dot.setAttribute("r", String(paperMmToWorld(0.7))); dot.setAttribute("fill", tagColor);
        ag.appendChild(dot);
      }
      const p = screen(t.x, t.z);
      const vertical = r.style.rotation % 180 !== 0;
      if (r.style.shape !== "none") {
        const { wMm, hMm } = tagBoxMm(text, r.style);
        const bw = paperMmToWorld(vertical ? hMm : wMm);
        const bh = paperMmToWorld(vertical ? wMm : hMm);
        // Bubble centres on the text run (sheet parity: tagEntities).
        const cx = vertical ? p.x : p.x + bw / 2;
        const cy = vertical ? p.y + bh / 2 : p.y;
        let shapeEl: SVGElement;
        if (r.style.shape === "circle") {
          shapeEl = document.createElementNS(SVGNS, "circle");
          shapeEl.setAttribute("cx", String(cx)); shapeEl.setAttribute("cy", String(cy));
          shapeEl.setAttribute("r", String(Math.max(bw, bh) / 2));
        } else {
          shapeEl = document.createElementNS(SVGNS, "polygon");
          const hw = bw / 2, hh = bh / 2;
          const pts = r.style.shape === "hexagon"
            ? (() => { const cut = Math.min(hh, hw * 0.45);
                return [[cx - hw + cut, cy - hh], [cx + hw - cut, cy - hh], [cx + hw, cy],
                        [cx + hw - cut, cy + hh], [cx - hw + cut, cy + hh], [cx - hw, cy]]; })()
            : [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]];
          shapeEl.setAttribute("points", pts.map(([x, y]) => `${x},${y}`).join(" "));
        }
        shapeEl.setAttribute("fill", "#ffffff"); shapeEl.setAttribute("fill-opacity", "0.85");
        shapeEl.setAttribute("stroke", tagColor);
        shapeEl.setAttribute("stroke-width", String(paperMmToWorld(0.18)));
        if (r.orphaned) shapeEl.setAttribute("stroke-dasharray", `${paperMmToWorld(2)} ${paperMmToWorld(1)}`);
        ag.appendChild(shapeEl);
      }
      const lines = text.split("\n");
      const lab = document.createElementNS(SVGNS, "text");
      // Shaped/vertical tags centre their text in the bubble; plain
      // horizontal tags keep the baseline-left origin they were
      // placed with (sheet parity: tagEntities anchorStart).
      const shaped = r.style.shape !== "none";
      const { wMm } = tagBoxMm(text, r.style);
      const tx = shaped && !vertical ? p.x + paperMmToWorld(wMm) / 2 : p.x;
      const ty = shaped && vertical ? p.y + paperMmToWorld(wMm) / 2 : p.y;
      lab.setAttribute("x", String(tx)); lab.setAttribute("y", String(ty));
      if (shaped) lab.setAttribute("text-anchor", "middle");
      if (vertical) lab.setAttribute("transform", `rotate(${r.style.rotation} ${tx} ${ty})`);
      lab.setAttribute("fill", tagColor); lab.setAttribute("font-size", String(h));
      lab.setAttribute("font-family", "Arial,system-ui,sans-serif"); lab.setAttribute("font-weight", "600");
      lab.setAttribute("paint-order", "stroke"); lab.setAttribute("stroke", "#ffffff");
      lab.setAttribute("stroke-width", String(h * 0.22)); lab.setAttribute("stroke-linejoin", "round");
      lines.forEach((ln, i) => {
        const ts = document.createElementNS(SVGNS, "tspan");
        ts.setAttribute("x", String(tx)); ts.setAttribute("dy", i === 0 ? "0" : String(h * 1.2));
        ts.textContent = ln; lab.appendChild(ts);
      });
      ag.appendChild(lab);
    }
    applyAnnoGraphics(ag, tagsMark, "Tags");
  }

  // -- Text notes (typed, wrapped, leader, halo) — Batch 5 Wave 2.
  // The note's text type governs size/colour/bold/italic/alignment/
  // spacing/width factor; wrap width breaks lines; the leader arrow
  // ends at its target. Same resolver as the sheet projection.
  const textNotesMark = annoMark(ag);
  for (const n of catVis("TextNotes") ? planNotes : []) {
    if (!annoInView(n, annoView)) continue;
    if (n.id && pwHiddenIds.has(n.id)) continue;
    const style = resolveNoteStyle(n);
    const h = paperMmToWorld(style.sizeMm);
    const p = screen(n.x, n.z);
    if (n.leaderTarget) {
      const tp = screen(n.leaderTarget[0], n.leaderTarget[1]);
      const leader = document.createElementNS("http://www.w3.org/2000/svg", "line");
      leader.setAttribute("x1", String(p.x)); leader.setAttribute("y1", String(p.y));
      leader.setAttribute("x2", String(tp.x)); leader.setAttribute("y2", String(tp.y));
      leader.setAttribute("stroke", style.color);
      leader.setAttribute("stroke-width", String(paperMmToWorld(0.18)));
      ag.appendChild(leader);
      if (style.leaderArrow === "dot") {
        const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
        dot.setAttribute("cx", String(tp.x)); dot.setAttribute("cy", String(tp.y));
        dot.setAttribute("r", String(paperMmToWorld(0.8)));
        dot.setAttribute("fill", style.color);
        ag.appendChild(dot);
      } else if (style.leaderArrow === "arrow") {
        const dx = tp.x - p.x, dy = tp.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const size = paperMmToWorld(3);
        const spread = 0.42;
        const rot = (vx: number, vy: number, a: number): [number, number] => [
          vx * Math.cos(a) - vy * Math.sin(a),
          vx * Math.sin(a) + vy * Math.cos(a),
        ];
        const [ax1, ay1] = rot(-ux, -uy, spread);
        const [ax2, ay2] = rot(-ux, -uy, -spread);
        const head = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
        head.setAttribute("points",
          `${tp.x + ax1 * size},${tp.y + ay1 * size} ${tp.x},${tp.y} ${tp.x + ax2 * size},${tp.y + ay2 * size}`);
        head.setAttribute("fill", "none");
        head.setAttribute("stroke", style.color);
        head.setAttribute("stroke-width", String(paperMmToWorld(0.18)));
        ag.appendChild(head);
      }
    }
    const lab = document.createElementNS("http://www.w3.org/2000/svg", "text");
    lab.setAttribute("x", String(p.x));
    lab.setAttribute("y", String(p.y));
    lab.setAttribute("fill", style.color);
    lab.setAttribute("font-size", String(h));
    lab.setAttribute("font-family", "system-ui,sans-serif");
    if (style.bold) lab.setAttribute("font-weight", "700");
    if (style.italic) lab.setAttribute("font-style", "italic");
    lab.setAttribute("text-anchor", alignAnchor(style.align));
    if (style.widthFactor !== 1) {
      lab.setAttribute("transform",
        `translate(${p.x} ${p.y}) scale(${style.widthFactor} 1) translate(${-p.x} ${-p.y})`);
    }
    lab.setAttribute("paint-order", "stroke"); lab.setAttribute("stroke", "#ffffff");
    lab.setAttribute("stroke-width", String(h * 0.2)); lab.setAttribute("stroke-linejoin", "round");
    wrapNoteText(n.text, n.widthMm, style.sizeMm, style.widthFactor)
      .forEach((ln, i) => {
        const ts = document.createElementNS("http://www.w3.org/2000/svg", "tspan");
        ts.setAttribute("x", String(p.x));
        ts.setAttribute("dy", i === 0 ? "0" : String(h * 1.2 * style.lineSpacing));
        ts.textContent = ln; lab.appendChild(ts);
      });
    ag.appendChild(lab);
  }

  applyAnnoGraphics(ag, textNotesMark, "TextNotes");

  // -- Section markers: drawn where the section was cut, in this plan --
  {
    const SVGNS = "http://www.w3.org/2000/svg";
    const sectionsMark = annoMark(g);
    for (const c of catVis("Sections") ? planCallouts : []) {
      if (!annoInView(c, annoView)) continue;
      if (pwHiddenMarkers.has(sectionMarkerKey(c))) continue;
      const [sx, sz] = c.start;
      const [ex, ez] = c.end;
      const dx = ex - sx, dz = ez - sz;
      const L = Math.hypot(dx, dz) || 1;
      // Arrow direction resolves from the linked section view
      // (Batch 3 Wave 2): flipping the section moves this arrow;
      // the stored direction is the legacy fallback.
      const direction = resolveSectionMarkerDirection(
        c.direction,
        c.linkedViewId ? getView(c.linkedViewId)?.section?.lookDir ?? null : null,
      );
      const sign = direction === "left" ? 1 : -1;
      const px = (-dz / L) * sign;
      const pz = (dx / L) * sign;
      const color = "#dc2626";
      const strokeW = dimensionWorldStroke(getDimensionStyle()) * 0.8;
      const a2 = screen(sx, sz), b2 = screen(ex, ez);
      const ln = document.createElementNS(SVGNS, "line");
      ln.setAttribute("x1", String(a2.x)); ln.setAttribute("y1", String(a2.y));
      ln.setAttribute("x2", String(b2.x)); ln.setAttribute("y2", String(b2.y));
      ln.setAttribute("stroke", color);
      ln.setAttribute("stroke-width", String(strokeW));
      ln.setAttribute("pointer-events", "none");
      g.appendChild(ln);
      // Direction arrows and label bubbles at both ends.
      const arrowWorld = paperMmToWorld(2.0);
      for (const [cx, cz] of [[sx, sz], [ex, ez]] as [number, number][]) {
        const from = screen(cx, cz);
        // Bubble first, then the direction arrow inside it (Revit's marker):
        // drawn the other way round the white bubble hid the arrow.
        const bubble = document.createElementNS(SVGNS, "circle");
        bubble.setAttribute("cx", String(from.x)); bubble.setAttribute("cy", String(from.y));
        bubble.setAttribute("r", String(paperMmToWorld(1.6)));
        bubble.setAttribute("fill", "#ffffff");
        bubble.setAttribute("stroke", color);
        bubble.setAttribute("stroke-width", String(paperMmToWorld(0.3)));
        bubble.setAttribute("pointer-events", "none");
        g.appendChild(bubble);
        const to = screen(cx + px * arrowWorld, cz + pz * arrowWorld);
        const ar = document.createElementNS(SVGNS, "line");
        ar.setAttribute("x1", String(from.x)); ar.setAttribute("y1", String(from.y));
        ar.setAttribute("x2", String(to.x)); ar.setAttribute("y2", String(to.y));
        ar.setAttribute("stroke", color);
        ar.setAttribute("stroke-width", String(strokeW * 0.85));
        ar.setAttribute("pointer-events", "none");
        g.appendChild(ar);
        const lab = document.createElementNS(SVGNS, "text");
        lab.setAttribute("x", String(from.x)); lab.setAttribute("y", String(from.y));
        lab.setAttribute("fill", color);
        lab.setAttribute("font-size", String(TAG_H() * 0.9));
        lab.setAttribute("font-family", "Arial,system-ui,sans-serif");
        lab.setAttribute("font-weight", "600");
        lab.setAttribute("text-anchor", "middle");
        lab.setAttribute("dominant-baseline", "central");
        lab.setAttribute("pointer-events", "none");
        lab.textContent = c.label;
        g.appendChild(lab);
      }
    }
    applyAnnoGraphics(g, sectionsMark, "Sections");
  }

  // -- Detail callouts (canonical records; Batch 3 Wave 1) --
  // The callout tool writes ONE canonical record; this canvas draws
  // it, it does not keep a plan-workspace copy. Same region + bubble
  // + cross-reference the annotation layer draws on sheets.
  {
    const SVGNS = "http://www.w3.org/2000/svg";
    const sheets = listSheets();
    const calloutsMark = annoMark(g);
    for (const c of catVis("Callouts") ? getDetailCallouts(annoSourceId) : []) {
      if (pwHiddenMarkers.has(calloutMarkerKey(c.id))) continue;
      const label = detailCalloutLabel(c, sheets, (id) => getView(id)?.name ?? null);
      const { x, y, w, h } = c.region;
      const corners: Array<[number, number]> = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
      const rect = document.createElementNS(SVGNS, "polygon");
      rect.setAttribute("points", corners.map(([cx, cz]) => { const sp = screen(cx, cz); return `${sp.x},${sp.y}`; }).join(" "));
      rect.setAttribute("fill", "none");
      rect.setAttribute("stroke", c.color);
      rect.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
      if (label.deleted) rect.setAttribute("stroke-dasharray", `${paperMmToWorld(2)} ${paperMmToWorld(1)}`);
      rect.setAttribute("pointer-events", "none");
      rect.setAttribute("data-obs-detail-callout", c.id);
      g.appendChild(rect);
      const bp = screen(x + w, y + h);
      const bubble = document.createElementNS(SVGNS, "circle");
      bubble.setAttribute("cx", String(bp.x));
      bubble.setAttribute("cy", String(bp.y));
      bubble.setAttribute("r", String(paperMmToWorld(4)));
      bubble.setAttribute("fill", "#ffffff");
      bubble.setAttribute("stroke", c.color);
      bubble.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
      if (label.deleted) bubble.setAttribute("stroke-dasharray", `${paperMmToWorld(2)} ${paperMmToWorld(1)}`);
      bubble.setAttribute("pointer-events", "none");
      g.appendChild(bubble);
      const lab = document.createElementNS(SVGNS, "text");
      lab.setAttribute("x", String(bp.x));
      lab.setAttribute("y", String(bp.y));
      lab.setAttribute("fill", c.color);
      lab.setAttribute("font-size", String(TAG_H() * 0.85));
      lab.setAttribute("font-family", "Arial,system-ui,sans-serif");
      lab.setAttribute("font-weight", "600");
      lab.setAttribute("text-anchor", "middle");
      lab.setAttribute("dominant-baseline", "central");
      lab.setAttribute("pointer-events", "none");
      lab.textContent = label.text;
      g.appendChild(lab);
    }
    applyAnnoGraphics(g, calloutsMark, "Callouts");
  }

  // -- Elevation markers (Batch 3 Wave 2): derived from the
  // elevation ViewDefs, same geometry the annotation layer draws
  // on sheets. They show on every plan; the "Elevations" VG
  // category hides them here. Double-click opens the elevation.
  {
    const SVGNS = "http://www.w3.org/2000/svg";
    const elevationsMark = annoMark(g);
    for (const marker of catVis("Elevations") ? elevationMarkers(listViews()) : []) {
      if (pwHiddenMarkers.has(elevationMarkerKey(marker.viewId))) continue;
      for (const e of elevationMarkerEntities(marker, planViewScale)) {
        if (e.kind === "circle") {
          const c = screen(e.cx, e.cz);
          const bubble = document.createElementNS(SVGNS, "circle");
          bubble.setAttribute("cx", String(c.x));
          bubble.setAttribute("cy", String(c.y));
          bubble.setAttribute("r", String(e.r));
          bubble.setAttribute("fill", "#ffffff");
          bubble.setAttribute("stroke", e.stroke.color);
          bubble.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
          bubble.setAttribute("pointer-events", "none");
          bubble.setAttribute("data-obs-elevation-marker", marker.viewId);
          g.appendChild(bubble);
        } else if (e.kind === "line") {
          const a = screen(e.x1, e.z1), b = screen(e.x2, e.z2);
          const ln = document.createElementNS(SVGNS, "line");
          ln.setAttribute("x1", String(a.x)); ln.setAttribute("y1", String(a.y));
          ln.setAttribute("x2", String(b.x)); ln.setAttribute("y2", String(b.y));
          ln.setAttribute("stroke", e.stroke.color);
          ln.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
          ln.setAttribute("pointer-events", "none");
          g.appendChild(ln);
        } else if (e.kind === "text") {
          const p = screen(e.x, e.z);
          const lab = document.createElementNS(SVGNS, "text");
          lab.setAttribute("x", String(p.x));
          lab.setAttribute("y", String(p.y));
          lab.setAttribute("fill", e.color);
          lab.setAttribute("font-size", String(paperMmToWorld(2.5)));
          lab.setAttribute("font-family", "Arial,system-ui,sans-serif");
          lab.setAttribute("font-weight", "600");
          lab.setAttribute("text-anchor", "middle");
          lab.setAttribute("dominant-baseline", "central");
          lab.setAttribute("pointer-events", "none");
          lab.textContent = e.text;
          g.appendChild(lab);
        }
      }
    }
    applyAnnoGraphics(g, elevationsMark, "Elevations");
  }

  // -- Revision clouds bound to this view, with delta tags --
  // Same geometry as the sheet annotation layer (scalloped polyline +
  // delta triangle), so the canvas, Views panel and sheet cannot
  // disagree about where a cloud is or which revision it marks.
  {
    const SVGNS = "http://www.w3.org/2000/svg";
    const revisionById = new Map(listAllRevisions().map((r) => [r.id, r]));
    const cloudsMark = annoMark(ag);
    for (const cloud of catVis("RevisionClouds") ? listCloudsVisibleInView(annoView) : []) {
      if (pwHiddenIds.has(cloud.id)) continue;
      const pts = cloudPolygonToPolyline(cloud.points, paperMmToWorld(2.5));
      if (pts.length < 3) continue;
      const pl = document.createElementNS(SVGNS, "polyline");
      pl.setAttribute("points", pts.map(([x, z]) => { const sp = screen(x, z); return `${sp.x},${sp.y}`; }).join(" "));
      pl.setAttribute("fill", "none");
      pl.setAttribute("stroke", "#ef4444");
      pl.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
      pl.setAttribute("pointer-events", "none");
      pl.setAttribute("data-obs-revision-cloud", cloud.id);
      ag.appendChild(pl);
      const revision = revisionById.get(cloud.revisionId);
      const tag = revisionDeltaTag(
        cloud.points, paperMmToWorld(7),
        cloud.deltaCorner ?? "ne", cloud.deltaOffset ?? null,
      );
      if (revision && tag) {
        const tri = document.createElementNS(SVGNS, "polygon");
        tri.setAttribute("points", tag.triangle.map(([x, z]) => { const sp = screen(x, z); return `${sp.x},${sp.y}`; }).join(" "));
        tri.setAttribute("fill", "#ffffff");
        tri.setAttribute("stroke", "#ef4444");
        tri.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
        tri.setAttribute("pointer-events", "none");
        tri.setAttribute("data-obs-revision-delta", revisionShortLabel(revision));
        ag.appendChild(tri);
        const c = screen(tag.center[0], tag.center[1] - paperMmToWorld(0.6));
        const lab = document.createElementNS(SVGNS, "text");
        lab.setAttribute("x", String(c.x));
        lab.setAttribute("y", String(c.y));
        lab.setAttribute("fill", "#ef4444");
        lab.setAttribute("font-size", String(paperMmToWorld(3.2)));
        lab.setAttribute("font-family", "Arial,system-ui,sans-serif");
        lab.setAttribute("font-weight", "700");
        lab.setAttribute("text-anchor", "middle");
        lab.setAttribute("dominant-baseline", "central");
        lab.setAttribute("pointer-events", "none");
        lab.textContent = revisionShortLabel(revision);
        ag.appendChild(lab);
      }
    }
    applyAnnoGraphics(ag, cloudsMark, "RevisionClouds");
  }

  // -- Selected annotation: dashed blue box --
  if (planAnnoSel && (planAnnoSel.kind === "tag" ? planTags.includes(planAnnoSel.obj as PlanTag) : planNotes.includes(planAnnoSel.obj as PlanNote))) {
    const bx = annoBox(planAnnoSel);
    const pad = paperMmToWorld(0.8);
    const tl = screen(bx.minX - pad, bx.maxZ + pad), br = screen(bx.maxX + pad, bx.minZ - pad);
    const r = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    r.setAttribute("x", String(Math.min(tl.x, br.x))); r.setAttribute("y", String(Math.min(tl.y, br.y)));
    r.setAttribute("width", String(Math.abs(br.x - tl.x))); r.setAttribute("height", String(Math.abs(br.y - tl.y)));
    r.setAttribute("fill", "rgba(37,99,235,0.08)"); r.setAttribute("stroke", "#2563eb");
    r.setAttribute("stroke-width", String(paperMmToWorld(0.35)));
    r.setAttribute("stroke-dasharray", `${paperMmToWorld(1.2)} ${paperMmToWorld(0.8)}`);
    r.setAttribute("pointer-events", "none");
    ag.appendChild(r);
  }

  // Empty guidance
  if (plan.segments.length === 0 && planDims.length === 0) {
    const mid = screen((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2);
    const tip = document.createElementNS("http://www.w3.org/2000/svg", "text");
    tip.setAttribute("x", String(mid.x));
    tip.setAttribute("y", String(mid.y));
    tip.setAttribute("fill", "#94a3b8");
    tip.setAttribute("font-size", String(0.4 * dimScale));
    tip.setAttribute("text-anchor", "middle");
    tip.setAttribute("font-family", "system-ui,sans-serif");
    tip.textContent = "Floor Plan · use Wall tool to draw · Link drawing to trace · or load an IFC model";
    ag.appendChild(tip);
  }

  // -- Chain dimension: picked boundaries (markers only - the dimensions appear when the line is placed) --
  if (planDimChainPts.length) {
    const SVGNS = "http://www.w3.org/2000/svg";
    const ds0 = getDimensionStyle();
    if (planDimChainPts.length > 1) {
      const pl = document.createElementNS(SVGNS, "polyline");
      pl.setAttribute("points", planDimChainPts.map((q) => { const sp = screen(q.x, q.z); return `${sp.x},${sp.y}`; }).join(" "));
      pl.setAttribute("fill", "none"); pl.setAttribute("stroke", "#2563eb");
      pl.setAttribute("stroke-width", String(dimensionWorldStroke(ds0) * 0.6));
      pl.setAttribute("stroke-dasharray", `${paperMmToWorld(1.5)} ${paperMmToWorld(1.2)}`);
      pl.setAttribute("pointer-events", "none");
      ag.appendChild(pl);
    }
    planDimChainPts.forEach((q, i) => {
      const sp = screen(q.x, q.z);
      const c = document.createElementNS(SVGNS, "circle");
      c.setAttribute("cx", String(sp.x)); c.setAttribute("cy", String(sp.y));
      c.setAttribute("r", String(paperMmToWorld(1.3))); c.setAttribute("fill", "#2563eb");
      c.setAttribute("stroke", "#fff"); c.setAttribute("stroke-width", String(dimensionWorldStroke(ds0) * 0.5));
      c.setAttribute("pointer-events", "none");
      ag.appendChild(c);
      ag.appendChild(makeSvgText(sp.x + paperMmToWorld(2), sp.y - paperMmToWorld(2), String(i + 1), ds0, 1));
    });
  }

  // -- Live dimension preview (BIM dimension placement behavior) --
  if (planMode === "dim" && planCursor) {
    const ds = getDimensionStyle();
    const dsw = dimensionWorldStroke(ds);
    // Spot tools: floating label at cursor
    if ((planDimStyle === "elevation" || planDimStyle === "coordinate") && !planDrawStart) {
      const pc = screen(planCursor.x, planCursor.z);
      let elev = 0;
      try {
        const levels = listAvailableLevels();
        const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
        elev = selected.elevation + planElevOffset;
      } catch { /* */ }
      const label = planDimStyle === "elevation"
        ? `EL ${formatPlanDimension(elev, ds)}`
        : `X ${formatPlanDimension(planCursor.x, ds)}  Z ${formatPlanDimension(planCursor.z, ds)}`;
      ag.appendChild(makeSvgText(pc.x, pc.y - paperMmToWorld(4), label, ds, dimScale));
    }
    // Radial / diameter rubber band
    if ((planDimStyle === "radial" || planDimStyle === "diameter") && planDrawStart) {
      const a = screen(planDrawStart.x, planDrawStart.z);
      const b = screen(planCursor.x, planCursor.z);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
      line.setAttribute("stroke", ds.color); line.setAttribute("stroke-width", String(dsw));
      line.setAttribute("stroke-dasharray", `${paperMmToWorld(3)} ${paperMmToWorld(2)}`);
      line.setAttribute("opacity", "0.85");
      ag.appendChild(line);
      const r = Math.hypot(planCursor.x - planDrawStart.x, planCursor.z - planDrawStart.z);
      const label = planDimStyle === "radial"
        ? `R ${formatPlanDimension(r, ds)}`
        : `Ø ${formatPlanDimension(r * 2, ds)}`;
      const mid = screen((planDrawStart.x + planCursor.x) / 2, (planDrawStart.z + planCursor.z) / 2);
      ag.appendChild(makeSvgText(mid.x, mid.y - paperMmToWorld(2), label, ds, dimScale));
    }
    // Aligned / Linear / Arc rubber band
    if (planDrawStart && (planDimStyle === "aligned" || planDimStyle === "linear" || planDimStyle === "arc")) {
      let dx = planCursor.x - planDrawStart.x;
      let dz = planCursor.z - planDrawStart.z;
      if (planDimStyle === "linear") {
        if (Math.abs(dx) >= Math.abs(dz)) dz = 0;
        else dx = 0;
      }
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) {
        const ux = dx / len, uz = dz / len;
        const nx = -uz, nz = ux;
        const off = paperMmToWorld(DIM_OFFSET_MM);
        const a = { x: planDrawStart.x + nx * off, z: planDrawStart.z + nz * off };
        const b2 = { x: planDrawStart.x + dx + nx * off, z: planDrawStart.z + dz + nz * off };
        const pa = screen(a.x, a.z), pb = screen(b2.x, b2.z);
        const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
        line.setAttribute("x1", String(pa.x)); line.setAttribute("y1", String(pa.y));
        line.setAttribute("x2", String(pb.x)); line.setAttribute("y2", String(pb.y));
        line.setAttribute("stroke", ds.color); line.setAttribute("stroke-width", String(dsw));
        line.setAttribute("stroke-dasharray", `${paperMmToWorld(3)} ${paperMmToWorld(2)}`);
        line.setAttribute("opacity", "0.8");
        ag.appendChild(line);
        const mid = screen((a.x+b2.x)/2 + nx*0.12, (a.z+b2.z)/2 + nz*0.12);
        const label = planDimStyle === "arc"
          ? (planDimArcPts.length >= 2 ? "pick arc end" : "pick point on arc")
          : formatPlanDimension(len, ds);
        ag.appendChild(makeSvgText(mid.x, mid.y, label, ds, dimScale));
      }
    }
    // Angular: highlight first edge after first pick
    if (planDimStyle === "angular" && planDimSeg1) {
      const a = screen(planDimSeg1.x1, planDimSeg1.z1);
      const b = screen(planDimSeg1.x2, planDimSeg1.z2);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
      line.setAttribute("stroke", "#f59e0b"); line.setAttribute("stroke-width", String(dsw * 1.4));
      line.setAttribute("opacity", "0.9");
      ag.appendChild(line);
    }
  }

  // -- Live draw preview + snap marker (BIM Place Duct style) --
  if (planDrawStart && planCursor && planMode !== "dim") {
    const a = screen(planDrawStart.x, planDrawStart.z);
    const c = screen(planCursor.x, planCursor.z);
    // Thickness band (wall/duct outline)
    const dx = planCursor.x - planDrawStart.x;
    const dz = planCursor.z - planDrawStart.z;
    const L = Math.hypot(dx, dz) || 1;
    const nx = -dz / L, nz = dx / L;
    const t2 = planWidth / 2;
    const corners = [
      screen(planDrawStart.x + nx * t2, planDrawStart.z + nz * t2),
      screen(planCursor.x + nx * t2, planCursor.z + nz * t2),
      screen(planCursor.x - nx * t2, planCursor.z - nz * t2),
      screen(planDrawStart.x - nx * t2, planDrawStart.z - nz * t2),
    ];
    const poly = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
    poly.setAttribute("points", corners.map((p) => `${p.x},${p.y}`).join(" "));
    poly.setAttribute("fill", planLinearType === "duct" ? "rgba(56,189,248,0.25)" : "rgba(148,163,184,0.35)");
    poly.setAttribute("stroke", planLinearType === "duct" ? "#0284c7" : "#475569");
    poly.setAttribute("stroke-width", String(0.03 * (zoomedW / 30)));
    ag.appendChild(poly);
    const rb = document.createElementNS("http://www.w3.org/2000/svg", "line");
    rb.setAttribute("x1", String(a.x)); rb.setAttribute("y1", String(a.y));
    rb.setAttribute("x2", String(c.x)); rb.setAttribute("y2", String(c.y));
    rb.setAttribute("stroke", "#f59e0b");
    rb.setAttribute("stroke-width", String(0.04 * (zoomedW / 30)));
    rb.setAttribute("stroke-dasharray", `${0.12 * (zoomedW / 30)} ${0.08 * (zoomedW / 30)}`);
    ag.appendChild(rb);
    // Ortho guide lines from start
    const gx1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    const pL = screen(planDrawStart.x - 40, planDrawStart.z);
    const pR = screen(planDrawStart.x + 40, planDrawStart.z);
    gx1.setAttribute("x1", String(pL.x)); gx1.setAttribute("y1", String(pL.y));
    gx1.setAttribute("x2", String(pR.x)); gx1.setAttribute("y2", String(pR.y));
    gx1.setAttribute("stroke", "#38bdf8"); gx1.setAttribute("stroke-width", String(0.02 * (zoomedW / 30)));
    gx1.setAttribute("stroke-dasharray", `${0.2 * (zoomedW / 30)} ${0.12 * (zoomedW / 30)}`);
    ag.appendChild(gx1);
    const gz1 = document.createElementNS("http://www.w3.org/2000/svg", "line");
    const pB = screen(planDrawStart.x, planDrawStart.z - 40);
    const pT = screen(planDrawStart.x, planDrawStart.z + 40);
    gz1.setAttribute("x1", String(pB.x)); gz1.setAttribute("y1", String(pB.y));
    gz1.setAttribute("x2", String(pT.x)); gz1.setAttribute("y2", String(pT.y));
    gz1.setAttribute("stroke", "#38bdf8"); gz1.setAttribute("stroke-width", String(0.02 * (zoomedW / 30)));
    gz1.setAttribute("stroke-dasharray", `${0.2 * (zoomedW / 30)} ${0.12 * (zoomedW / 30)}`);
    ag.appendChild(gz1);
    const len = Math.hypot(planCursor.x - planDrawStart.x, planCursor.z - planDrawStart.z);
    const mid = screen((planDrawStart.x + planCursor.x) / 2, (planDrawStart.z + planCursor.z) / 2);
    const lab = document.createElementNS("http://www.w3.org/2000/svg", "text");
    lab.setAttribute("x", String(mid.x)); lab.setAttribute("y", String(mid.y - 0.2 * (zoomedW / 30)));
    lab.setAttribute("fill", "#b45309"); lab.setAttribute("font-size", String(0.28 * (zoomedW / 30)));
    lab.setAttribute("text-anchor", "middle"); lab.setAttribute("font-family", "system-ui,sans-serif");
    lab.textContent = `${(len * 1000).toFixed(0)}`;
    ag.appendChild(lab);
  }
    // Snap marker now rendered by updateSnapOverlay()

  // -- View tag (bottom-left, clear of the drawn extents) --
  // It used to drop inside the drawing at b.minZ + 0.5 and land on the wall it
  // labels. A paper-true offset below the extents keeps it off the geometry at
  // any zoom or scale.
  const titleX = b.minX;
  const titleZ = b.minZ - paperMmToWorld(9);
  const p = screen(titleX, titleZ);
  const tt = document.createElementNS("http://www.w3.org/2000/svg", "text");
  tt.setAttribute("x", String(p.x));
  tt.setAttribute("y", String(p.y));
  tt.setAttribute("font-size", String(0.35 * (zoomedW / 30)));
  tt.setAttribute("fill", "#333");
  tt.setAttribute("font-family", "system-ui, sans-serif");
  tt.setAttribute("text-anchor", "end");
  // The level's own elevation lives here now, outside the extents, formatted by
  // the same formatter as every other length: it used to be drawn on the plan
  // itself, on top of the geometry.
  tt.textContent = `${domT("Plan:")} ${plan.level.name} (+${fmtLength(plan.level.elevation)})  ·  ${domT("Cut +")}${fmtLength(plan.cutElevation)}`;
  g.appendChild(tt);

  // -- Footer --
  footer.innerHTML = "";
  const info = document.createElement("span");
  info.style.cssText = "opacity:.7";
  // Counts are numbers and the words are dictionary strings. A sentence built
  // from both is never a key, so each word goes through domT instead.
  info.textContent =
    `${plan.stats.authoredElements} ${domT("authored")} · ` +
    `${plan.stats.fragmentElements} ${domT("fragments")} · ` +
    `${plan.segments.length} ${domT("segments")} · ` +
    `${domT("zoom")} ${(effectiveZoom() * 100).toFixed(0)}%` +
    (plan.truncated ? ` · ${domT("truncated")}` : "");
  const hint = document.createElement("span");
  hint.style.cssText = "margin-inline-start:auto;opacity:.55";
  hint.textContent = domT("Wheel: zoom · MMB pan · Shift+LMB pan · Dbl-click: fit · Esc: cancel");
  footer.append(info, hint);
  // Restore the live tool status across this rebuild so multi-pick flows
  // (dimension third point, section ends, tag target) keep their prompt.
  if (lastFooterStatus) {
    const s = document.createElement("span");
    s.dataset.status = "1";
    s.style.cssText = "color:#94a3b8;margin-inline-start:8px";
    s.textContent = lastFooterStatus;
    footer.appendChild(s);
  }
  updateSnapOverlay();
}

/* -------------------------------------------------------------------------
   Interaction · zoom + pan
   ------------------------------------------------------------------------- */
let panning = false;
let lastMouse = { x: 0, y: 0 };

async function placeWallInPlan(x1: number, z1: number, x2: number, z2: number) {
  try {
    const auth = await import("./authoring");
    const levels = listAvailableLevels();
    const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
    auth.setLevel(selected.elevation);
    auth.setAuthoringTool("wall");
    // Direct create via synthetic clicks is hard; use public API if available
    // Fallback: set tool and rely on 3D — here we push geometry via internal rebuild path
    const els = auth.getElements();
    const before = els.length;
    // Use history-free direct injection through setAuthoringTool + programmatic create
    // Prefer: dispatch to authoring create if exported
    const anyAuth = auth as any;
    if (typeof anyAuth.createWallFromPlan === "function") {
      await anyAuth.createWallFromPlan(x1, z1, x2, z2, selected.elevation);
    } else {
      // Minimal: activate wall tool in 3D at this level and toast guidance
      auth.setAuthoringTool("wall");
      footerStatus(`Wall tool ready at ${selected.name} · draw in 3D or click two points again in plan`);
    }
    void before;
  } catch (err) {
    console.warn("[plan] place wall", err);
  }
}

/** Linear segment from plan ? 3D (keeps placement tool active for chain). */
async function createAuthoredLinear(x1: number, z1: number, x2: number, z2: number) {
  try {
    const { addLinearElement, setLevel } = await import("./authoring");
    const levels = listAvailableLevels();
    const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
    const elev = selected.elevation + planElevOffset;
    setLevel(elev);
    // G7: insulation is drawn as an mline run carrying lineStyle so the
    // plan generator emits it as batting; detail lines are plain mlines.
    const t = (planLinearType === "brace" || planLinearType === "truss") ? "beam"
      : planLinearType === "insulation" ? "mline" : planLinearType;
    await addLinearElement(t, x1, z1, x2, z2, elev, {
      thickness: planWidth,
      height: planHeight,
    }, planLinearType === "insulation" ? { lineStyle: "insulation" } : undefined);
    // The soft refresh below skips regenerate(), so refresh the tag / snap
    // cache here — otherwise a just-drawn run cannot be tagged until the
    // next regenerate.
    try { authoredCache = (await import("./authoring")).getElements(); } catch { /* */ }
    // Soft refresh without full loading flash when chaining
    try {
      // R14: same effective crop as regenerateNow — the base generation
      // and the merged plan extras are cropped to the same boundary, so a
      // just-drawn run does not flash uncropped until the next regenerate.
      syncCropFromViewDef();
      syncPerViewFromViewDef();
      const cropViewId = currentPlanCropViewId();
      const liveCrop = getCropRegion(cropViewId);
      const effectiveCrop = resolvePlanCrop({
        viewCrop: liveCrop.enabled
          ? { x: liveCrop.minX, y: liveCrop.minY, w: liveCrop.maxX - liveCrop.minX, h: liveCrop.maxY - liveCrop.minY }
          : null,
        scopeBoxes: scopeBoxesForWorkspace(),
      });
      // Plan regions cut at their own plane inside their outline. The workspace
      // and the sheet must agree, so this reads the same store the canonical
      // scene generator reads — by annotation source id, so a dependent
      // cuts where its primary's regions cut.
      const wsViewId = annoSourceViewId();
      const regionCut = planRegionCutPlaneAt(wsViewId, selected.elevation + cutHeight) ?? undefined;
      const regionTop = planRegionHighestCut(wsViewId);
      let plan = await generatePlanView({
        levelName: selected.name,
        levelElevation: selected.elevation,
        cutHeight,
        cutDepth: Math.max(planViewRangeDepth, Math.abs(planViewRangeBottom)),
        viewRangeTop: regionTop
          ? Math.max(planViewRangeTop, regionTop - selected.elevation)
          : planViewRangeTop,
        viewRangeBottom: planViewRangeBottom,
        viewDepth: planViewRangeDepth,
        includeOverhead: true,
        includeBelow: getView(annoViewId())?.kind !== "rcp",
        cutPlaneAt: regionCut,
        viewId: wsViewId,
        maxSegments: 250_000,
        crop: effectiveCrop,
        // Same VG gating/restyle as the main regenerate path — a soft
        // refresh must not resurrect a category the view hides.
        visibility: planVgVisibility(annoViewId()),
      });
      plan = withPlanExtras(plan, selected.elevation, effectiveCrop);
      currentPlan = plan;
      renderPlan(plan);
      applyCadUnderlay();
    } catch {
      await regenerate();
    }
    // G9: only re-announce the chain hint while the linear tool is still
    // active — if the user pressed Esc while this placement was in flight,
    // cancelAllPlan already reset the tool and the footer; overwriting it
    // here left a stale "click next point" hint over a cancelled tool.
    if (planMode === "linear") {
      footerStatus(
        `${planLinearType} · ${fmtLength(Math.hypot(x2 - x1, z2 - z1))} · ${domT("click next point (Enter/Esc to finish)")}`,
      );
    }
  } catch (err) {
    console.error("[plan] create linear failed", err);
    footerStatus("Could not place element · see console");
  }
}

function ensurePlanCursorOverlay(): HTMLDivElement | null {
  if (__planCursorOverlay && __planCursorOverlay.parentElement) return __planCursorOverlay;
  if (!currentPlan) return null;
  const ov = document.createElement("div");
  ov.id = "obs-plan-cursor-overlay";
  ov.style.cssText =
    "position:absolute;inset:0;pointer-events:none;z-index:40;overflow:hidden";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  svg.setAttribute("viewBox", "0 0 100 100");
  ov.appendChild(svg);
  canvasWrap.appendChild(ov);
  // Force correct positioning context
  if (getComputedStyle(canvasWrap).position === "static") {
    canvasWrap.style.position = "relative";
  }
  __planCursorOverlay = ov;
  __planCursorSvg = svg;
  applyPlanOrientation();
  return ov;
}

function computeOverlayViewBox(): string {
  if (!currentPlan) return "0 0 100 100";
  let b = currentPlan.bounds;
  if (!isFinite(b.minX) || b.maxX - b.minX < 0.1) {
    b = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
  }
  const pad = 3;
  const vbMinX = b.minX - pad;
  const vbMinY = -(b.maxZ + pad);
  const vbW = (b.maxX - b.minX) + 2 * pad;
  const vbH = (b.maxZ - b.minZ) + 2 * pad;
  const cx = vbMinX + vbW / 2;
  const cy = vbMinY + vbH / 2;
  const zw = vbW / effectiveZoom();
  const zh = vbH / effectiveZoom();
  const fmx = cx - zw / 2 + panX;
  const fmy = cy - zh / 2 + panY;
  return fmx + " " + fmy + " " + zw + " " + zh;
}

/* -------------------------------------------------------------------------
   Snap marker symbols · identical visual language to the 3D viewer.
   These are the same 32×32 SVG paths used by features/snapping.ts, so
   the user sees consistent feedback in 2D and 3D. Keep in sync.
   ------------------------------------------------------------------------- */
const SNAP_MARKERS_LOCAL: Record<string, string> = {
  endpoint:
    `<rect x="9" y="9" width="14" height="14" fill="#F59E0B" stroke="#0B0D12" stroke-width="2"/>`,
  intersection:
    `<path d="M6 6 L26 26 M26 6 L6 26" stroke="#EF4444" stroke-width="3" fill="none" stroke-linecap="round"/>`,
  corner:
    `<path d="M8 8 L8 24 L24 24" stroke="#FBBF24" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="8" cy="8" r="2.5" fill="#FBBF24"/>`,
  midpoint:
    `<polygon points="16,8 26,24 6,24" fill="#22C55E" stroke="#0B0D12" stroke-width="2" stroke-linejoin="round"/>`,
  center:
    `<circle cx="16" cy="16" r="9" fill="none" stroke="#38BDF8" stroke-width="2.5"/>` +
    `<circle cx="16" cy="16" r="2.4" fill="#38BDF8"/>`,
  perpendicular:
    `<path d="M8 8 L8 26 L26 26" stroke="#C084FC" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<rect x="8" y="20" width="6" height="6" fill="#C084FC"/>`,
  tangent:
    `<circle cx="18" cy="18" r="8" fill="none" stroke="#F472B6" stroke-width="2.5"/>` +
    `<line x1="3" y1="10" x2="29" y2="10" stroke="#F472B6" stroke-width="2.5" stroke-linecap="round"/>`,
  quadrant:
    `<circle cx="16" cy="16" r="9" fill="none" stroke="#34D399" stroke-width="2"/>` +
    `<circle cx="16" cy="7" r="2" fill="#34D399"/>` +
    `<circle cx="25" cy="16" r="2" fill="#34D399"/>` +
    `<circle cx="16" cy="25" r="2" fill="#34D399"/>` +
    `<circle cx="7" cy="16" r="2" fill="#34D399"/>`,
  vertex:
    `<rect x="11" y="11" width="10" height="10" fill="#38BDF8" stroke="#0B0D12" stroke-width="2" transform="rotate(45 16 16)"/>`,
  face:
    `<rect x="8" y="8" width="16" height="16" fill="none" stroke="#38BDF8" stroke-width="2"/>` +
    `<circle cx="16" cy="16" r="2.6" fill="#38BDF8"/>`,
  nearest:
    `<circle cx="16" cy="16" r="4" fill="#F59E0B"/>` +
    `<circle cx="16" cy="16" r="9" fill="none" stroke="#F59E0B" stroke-width="1.5" opacity="0.55"/>`,
  parallel:
    `<path d="M8 12 H24 M8 20 H24" stroke="#A78BFA" stroke-width="2.5" stroke-linecap="round"/>`,
  extension:
    `<path d="M4 16 H28 M22 10 L28 16 L22 22" stroke="#F472B6" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`,
  grid:
    `<path d="M6 16 H26 M16 6 V26" stroke="#38BDF8" stroke-width="2" stroke-linecap="round"/>` +
    `<circle cx="16" cy="16" r="3" fill="none" stroke="#38BDF8" stroke-width="1.5"/>`,
};

const SNAP_LABELS_LOCAL: Record<string, string> = {
  endpoint: "End", intersection: "Int", corner: "Corner", midpoint: "Mid",
  center: "Cen", perpendicular: "Perp", tangent: "Tan", quadrant: "Quad",
  vertex: "Vtx", face: "Face", nearest: "Near", parallel: "Par",
  extension: "Ext", grid: "Grid",
};

const SNAP_COLORS_LOCAL: Record<string, string> = {
  endpoint: "#F59E0B", intersection: "#EF4444", corner: "#FBBF24",
  midpoint: "#22C55E", center: "#38BDF8", perpendicular: "#C084FC",
  tangent: "#F472B6", quadrant: "#34D399", vertex: "#38BDF8",
  face: "#38BDF8", nearest: "#F59E0B", parallel: "#A78BFA",
  extension: "#F472B6", grid: "#38BDF8",
};

/** Map internal snap kind strings from findPlanSnap / findDimensionBoundary
 *  onto the canonical marker types. */
function normalizeSnapKind(kind: string | undefined | null): string | null {
  const k = String(kind ?? "").toLowerCase().trim();
  if (!k) return null;
  if (SNAP_MARKERS_LOCAL[k]) return k;
  if (k === "end") return "endpoint";
  if (k === "mid") return "midpoint";
  if (k === "int") return "intersection";
  if (k === "cen") return "center";
  if (k === "near") return "nearest";
  if (k === "perp" || k === "ortho") return "perpendicular";
  if (k === "boundary") return "face";
  return null;
}

/** Render the snap marker + label at the current snap point, using the
 *  exact same SVG symbols the 3D viewer uses. */
function renderPlanSnapMarker(): void {
  if (!__planCursorSvg || !currentPlan || !planSnap) return;
  const kind = normalizeSnapKind(planSnap.kind);
  if (!kind) return;

  // Compute world-space size for a fixed ~24 px marker regardless of zoom.
  const rect = canvasWrap.getBoundingClientRect();
  if (rect.width < 1) return;
  const b = currentPlan.bounds;
  const pad = 3;
  const vbW = Math.max(0.1, (b.maxX - b.minX) + 2 * pad);
  const zoomedW = vbW / effectiveZoom();
  const worldPerPx = zoomedW / rect.width;
  const size = worldPerPx * 24;

  const sx = size / 32;
  const svgY = -planSnap.z;

  const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
  g.setAttribute(
    "transform",
    `translate(${planSnap.x} ${svgY}) scale(${sx} ${sx}) translate(-16 -16)`,
  );
  g.setAttribute("pointer-events", "none");

  const wrap = document.createElementNS("http://www.w3.org/2000/svg", "g");
  wrap.innerHTML = SNAP_MARKERS_LOCAL[kind];
  while (wrap.firstChild) g.appendChild(wrap.firstChild);
  __planCursorSvg.appendChild(g);

  const label = planSnap.label ?? SNAP_LABELS_LOCAL[kind];
  const color = SNAP_COLORS_LOCAL[kind] ?? "#FBBF24";
  if (label) {
    const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
    t.setAttribute("x", String(planSnap.x + size * 0.62));
    t.setAttribute("y", String(svgY - size * 0.55));
    t.setAttribute("font-size", String(size * 0.34));
    t.setAttribute("font-family", "system-ui, sans-serif");
    t.setAttribute("font-weight", "700");
    t.setAttribute("fill", color);
    t.setAttribute("paint-order", "stroke");
    t.setAttribute("stroke", "#0B0D12");
    t.setAttribute("stroke-width", String(size * 0.07));
    t.setAttribute("stroke-linejoin", "round");
    t.textContent = label;
    __planCursorSvg.appendChild(t);
  }
}
function updateSnapOverlayLegacy(): void {
  if (!currentPlan) return;
  ensurePlanCursorOverlay();
  if (!__planCursorSvg) return;
  const zoomedW = (currentPlan.bounds.maxX - currentPlan.bounds.minX + 6) / effectiveZoom();

  __planCursorSvg.setAttribute("viewBox", computeOverlayViewBox());
  while (__planCursorSvg.firstChild) __planCursorSvg.removeChild(__planCursorSvg.firstChild);

  // Snap marker
  // Snap marker now rendered by updateSnapOverlay()

  // Rubber-band + committed vertices for the region polygon draft (cheap overlay path)
  if (planMode === "region" && regionDraft && regionDraft.pts.length > 0) {
    const committed = regionDraft.pts;
    const stroke = regionDraft.type === "masking" ? "#e2e8f0" : regionDraft.type === "revision-cloud" ? "#ef4444" : "#f59e0b";
    const lw = Math.max(zoomedW * 0.0009, 0.004);
    if (committed.length >= 2) {
      let d = "";
      for (const p of committed) d += `${d ? "L" : "M"}${p.x} ${-p.z}`;
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", String(lw));
      __planCursorSvg.appendChild(path);
    }
    const tip = planCursor ?? committed[committed.length - 1];
    if (planCursor) {
      const last = committed[committed.length - 1];
      const seg = document.createElementNS("http://www.w3.org/2000/svg", "line");
      seg.setAttribute("x1", String(last.x)); seg.setAttribute("y1", String(-last.z));
      seg.setAttribute("x2", String(tip.x)); seg.setAttribute("y2", String(-tip.z));
      seg.setAttribute("stroke", stroke);
      seg.setAttribute("stroke-width", String(lw));
      seg.setAttribute("stroke-dasharray", `${zoomedW * 0.003} ${zoomedW * 0.002}`);
      seg.setAttribute("opacity", "0.85");
      __planCursorSvg.appendChild(seg);
    }
    for (const p of committed) {
      const dot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      dot.setAttribute("cx", String(p.x)); dot.setAttribute("cy", String(-p.z));
      dot.setAttribute("r", String(Math.max(zoomedW * 0.0016, 0.008)));
      dot.setAttribute("fill", stroke);
      __planCursorSvg.appendChild(dot);
    }
  }

  // Rubber-band for dim preview
  if (planMode === "dim" && planCursor && planDrawStart &&
      (planDimStyle === "aligned" || planDimStyle === "linear" || planDimStyle === "arc")) {
    let dx = planCursor.x - planDrawStart.x;
    let dz = planCursor.z - planDrawStart.z;
    if (planDimStyle === "linear") {
      if (Math.abs(dx) >= Math.abs(dz)) dz = 0;
      else dx = 0;
    }
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;
      const off = (0.0012) * zoomedW;
      const a = screen(planDrawStart.x + nx * off, planDrawStart.z + nz * off);
      const b2 = screen(planDrawStart.x + dx + nx * off, planDrawStart.z + dz + nz * off);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
      line.setAttribute("x2", String(b2.x)); line.setAttribute("y2", String(b2.y));
      line.setAttribute("stroke", "#1d4ed8");
      line.setAttribute("stroke-width", String(zoomedW * 0.0008));
      line.setAttribute("stroke-dasharray", String(zoomedW * 0.003) + " " + String(zoomedW * 0.002));
      line.setAttribute("opacity", "0.85");
      __planCursorSvg.appendChild(line);
      const mx = (a.x + b2.x) / 2;
      const my = (a.y + b2.y) / 2 - zoomedW * 0.008;
      const t = document.createElementNS("http://www.w3.org/2000/svg", "text");
      t.setAttribute("x", String(mx)); t.setAttribute("y", String(my));
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("fill", "#1d4ed8");
      t.setAttribute("font-family", "system-ui,sans-serif");
      t.setAttribute("font-weight", "700");
      t.setAttribute("font-size", String(zoomedW * 0.0075));
      t.textContent = (len * 1000).toFixed(0);
      __planCursorSvg.appendChild(t);
    }
  }

  // Preview of a wall/duct being drawn
  if (planDrawStart && planCursor && planMode !== "dim") {
    const a = screen(planDrawStart.x, planDrawStart.z);
    const b = screen(planCursor.x, planCursor.z);
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    line.setAttribute("x1", String(a.x)); line.setAttribute("y1", String(a.y));
    line.setAttribute("x2", String(b.x)); line.setAttribute("y2", String(b.y));
    line.setAttribute("stroke", "#f59e0b");
    line.setAttribute("stroke-width", String(zoomedW * 0.001));
    line.setAttribute("stroke-dasharray", String(zoomedW * 0.003) + " " + String(zoomedW * 0.002));
    __planCursorSvg.appendChild(line);
  }
}

function updateSnapOverlay(): void {
  try {
    updateSnapOverlayLegacy();
    renderPlanSnapMarker();
  } catch (err) {
    console.error("[plan-snap-overlay] error:", err);
  }
}

/**
 * Debug helper — run in the browser console:
 *   snapDebug()
 * to see what the snap engine sees at the current cursor position.
 */
try {
  obsSnapDebug = () => {
    const els: any[] = authoredCache;
    console.log("[snap-debug] authored elements:", els.length);
    console.log("[snap-debug] plan bounds:", currentPlan?.bounds);
    console.log("[snap-debug] overlay mounted:", !!(__planCursorOverlay && __planCursorOverlay.parentElement));
    console.log("[snap-debug] overlay svg mounted:", !!(__planCursorSvg && __planCursorSvg.parentElement));
    console.log("[snap-debug] current snap:", planSnap);
    console.log("[snap-debug] current cursor:", planCursor);
    console.log("[snap-debug] current mode:", planMode);
    if (els.length) {
      console.log("[snap-debug] first element:", JSON.stringify(els[0]).slice(0, 300));
    }
    return {
      elements: els.length,
      bounds: currentPlan?.bounds,
      overlayMounted: !!(__planCursorOverlay && __planCursorOverlay.parentElement),
      snap: planSnap,
      cursor: planCursor,
      mode: planMode,
    };
  };
} catch { /* ignore */ }


function clearPlanCursorOverlay(): void {
  if (!__planCursorSvg) return;
  while (__planCursorSvg.firstChild) __planCursorSvg.removeChild(__planCursorSvg.firstChild);
}
function finishPlanChain() {
  planTypedLength = "";
  planChain = [];
  planDrawStart = null;
  planCursor = null;
  planSnap = null;
  void import("./authoring").then((m) => m.clearLastPlanLinear?.()).catch(() => {});
  // BIM behavior: path finished but tool stays active for next chain until Esc
  if (planMode === "linear") {
    footerStatus(`${planLinearType} ${domT("path finished · click start of next path · Esc = Modify")}`);
    toolHint.textContent = `${domT("Place")} ${planLinearType} · ${domT("continuous path · Enter finish · Esc cancel")}`;
  } else {
    footerStatus(`${planLinearType} ${domT("path finished")}`);
  }
  if (currentPlan) renderPlan(currentPlan);
}

const DEFAULT_SIZES: Record<string, { w: number; h: number }> = {
  wall: { w: 0.2, h: 3 },
  beam: { w: 0.3, h: 0.4 },
  strip: { w: 0.4, h: 0.5 },
  duct: { w: 0.305, h: 0.305 },
  pipe: { w: 0.05, h: 0.05 },
  "cable-tray": { w: 0.3, h: 0.1 },
  conduit: { w: 0.025, h: 0.025 },
  mline: { w: 0.05, h: 0.05 },
  insulation: { w: 0.05, h: 0.05 },
  // Point tools: the type-defaults panel shows these as Width / Height, so they
  // must be the sizes a placement actually uses (they used to fall back to a
  // generic 0.3 x 0.3 while a hosted door/window/opening was placed at its own
  // defaults, so the panel disagreed with the result).
  door: { w: 0.9, h: 2.1 },
  window: { w: 1.2, h: 1.4 },
  opening: { w: 0.9, h: 2.1 },
  column: { w: 0.3, h: 3 },
  footing: { w: 1.2, h: 0.4 },
  equipment: { w: 0.8, h: 1.2 },
};

function applyDefaultSizeForTool(tool: string) {
  const s = DEFAULT_SIZES[tool] ?? { w: 0.3, h: 0.3 };
  planWidth = s.w;
  planHeight = s.h;
  syncPlanLenInputs();
}


/** Point element from plan ? 3D. */
async function createAuthoredPoint(x: number, z: number) {
  try {
    const auth = await import("./authoring");
    const levels = listAvailableLevels();
    const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
    auth.setLevel(selected.elevation);
    const elev = selected.elevation + planElevOffset;
    // Doors/windows are hosted: they must land ON a wall. With no wall under
    // the click nothing is placed and the tool stays active so the user can
    // click on a wall (matches the on-canvas hint "click on a wall to insert").
    // Openings are hosted too, but they carry no frame or panel: a plain hole
    // in the wall (IFCOPENINGELEMENT). Same routing as door/window.
    if (planPointType === "door" || planPointType === "window" || planPointType === "opening") {
      const kind = planPointType;
      const label = kind === "door" ? "Door" : kind === "window" ? "Window" : "Opening";
      const r = await (auth as any).addHostedOpening(kind, x, z, elev, { width: planWidth, height: planHeight });
      if (!r?.ok) {
        footerStatus(`${label}: ${domT("click on a wall to insert")}`);
        return;
      }
      auth.setAuthoringTool("select");
      await regenerate();
      footerStatus(`${kind} ${domT("placed — hosted in wall, synced to 3D")}`);
      return;
    }
    const fitKinds = ["elbow", "tee", "cross", "transition", "cap", "union", "wye", "fitting"];
    if (planPointPreset && fitKinds.includes(planPointPreset)) {
      const kind = planPointPreset === "fitting" ? "elbow" : planPointPreset;
      const parent = planLinearType === "pipe" || planLinearType === "conduit" || planLinearType === "cable-tray"
        ? planLinearType : "duct";
      await (auth as any).addFittingElement?.(
        parent,
        kind,
        x, z, elev,
        { thickness: planWidth, height: planHeight },
      );
    } else {
      await auth.addPointElement(planPointType, x, z, elev, planPointPreset ?? undefined);
    }
    auth.setAuthoringTool("select");
    await regenerate();
    footerStatus(`${planPointPreset || planPointType} ${domT("placed · synced to 3D")}`);
  } catch (err) {
    console.error("[plan] create point failed", err);
    footerStatus("Could not place point element");
  }
}


/* -- 2D plan box selection + move helpers (BIM window/crossing) -- */
function ensurePlanBoxOverlay(): SVGRectElement {
  if (planBoxOverlay && planBoxOverlay.parentNode) return planBoxOverlay;
  planBoxOverlay = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  planBoxOverlay.setAttribute("fill-opacity", "0.12");
  planBoxOverlay.setAttribute("stroke-width", "1");
  planBoxOverlay.setAttribute("pointer-events", "none");
  planBoxOverlay.style.display = "none";
  // Append to svg after render — store and re-attach in drawPlanBox
  return planBoxOverlay;
}

function drawPlanBox() {
  if (!planBoxStart || !planBoxCur || !currentPlan) return;
  const el = ensurePlanBoxOverlay();
  if (!el.parentNode) svg.appendChild(el);
  const a = clientToWorld(planBoxStart.x, planBoxStart.y);
  const b = clientToWorld(planBoxCur.x, planBoxCur.y);
  if (!a || !b) return;
  // SVG y is -world z
  const x = Math.min(a.x, b.x);
  const y = Math.min(-a.z, -b.z);
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.z - a.z);
  el.setAttribute("x", String(x));
  el.setAttribute("y", String(y));
  el.setAttribute("width", String(Math.max(w, 0.001)));
  el.setAttribute("height", String(Math.max(h, 0.001)));
  // Window (L?R): solid blue; Crossing (R?L): dashed green
  const crossing = planBoxCur.x < planBoxStart.x;
  if (crossing) {
    el.setAttribute("fill", "#22c55e");
    el.setAttribute("stroke", "#16a34a");
    el.setAttribute("stroke-dasharray", "0.15 0.1");
  } else {
    el.setAttribute("fill", "#38bdf8");
    el.setAttribute("stroke", "#0284c7");
    el.removeAttribute("stroke-dasharray");
  }
  el.style.display = "";
}

function clearPlanBox() {
  planBoxDragging = false;
  planBoxStart = null;
  planBoxCur = null;
  if (planBoxOverlay) planBoxOverlay.style.display = "none";
}

function elementInPlanBox(el: any, minX: number, maxX: number, minZ: number, maxZ: number, crossing: boolean): boolean {
  const p = el.params;
  const pts: { x: number; z: number }[] = [];
  if (p?.start && p?.end) {
    pts.push({ x: p.start[0], z: p.start[1] }, { x: p.end[0], z: p.end[1] });
    pts.push({ x: (p.start[0] + p.end[0]) / 2, z: (p.start[1] + p.end[1]) / 2 });
  } else if (p?.point) {
    pts.push({ x: p.point[0], z: p.point[1] });
  } else return false;
  if (crossing) {
    // Any point inside OR segment intersects box
    for (const q of pts) {
      if (q.x >= minX && q.x <= maxX && q.z >= minZ && q.z <= maxZ) return true;
    }
    if (p?.start && p?.end) {
      // coarse: midpoint already checked; also check if bbox overlaps
      const ex0 = Math.min(p.start[0], p.end[0]), ex1 = Math.max(p.start[0], p.end[0]);
      const ez0 = Math.min(p.start[1], p.end[1]), ez1 = Math.max(p.start[1], p.end[1]);
      if (!(ex1 < minX || ex0 > maxX || ez1 < minZ || ez0 > maxZ)) return true;
    }
    return false;
  }
  // Window: all key points inside
  return pts.every((q) => q.x >= minX && q.x <= maxX && q.z >= minZ && q.z <= maxZ);
}

async function commitPlanBoxSelect(mods: { ctrl?: boolean; meta?: boolean; shift?: boolean; alt?: boolean }) {
  if (!planBoxStart || !planBoxCur) return;
  const a = clientToWorld(planBoxStart.x, planBoxStart.y);
  const b = clientToWorld(planBoxCur.x, planBoxCur.y);
  if (!a || !b) { clearPlanBox(); return; }
  const dx = Math.abs(planBoxCur.x - planBoxStart.x);
  const dy = Math.abs(planBoxCur.y - planBoxStart.y);
  // Tiny drag ? single click select at start
  if (dx < 6 && dy < 6) {
    const hit = a;
    try {
      // The placement set, not the authored store: on a linked-IFC plan there
      // are no authored elements, and reading only that made every click in
      // the plan miss. Synthetic plan walls carry the model element they were
      // cut from, so a pick lands on the real object.
      const els = getPlanSnapElements();
      // Prefer thickness-aware nearest pick (ducts/walls easier to click)
      const near = nearestAuthoredAt(hit);
      // G3: a Tab-cycled candidate owns the click, not the topmost hit.
      const cycledEl = planTabCycleCurrentElement();
      let best = cycledEl ?? near.element;
      if (!best) {
        // Fallback wider search for thin lines
        let bestD = 1.2;
        for (const el of els) {
          if (!selection.matchesAuthoredCategoryFilter(el?.type ?? "", el?.properties)) continue;
          const p = el.params;
          if (p?.start && p?.end) {
            const ax = p.start[0], az = p.start[1], bx = p.end[0], bz = p.end[1];
            const ddx = bx - ax, ddz = bz - az;
            const L2 = ddx * ddx + ddz * ddz || 1;
            let t = ((hit.x - ax) * ddx + (hit.z - az) * ddz) / L2;
            t = Math.max(0, Math.min(1, t));
            const px = ax + t * ddx, pz = az + t * ddz;
            const half = Math.max(0.05, (p.thickness ?? 0.2) * 0.5);
            const d = Math.hypot(hit.x - px, hit.z - pz) - half;
            if (d < bestD) { bestD = d; best = el; }
          } else if (p?.point) {
            const half = Math.max(0.1, (p.thickness ?? 0.3) * 0.5);
            const d = Math.hypot(hit.x - p.point[0], hit.z - p.point[1]) - half;
            if (d < bestD) { bestD = d; best = el; }
          }
        }
        if (bestD > 0.9) best = null;
      }
      if (best) {
        // A plan piece selected by its own id still selects the model element
        // behind it; `sourceId` is that element's id.
        const pickEl = (best as any).sourceId ? { ...best, id: (best as any).sourceId } : best;
        // Revit click semantics: Ctrl/Cmd adds, Shift removes, plain replaces.
        setPlanSelectedElement(pickEl, resolveClickMode(mods));
        footerStatus(planSelectedIds.size > 1 ? `${planSelectedIds.size} selected` : `Selected ${pickEl.type}${pickEl.name ? " · " + pickEl.name : ""}`);
      } else if (resolveClickMode(mods) === "replace") {
        setPlanSelectedElement(null);
        footerStatus("Nothing selected · click a wall, duct, or object");
      }
    } catch (err) {
      console.warn("[plan] click select", err);
    }
    // G3: the click consumed the Tab cycle — a later click re-picks the top hit.
    resetPlanTabCycle();
    clearPlanBox();
    if (currentPlan) renderPlan(currentPlan);
    return;
  }
  const minX = Math.min(a.x, b.x), maxX = Math.max(a.x, b.x);
  const minZ = Math.min(a.z, b.z), maxZ = Math.max(a.z, b.z);
  const crossing = planBoxCur.x < planBoxStart.x;
  try {
    const els = getPlanSnapElements();
    const hits = els.filter((el: any) =>
      selection.matchesAuthoredCategoryFilter(el?.type ?? "", el?.properties) &&
      elementInPlanBox(el, minX, maxX, minZ, maxZ, crossing),
    );
    // One model element can be several plan pieces: select it once.
    const ids = [...new Set(hits.map((el: any) => String((el as any).sourceId ?? el.id)))];
    // Revit box modifiers: Ctrl/Cmd adds, Shift removes, plain replaces.
    // setPlanSelectedIds syncs the authored selection via the bridge.
    const mode = resolveClickMode(mods);
    setPlanSelectedIds([...applyClickToMany(planSelectedIds, ids, mode)]);
    footerStatus(
      `${crossing ? "Crossing" : "Window"}: ${ids.length} element(s)` +
      (planSelectedIds.size > ids.length ? ` · total ${planSelectedIds.size}` : ""),
    );
    renderPlanProperties();
  } catch (err) {
    console.warn("[plan] box select", err);
  }
  // G3: a box drag is not a Tab-cycle click — the cycle does not survive it.
  resetPlanTabCycle();
  clearPlanBox();
  if (currentPlan) renderPlan(currentPlan);
}

async function moveSelectedInPlan(dx: number, dz: number) {
  if (!planSelectedIds.size || (Math.abs(dx) < 1e-9 && Math.abs(dz) < 1e-9)) return;
  try {
    const { getElements, rebuildAuthored, markAuthoringDirty, expandConnectedIds, mepFollowPatches } = await import("./authoring");
    const { history } = await import("./history");
    const moveIds = new Set(expandConnectedIds(planSelectedIds));
    const followPatches = mepFollowPatches(moveIds, dx, dz);
    const patchById = new Map(followPatches.map((u) => [u.id, u.patch]));
    const els = getElements().filter((el: any) => moveIds.has(el.id) || patchById.has(el.id));
    const before = els.map((el: any) => ({ id: el.id, params: JSON.parse(JSON.stringify(el.params)) }));
    for (const el of els) {
      if (el.properties?.pinned) continue;
      if (!moveIds.has(el.id)) { Object.assign(el.params, patchById.get(el.id)); continue; } // follower: fitting / stretched run
      if (el.params.start) { el.params.start[0] += dx; el.params.start[1] += dz; }
      if (el.params.end) { el.params.end[0] += dx; el.params.end[1] += dz; }
      if (el.params.point) { el.params.point[0] += dx; el.params.point[1] += dz; }
      if (el.params.polygon) el.params.polygon = el.params.polygon.map(([x, z]: [number, number]) => [x + dx, z + dz]);
    }
    rebuildAuthored();
    markAuthoringDirty?.();
    const after = els.map((el: any) => ({ id: el.id, params: JSON.parse(JSON.stringify(el.params)) }));
    history.push({
      label: `Move ${els.length} element(s) in plan`,
      apply: () => {
        const all = getElements();
        for (const a of after) {
          const el = all.find((x: any) => x.id === a.id);
          if (el) el.params = JSON.parse(JSON.stringify(a.params));
        }
        rebuildAuthored(); markAuthoringDirty?.();
      },
      revert: () => {
        const all = getElements();
        for (const b of before) {
          const el = all.find((x: any) => x.id === b.id);
          if (el) el.params = JSON.parse(JSON.stringify(b.params));
        }
        rebuildAuthored(); markAuthoringDirty?.();
      },
    });
  } catch (err) {
    console.warn("[plan] move", err);
  }
}


// Right-click while placing (BIM authoring convention): Finish chain / Cancel / Repeat. Never the browser menu.
// Right-click in select mode with a selection: selection commands (G4/G15).
canvasWrap.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  e.stopPropagation();
  const placing = planMode === "linear" || planMode === "point" || planMode === "dim" || planMode === "tag" || planMode === "text";
  document.getElementById("obs-plan-ctx")?.remove();
  if (!placing && !planSelectedIds.size) return;
  const m = document.createElement("div");
  m.id = "obs-plan-ctx";
  m.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;z-index:100001;background:#fff;border:1px solid #cbd5e1;border-radius:4px;box-shadow:0 6px 18px rgba(0,0,0,.25);font:12px system-ui;min-width:190px;padding:3px 0;color:#111827`;
  const key = (k: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const item = (label: string, fn: () => void, enabled = true) => {
    const d = document.createElement("div");
    d.textContent = label;
    d.style.cssText = `padding:6px 14px;cursor:${enabled ? "pointer" : "default"};opacity:${enabled ? 1 : 0.4}`;
    if (enabled) {
      d.onmouseenter = () => { d.style.background = "#e0f2fe"; };
      d.onmouseleave = () => { d.style.background = ""; };
      d.onclick = () => { m.remove(); fn(); };
    }
    m.appendChild(d);
  };
  if (!placing) {
    item("Select All Instances", () => { void selectPlanAllInstances(); });
    item("Select Previous  (Ctrl+Left)", () => { selectPlanPrevious(); }, planPreviousSelection.hasPrevious());
    item("Filter Selection…", () => { void openPlanFilterDialog(); });
    item("Clear Selection  (Esc)", () => { setPlanSelectedIds([]); });
    document.body.appendChild(m);
    const close = (ev: Event) => { if (!m.contains(ev.target as Node)) { m.remove(); window.removeEventListener("pointerdown", close, true); } };
    window.addEventListener("pointerdown", close, true);
    return;
  }
  item("Finish chain  (Enter)", () => finishPlanChain(), planMode === "linear" && planChain.length > 0);
  item("Cancel  (Esc)", () => key("Escape"));
  item("Repeat last command  (Space)", () => key(" "));
  // G14 snap overrides: one-shot, next pick only. Only the types the plan
  // snapper can actually produce are listed (no perpendicular / tangent /
  // quadrant / vertex — it has no producer for those).
  const sep = document.createElement("div");
  sep.style.cssText = "border-top:1px solid #e2e8f0;margin:3px 0";
  m.appendChild(sep);
  const head = document.createElement("div");
  head.textContent = "Snap Overrides  (next pick only)";
  head.style.cssText = "padding:6px 14px 2px;color:#64748b;font-weight:600";
  m.appendChild(head);
  for (const entry of PLAN_SNAP_OVERRIDE_ENTRIES) {
    const armed = planSnapOverride.active === entry.kind;
    item(`${armed ? "✓ " : ""}${entry.label}  (${entry.keys.toUpperCase()})`, () => {
      planSnapOverride.arm(entry.kind);
      footerStatus(`Snap override: ${entry.label} — next pick only · Esc cancels`);
      updateSnapOverlay();
    });
  }
  if (planSnapOverride.active) {
    item("Clear override", () => {
      planSnapOverride.clear();
      footerStatus("Snap override cleared");
      updateSnapOverlay();
    });
  }
  item("Snap settings…", () => {
    void import("./snapping").then((s) => s.toggleSnapSettings()).catch(() => {});
  });
  document.body.appendChild(m);
  const close = (ev: Event) => { if (!m.contains(ev.target as Node)) { m.remove(); window.removeEventListener("pointerdown", close, true); } };
  window.addEventListener("pointerdown", close, true);
});

canvasWrap.addEventListener("mousedown", async (e) => {
  if (e.button !== 0) return;
  // G14: a click abandons any half-typed override key sequence.
  clearPlanOverrideKeyBuffer();

  // Add-leader pick (Batch 5 Wave 2): Properties armed it; this click
  // is the leader target for the selected note, nothing else.
  if (planNoteLeaderFor) {
    const w = clientToWorld(e.clientX, e.clientY);
    const note = planNoteLeaderFor;
    planNoteLeaderFor = null;
    if (w && planNotes.includes(note)) {
      const beforeAnno = annoSnapshot();
      note.leaderTarget = [w.x, w.z];
      recordAnno("Add note leader", beforeAnno);
      if (currentPlan) renderPlan(currentPlan);
      renderPlanProperties();
      footerStatus("Leader added - arrow ends at the picked point (Ctrl+Z undo)");
    } else {
      footerStatus("Leader not added - the note is gone");
    }
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  // Ribbon annotation tools (Annotate ▸ Section Line) drive the
  // modules/views/tools state machine. That machine used to receive clicks
  // only from the Views panel's own preview SVG, so the ribbon's advertised
  // "click two points in the plan view" flow silently dead-ended: every pick
  // on this canvas fell through to select mode. Forward the picks here while
  // such a tool is active, mirroring the Views panel's contract (world coords
  // + world tolerance, feedback string back to the footer).
  if (toolState.active !== "select") {
    let w = clientToWorld(e.clientX, e.clientY);
    if (w) {
      const vb = svg.viewBox.baseVal;
      const tol = vb.width && svg.clientWidth ? (vb.width / svg.clientWidth) * 8 : 0.3;
      // R5: modify picks snap like every other plan pick (endpoints,
      // centres, faces) — a Copy base point or a Trim boundary that lands
      // a pixel off the element is useless. Annotation tools keep their
      // raw picks (their own snap behaviour is unchanged).
      if (verbForTool(toolState.active)) {
        const sn = findPlanSnap(w.x, w.z);
        if (sn) w = { x: sn.x, z: sn.z };
      }
      const result = await toolState.click(w.x, w.z, annoSourceViewId(), planViewScale, tol, "plan", { sectionMarkerOwner: "caller" });
      if (result.newSectionViewId) {
        toolState.setTool("select");
        // One marker record only: this panel owns it (sectionMarkerOwner:
        // "caller" stopped tools.ts writing a second, canonical callout for
        // the same cut, which drew the marker twice on sheets). The sheet /
        // Views panel project this record through the annotation layer.
        if (result.sectionMarker) {
          const before = annoSnapshot();
          planCallouts.push({
            viewId: result.sectionMarker.viewId,
            start: result.sectionMarker.start,
            end: result.sectionMarker.end,
            label: result.sectionMarker.label,
            direction: result.sectionMarker.direction,
            // Link the marker to its section view: flip sync and
            // double-click navigation resolve through it.
            linkedViewId: result.newSectionViewId,
          });
          recordAnno(`Section ${result.sectionMarker.label}`, before);
        }
        footerStatus(`Section ${result.sectionMarker?.label ?? ""} created · marker placed in this plan · open the view from the Views panel`);
        // The marker is new geometry for this plan: repaint so it appears now
        // instead of on the next unrelated re-render.
        try { if (currentPlan) renderPlan(currentPlan); } catch { /* repaint is best-effort */ }
        try { window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message: "Section created — its marker is drawn in the Views-panel plan; open the view from the Views panel", kind: "success" } })); } catch { /* */ }
      } else if (result.newElevationViewId) {
        toolState.setTool("select");
        // The marker is derived from the new ViewDef; repaint so it
        // appears on this plan now, and say how to open the view.
        try { if (currentPlan) renderPlan(currentPlan); } catch { /* repaint is best-effort */ }
        footerStatus(result.feedback ?? "Elevation created · double-click its marker to open it");
        try { window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message: result.feedback ?? "Elevation created", kind: "success" } })); } catch { /* */ }
      } else if (result.newDetailViewId) {
        toolState.setTool("select");
        // Canonical callout already written by the tool; repaint so it
        // appears now, and say where the detail view lives.
        try { if (currentPlan) renderPlan(currentPlan); } catch { /* repaint is best-effort */ }
        footerStatus(result.feedback ?? "Detail view created · open it from the Views panel");
        try { window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message: result.feedback ?? "Detail view created", kind: "success" } })); } catch { /* */ }
      } else if (result.modelChanged) {
        // R5: a modify commit changed the model — re-render the plan from
        // it (the history mutation also notifies the live sync, this is
        // the synchronous refresh so the result is visible at once).
        try { await regenerate(); } catch { /* */ }
        toolHint.textContent = "Modify | Select · click · drag box · Ctrl add · Delete remove";
        footerStatus(result.feedback ?? "Changed.");
      } else if (result.feedback) {
        footerStatus(`${result.feedback} · ${toolState.getHint()}`);
      }
    }
    e.preventDefault();
    e.stopPropagation();
    return;
  }

  // Modeling / annotation tools only (select / navigate / move handled below)
  if (planMode === "linear" || planMode === "point" || planMode === "dim" || planMode === "tag" || planMode === "text" || planMode === "region" || planMode === "room" || planMode === "refplane") {
    let w = clientToWorld(e.clientX, e.clientY);
    if (!w) return;
    // G14: with an override armed, only that snap kind is considered
    // (dim mode applies the same filter inside findDimensionBoundary).
    let sn = planSnapOverride.active && planMode !== "dim" ? findPlanOverrideSnap(w) : findPlanSnap(w.x, w.z);
    if (planMode === "dim") {
      const dh = findDimensionBoundary(w);
      sn = dh ? { x: dh.point.x, z: dh.point.z, kind: "Boundary" } : null;
      if (dh) w = { x: dh.point.x, z: dh.point.z };
    } else if (sn) {
      w = { x: sn.x, z: sn.z };
    }
    planSnap = sn;
    // G14 one-shot: a snap pick consumes the override (unsnapped clicks
    // leave it armed — no snap happened, so the override is not spent).
    if (sn) planSnapOverride.consumeAfterSnap();
    e.preventDefault();
    e.stopPropagation();

    // -- Room: click inside an enclosed wall loop (no snapping wanted) --
    if (planMode === "room") {
      const px = w.x, pz = w.z;
      const selectedLevel = listAvailableLevels()[Number(levelSelect.value) || 0];
      const lvl = {
        id: selectedLevel?.id ?? null,
        elevation: Number(currentPlan?.level?.elevation ?? selectedLevel?.elevation) || 0,
      };
      void import("../modules/bim-gaps/room-tool").then((m) => {
        const room = m.placeRoomAt(px, pz, lvl);
        if (room) {
          footerStatus(`Room placed: ${(room as { number?: string }).number ?? ""} ${(room as { name?: string }).name ?? "Room"} · tag it with RT`);
          try { m.refreshRoomOverlay(); } catch { /* */ }
          if (currentPlan) renderPlan(currentPlan);
        } else {
          footerStatus("Room: no enclosed wall loop at that point — the walls must fully close (room-bounding).");
        }
      });
      return;
    }

    // -- Filled / masking region polygon (click = vertex, first point or Enter = close) --
    if (planMode === "region" && regionDraft) {
      if (regionDraft.pts.length >= 3) {
        const first = regionDraft.pts[0];
        if (Math.hypot(w.x - first.x, w.z - first.z) <= worldPerPixel() * 12) {
          finishRegionDraft();
          return;
        }
      }
      if (regionDraft.pts.length >= 1) {
        const last = regionDraft.pts[regionDraft.pts.length - 1];
        if (Math.hypot(w.x - last.x, w.z - last.z) < 0.001) return;
      }
      regionDraft.pts.push({ x: w.x, z: w.z });
      if (currentPlan) renderPlan(currentPlan);
      footerStatus(`${regionDraft.type === "revision-cloud" ? "Revision cloud" : "Region"}: ${regionDraft.pts.length} point(s) — close by clicking the first point or Enter, Esc cancels`);
      return;
    }

    // -- Reference plane: two clicks define the vertical plane through
    // the line (Batch 8 Wave 3, audit 75). The plane is vertical, its
    // extent is half the picked length, and it draws immediately as
    // datum; rename/offset/delete live in View Tools ▸ Reference Planes.
    if (planMode === "refplane") {
      if (!planDrawStart) {
        planDrawStart = w;
        footerStatus("Reference plane: click the second point (Esc cancels)");
        return;
      }
      const a = planDrawStart;
      planDrawStart = null;
      const dx = w.x - a.x, dz = w.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) {
        footerStatus("Reference plane: the two points coincide — nothing was created. Click two distinct points.");
        return;
      }
      const levels = listAvailableLevels();
      const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
      const count = refPlanesStore.listPlanes().filter((pl) => !pl.pinned).length;
      const plane = refPlanesStore.createPlane({
        name: `Reference Plane ${count + 1}`,
        origin: { x: (a.x + w.x) / 2, y: selected?.elevation ?? 0, z: (a.z + w.z) / 2 },
        normal: { x: -dz / len, y: 0, z: dx / len },
        extent: Math.max(0.5, len / 2),
      });
      footerStatus(`Reference plane "${plane.name}" created — rename or offset it in View Tools ▸ Reference Planes. Click two points for another, Esc to finish.`);
      void regenerate();
      return;
    }

    if (planMode === "linear") {
      // BIM continuous path: each click adds a segment
      if (planChain.length === 0) {
        planChain.push(w);
        planDrawStart = w;
        planTypedLength = "";
        footerStatus(`${domT("Click to enter")} ${planLinearType} ${domT("next point (Shift = ortho, type a length + Enter)")}`);
      } else {
        const prev = planChain[planChain.length - 1];
        if (e.shiftKey) w = constrainOrtho(prev, w);
        // Ignore a double click / zero-length segment.
        if (Math.hypot(w.x - prev.x, w.z - prev.z) < 0.001) return;
        planTypedLength = "";
        planChain.push(w);
        planDrawStart = w;
        void createAuthoredLinear(prev.x, prev.z, w.x, w.z);
      }
      return;
    }

    if (planMode === "dim") {
      if (planDimStyle === "auto") { handleAutoDimClick(w); return; }
      // -- Spot Elevation / Coordinate: single click (BIM Spot tools) --
      // Live-bound (Batch 5 Wave 2): a pick on an element binds to
      // that element (position + elevation follow it); a free pick
      // binds to the current level (+ cut offset), so a level change
      // moves the elevation. The label is recomputed at render —
      // survey N/E/EL when georeferenced, model labelled (model)
      // when not — and placement is an undo step like every other
      // dimension (it previously was not).
      if (planDimStyle === "elevation" || planDimStyle === "coordinate") {
        const picked = findNearestPointElement(w);
        const levels = listAvailableLevels();
        const selected = levels[Number(levelSelect.value) || 0] ?? levels[0];
        const pt = picked ?? {
          x: w.x, z: w.z,
          elev: (selected?.elevation ?? 0) + planElevOffset,
          elementId: undefined as string | undefined,
        };
        const binding = picked?.elementId
          ? { spotElementId: picked.elementId }
          : { spotLevelId: selected?.id, spotLevelOffset: planElevOffset };
        const beforeSnap = dimSnapshot();
        const record: PlanDimension = {
          viewId: annoSourceViewId(),
          typeId: activeDimensionStyleId,
          x1: pt.x, z1: pt.z, x2: pt.x, z2: pt.z,
          style: planDimStyle, offsetMm: getDimensionStyle().offsetMm,
          value: pt.elev,
          ...binding,
        };
        planDims.push(record);
        recordDims(planDimStyle === "elevation" ? "Place spot elevation" : "Place spot coordinate", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        const label = dimMeasuredText(record);
        footerStatus(`${planDimStyle === "elevation" ? "Spot Elevation" : "Spot Coordinate"}: ${label} · ${picked?.elementId ? "bound to element" : `bound to ${selected?.name ?? "level"}`} · click next · Esc = Select`);
        return;
      }

      // -- Angular: pick two linear segments (Angular Dimension Dimension) --
      if (planDimStyle === "angular") {
        const seg = findNearestSegment(w);
        if (!seg) {
          footerStatus("Angular: pick a wall / line edge (near a segment)");
          return;
        }
        if (!planDimSeg1) {
          planDimSeg1 = { x1: seg.x1, z1: seg.z1, x2: seg.x2, z2: seg.z2 };
          planDimSeg1ElementId = seg.elementId;
          planDrawStart = { x: (seg.x1 + seg.x2) / 2, z: (seg.z1 + seg.z2) / 2 };
          footerStatus("Angular: pick second line / edge");
        } else {
          const s2 = { x1: seg.x1, z1: seg.z1, x2: seg.x2, z2: seg.z2 };
          const { deg, vx, vz } = segmentAngleDeg(planDimSeg1, s2);
          planDims.push({
            viewId: annoSourceViewId(),
            typeId: activeDimensionStyleId,
            x1: planDimSeg1.x1, z1: planDimSeg1.z1,
            x2: s2.x1, z2: s2.z1,
            style: "angular", offsetMm: getDimensionStyle().offsetMm,
            value: deg, vx, vz,
            label: `${deg.toFixed(1)}°`,
            segRef1: planDimSeg1ElementId ? { elementId: planDimSeg1ElementId } : undefined,
            segRef2: seg.elementId ? { elementId: seg.elementId } : undefined,
            seg1: [planDimSeg1.x1, planDimSeg1.z1, planDimSeg1.x2, planDimSeg1.z2],
            seg2: [s2.x1, s2.z1, s2.x2, s2.z2],
          });
          planDimSeg1 = null;
          planDimSeg1ElementId = undefined;
          planDrawStart = null;
          planDimStartRef = null;
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(`Angular ${deg.toFixed(1)}° · click next first edge · Esc = Select`);
        }
        return;
      }

      // -- Slope (G7): one click on a sloped run places a slope dimension.
      // Distinct from Spot Elevation, which labels any point: a slope
      // dimension only exists where the element itself is sloped, and it
      // shows the run's slope (% + 1:N) along the run.
      if (planDimStyle === "slope") {
        const hit = nearestAuthoredAt(w);
        const slope = hit.element ? slopeOfElement(hit.element) : null;
        if (!slope) {
          footerStatus("Slope: click a sloped run (duct / pipe / tray / conduit with a slope, or a sloped floor) — this element is flat");
          return;
        }
        const label = slopeLabel(slope.percent);
        { const beforeSnap = dimSnapshot(); planDims.push({
          viewId: annoSourceViewId(),
          typeId: activeDimensionStyleId,
          x1: slope.x1, z1: slope.z1, x2: slope.x2, z2: slope.z2,
          style: "slope", offsetMm: getDimensionStyle().offsetMm,
          value: slope.percent, label,
          // Live-bound (Batch 5 Wave 2): the label recomputes from
          // this element; flattening the run reads 0.00%.
          slopeElementId: hit.element ? String(hit.element.id) : undefined,
        }); recordDims("Place slope dimension", beforeSnap); }
        if (currentPlan) renderPlan(currentPlan);
        footerStatus(`Slope ${label} · click next sloped run · Esc = Select`);
        return;
      }

      // -- Radial / Diameter: center then edge (or edge of round element) --
      if (planDimStyle === "radial" || planDimStyle === "diameter") {
        if (!planDrawStart) {
          const picked = findNearestPointElement(w);
          const center = { x: picked?.x ?? w.x, z: picked?.z ?? w.z, elementId: picked?.elementId };
          planDrawStart = { x: center.x, z: center.z };
          // Keep the element the centre was picked on, so the radius follows it
          // instead of freezing where it was measured.
          const centreRef = center.elementId
            ? { kind: "point-edge" as const, elementId: center.elementId, dx: 0, dz: 0 } as PlanDimensionRef
            : null;
          planDimStartRef = centreRef && resolvePlanDimensionRef(centreRef) ? centreRef : null;
          footerStatus(`${planDimStyle === "radial" ? "Radial" : "Diameter"}: pick edge / radius point`);
        } else {
          const r = Math.hypot(w.x - planDrawStart.x, w.z - planDrawStart.z);
          if (r < 0.001) {
            footerStatus("Radius is zero · pick a different point");
            return;
          }
          const isRad = planDimStyle === "radial";
          const val = isRad ? r : r * 2;
          const label = isRad
            ? `R ${formatPlanDimension(r, getDimensionStyle())}`
            : `Ø ${formatPlanDimension(val, getDimensionStyle())}`;
          // The edge pick keeps its own reference when it landed on an element
          // boundary, so a resized round element moves the edge too.
          const edgeHit = findDimensionBoundary(w);
          const rawEdge = edgeHit ? (edgeHit as any).ref as PlanDimensionRef | undefined : undefined;
          // A boundary that landed on a plan segment comes back as a static
          // point that happens to name the element. Keep the element instead:
          // rebuild it as a side reference so the radius follows a wall that
          // moves or a round element that is resized, rather than freezing at
          // the coordinates the click happened to hit.
          let edgeRef: PlanDimensionRef | null = null;
          if (rawEdge) {
            if (rawEdge.kind === "static-boundary" && rawEdge.elementId) {
              const el = planDimResolveElements().find((e: any) => String(e?.id) === String(rawEdge.elementId));
              const c = el ? linearBoundaryCandidate(el, w) : null;
              edgeRef = c ? c.ref as PlanDimensionRef : null;
            } else {
              edgeRef = rawEdge;
            }
            if (edgeRef && !resolvePlanDimensionRef(edgeRef)) edgeRef = null;
          }
          planDims.push({
            viewId: annoSourceViewId(),
            typeId: activeDimensionStyleId,
            x1: planDrawStart.x, z1: planDrawStart.z,
            x2: w.x, z2: w.z,
            style: planDimStyle, offsetMm: getDimensionStyle().offsetMm,
            ref1: planDimStartRef ?? undefined,
            ref2: edgeRef ?? undefined,
            value: val, label,
          });
          planDrawStart = null;
          planDimStartRef = null;
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(`${label} · click next center · Esc = Select`);
        }
        return;
      }

      // -- Arc length: three picks (start, point on arc, end). The
      // circle through them gives the centre, so the label is the
      // true arc length (radius x swept angle), never the chord.
      if (planDimStyle === "arc") {
        const hit = findDimensionBoundary(w) ?? (findNearestSegment(w) ? {
          point: w,
          ref: { kind: "static-boundary" as const, x: w.x, z: w.z },
          distance: 0,
        } : null);
        if (!hit) {
          footerStatus("Arc: pick a point on a curved / linear edge");
          return;
        }
        const pt = "point" in hit ? hit.point : w;
        const ref = "ref" in hit ? hit.ref : { kind: "static-boundary" as const, x: pt.x, z: pt.z };
        planDimArcPts.push({ x: pt.x, z: pt.z, ref: ref as PlanDimensionRef });
        if (planDimArcPts.length === 1) {
          planDrawStart = pt;
          footerStatus("Arc length: pick a point ON the arc (between start and end)");
          return;
        }
        if (planDimArcPts.length === 2) {
          footerStatus("Arc length: pick the end point of the arc");
          return;
        }
        const [a, onArc, b] = planDimArcPts;
        planDimArcPts = [];
        planDrawStart = null;
        planDimStartRef = null;
        const circle = circleThroughPoints(a, onArc, b);
        if (!circle) {
          footerStatus("Arc length: those three points are in a line - no arc through them, pick again");
          if (currentPlan) renderPlan(currentPlan);
          return;
        }
        const centre = { x: circle.cx, z: circle.cz };
        const major = arcIsMajor(centre, a, onArc, b);
        const len = arcLengthMetres(centre, a, b, major) ?? 0;
        if (!(len > 0.001)) {
          footerStatus("Arc length is zero - pick different points");
          return;
        }
        { const beforeSnap = dimSnapshot(); planDims.push({
          viewId: annoSourceViewId(),
          typeId: activeDimensionStyleId,
          x1: a.x, z1: a.z, x2: b.x, z2: b.z,
          style: "arc", offsetMm: getDimensionStyle().offsetMm,
          ref1: a.ref, ref2: b.ref,
          vx: centre.x, vz: centre.z, arcMajor: major,
          value: len, label: `ARC ${formatPlanDimension(len, getDimensionStyle())}`,
        }); recordDims("Place arc dimension", beforeSnap); }
        if (currentPlan) renderPlan(currentPlan);
        footerStatus(`Arc ${formatPlanDimension(len, getDimensionStyle())} - click next start point, Esc = Select`);
        return;
      }

      // -- Ordinate: pick the origin once, then each target places
      // one ordinate dimension labelled X/Z from the origin. The axis
      // follows the dominant direction origin->target and can be
      // changed in the dimension's properties.
      if (planDimStyle === "ordinate") {
        const hit = findDimensionBoundary(w);
        const pt = hit ? hit.point : w;
        const ref = hit ? hit.ref as PlanDimensionRef : undefined;
        if (!planDimOrdinateOrigin) {
          planDimOrdinateOrigin = { x: pt.x, z: pt.z, ref };
          planDrawStart = pt;
          footerStatus("Ordinate: origin set - pick each target boundary (Esc = Select)");
          return;
        }
        const origin = planDimOrdinateOrigin;
        const axis: "x" | "z" = Math.abs(pt.x - origin.x) >= Math.abs(pt.z - origin.z) ? "x" : "z";
        const beforeSnap = dimSnapshot();
        planDims.push({
          viewId: annoSourceViewId(),
          typeId: activeDimensionStyleId,
          x1: origin.x, z1: origin.z, x2: pt.x, z2: pt.z,
          style: "ordinate", ordinateAxis: axis,
          offsetMm: getDimensionStyle().offsetMm,
          ref1: origin.ref, ref2: ref,
        });
        recordDims("Place ordinate dimension", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        footerStatus(`Ordinate ${ordinateLabel(origin, pt, axis, getDimensionType(activeDimensionStyleId), projectDimUnit())} - pick next target, Esc = Select`);
        return;
      }

      // Chain dimension: pick every boundary first; the dimensions appear only when an empty-space
      // click places the chain line (Enter = default offset, Esc = cancel).
      if (planDimChain && (planDimStyle === "aligned" || planDimStyle === "linear")) {
        const chainHit = findDimensionBoundary(w);
        if (chainHit) {
          const last = planDimChainPts[planDimChainPts.length - 1];
          if (last && Math.hypot(last.x - chainHit.point.x, last.z - chainHit.point.z) < 0.001) {
            footerStatus("Chain: that boundary is already picked - pick the next one");
            return;
          }
          planDimChainPts.push({ x: chainHit.point.x, z: chainHit.point.z, ref: chainHit.ref as PlanDimensionRef });
          planDrawStart = null; planDimStartRef = null;
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(`Chain: ${planDimChainPts.length} boundar${planDimChainPts.length === 1 ? "y" : "ies"} picked - ${planDimChainPts.length < 2 ? "pick the next boundary" : "pick more, or click empty space to place the chain (Enter = default, Esc = cancel)"}`);
        } else {
          finishDimChain({ x: w.x, z: w.z });
        }
        return;
      }

      // Aligned / Linear: three-point flow (start, end, offset position)
      if (planDimPendingRefs && (planDimStyle === "aligned" || planDimStyle === "linear")) {
        const pr = planDimPendingRefs;
        const ddx = pr.x2 - pr.x1;
        const ddz = pr.z2 - pr.z1;
        const LL = Math.hypot(ddx, ddz);
        if (LL < 1e-6) {
          planDimPendingRefs = null;
          footerStatus("References too close - try again");
          return;
        }
        const uux = ddx / LL;
        const uuz = ddz / LL;
        const nnx = -uuz;
        const nnz = uux;
        const offset_m = (w.x - pr.x1) * nnx + (w.z - pr.z1) * nnz;
        const offsetMm = Math.max(-3000, Math.min(3000, (offset_m / planViewScale) * 1000));
        const dim: PlanDimension = {
          viewId: annoSourceViewId(),
          typeId: activeDimensionStyleId,
          x1: pr.x1, z1: pr.z1, x2: pr.x2, z2: pr.z2,
          style: pr.kind,
          offsetMm,
          ref1: pr.ref1,
          ref2: pr.ref2,
        };
        { const beforeSnap = dimSnapshot(); planDims.push(dim); recordDims("Place dimension", beforeSnap); }
        const shortLen = formatPlanDimension(LL, getDimensionStyle());
        const styleName = planDimStyle === "linear" ? "Linear" : "Aligned";
        if (planDimChain) {
          planDrawStart = { x: pr.x2, z: pr.z2 };
          planDimStartRef = pr.ref2;
          planDimPendingRefs = null;
          footerStatus(styleName + " " + shortLen + " - chain: pick next boundary");
        } else {
          planDrawStart = null;
          planDimStartRef = null;
          planDimPendingRefs = null;
          footerStatus(styleName + " " + shortLen + " - click next first boundary");
        }
        if (currentPlan) renderPlan(currentPlan);
        return;
      }

      const hit = findDimensionBoundary(w);
      if (!hit) {
        footerStatus("Pick a visible model boundary - dimensions cannot terminate in empty space");
        return;
      }
      w = hit.point;
      if (!planDrawStart || !planDimStartRef) {
        planDrawStart = w;
        planDimStartRef = hit.ref;
        const name = planDimStyle === "linear" ? "Linear" : "Aligned";
        footerStatus(name + " dimension: pick second model boundary");
      } else {
        const a = planDrawStart;
        const aRef = planDimStartRef;
        let b = { x: w.x, z: w.z };
        let style: PlanDimKind = planDimStyle === "linear" ? "linear" : "aligned";
        if (planDimStyle === "linear") {
          const dx = Math.abs(w.x - a.x);
          const dz = Math.abs(w.z - a.z);
          if (dx >= dz) b = { x: w.x, z: a.z };
          else b = { x: a.x, z: w.z };
        } else {
          b = { x: w.x, z: w.z };
          style = "aligned";
        }
        if (Math.hypot(b.x - a.x, b.z - a.z) < 0.001) {
          footerStatus("Dimension is zero length - pick a different boundary");
          return;
        }
        planDimPendingRefs = {
          ref1: aRef,
          ref2: hit.ref,
          x1: a.x, z1: a.z, x2: b.x, z2: b.z,
          kind: style,
        };
        planDrawStart = null;
        planDimStartRef = null;
        footerStatus("Click to place the dimension line (third point = position)");
        if (currentPlan) renderPlan(currentPlan);
      }
      return;
    }

    if (planMode === "point") {
      void createAuthoredPoint(w.x, w.z);
      return;
    }

    if (planMode === "tag") {
      const mode = (obsPlanTagMode ?? "category") as AnnotateTagMode;
      // G7: each tag mode filters what it accepts and which label it renders.
      // Room / Area tags hit-test the rooms store (rooms and areas are not
      // authored elements); Space has no model and places nothing.
      if (mode === "room" || mode === "area") {
        const store: any = (ctx.features as any).rooms ?? (ctx.features as any).rooms;
        const list = mode === "room" ? store?.listRooms?.() ?? [] : store?.listAreas?.() ?? [];
        const hit = mode === "room" ? roomAtPoint(list, w.x, w.z) : areaAtPoint(list, w.x, w.z);
        if (hit) {
          const type = tagTypeForPlacement(mode, activeTagTypeId);
          const label = tagTypeLabel(type, hit as any, { levels: listAvailableLevels(), viewId: annoSourceViewId() });
          { const beforeAnno = annoSnapshot(); planTags.push({ viewId: annoSourceViewId(), x: w.x, z: w.z, text: label, elementId: hit.id, leader: planTagLeader ?? type.leader, mode, typeId: type.id }); recordAnno("Place tag", beforeAnno); }
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(`${mode === "room" ? "Room" : "Area"} tag: ${label}`);
        } else {
          footerStatus(`${mode === "room" ? "Room" : "Area"} tag: click inside a ${mode} boundary — no ${mode} here`);
        }
        return;
      }
      if (mode === "space") {
        footerStatus(`Space tag: ${TAG_MODE_DEFS.space.notDoneReason}`);
        return;
      }
      const hit = nearestAuthoredAt(w);
      if (hit.element) {
        // Typed placement (Batch 5 Wave 3): category mode tags with
        // the element category's type (or the chosen type); material
        // / multi modes with their family type. The label reads the
        // type's parameter live from here on.
        const type = mode === "category"
          ? tagTypeForPlacement(hit.element.type ?? "generic", activeTagTypeId)
          : tagTypeForPlacement(mode, activeTagTypeId);
        const label = tagTypeLabel(type, hit.element, { levels: listAvailableLevels(), viewId: annoSourceViewId() });
        { const beforeAnno = annoSnapshot(); planTags.push({ viewId: annoSourceViewId(), x:w.x, z:w.z, text:label, elementId:hit.element.id, leader: planTagLeader ?? type.leader, mode, typeId: type.id }); recordAnno("Place tag", beforeAnno); }
        if (currentPlan) renderPlan(currentPlan);
        setPlanSelectedElement(hit.element);
        footerStatus(`${TAG_MODE_DEFS[mode]?.label ?? "Tag"}: ${label}`);
      } else if (mode === "category") {
        const tx = w.x, tz = w.z, tagViewId = annoSourceViewId();
        void promptLine("Tag", "Tag text", "TAG").then((label) => {
          if (label != null && label.trim()) {
            { const beforeAnno = annoSnapshot(); planTags.push({ viewId: tagViewId, x:tx, z:tz, text:label.trim(), mode:"custom", typeId: tagTypeForPlacement("generic", activeTagTypeId).id }); recordAnno("Place tag", beforeAnno); }
            if (currentPlan) renderPlan(currentPlan);
            footerStatus(`Tag: ${label.trim()}`);
          }
        });
      } else {
        footerStatus(`${TAG_MODE_DEFS[mode]?.label ?? "Tag"}: click an element — nothing here to tag`);
      }
      return;
    }

    if (planMode === "text") {
      // Leader placement (Batch 5 Wave 2): with Leader on, the first
      // click is the point being annotated and the second is where
      // the text goes — the leader arrow ends at the first point.
      if (planTextLeader && !planTextLeaderTarget) {
        planTextLeaderTarget = { x: w.x, z: w.z };
        footerStatus("Text leader: target set - click where the text goes (Esc cancels)");
        return;
      }
      const nx = w.x, nz = w.z, noteViewId = annoSourceViewId();
      const leaderTarget = planTextLeaderTarget
        ? [planTextLeaderTarget.x, planTextLeaderTarget.z] as [number, number]
        : undefined;
      planTextLeaderTarget = null;
      void promptLine("Text note", "Text note (use \\n for a new line)", "Note").then((note) => {
        if (note != null && note.trim()) {
          { const beforeAnno = annoSnapshot(); planNotes.push({
            viewId: noteViewId, x: nx, z: nz,
            text: note.trim().replace(/\\n/g, "\n"),
            typeId: activeTextTypeId,
            ...(leaderTarget ? { leaderTarget } : {}),
          }); recordAnno("Place note", beforeAnno); }
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(leaderTarget
            ? `Text placed with leader (${getTextType(activeTextTypeId).name})`
            : `Text placed (${getTextType(activeTextTypeId).name})`);
        }
      });
      return;
    }
    return;
  }

  // -- Navigate (Pan tool): left-drag pans without resetting zoom --
  if (planMode === "navigate") {
    panning = true;
    lastMouse = { x: e.clientX, y: e.clientY };
    canvasWrap.style.cursor = "grabbing";
    e.preventDefault();
    return;
  }

  // -- Fillet tool: click two wall ends to join with an arc wall --
  if (planMode === "fillet") {
    const hit = clientToWorld(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    const pick = nearestAuthoredAt(hit);
    const el = pick.element;
    if (!el || el.type !== "wall" || !el.params?.start || !el.params?.end) {
      footerStatus("Fillet: click a wall, near the end to keep");
      return;
    }
    if (planFilletFirst && String(el.id) === planFilletFirst.id) {
      footerStatus("Fillet: click a different wall for the second pick");
      return;
    }
    if (!planFilletFirst) {
      planFilletFirst = { id: String(el.id), x: hit.x, z: hit.z };
      footerStatus(`Fillet r=${planFilletRadius.toFixed(3)} m \u2014 click the second wall near the end to keep`);
      return;
    }
    const first = planFilletFirst;
    planFilletFirst = null;
    void import("./authoring").then(async (m) => {
      const r = await m.filletWalls(first.id, String(el.id), { x: first.x, z: first.z }, { x: hit.x, z: hit.z }, planFilletRadius);
      authoredCache = m.getElements();
      if (currentPlan) renderPlan(currentPlan);
      footerStatus(r.ok
        ? `Fillet r=${planFilletRadius.toFixed(3)} m placed \u2014 Ctrl+Z undo (one step)`
        : `Fillet: ${r.reason}`);
      void regenerate();
    });
    return;
  }

  // -- Move tool: drag selected elements --
  if (planMode === "move") {
    const hit = clientToWorld(e.clientX, e.clientY);
    if (!hit) return;
    if (planSelectedIds.size === 0) {
      footerStatus("Select elements first (Modify | Select), then Move");
      return;
    }
    if (planArrayArmed) {
      e.preventDefault();
      if (!planArrayStart) {
        planArrayStart = hit;
        footerStatus(`Array - click the second point, the spacing is the distance between the two points (${PLAN_ARRAY_COPIES} copies)`);
        return;
      }
      const adx = hit.x - planArrayStart.x, adz = hit.z - planArrayStart.z;
      planArrayStart = null;
      if (Math.hypot(adx, adz) < 1e-6) { footerStatus("Array - pick a second point away from the first"); return; }
      void import("./authoring").then((m) => {
        const all: string[] = [];
        for (let i = 1; i <= PLAN_ARRAY_COPIES; i++) all.push(...m.duplicateSelected(adx * i, adz * i));
        m.rebuildAuthored();
        m.markAuthoringDirty?.();
        authoredCache = m.getElements();
        if (all.length) setPlanSelectedIds(all);
        footerStatus(all.length ? `Array: ${all.length} element(s) in ${PLAN_ARRAY_COPIES} copies, spacing ${Math.hypot(adx, adz).toFixed(3)} m - Ctrl+Z undo (one step per copy)` : "Nothing arrayed");
        void regenerate();
      });
      return;
    }
    if (planOffsetArmed) {
      const oc = hit;
      e.preventDefault();
      void import("./authoring").then((m) => {
        const sel = m.getElements().filter((x: any) => planSelectedIds.has(String(x.id))) as any[];
        const isLine = (x: any) => Array.isArray(x.params?.start) && Array.isArray(x.params?.end);
        if (!sel.length || !sel.every(isLine)) {
          footerStatus("Offset works on line elements (walls, beams, ducts...). Select only those, then Offset");
          return;
        }
        const f = sel[0].params;
        const fl = Math.hypot(f.end[0] - f.start[0], f.end[1] - f.start[1]);
        if (fl < 1e-9) return;
        const dist = Math.abs(((oc.x - f.start[0]) * (f.end[1] - f.start[1]) - (oc.z - f.start[1]) * (f.end[0] - f.start[0])) / fl);
        if (dist < 1e-6) { footerStatus("Offset - click away from the line to set the distance"); return; }
        const made = m.duplicateSelected(0, 0);
        for (const el of m.getElements().filter((x: any) => made.includes(String(x.id))) as any[]) {
          const p = el.params;
          const dx = p.end[0] - p.start[0], dz = p.end[1] - p.start[1];
          const len = Math.hypot(dx, dz);
          if (len < 1e-9) continue;
          const nx = dz / len, nz = -dx / len;
          const side = ((oc.x - p.start[0]) * nx + (oc.z - p.start[1]) * nz) >= 0 ? 1 : -1;
          p.start = [p.start[0] + side * dist * nx, p.start[1] + side * dist * nz];
          p.end = [p.end[0] + side * dist * nx, p.end[1] + side * dist * nz];
        }
        m.rebuildAuthored();
        m.markAuthoringDirty?.();
        authoredCache = m.getElements();
        if (made.length) setPlanSelectedIds(made);
        footerStatus(made.length ? `Offset ${made.length} element(s) by ${dist.toFixed(3)} m - Ctrl+Z undo` : "Nothing offset");
        void regenerate();
      });
      return;
    }
    if (planMirrorArmed) {
      if (!planMirrorStart) {
        planMirrorStart = hit;
        footerStatus("Mirror - click the second point of the axis");
        e.preventDefault();
        return;
      }
      const ma = planMirrorStart;
      if (Math.hypot(hit.x - ma.x, hit.z - ma.z) < 1e-6) { e.preventDefault(); return; }
      planMirrorStart = null;
      const mb = hit;
      void import("./authoring").then((m) => {
        const made = m.duplicateSelected(0, 0);
        const dx = mb.x - ma.x, dz = mb.z - ma.z;
        const len2 = dx * dx + dz * dz;
        const mp = (x: number, z: number): [number, number] => {
          const t = ((x - ma.x) * dx + (z - ma.z) * dz) / len2;
          return [2 * (ma.x + t * dx) - x, 2 * (ma.z + t * dz) - z];
        };
        for (const el of m.getElements().filter((x: any) => made.includes(String(x.id))) as any[]) {
          const p = el.params;
          if (Array.isArray(p.start)) p.start = mp(p.start[0], p.start[1]);
          if (Array.isArray(p.end)) p.end = mp(p.end[0], p.end[1]);
          if (Array.isArray(p.point)) p.point = mp(p.point[0], p.point[1]);
          if (Array.isArray(p.polygon)) p.polygon = p.polygon.map(([x, z]: [number, number]) => mp(x, z)).reverse();
        }
        m.rebuildAuthored();
        m.markAuthoringDirty?.();
        authoredCache = m.getElements();
        if (made.length) setPlanSelectedIds(made);
        footerStatus(made.length ? `Mirrored ${made.length} element(s) - Ctrl+Z undo` : "Nothing mirrored");
        void regenerate();
      });
      e.preventDefault();
      return;
    }
    if (planRotateArmed) {
      const prev = planRotatePts[planRotatePts.length - 1];
      if (prev && Math.hypot(hit.x - prev.x, hit.z - prev.z) < 1e-6) { e.preventDefault(); return; }
      planRotatePts.push(hit);
      if (planRotatePts.length < 3) {
        footerStatus(planRotatePts.length === 1 ? "Rotate - click the start ray" : "Rotate - click the end ray");
        e.preventDefault();
        return;
      }
      const [rc, ra, rt] = planRotatePts;
      planRotatePts = [];
      const angle = Math.atan2(rt.z - rc.z, rt.x - rc.x) - Math.atan2(ra.z - rc.z, ra.x - rc.x);
      void import("./authoring").then((m) => {
        const n = m.rotateSelected(rc.x, rc.z, angle);
        authoredCache = m.getElements();
        footerStatus(n ? `Rotated ${n} element(s) by ${((angle * 180) / Math.PI).toFixed(1)} deg - Ctrl+Z undo` : "Nothing rotated");
        void regenerate();
      });
      e.preventDefault();
      return;
    }
    if (planCopyArmed) {
      planCopyStart = hit;
      e.preventDefault();
      footerStatus(`${domT("Copying")} ${planSelectedIds.size} ${domT("element(s) - release at the target point")}`);
      return;
    }
    planMoveDragging = true;
    planMoveLast = hit;
    e.preventDefault();
    footerStatus(`${domT("Moving")} ${planSelectedIds.size} ${domT("element(s)")}·`);
    return;
  }

  // -- Select: click OR start box (window L?R / crossing R?L) --
  if (planMode === "select" || planMode === "pan") {
    // G5: hold synchronous plan renders for this gesture. Selection
    // changes below re-render the plan, and renderPlan() rebuilds the
    // SVG — doing that inside mousedown destroys the node under the
    // pointer, so the browser never fires click/dblclick for it. The
    // hold lifts on mouseup and the deferred render runs on the next
    // frame, after the gesture's events have paired.
    planRenderHeld = true;
    window.addEventListener("mouseup", () => {
      planRenderHeld = false;
      schedulePlanRender();
    }, { once: true });
    // Refresh authored cache so click always sees latest elements
    try {
      void import("./authoring").then((m) => {
        authoredCache = m.getElements();
      });
    } catch { /* */ }
    const hit = clientToWorld(e.clientX, e.clientY);
    // Dimensions are selectable / draggable like BIM authoring convention: click a dimension line or its text.
    if (planMode === "select" && hit && e.button === 0 && planDimAddRefFor) {
      // Add-reference pick for a selected chain: insert the clicked
      // boundary in drawing order, or say why not.
      const chain = planDimAddRefFor;
      planDimAddRefFor = null;
      const boundary = findDimensionBoundary(hit);
      if (!boundary) {
        footerStatus("Add reference: pick a visible model boundary - nothing added");
      } else if (chain.refs) {
        const proj = chainProjectedPoints(chain);
        const lo = proj[0], hi = proj[proj.length - 1];
        const dx = (hi?.x ?? 1) - (lo?.x ?? 0), dz = (hi?.z ?? 0) - (lo?.z ?? 0);
        const L = Math.hypot(dx, dz) || 1;
        const beforeSnap = dimSnapshot();
        const err = insertChainReference(
          chain.refs,
          { x: boundary.point.x, z: boundary.point.z, ref: boundary.ref as PlanDimensionRef },
          { x: dx / L, z: dz / L },
          !!chain.locked,
        );
        if (err) {
          footerStatus(err);
        } else {
          recordDims("Add chain reference", beforeSnap);
          planDimSel = chain;
          footerStatus(`Reference added - chain now has ${chain.refs.length} references`);
        }
      }
      if (currentPlan) renderPlan(currentPlan);
      renderPlanProperties();
      e.preventDefault();
      return;
    }
    if (planMode === "select" && hit && e.button === 0) {
      const dh = hitDimension(hit.x, hit.z);
      if (dh) {
        setPlanSelectedElement(null);
        planDimSel = dh;
        // Dragging the text moves the text; dragging the line moves
        // the dimension line (whole chain). Curve/spot kinds have no
        // movable line, so their drag moves the text.
        const ends0 = dimEndsFor(dh);
        const textPos = ends0
          ? { x: (ends0.a.x + ends0.b.x) / 2 + (dh.textOffset?.dx ?? 0), z: (ends0.a.z + ends0.b.z) / 2 + (dh.textOffset?.dz ?? 0) }
          : null;
        const nearText = !!textPos &&
          Math.hypot(hit.x - textPos.x, hit.z - textPos.z) <= worldPerPixel() * 10;
        const lineMovable = dh.style === "aligned" || dh.style === "linear" || dh.style === "chain";
        planDimDrag = {
          members: dimMembers(dh), before: dimSnapshot(), moved: false,
          sx: e.clientX, sy: e.clientY,
          mode: nearText || !lineMovable ? "text" : "line",
          startWorld: { x: hit.x, z: hit.z },
          startTextOffset: { dx: dh.textOffset?.dx ?? 0, dz: dh.textOffset?.dz ?? 0 },
        };
        footerStatus(`${domT("Dimension selected")}${dh.style === "chain" || dh.chainId ? " " + domT("(chain - drag moves it, E toggles EQ)") : ""} ${domT("- properties panel edits type/text/lock, drag text to move it, Delete removes, Esc deselects")}`);
        renderPlanProperties();
        requestPlanRender();
        e.preventDefault();
        return;
      } else if (planDimSel) {
        planDimSel = null;
        renderPlanProperties();
        requestPlanRender();
      }
      const ah = hitAnnotation(hit.x, hit.z);
      if (ah) {
        setPlanSelectedElement(null);
        planDimSel = null;
        planAnnoSel = ah;
        planAnnoDrag = { sel: ah, dx: ah.obj.x - hit.x, dz: ah.obj.z - hit.z, before: annoSnapshot(), moved: false, sx: e.clientX, sy: e.clientY };
        footerStatus(`${ah.kind === "tag" ? domT("Tag") : domT("Note")} ${domT("selected - drag to move, double-click to edit, Delete removes")}`);
        // Properties panel follows the annotation selection (the
        // setPlanSelectedElement(null) above rendered before
        // planAnnoSel was set, so it showed the view properties).
        renderPlanProperties();
        requestPlanRender();
        e.preventDefault();
        return;
      } else if (planAnnoSel) {
        planAnnoSel = null;
        renderPlanProperties();
        requestPlanRender();
      }
      // Canonical detail items (Batch 5 Wave 4): repeating detail,
      // break line, north arrow, view reference, component.
      const di = hitDetailItemHere(hit.x, hit.z);
      if (di) {
        setPlanSelectedElement(null);
        planDimSel = null;
        planAnnoSel = null;
        planDetailItemSel = di.id;
        planDetailDrag = {
          id: di.id, viewId: annoSourceViewId(),
          before: detailItemsSnapshot(annoSourceViewId()),
          original: JSON.parse(JSON.stringify(di)),
          startX: hit.x, startZ: hit.z,
          moved: false, sx: e.clientX, sy: e.clientY,
        };
        footerStatus(`${di.kind === "view-reference" ? "View reference" : di.kind === "north-arrow" ? "North arrow" : di.kind === "repeating" ? "Repeating detail" : di.kind === "break-line" ? "Break line" : "Detail item"} selected - drag to move, properties panel edits it, Delete removes`);
        renderPlanProperties();
        requestPlanRender();
        e.preventDefault();
        return;
      } else if (planDetailItemSel) {
        planDetailItemSel = null;
        renderPlanProperties();
        requestPlanRender();
      }
    }
    planBoxDragging = true;
    planBoxStart = { x: e.clientX, y: e.clientY, wx: hit?.x ?? 0, wz: hit?.z ?? 0 };
    planBoxCur = { x: e.clientX, y: e.clientY };
    e.preventDefault();
    return;
  }

  // Fallback click-select
  const hit = clientToWorld(e.clientX, e.clientY);
  if (hit) {
    void (async () => {
      try {
        const { getElements } = await import("./authoring");
        const els = getElements();
        authoredCache = els;
        let best: any = null;
        let bestD = 0.6;
        for (const el of els) {
          const p = el.params;
          if (p.start && p.end) {
            const ax = p.start[0], az = p.start[1], bx = p.end[0], bz = p.end[1];
            const dx = bx - ax, dz = bz - az;
            const L2 = dx * dx + dz * dz || 1;
            let t = ((hit.x - ax) * dx + (hit.z - az) * dz) / L2;
            t = Math.max(0, Math.min(1, t));
            const px = ax + t * dx, pz = az + t * dz;
            const d = Math.hypot(hit.x - px, hit.z - pz);
            if (d < bestD) { bestD = d; best = el; }
          } else if (p.point) {
            const d = Math.hypot(hit.x - p.point[0], hit.z - p.point[1]);
            if (d < bestD) { bestD = d; best = el; }
          }
        }
        if (best) {
          const mode = resolveClickMode({ ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey });
          setPlanSelectedElement(best, mode);
          footerStatus(planSelectedIds.size > 1 ? `${planSelectedIds.size} elements selected` : `Selected ${best.type} · ${best.name ?? best.id}`);
        } else {
          if (!e.ctrlKey && !e.metaKey && !e.shiftKey) setPlanSelectedElement(null);
          footerStatus(planSelectedIds.size ? `${planSelectedIds.size} elements selected` : "Nothing selected");
        }
      } catch { /* */ }
    })();
  }
});

// Dimension drag: line mode moves the dimension line / whole chain;
// text mode moves the label (textOffset). A locked dimension refuses
// line moves with a clear message; its text may still move.
window.addEventListener("mousemove", (e) => {
  const dr = planDimDrag;
  if (!dr || !currentPlan) return;
  if (!dr.moved && Math.hypot(e.clientX - dr.sx, e.clientY - dr.sy) < 4) return;
  const w = clientToWorld(e.clientX, e.clientY);
  if (!w) return;
  if (dr.mode === "line" && dr.members.some((m) => m.locked)) {
    if (!dr.moved) footerStatus("This dimension is locked - unlock it in Properties before moving it.");
    dr.moved = true; // consume the gesture, move nothing
    return;
  }
  dr.moved = true;
  if (dr.mode === "text") {
    const d = dr.members[0];
    if (d && dr.startWorld && dr.startTextOffset) {
      d.textOffset = {
        dx: dr.startTextOffset.dx + (w.x - dr.startWorld.x),
        dz: dr.startTextOffset.dz + (w.z - dr.startWorld.z),
      };
    }
  } else {
    for (const m of dr.members) {
      const { p1, p2 } = resolvedDimPoints(m);
      moveDimLineTo(m, p1, p2, w, planViewScale);
    }
  }
  schedulePlanRender();
});
window.addEventListener("mousemove", (e) => {
  const dr = planAnnoDrag;
  if (!dr || !currentPlan) return;
  if (!dr.moved && Math.hypot(e.clientX - dr.sx, e.clientY - dr.sy) < 4) return;
  const w = clientToWorld(e.clientX, e.clientY);
  if (!w) return;
  dr.moved = true;
  dr.sel.obj.x = w.x + dr.dx; dr.sel.obj.z = w.z + dr.dz;
  schedulePlanRender();
});
window.addEventListener("mouseup", () => {
  const dr = planAnnoDrag;
  if (!dr) return;
  planAnnoDrag = null;
  if (dr.moved) { recordAnno(dr.sel.kind === "tag" ? "Move tag" : "Move note", dr.before); footerStatus("Moved - Ctrl+Z undo"); }
});
window.addEventListener("mousemove", (e) => {
  const dr = planDetailDrag;
  if (!dr || !currentPlan) return;
  if (!dr.moved && Math.hypot(e.clientX - dr.sx, e.clientY - dr.sy) < 4) return;
  const w = clientToWorld(e.clientX, e.clientY);
  if (!w) return;
  dr.moved = true;
  updateDetailItem(dr.viewId, dr.id,
    JSON.parse(JSON.stringify(dr.original)) as Partial<DetailItem>);
  moveDetailItem(dr.viewId, dr.id, w.x - dr.startX, w.z - dr.startZ);
  schedulePlanRender();
});
window.addEventListener("mouseup", () => {
  const dr = planDetailDrag;
  if (!dr) return;
  planDetailDrag = null;
  if (dr.moved) {
    recordDetailItems("Move detail item", dr.viewId, dr.before);
    footerStatus("Moved - Ctrl+Z undo");
  }
});
window.addEventListener("mouseup", () => {
  const dr = planDimDrag;
  if (!dr) return;
  planDimDrag = null;
  if (dr.moved) {
    recordDims(dr.mode === "text" ? "Move dimension text" : "Move dimension", dr.before);
    if (!(dr.mode === "line" && dr.members.some((m) => m.locked))) {
      footerStatus(dr.mode === "text" ? "Dimension text moved - Ctrl+Z undo" : "Dimension moved - Ctrl+Z undo");
    }
    renderPlanProperties();
  }
});
/**
 * G5: run `modify.typeProperties` from the plan view. bim-experience owns
 * the command, and it imports this module, so the call goes through the
 * window handle (same pattern as ribbon.ts) with a dynamic-import fallback.
 */
function openTypePropertiesForPlan(): void {
  const exp: any = (ctx.features as any).bimExperience;
  if (typeof exp?.execute === "function") { exp.execute("modify.typeProperties"); return; }
  void import("./bim-experience").then((m: any) => {
    m.executeBimCommand?.("modify.typeProperties");
  }).catch(() => { /* */ });
}

canvasWrap.addEventListener("dblclick", async (e) => {
  if (planMode !== "select") return;
  const w = clientToWorld(e.clientX, e.clientY);
  const an = w ? hitAnnotation(w.x, w.z) : null;
  if (an && w) {
    e.preventDefault(); e.stopPropagation();
    const beforeAnno = annoSnapshot();
    if (an.kind === "note") {
      const v = await promptLine("Edit note", "Note text (use \\n for a new line)", an.obj.text.replace(/\n/g, "\\n"));
      if (v == null || !v.trim()) return;
      an.obj.text = v.trim().replace(/\\n/g, "\n");
    } else {
      const t = an.obj;
      // A Mark-reading tag edits the element's Mark (the label then
      // follows live); a room/area tag edits the room/area name; any
      // other typed tag would silently stop reading its parameter,
      // so converting it to free text is stated in the prompt.
      const labelParam = t.typeId ? getTagType(t.typeId).labelParam : null;
      const editsMark = !!t.elementId && (labelParam === "mark"
        || (!t.typeId && t.mode === "category"));
      const isRoomArea = t.mode === "room" || t.mode === "area";
      const prompt = editsMark
        ? "Tag text (sets the element's Mark)"
        : isRoomArea
          ? `${t.mode === "room" ? "Room" : "Area"} name`
          : t.elementId && t.mode !== "custom"
            ? "Tag text (becomes a free-text tag, no longer reads the element)"
            : "Tag text";
      const store: any = (ctx.features as any).rooms;
      const roomRec = isRoomArea && t.elementId
        ? (t.mode === "room" ? store?.listRooms?.() : store?.listAreas?.())
            ?.find((x: any) => String(x.id) === String(t.elementId))
        : null;
      const v = await promptLine("Edit tag", prompt,
        isRoomArea && roomRec ? String(roomRec.name ?? "") : liveTagText(t));
      if (v == null || !v.trim()) return;
      const el = t.elementId ? authoredEls().find((x) => String(x?.id) === String(t.elementId)) : null;
      if (el && editsMark) {
        el.properties = { ...(el.properties ?? {}), Mark: v.trim() };
        try { import("./authoring").then((m: any) => m.markAuthoringDirty?.()); } catch { /* */ }
        t.text = liveTagText(t);
      } else if (roomRec) {
        if (t.mode === "room") store.updateRoom?.(roomRec.id, { name: v.trim() });
        else store.updateArea?.(roomRec.id, { name: v.trim() });
        t.text = liveTagText(t);
      } else {
        t.mode = "custom";
        delete t.elementId;
        t.text = v.trim();
      }
    }
    recordAnno("Edit annotation text", beforeAnno);
    planAnnoSel = an;
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    return;
  }
  const d = w ? hitDimension(w.x, w.z) : null;
  if (d) {
    e.preventDefault(); e.stopPropagation();
    const cur = d.textOverride ?? "";
    const next = await promptLine("Dimension text", "Dimension text override - prints with a * marker (leave empty to show the measured value)", cur);
    if (next == null) return;
    const beforeSnap = dimSnapshot();
    const txt = next.trim();
    if (txt) d.textOverride = txt; else delete d.textOverride;
    recordDims("Edit dimension text", beforeSnap);
    planDimSel = d;
    if (currentPlan) renderPlan(currentPlan);
    renderPlanProperties();
    return;
  }
  // Batch 3 Wave 2: double-click an elevation or section marker to
  // open its view in the Views panel. Markers win over element Type
  // Properties (below); annotation/dimension editing above keeps
  // priority. An unlinked legacy section marker says so instead of
  // silently doing nothing.
  if (w) {
    const marker = elevationMarkerAt(
      elevationMarkers(listViews()), w.x, w.z, planViewScale,
    );
    const sectionHit = marker ? null : planCallouts.find((c) =>
      annoInView(c)
      && distanceToSegment(w.x, w.z, c.start, c.end) <= paperMmToWorld(4));
    const targetId = marker?.viewId ?? sectionHit?.linkedViewId;
    if (marker || sectionHit) {
      e.preventDefault(); e.stopPropagation();
      if (targetId && getView(targetId)) {
        const vp = (ctx.features as any).viewsPanel;
        if (typeof vp?.openView === "function") {
          vp.openView(targetId);
        } else {
          void import("./views-panel").then((m) => m.openViewInPanel(targetId));
        }
        footerStatus(`Opened "${getView(targetId)!.name}" in the Views panel`);
      } else {
        footerStatus("This section marker is not linked to a section view (saved before markers carried the link).");
      }
      return;
    }
  }
  // G5: double-click a model element opens Type Properties for it.
  // Annotations and dimensions keep priority above; empty space falls
  // through to the fitPlanView listener below (unchanged).
  const near = w ? nearestAuthoredAt(w) : { element: null, distance: 0 };
  if (near.element) {
    const action = resolveDoubleClickAction(
      { kind: "authored-element", elementId: String(near.element.id) },
      { view: "plan", shiftKey: e.shiftKey },
    );
    if (action.kind === "open-type-properties") {
      e.preventDefault(); e.stopPropagation();
      setPlanSelectedElement(near.element, "replace");
      // G5: the plan→authoring selection bridge is async (dynamic import),
      // so sync the authoring selection first and only then open Type
      // Properties — the command reads the authoring selection
      // synchronously and would otherwise fall back to the active tool
      // ("select") and show the wrong type's defaults.
      try {
        const m = await import("./authoring");
        m.setSelectedAuthored?.([String(near.element.id)], "replace");
      } catch { /* bridge optional; the plan selection is already set */ }
      openTypePropertiesForPlan();
      return;
    }
    // Shift+double-click resolves to fit-element; the plan has no
    // per-element fit, so fall through to the whole-view fit below.
  }
}, true);

// Middle-button pan (BIM). Shift+left drag pans only in Navigate/Pan: while placing, Shift = ortho constraint.
canvasWrap.addEventListener("mousedown", (e) => {
  if (e.button !== 1 && !(e.button === 0 && e.shiftKey && (planMode === "navigate" || planMode === "pan"))) return;
  if (!currentPlan) return;
  e.preventDefault();
  e.stopPropagation();
  panning = true;
  lastMouse = { x: e.clientX, y: e.clientY };
  canvasWrap.style.cursor = "grabbing";
  try { canvasWrap.setPointerCapture((e as any).pointerId ?? 1); } catch { /* */ }
});
// Prevent browser auto-scroll on middle-click
canvasWrap.addEventListener("auxclick", (e) => { e.preventDefault(); }, { passive: false });
canvasWrap.addEventListener("mouseup", (e) => {
  if (e.button === 1 && panning) {
    panning = false;
    canvasWrap.style.cursor = planMode === "navigate" ? "grab" : planMode === "move" ? "move" : "default";
  }
});

window.addEventListener("mousemove", (e) => {
  if (!currentPlan) return;

  // 1. Pan first (MMB / Shift+LMB / Navigate tool) — never blocked by tools
  if (panning) {
    const dx = e.clientX - lastMouse.x;
    const dy = e.clientY - lastMouse.y;
    lastMouse = { x: e.clientX, y: e.clientY };
    const rect = canvasWrap.getBoundingClientRect();
    const b = currentPlan.bounds;
    const pad = planCropView ? 0.5 : 3;
    const vbW = Math.max(0.1, (b.maxX - b.minX) + 2 * pad);
    const vbH = Math.max(0.1, (b.maxZ - b.minZ) + 2 * pad);
    const scale = Math.min(rect.width / (vbW / effectiveZoom()), rect.height / (vbH / effectiveZoom()));
    const worldPerPx = 1 / Math.max(scale, 1e-6);
    panX -= dx * worldPerPx;
    panY -= dy * worldPerPx;
    planViewUserAdjusted = true;
    schedulePlanRender();
    return;
  }

  // 2. Plan box selection rubber-band
  if (planBoxDragging && planBoxStart) {
    planBoxCur = { x: e.clientX, y: e.clientY };
    drawPlanBox();
    return;
  }

  // 2b. Region drag (select mode: click a region and drag it)
  if (planRegionDrag) {
    const w = clientToWorld(e.clientX, e.clientY);
    if (w) {
      const dx = w.x - planRegionDrag.lastW.x;
      const dz = w.z - planRegionDrag.lastW.z;
      if (dx || dz) {
        planRegionDrag.lastW = w;
        moveRegion(planRegionDrag.viewId, planRegionDrag.id, dx, dz);
        planRegionDrag.moved = true;
        if (currentPlan) schedulePlanRender();
      }
    }
    return;
  }

  // 3. Move selected elements
  if (planMoveDragging && planMoveLast) {
    const w = clientToWorld(e.clientX, e.clientY);
    if (w) {
      const dx = w.x - planMoveLast.x;
      const dz = w.z - planMoveLast.z;
      planMoveLast = w;
      void moveSelectedInPlan(dx, dz);
      if (currentPlan) schedulePlanRender();
    }
    return;
  }

  // 3b. Select mode: track the cursor so Tab can cycle the overlapping
  // elements under it (G3). Moving away from the cycle anchor resets it;
  // a small tolerance keeps hand jitter from cancelling a cycle mid-press.
  if (planMode === "select") {
    const w = clientToWorld(e.clientX, e.clientY);
    if (w) {
      if (planTabCycle.count > 0 && planTabCyclePoint &&
          Math.hypot(w.x - planTabCyclePoint.x, w.z - planTabCyclePoint.z) > worldPerPixel() * 6) {
        if (resetPlanTabCycle() && currentPlan) renderPlan(currentPlan);
      }
      planCursor = w;
    }
    return;
  }

  // 4. Fast path: only update the cursor overlay (snap markers + rubber band).
  // (Select mode returned above, so "select" needs no check here.)
  if (planMode !== "pan" && planMode !== "navigate" && planMode !== "move") {
    const w = clientToWorld(e.clientX, e.clientY);
    if (w) {
      if (planMode === "dim") {
        resetSnapCycleIfMoved(w);
        const hit = findDimensionBoundary(w);
        if (hit) {
          const h = hit as any;
          planSnap = {
            x: hit.point.x,
            z: hit.point.z,
            kind: String(h.kind ?? "face"),
            label: h.label ? String(h.label) + (h.alt ? `  (Tab ${h.alt.index}/${h.alt.count})` : "") : undefined,
            ref: hit.ref,
          };
          planCursor = { x: hit.point.x, z: hit.point.z };
        } else {
          planSnap = null;
          planCursor = w;
        }
      } else {
        // G14: with an override armed, only that snap kind is considered.
        const sn = planSnapOverride.active ? findPlanOverrideSnap(w) : findPlanSnap(w.x, w.z);
        planSnap = sn;
        planCursor = sn ? { x: sn.x, z: sn.z } : w;
        if (planMode === "linear" && planDrawStart) {
          if (e.shiftKey) { planCursor = constrainOrtho(planDrawStart, planCursor); planSnap = null; }
          if (!planTypedLength) {
            const len = Math.hypot(planCursor.x - planDrawStart.x, planCursor.z - planDrawStart.z);
            footerStatus(`${planLinearType}  ${domT("length")} ${fmtLength(len)}  ${domT("angle")} ${angleDeg(planDrawStart, planCursor).toFixed(1)}°${e.shiftKey ? "  " + domT("(ortho)") : ""}${planOverrideFooterSuffix()}`);
          }
        }
      }
      updateSnapOverlay();
    }
    return;
  }
});

window.addEventListener("mouseup", (e) => {
  if (panning) {
    panning = false;
    canvasWrap.style.cursor = planMode === "navigate" ? "grab" : planMode === "move" ? "move" : planMode === "select" || planMode === "pan" ? "default" : "crosshair";
  }
  if (planBoxDragging) {
    void commitPlanBoxSelect({ ctrl: !!e?.ctrlKey, meta: !!e?.metaKey, shift: !!e?.shiftKey, alt: !!e?.altKey });
  }
  if (planRegionDrag) {
    const d = planRegionDrag;
    planRegionDrag = null;
    if (d.moved) {
      recordRegions("Move region", d.before);
      footerStatus("Region moved — Ctrl+Z undo");
    }
  }
  if (planCopyStart) {
    const from = planCopyStart;
    planCopyStart = null;
    const to = clientToWorld(e.clientX, e.clientY);
    if (to && (Math.abs(to.x - from.x) > 1e-6 || Math.abs(to.z - from.z) > 1e-6)) {
      void import("./authoring").then((m) => {
        const made = m.duplicateSelected(to.x - from.x, to.z - from.z);
        authoredCache = m.getElements();
        if (made.length) setPlanSelectedIds(made);
        footerStatus(made.length ? `Copied ${made.length} element(s) - Ctrl+Z undo` : "Nothing copied");
        void regenerate();
      });
    }
  }
  if (planMoveDragging) {
    planMoveDragging = false;
    planMoveLast = null;
    footerStatus(planSelectedIds.size ? `Moved · ${planSelectedIds.size} selected · Ctrl+Z undo` : "Move done");
    void regenerate(); // sync 3D; zoom/pan preserved
  }
});

canvasWrap.addEventListener(
  "wheel",
  (e) => {
    if (!currentPlan) return;
    e.preventDefault();
    e.stopPropagation();

    // Zoom toward cursor (drawing / BIM plan behavior — not fixed to center)
    const rect = canvasWrap.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const ratioX = (e.clientX - rect.left) / rect.width;
    const ratioY = (e.clientY - rect.top) / rect.height;

    const b = currentPlan.bounds;
    const pad = 3;
    const vbW = Math.max(0.1, (b.maxX - b.minX) + 2 * pad);
    const vbH = Math.max(0.1, (b.maxZ - b.minZ) + 2 * pad);

    const oldZoom = currentZoom;
    // Smooth exponential zoom; trackpad + mouse wheel
    const factor = Math.exp(-e.deltaY * 0.0012);
    const newZoom = Math.max(0.05, Math.min(40, oldZoom * factor));
    if (Math.abs(newZoom - oldZoom) < 1e-6) return;

    // Keep the world point under the cursor fixed:
    // worldX = cx + panX + (ratioX - 0.5) * (vbW / effZoom)
    // pan' = pan + (ratio - 0.5) * vb * (1/oldEff - 1/newEff)
    const pz = paperZoom();
    const oldEff = oldZoom / pz, newEff = newZoom / pz;
    panX += (ratioX - 0.5) * vbW * (1 / oldEff - 1 / newEff);
    panY += (ratioY - 0.5) * vbH * (1 / oldEff - 1 / newEff);
    currentZoom = newZoom;
    planViewUserAdjusted = true;
    renderPlan(currentPlan);
  },
  { passive: false },
);

function fitPlanView(): void {
  currentZoom = paperZoom();
  panX = 0;
  panY = 0;
  planViewUserAdjusted = false;
  if (currentPlan) renderPlan(currentPlan);
  footerStatus("Fit view");
}
canvasWrap.addEventListener("dblclick", fitPlanView);
// G3: leaving the plan canvas drops the Tab cycle (mouse moved away).
canvasWrap.addEventListener("mouseleave", () => {
  if (resetPlanTabCycle() && currentPlan) renderPlan(currentPlan);
});

/* -------------------------------------------------------------------------
   Generation
   ------------------------------------------------------------------------- */
let regenTimer: ReturnType<typeof setTimeout> | null = null;
let regenWaiters: Array<() => void> = [];
let regenPending = false;
/**
 * G9 — (re)generate the cached Underlay-Below plan: the level directly
 * under the current one, with the same cut / view-range params. Cached by
 * level + cut params so a plain re-render (scale, pan, zoom) or an edit
 * that does not change the level never regenerates it. Clears the cache
 * when Underlay is None or the current level is the lowest — there is
 * nothing below to show. Never throws: a failed underlay leaves the live
 * plan usable, with the cache cleared.
 */
async function refreshUnderlayPlan(): Promise<void> {
  if (!currentPlan || planUnderlay !== "Below") {
    underlayPlan = null; underlayPlanKey = ""; underlayPlanLevelName = "";
    return;
  }
  const levels = listAvailableLevels();
  const currentIndex = Number(levelSelect.value) || 0;
  const below = resolveUnderlayLevel(levels, currentIndex);
  if (!below) {
    underlayPlan = null; underlayPlanKey = ""; underlayPlanLevelName = "";
    return;
  }
  // The underlay honours the same model-category VG as the live plan, so
  // the cache key carries the VG fingerprint: hiding Walls must not leave
  // them showing greyed underneath from a stale cache.
  let vgKey = "";
  try { vgKey = JSON.stringify(planVgFor(annoViewId())); } catch { /* VG unavailable */ }
  const key = [below.name, cutHeight, planViewRangeTop, planViewRangeBottom, planViewRangeDepth, vgKey].join("|");
  if (underlayPlan && underlayPlanKey === key) return;
  try {
    underlayPlan = await generatePlanView({
      levelName: below.name,
      levelElevation: below.elevation,
      cutHeight,
      cutDepth: Math.max(planViewRangeDepth, Math.abs(planViewRangeBottom)),
      viewRangeTop: planViewRangeTop,
      viewRangeBottom: planViewRangeBottom,
      viewDepth: planViewRangeDepth,
      includeOverhead: true,
      includeBelow: true,
      maxSegments: 250_000,
      visibility: planVgVisibility(annoViewId()),
    });
    underlayPlanKey = key;
    underlayPlanLevelName = below.name;
  } catch (err) {
    console.warn("[plan] underlay generation failed", err);
    underlayPlan = null; underlayPlanKey = ""; underlayPlanLevelName = "";
  }
}

/** G9 — refresh the underlay cache, then re-render; used by the View Properties Underlay select. */
async function refreshUnderlayAndRender(): Promise<void> {
  if (!currentPlan) return;
  await refreshUnderlayPlan();
  renderPlan(currentPlan);
  if (planUnderlay === "Below") {
    footerStatus(underlayPlan
      ? `Underlay: ${underlayPlanLevelName} below · ${underlayPlan.segments.length} segments greyed`
      : "Underlay: Below — no level below this one");
  }
}

/**
 * Plan regeneration is coalesced: a burst of edits (drawing a chain of segments) triggers one rebuild,
 * and edits made while a rebuild is running trigger exactly one follow-up instead of being dropped.
 */
/**
 * G12 (b) — live-sync coalescer. Model changes regenerate the open plan on
 * their own, debounced 400 ms after the last change; a change that lands
 * while a regeneration is running queues exactly one follow-up via
 * markIdle() instead of being dropped.
 */
const planLiveSync = new PlanLiveSync({
  delayMs: 400,
  isBusy: () => generating,
  onRegenerate: () => void regenerate(),
});
function regenerate(): Promise<void> {
  return new Promise<void>((resolve) => {
    regenWaiters.push(resolve);
    if (regenTimer) clearTimeout(regenTimer);
    regenTimer = setTimeout(() => { regenTimer = null; void runRegenerate(); }, 40);
  });
}
async function runRegenerate(): Promise<void> {
  if (generating) { regenPending = true; return; }
  const waiters = regenWaiters;
  regenWaiters = [];
  try {
    await regenerateNow();
  } finally {
    for (const w of waiters) w();
    // G12 (b): a model change that arrived mid-regeneration is owed one
    // follow-up — fire it now instead of dropping it.
    planLiveSync.markIdle();
    if (regenPending || regenWaiters.length) {
      regenPending = false;
      if (regenTimer) clearTimeout(regenTimer);
      regenTimer = setTimeout(() => { regenTimer = null; void runRegenerate(); }, 0);
    }
  }
}

/**
 * R2 — merge the M3 plan symbols (stair treads + UP arrow, railing
 * double-lines, room tags, door/window marks) into a freshly generated
 * plan. The base generator draws those categories as thin boxes; the
 * extras replace them. Never throws: on any failure the base plan is
 * shown unchanged. Underlay plans are left alone — annotation does not
 * belong on the greyed level below.
 *
 * R14: extras merge after generation, so they bypass the generator's
 * crop — the same effective crop is applied to the merged plan, and the
 * bounds are recomputed so they cover the cropped geometry only.
 */
function withPlanExtras(plan: PlanView, levelElevation: number, crop?: PlanCrop | null): PlanView {
  try {
    const viewId = annoViewId();
    const extras = computePlanExtrasForPlan({
      levelElevation,
      cutHeight,
      topHeight: planViewRangeTop,
      bottomDepth: planViewRangeBottom,
      viewDepth: planViewRangeDepth,
      scale: planViewScale,
      viewId,
      templateId: (() => { try { return getView(viewId)?.templateId ?? null; } catch { return null; } })(),
      kind: getView(viewId)?.kind === "rcp" ? "rcp" : "plan",
    });
    if (!extras) return plan;
    const merged = mergePlanExtras(plan, extras, planViewScale);
    if (!crop) return merged;
    const cropped = applyCropToPlanGeometry(
      { segments: merged.segments, arcs: merged.arcs, texts: merged.texts, fills: merged.fills },
      crop,
    );
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    const consider = (x: number, z: number) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    };
    for (const s of cropped.segments) { consider(s.x1, s.z1); consider(s.x2, s.z2); }
    for (const a of cropped.arcs) { consider(a.cx - a.r, a.cz - a.r); consider(a.cx + a.r, a.cz + a.r); }
    for (const f of cropped.fills) for (const [x, z] of f.points) consider(x, z);
    for (const t of cropped.texts) consider(t.x, t.z);
    if (!Number.isFinite(minX)) { minX = 0; minZ = 0; maxX = 10; maxZ = 10; }
    return {
      ...merged,
      ...cropped,
      bounds: { minX, minZ, maxX, maxZ },
      stats: { ...merged.stats, segments: cropped.segments.length },
    };
  } catch (err) {
    console.warn("[plan] plan extras failed, showing base plan", err);
    return plan;
  }
}

/**
 * A plan opened while a model is still settling generates once, sees "no
 * triangles" for every item, and draws one bounding-box footprint per element -
 * four segments each, no fills. Nothing asks again, so the drawing stays wrong
 * even though the model is fine a moment later.
 *
 * When a generation produced footprints instead of geometry, ask once more,
 * briefly and a bounded number of times, and stop as soon as a pass produces
 * real geometry. The importer's announcement covers the case where the plan is
 * already open; this covers the order people actually use, import first and
 * open the plan afterwards.
 */
const GEOMETRY_RETRY_DELAY_MS = 600;
const GEOMETRY_RETRY_LIMIT = 4;
let geometryRetries = 0;
let geometryRetryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleGeometryRetry(plan: PlanView): void {
  const missing = plan.stats?.fragmentNoGeometry ?? 0;
  const elements = plan.stats?.fragmentElements ?? 0;
  if (!missing || !elements || !isPlanViewVisible()) {
    geometryRetries = 0;
    return;
  }
  if (geometryRetries >= GEOMETRY_RETRY_LIMIT) return;
  if (geometryRetryTimer) clearTimeout(geometryRetryTimer);
  geometryRetryTimer = setTimeout(() => {
    geometryRetryTimer = null;
    geometryRetries++;
    void regenerate();
  }, GEOMETRY_RETRY_DELAY_MS);
}

async function regenerateNow() {
  if (generating) return;
  generating = true;
  loading.style.display = "flex";
  loadingBarInner.style.width = "0%";
  cancelHandle = { cancelled: false };

  try {
    // A level has one plan view and a sheet names it by id, so make that view
    // exist for the level being opened (never for every level of the model) and
    // repair seeded views whose level does not exist in this project. Done
    // before the crop sync so both resolve the same view.
    try {
      const levels = listAvailableLevels();
      for (const m of reconcilePlanViews(levels).merged) {
        rekeyCanonicalAnnotationViewId(m.from, m.to);
        rekeySheetViewportViewId(m.from, m.to);
      }
      const sel = levels[Number(levelSelect.value) || 0] ?? levels[0];
      if (sel?.id) ensurePlanViewForLevel(sel);
    } catch { /* view store unavailable - the crop id still works this session */ }
    // R14: adopt the stored crop for this level (once per level switch),
    // then crop the generated model to the live region + any scope box
    // applied to this view. The underlay is generated separately below
    // and stays uncropped at generation time — the visual crop clip in
    // renderPlan still applies to it.
    syncCropFromViewDef();
    // Batch 1: adopt this level's ViewDef scale / view range / detail
    // level before generating, so the plan is drawn with the view's own
    // settings (and a level switch never carries the last level's).
    syncPerViewFromViewDef();
    // The header names the bound view; refresh it here so a rename (or
    // a deletion, which clears the binding) is never stale on screen.
    try { updateWorkspaceTitle(); } catch { /* header not built yet */ }
    const cropViewId = currentPlanCropViewId();
    const liveCrop = getCropRegion(cropViewId);
    // R14: the effective crop for this view — the base generation and the
    // merged plan extras are cropped to the same boundary.
    const effectiveCrop = resolvePlanCrop({
      viewCrop: liveCrop.enabled
        ? { x: liveCrop.minX, y: liveCrop.minY, w: liveCrop.maxX - liveCrop.minX, h: liveCrop.maxY - liveCrop.minY }
        : null,
      scopeBoxes: scopeBoxesForWorkspace(),
    });
    const levels = listAvailableLevels();
    const levelSel = levels[Number(levelSelect.value) || 0] ?? levels[0];
    // A bound duplicate/dependent/RCP generates from ITS plan config:
    // its level elevation (the level control was synced to its level
    // on open) and, for an RCP, looking up instead of down.
    const boundView = workspaceOverrideView();
    const selected = boundView?.plan
      ? { ...levelSel, name: levelSel?.name ?? boundView.name, elevation: boundView.plan.levelElevation }
      : levelSel;
    // Plan regions cut at their own plane inside their outline; the workspace and
    // the sheet read the same store, so the two surfaces cannot disagree.
    // Keyed by annotation source, like the scene generator.
    const regionViewId = annoSourceViewId();
    const regionCut = planRegionCutPlaneAt(regionViewId, selected.elevation + cutHeight) ?? undefined;
    const regionTopCut = planRegionHighestCut(regionViewId);
    let plan = await generatePlanView({
      levelName: selected.name,
      levelElevation: selected.elevation,
      cutHeight,
      cutDepth: Math.max(planViewRangeDepth, Math.abs(planViewRangeBottom)), // include more authored geometry at this level
      // R10: the main regenerate path previously omitted the view-range
      // offsets, so the Top control was ignored here (bandHigh stayed at
      // the cut plane) while the soft-refresh and underlay paths passed
      // them. Pass them so all three paths honour the same view range.
      viewRangeTop: regionTopCut
        ? Math.max(planViewRangeTop, regionTopCut - selected.elevation)
        : planViewRangeTop,
      viewRangeBottom: planViewRangeBottom,
      viewDepth: planViewRangeDepth,
      includeOverhead: true,
      includeBelow: boundView?.kind !== "rcp",
      cutPlaneAt: regionCut,
      viewId: regionViewId,
      maxSegments: 250_000,
      crop: effectiveCrop,
      // The live canvas paints the view's Visibility/Graphics restyle (category
      // line colour and weight, filter emphasize): the same resolution the
      // sheet and the Views panel use.
      visibility: planVgVisibility(annoViewId()),
      signal: cancelHandle,
      onProgress: (p) => {
        loadingText.textContent = p.phase;
        loadingBarInner.style.width = `${Math.min(95, (p.current / Math.max(1, p.total)) * 100)}%`;
      },
    });
    if (cancelHandle.cancelled) return;
    plan = withPlanExtras(plan, selected.elevation, effectiveCrop);
    currentPlan = plan;
    // G9: Underlay "Below" — generate the level underneath (cached by
    // level + cut params) before the render so renderPlan can draw it.
    await refreshUnderlayPlan();
    try {
      const { getElements } = await import("./authoring");
      authoredCache = getElements();
    } catch { /* authored layer optional */ }
    // Preserve zoom/pan (BIM: regenerating plan does NOT fit — only explicit Fit / first open)
    if (!planViewUserAdjusted) {
      currentZoom = paperZoom();
      panX = 0;
      panY = 0;
    }
    renderPlan(plan);
    applyCadUnderlay();
    scheduleGeometryRetry(plan);
  } catch (err) {
    console.error("[plan] generation failed", err);
    uiAlert("Plan generation failed · see console. Check model is loaded.");
  } finally {
    generating = false;
    loading.style.display = "none";
    cancelHandle = null;
  }
}

/* -------------------------------------------------------------------------
   Level dropdown population
   ------------------------------------------------------------------------- */
function populateLevels() {
  const levels = listAvailableLevels();
  levelSelect.innerHTML = levels
    .map((l, i) => `<option value="${i}">${escapeHtml(l.name)} (+${fmtLength(l.elevation)})</option>`)
    .join("");
}

/* -------------------------------------------------------------------------
   Print / Export
   ------------------------------------------------------------------------- */
function printPlan() {
  if (!currentPlan) {
    uiAlert("Generate a plan first.");
    return;
  }
  const svgMarkup = svg.outerHTML;
  const html = `
    <!doctype html><html><head><title>Plan · ${currentPlan.level.name}</title>
    <style>
      body { margin:0; padding:16px; font:12px system-ui; background:#fff; }
      svg { width:100%; height:auto; max-height:calc(100vh - 60px); }
      @page { size: A3 landscape; margin: 8mm; }
    </style>
    </head><body>${svgMarkup}
    <script>window.onload = () => setTimeout(() => window.print(), 300);</script>
    </body></html>`;
  const w = window.open("", "_blank");
  if (!w) {
    uiAlert("Popup blocked. Allow popups to print.");
    return;
  }
  w.document.write(html);
  w.document.close();
}

function exportSvg() {
  if (!currentPlan) {
    uiAlert("Generate a plan first.");
    return;
  }
  // Build a clean SVG that keeps the current viewBox
  const svgMarkup = svg.outerHTML;
  const blob = new Blob(
    [`<?xml version="1.0" encoding="UTF-8"?>\n${svgMarkup}`],
    { type: "image/svg+xml" },
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `plan-${currentPlan.level.name.replace(/\s+/g, "_")}-${Date.now()}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 8000);
}

/* -------------------------------------------------------------------------
   Public
   ------------------------------------------------------------------------- */
/* -------------------------------------------------------------------------
   G12 (a) — dockable plan. The plan stays an SVG projection regenerated
   from the model, not a live view of the Three.js scene; docking only
   decides where the panel sits and how much screen the 3D viewport keeps.
   Geometry comes from src/modules/views/plan-dock.ts (pure, node-tested);
   this section applies it to the DOM. Tiled views (Revit WT) remain out of
   reach — there is no multi-view window system — so no WT control is added.
   ------------------------------------------------------------------------- */
let planDockMode: PlanDockMode = (() => {
  try {
    return parsePlanDockMode(localStorage.getItem(PLAN_DOCK_MODE_KEY));
  } catch {
    return "modal";
  }
})();

function persistPlanDockMode(): void {
  try {
    localStorage.setItem(PLAN_DOCK_MODE_KEY, planDockMode);
  } catch {
    /* storage unavailable — mode just does not persist */
  }
}

/** The 3D viewport host (`#viewport`, flex:1 in `#app`). */
function viewportHost(): HTMLElement | null {
  return (
    ((ctx as any).rightHost as HTMLElement | undefined) ??
    (document.getElementById("viewport") as HTMLElement | null)
  );
}

/** Resize the 3D renderer/camera to the (possibly margin-reserved) viewport. */
function resizeViewportForDock(): void {
  try {
    const world: any = (ctx as any).world;
    world?.renderer?.resize?.();
    world?.camera?.updateAspect?.();
    (ctx as any).cam?.updateClipping?.();
  } catch {
    /* renderer not ready yet — the resize listener covers it */
  }
}

function updateDockButtons(): void {
  dockBtn.textContent = planDockToggleLabel(planDockMode);
  dockBtn.title =
    planDockMode === "modal"
      ? "Dock the plan beside the 3D view"
      : "Return the plan to a full overlay";
  dockSideBtn.style.display = planDockMode === "modal" ? "none" : "";
  dockSideBtn.textContent = planDockSideLabel(planDockMode);
  dockSideBtn.title =
    planDockMode === "docked-right"
      ? "Move the docked plan to the bottom edge"
      : "Move the docked plan to the right edge";
}

/**
 * Apply the current dock mode: position the overlay and reserve the same
 * space as a margin on the 3D viewport host, so 3D resizes to share the
 * screen instead of being covered by the panel.
 */
function applyPlanDockLayout(): void {
  const ribbon = document.querySelector(".obs-ribbon") as HTMLElement | null;
  const ribbonH = ribbon ? ribbon.getBoundingClientRect().height : 88;
  const g = computePlanDockLayout(
    planDockMode,
    { width: window.innerWidth, height: window.innerHeight },
    ribbonH,
    PLAN_DOCK_DEFAULT_WIDTH_PX,
    undefined,
    document.documentElement.dir === "rtl" ? "rtl" : "ltr",
  );
  const o = g.overlay;
  overlay.style.top = o.top == null ? "" : `${o.top}px`;
  overlay.style.bottom = o.bottom == null ? "" : `${o.bottom}px`;
  overlay.style.left = o.left == null ? "" : `${o.left}px`;
  overlay.style.right = o.right == null ? "" : `${o.right}px`;
  overlay.style.width = o.width == null ? "" : `${o.width}px`;
  overlay.style.height = o.height == null ? "" : `${o.height}px`;
  overlay.dataset.planDockMode = planDockMode;
  const host = viewportHost();
  if (host) {
    host.style.marginInlineEnd = g.viewportMargin.inlineEnd
      ? `${g.viewportMargin.inlineEnd}px`
      : "";
    host.style.marginBottom = g.viewportMargin.bottom
      ? `${g.viewportMargin.bottom}px`
      : "";
    // Bottom reservation needs an explicit height as well: the host carries
    // height:100% (src/core/setup.ts), which defeats a bottom margin on the
    // flex cross axis — without this the 3D canvas stays full-height under
    // the docked plan instead of sharing the screen. (Inline-end
    // reservation works by margin alone: the host is flex:1 with no
    // explicit width.)
    // Measure from the host's real top: a percentage height resolves
    // against the middle workspace row, which stops at the 24 px status
    // bar, while the bottom-docked overlay runs to the viewport bottom —
    // calc(100% - X) left exactly that 24 px strip of canvas under the
    // plan (measured: viewport bottom 372 vs plan top 396).
    const hostTop = host.getBoundingClientRect().top;
    host.style.height = g.viewportMargin.bottom
      ? `${Math.max(120, Math.round(window.innerHeight - hostTop - g.viewportMargin.bottom))}px`
      : "";
  }
  updateDockButtons();
  resizeViewportForDock();
}

function clearDockViewportMargins(): void {
  const host = viewportHost();
  if (host) {
    host.style.marginInlineEnd = "";
    host.style.marginBottom = "";
    host.style.height = "";
  }
  resizeViewportForDock();
}

function setPlanDockMode(mode: PlanDockMode): void {
  planDockMode = parsePlanDockMode(mode);
  persistPlanDockMode();
  if (isPlanViewVisible()) {
    applyPlanDockLayout();
    updatePlanRendererPause();
  } else {
    updateDockButtons();
  }
}

function layoutUnderRibbon() {
  // Measure ribbon so plan viewport sits exactly under tabs (like BIM).
  // Respects minimized (flat) ribbon: only tabs height remains.
  // Docked modes keep the same ribbon offset; the dock model owns the rest.
  applyPlanDockLayout();
}

// Keep plan aligned when ribbon is minimized / restored
window.addEventListener("obs-ribbon-resize", () => {
  if (isPlanViewVisible()) layoutUnderRibbon();
});
window.addEventListener("resize", () => {
  if (isPlanViewVisible()) layoutUnderRibbon();
});

/**
 * Perf/lifecycle: the plan overlay covers the whole 3D viewport, so a
 * continuously rendered hidden scene is pure GPU/CPU waste (measured: the
 * software-GL 3D loop monopolized the main thread and cost the 2D plan a
 * ~28× pointer-latency regression). Pause the renderer while the plan is
 * open, resume on close. OBC SimpleRenderer renders in AUTO mode whenever
 * enabled; pausing is safe because nothing under the overlay is visible.
 *
 * The pause is a captured guard (core/renderer-lifecycle.ts pauseRenderLoop):
 * if the import queue paused the loop first, the plan's pause/restore is a
 * no-op and the import's restore decides — the 3D loop never runs under the
 * plan overlay, and the plan never re-enables it mid-import.
 */
let planRendererRestore: (() => void) | null = null;
function setPlanRenderer3d(enabled: boolean): void {
  if (enabled) {
    try { planRendererRestore?.(); } catch { /* */ }
    planRendererRestore = null;
  } else if (!planRendererRestore) {
    try { planRendererRestore = pauseRenderLoop((ctx.world as any)?.renderer); }
    catch { /* */ }
  }
}

/**
 * G12 (a): pause the 3D loop only while the plan COVERS the 3D viewport
 * (modal mode). Docked, the 3D view stays visible beside the plan, so the
 * loop must keep running.
 */
function updatePlanRendererPause(): void {
  setPlanRenderer3d(!(isPlanViewVisible() && planDockMode === "modal"));
}


/** Dock the shared 3D AI agent engine inside the Floor Plan (2D) surface. */
function togglePlanAi(): void {
  try {
    if (isAiChatVisible() && isAiChatPlanHosted()) {
      closeAiChat();
      return;
    }
    openAiChatInHost(overlay, { storageId: "ai-chat-plan", context: "plan" });
  } catch (err) {
    console.warn("[plan] AI open failed", err);
  }
}

export function togglePlanView() {
  const visible = overlay.style.display === "flex";
  if (visible) {
    try { if (isAiChatPlanHosted()) releaseAiChatToDefaultHost(); } catch { /* */ }
  overlay.style.display = "none";
    clearDockViewportMargins();
    updatePlanRendererPause();
    try {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "3D View", kind: "info" },
      }));
    } catch { /* */ }
  } else {
    layoutUnderRibbon();
    overlay.style.display = "flex";
    updatePlanRendererPause();
    // populateLevels rebuilds the options (selection resets): restore
    // the level that was showing, or the bound view's level (Batch 2b)
    // so closing and reopening returns to the same view.
    const prevLevelIndex = levelSelect.value;
    populateLevels();
    const boundOnOpen = workspaceOverrideView();
    const boundLevelIndex = boundOnOpen
      ? levelIndexForPlanView(boundOnOpen, listAvailableLevels())
      : -1;
    if (boundLevelIndex >= 0) levelSelect.value = String(boundLevelIndex);
    else if (prevLevelIndex) levelSelect.value = prevLevelIndex;
    try { updateWorkspaceTitle(); } catch { /* header not built yet */ }
    // units.boot() reads the saved unit config without emitting, after this panel was built; refresh on open.
    cutLabel.textContent = `Cut: ${fmtLength(cutHeight)}`;
    if (planPropsHeader.textContent?.includes("View Properties")) renderPlanViewProperties();
    syncPlanLenInputs();
    unitSelect.value = getDimensionStyle().unit;
    // G9: the open plan is the active view, so the View tab Crop buttons
    // (which follow the active view) act on this plan.
    setCropActiveView(currentPlanCropViewId());
    // Reopening re-adopts the view's scale/range/detail: they may have
    // been changed in the Views panel / VG dialog while this panel was
    // closed, and the level-switch sync key would otherwise skip it.
    lastPerViewSyncViewId = null;
    planMode = "select";
    planDrawStart = null;
    planChain = [];
    canvasWrap.style.cursor = "default";
    toolHint.textContent = "Modify | Select · click object · drag box · Tab cycles overlapping · Delete · Ctrl+Z";
    // Sync from 3D model into 2D. A keynote armed in the Keynotes panel before
    // the plan was opened must survive the open: opening resets the tool to
    // select, so re-arm once the plan has regenerated, otherwise the user's
    // Place tag looks like it did nothing and their next click only selects.
    void regenerate().then(() => {
      try { if (getToolKeynote()) toolState.setTool("keynote"); } catch { /* */ }
    });
    renderPlanProperties();
    try {
      const binding = workspaceBinding();
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: {
          message: binding.isOverride && binding.view
            ? `${planWorkspaceTitle(binding.view, binding.primary)} · Properties on the left · changing Level returns to the canonical plan`
            : "Floor Plan · Properties on the left · ribbon tools model in plan",
          kind: "success",
        },
      }));
    } catch { /* */ }
  }
}

/**
 * Open one specific plan / ceiling-plan view in the Plan Workspace
 * (Batch 2b) — a duplicate, a dependent, or any stored plan/RCP, not
 * just the level's canonical plan. The workspace binds to that view:
 * crop, scale, view range, plan options, phase, orientation, VG,
 * hidden lists and grid bubbles are the view's own; annotation draws
 * from (and edits write to) its annotation source, so a dependent
 * edits its primary's detailing in place. The Level control syncs to
 * the view's level; picking a Level by hand afterwards returns to
 * that level's canonical plan. Non-plan kinds and views whose level
 * is not in this project are refused with the reason, opening
 * nothing. Returns whether the view opened.
 */
export function openPlanViewInWorkspace(viewId: string): boolean {
  const toast = (message: string, kind: "success" | "warn") => {
    try {
      window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } }));
    } catch { /* */ }
  };
  let view: ReturnType<typeof getView> = null;
  try { view = getView(viewId); } catch { /* store unavailable */ }
  const refusal = planWorkspaceRefusal(view);
  if (refusal || !view) {
    toast(refusal ?? "That view cannot open in the Plan Workspace.", "warn");
    return false;
  }
  const levels = listAvailableLevels();
  const levelIndex = levelIndexForPlanView(view, levels);
  if (levelIndex < 0) {
    toast(
      `"${view.name}" is bound to a level that is not in this project — bind it to a level in the Views panel first, then open it here.`,
      "warn",
    );
    return false;
  }
  workspaceOverrideViewId = view.id;
  // Re-adopt crop/scale/range/VG from this view even if it was the
  // view already showing (external edits while it was closed).
  lastCropSyncViewId = null;
  lastPerViewSyncViewId = null;
  if (!isPlanViewVisible()) togglePlanView();
  populateLevels();
  levelSelect.value = String(levelIndex);
  setCropActiveView(currentPlanCropViewId());
  try { updateWorkspaceTitle(); } catch { /* header not built yet */ }
  applyPlanOrientation();
  planMode = "select";
  planDrawStart = null;
  planChain = [];
  void regenerate();
  renderPlanProperties();
  const binding = workspaceBinding();
  const message = `${planWorkspaceTitle(view, binding.primary)} — open in Plan Workspace`
    + (binding.isDependent
      ? "; annotation edits write to the primary's detailing"
      : "; this view's own annotation, crop and graphics")
    + ". Changing Level returns to the canonical plan.";
  footerStatus(message);
  toast(message, "success");
  return true;
}

/** What the plan's instrumentation reports: numbers only, no live arrays. */
export interface PlanStatsSnapshot {
  generatedAt: number;
  levelName: string;
  levelElevation: number;
  cutElevation: number;
  truncated: boolean;
  segments: number;
  fills: number;
  stats: NonNullable<PlanView["stats"]>;
}

/**
 * Read-only accessor for the plan the panel last generated.
 *
 * The generator builds a stats object (authored and fragment element counts,
 * segments, fills, open chains, skipped duplicate items, truncated) and hands it
 * to the panel, where it used to stay inside a closure - so the only way to ask
 * "did the imported model actually produce fills?" was to count SVG polygons.
 * This returns a copy of those numbers, never the plan itself, so a caller
 * cannot mutate what is on screen.
 *
 * Documented read path: `ctx.features.planInspect.stats()` (installed by
 * setupPlanViewPanel), reachable from the page as
 * `__OBS_CTX__.features.planInspect.stats()`. Returns null before the first
 * successful generation.
 */
export function getPlanStats(): PlanStatsSnapshot | null {
  const plan = currentPlan;
  if (!plan) return null;
  return {
    generatedAt: plan.generatedAt,
    levelName: plan.level?.name ?? "",
    levelElevation: plan.level?.elevation ?? 0,
    cutElevation: plan.cutElevation,
    truncated: !!plan.truncated,
    segments: plan.segments?.length ?? 0,
    fills: plan.fills?.length ?? 0,
    stats: { ...(plan.stats ?? {}) } as NonNullable<PlanView["stats"]>,
  };
}

/** One model's triangle availability, as the plan sees it. */
export interface PlanDiagModel {
  modelId: string;
  hasObject: boolean;
  objectChildren: number;
  /** Kind of the first few children: type, whether it is a mesh, whether it has
   *  a position attribute. Tells a shallow walk over groups from a real mesh. */
  childKinds: string[];
  items: number;
  /** The first ids the worker reports, to compare with the id we ask for. */
  firstIds: number[];
  /** The first id this diag asked getElementTriangles about. */
  firstProbeId: number | null;
  sampled: number;
  withTriangles: number;
  withoutTriangles: number;
  reasons: Record<string, number>;
  /** Errors thrown by getElementTriangles, which the reason recorder never sees. */
  errors: Record<string, number>;
  /** Probes whose triangles came from the model's geometry API, not the scene walk. */
  viaApi: number;
}

export interface PlanDiag {
  plan: PlanStatsSnapshot | null;
  /** True while any import task is still converting or linking. */
  importBusy: boolean;
  /** One entry per import task still in flight, so a diag taken mid-import is
   *  never read as if it were taken after the import finalized. */
  importing: Array<{ file: string; phase: string; status: string }>;
  models: PlanDiagModel[];
}

/**
 * Why a plan has no fills, answered without counting polygons.
 *
 * The plan reads an imported model's geometry by walking the model's three.js
 * object (getElementTriangles). When that walk finds nothing it draws one
 * bounding-box footprint per item - four segments each - and the drawing looks
 * like an empty plan. This reports, per model, whether the object has children
 * at all, how many items the worker reports, and for a sample of items whether
 * triangles come back and, if not, the recorded reason.
 *
 * Read it from the page as `__OBS_CTX__.features.planInspect.diag()`. It is a
 * measurement, not a fix: it exists so the next report says which of those it
 * was instead of "the plan is empty".
 */
export async function getPlanDiag(sampleSize = 8): Promise<PlanDiag> {
  const models: PlanDiagModel[] = [];
  let list: any = null;
  try {
    list = (ctx.fragments as any)?.list;
  } catch {
    list = null;
  }
  if (list && typeof list[Symbol.iterator] === "function") {
    for (const [modelId, model] of list as Iterable<[string, any]>) {
      const kids: any[] = model?.object?.children ?? [];
      const entry: PlanDiagModel = {
        modelId: String(modelId),
        hasObject: !!model?.object,
        objectChildren: kids.length,
        childKinds: kids.slice(0, 6).map((c: any) =>
          `${c?.type ?? "?"}${c?.isMesh ? "/mesh" : ""}${c?.geometry?.attributes?.position ? "/pos" : ""}${c?.children?.length ? `/kids:${c.children.length}` : ""}`),
        items: 0,
        firstIds: [],
        firstProbeId: null,
        sampled: 0,
        withTriangles: 0,
        withoutTriangles: 0,
        reasons: {},
        errors: {},
        viaApi: 0,
      };
      try {
        const ids: number[] = (await model.getItemsIdsWithGeometry?.()) ?? [];
        entry.items = ids.length;
        entry.firstIds = ids.slice(0, 5);
        // Stride across the whole list, never the first N: if ranges are missing
        // per item, the leading items can all look healthy while the rest are
        // empty. Then add the largest element by box volume, which is the one
        // most likely to trip the per-item triangle cap - the other way an item
        // can answer "no triangles".
        const step = Math.max(1, Math.floor(ids.length / Math.max(1, sampleSize)));
        const probes: number[] = [];
        for (let i = 0; i < ids.length && probes.length < sampleSize; i += step) probes.push(i);
        if (ids.length > 1) probes.push(ids.length - 1);
        try {
          const boxes: any[] = (await model.getBoxes?.(ids)) ?? [];
          let biggest = -1, biggestVol = -1;
          for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            const sz = b?.getSize?.();
            const vol = sz ? Math.abs(sz.x * sz.y * sz.z) : -1;
            if (vol > biggestVol) { biggestVol = vol; biggest = i; }
          }
          if (biggest >= 0 && !probes.includes(biggest)) probes.push(biggest);
        } catch { /* boxes are a convenience, not a requirement */ }
        for (const i of probes) {
          if (!ids[i]) continue;
          entry.sampled++;
          if (entry.firstProbeId === null) entry.firstProbeId = ids[i];
          let tris: any = null;
          try {
            tris = getElementTriangles(model.object, ids[i]);
          } catch (err: any) {
            // A throw inside the walk never reaches the reason recorder, so it
            // lands as "unknown" - record it here, it is the whole answer.
            const key = `${err?.name ?? "Error"}: ${String(err?.message ?? err).slice(0, 120)}`;
            entry.errors[key] = (entry.errors[key] ?? 0) + 1;
            tris = null;
          }
          if (tris && tris.length) entry.withTriangles++;
          else {
            // The scene walk finding nothing is not the same as the element
            // having no geometry: Fragments 3.x keeps it in tile samples. Ask
            // the model's API so the diag reports what the plan can draw.
            const api = await extractElementGeometry(model, ids[i], String(entry.modelId), { quiet: true });
            if (api.ok && api.tris.length) {
              entry.viaApi++;
              continue;
            }
            entry.withoutTriangles++;
            const why = getNoTriangleReason(model.object, ids[i]) ?? "unknown";
            entry.reasons[why] = (entry.reasons[why] ?? 0) + 1;
          }
        }
      } catch {
        /* a model that cannot answer is reported with items: 0 */
      }
      models.push(entry);
    }
  }
  // A diag taken mid-import and one taken after finalize are different
  // measurements: mid-import the model's geometry is being written, and the
  // plan can see triangles that are gone (or not yet attached) a moment later.
  const importing: Array<{ file: string; phase: string; status: string }> = [];
  try {
    const phases = (ctx.features as any)?.importer?.lastImportPhases?.() ?? [];
    for (const p of phases as any[]) {
      const status = String(p?.status ?? "");
      if (status && !/done|failed|cancelled/i.test(status)) {
        importing.push({ file: String(p?.file ?? ""), phase: String(p?.phase ?? ""), status });
      }
    }
  } catch {
    /* importer not ready */
  }
  return { plan: getPlanStats(), importBusy: importing.length > 0, importing, models };
}

/** One element's outline pipeline, counted stage by stage. */
export interface PlanOutlineDiag {
  modelId: string;
  itemId: number | null;
  cutElevation: number;
  band: [number, number];
  triangles: number;
  /** Triangles the plan's band filter accepts. */
  accepted: number;
  /** Edges the 3D parity count keeps as boundaries. */
  boundary: number;
  /** Edges it drops because two triangles share them. */
  interior: number;
  /** Boundary edges whose projection is shorter than the plan's minimum. */
  degenerate: number;
  /** Boundary edges whose 2D line another edge already draws. */
  duplicate: number;
  cutFills: number;
  cutOutline: number;
  openChains: number;
  /** Boundary edges dropped because a poché fill covers their midpoint. */
  coveredByFill: number;
  /** Distinct lines left to draw after every filter. */
  drawn: number;
  /** The id whose geometry was actually measured (equals itemId unless it was resolved). */
  measuredItemId: number | null;
  /** Where the measured triangles came from: "ranges" = this element's own,
   *  "api" = the model's geometry API, "none" = nothing measurable. */
  geometrySource: "ranges" | "api" | "none";
  /** Hash of the measured triangles, so two ids returning the same data are visible. */
  geometrySignature: string | null;
  longest: Array<{ x1: number; z1: number; x2: number; z2: number; len: number }>;
}

/**
 * Outline diagnostic for one element: where its lines come from and what each
 * stage removes.
 *
 * The plan's segments go through four filters (band accept, 3D parity, the 5 mm
 * projection minimum, fill coverage) and a count of what is on screen cannot say
 * which one took a line. This reports the stages in order for a single element,
 * so a missing line is attributable instead of guessed.
 *
 * Read it as `__OBS_CTX__.features.planInspect.outlineDiag(itemId?)`. No UI, no
 * window global, and it never mutates the plan: a measurement, not a fix.
 */
export async function getPlanOutlineDiag(itemId?: number): Promise<PlanOutlineDiag | null> {
  const plan = currentPlan;
  const cutY = plan?.cutElevation ?? 1.2;
  const bandLow = cutY - 0.6, bandHigh = cutY + 0.6;
  let list: any = null;
  try {
    list = (ctx.fragments as any)?.list ?? null;
  } catch {
    list = null;
  }
  if (!list || typeof list[Symbol.iterator] !== "function") return null;
  for (const [modelId, model] of list as Iterable<[string, any]>) {
    let ids: number[] = [];
    try {
      ids = (await model.getItemsIdsWithGeometry?.()) ?? [];
    } catch {
      continue;
    }
    if (!ids.length) continue;
    let target = itemId ?? null;
    if (target == null) {
      // The largest element by box volume: on a building that is a slab or a
      // long wall, which is what the drawing is mostly made of.
      try {
        const boxes: any[] = (await model.getBoxes?.(ids)) ?? [];
        let best = -1, bestVol = -1;
        for (let i = 0; i < boxes.length; i++) {
          const sz = boxes[i]?.getSize?.();
          const vol = sz ? Math.abs(sz.x * sz.y * sz.z) : -1;
          if (vol > bestVol) { bestVol = vol; best = i; }
        }
        target = best >= 0 ? ids[best] : ids[0];
      } catch {
        target = ids[0];
      }
    }
    if (target == null) return null;
    // The probe refuses whole-mesh triangles as one element's geometry: on a
    // merged tile with no per-element id ranges `getElementTriangles` returns
    // the tile for every id, and reporting that under 56 different ids is how
    // this diagnostic lied. Without ranges we ask the model's geometry API.
    const probe = probeElementTriangles(model.object, target);
    let tris: any = probe.tris;
    let geometrySource: "ranges" | "api" | "none" = probe.source === "ranges" ? "ranges" : "none";
    if (!tris || !tris.length) {
      const api = await extractElementGeometry(model, target, String(modelId), { quiet: true });
      tris = api.ok && api.tris.length ? api.tris : null;
      geometrySource = tris ? "api" : "none";
    }
    const out: PlanOutlineDiag = {
      modelId: String(modelId), itemId: target, cutElevation: cutY, band: [bandLow, bandHigh],
      triangles: tris ? tris.length : 0, accepted: 0, boundary: 0, interior: 0,
      degenerate: 0, duplicate: 0, cutFills: 0, cutOutline: 0, openChains: 0,
      coveredByFill: 0, drawn: 0, longest: [],
      measuredItemId: target, geometrySource, geometrySignature: triangleSignature(tris),
    };
    if (!tris || !tris.length) return out;
    const cut = fragmentCutFills(tris, { cutY, bandLow, bandHigh });
    const skipCrossing = cut.outline.length > 0 && cut.openChains === 0;
    const accepted = (t: any) => {
      const minY = Math.min(t[1], t[4], t[7]);
      const maxY = Math.max(t[1], t[4], t[7]);
      if (maxY < bandLow || minY > bandHigh) return false;
      if (skipCrossing && minY < cutY && maxY > cutY) return false;
      return true;
    };
    for (const t of tris as any[]) if (t && t.length >= 9 && accepted(t)) out.accepted++;
    const proj = projectedBoundaryEdges(tris, accepted);
    out.boundary = proj.boundary.length;
    out.interior = proj.interior;
    out.degenerate = proj.degenerate;
    out.duplicate = proj.duplicate;
    out.cutFills = cut.fills.length;
    out.cutOutline = cut.outline.length;
    out.openChains = cut.openChains;
    const covered = dropSegmentsInsideFills(
      proj.boundary.map((e) => ({ ...e, kind: "cut" })), cut.fills.map((points) => ({ points })), "cut",
    );
    out.coveredByFill = covered.dropped;
    out.drawn = covered.kept.length;
    out.longest = covered.kept
      .map((e) => ({ x1: e.x1, z1: e.z1, x2: e.x2, z2: e.z2, len: Math.hypot(e.x2 - e.x1, e.z2 - e.z1) }))
      .sort((a, b) => b.len - a.len)
      .slice(0, 8)
      .map((e) => ({ ...e, len: Math.round(e.len * 1000) / 1000 }));
    return out;
  }
  return null;
}

export function isPlanViewVisible() {
  return overlay.style.display === "flex";
}

/** Called when user picks Architecture Wall etc. while plan is open. */
/**
 * Arm a plan tool. Returns true when the plan claimed the tool; false
 * when it rejected it (plan closed, view-only, review mode, a tool that
 * only exists in 3D, or an unknown id) — in which case the specific
 * reason has already been shown here and the caller must not toast
 * success over it (Batch 0c: no command may claim success and do
 * nothing; the ribbon used to toast "draw in Floor Plan" for the 20
 * tool ids that had no plan branch and only warned "unknown tool").
 */
export function setPlanToolFromRibbon(tool: string): boolean {
  if (!isPlanViewVisible()) return false;
  planCopyArmed = false; // re-armed below only by the copy tool
  planRotateArmed = false; // likewise for rotate
  planMirrorArmed = false;
  planOffsetArmed = false;
  planFilletFirst = null;
  planArrayArmed = false;
  planArrayStart = null;
  planMirrorStart = null;
  planRotatePts = [];
  planCopyStart = null;
  // View-only share link: only navigation and selection may start. Every
  // other branch below writes the document (walls, points, dimensions,
  // tags, moves). The server enforces the role; this keeps the UI honest.
  if (isViewOnly() && tool !== "select" && tool !== "pan" && tool !== "navigate") {
    try {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "View-only share link — editing is disabled for this link.", kind: "error" },
      }));
    } catch { /* */ }
    return false;
  }
  // Review mode (differentiation item 8) is view-only: select / pan /
  // navigate only. ("measure" is a dimension alias, not a read-only tool.)
  if (isReviewMode() && tool !== "select" && tool !== "pan" && tool !== "navigate") {
    notify("warn", "Review mode is view-only — add an issue instead of editing the model.");
    return false;
  }
  planDrawStart = null;
  planSnap = null;
  // G14: switching tools disarms an armed snap override (one-shot, and
  // the override belongs to the tool it was armed under).
  planSnapOverride.clear();
  clearPlanOverrideKeyBuffer();
  const linear = [
    "wall", "beam", "strip", "duct", "pipe", "cable-tray", "conduit", "mline",
    "brace", "truss", "insulation",
    // Batch 0c: ribbon runs whose 3D tool is an alias of a plan linear
    // kind (authoring TOOL_ALIASES maps them the same way in 3D), so the
    // plan draws the same real run instead of warning "unknown tool".
    "flex-duct", "sprinkler-main", "wire",
  ];
  // Insulation is deliberately absent: planLinearType stays "insulation"
  // so createAuthoredLinear draws it as an mline with the batting style.
  const linearAlias: Record<string, LinearKind> = {
    brace: "beam", truss: "beam",
    "flex-duct": "duct", "sprinkler-main": "pipe", "wire": "conduit",
  };
  // Ribbon tools with no plan placement: datum/area/vertical tools the
  // plan engine cannot create. Curtain wall is here because the plan
  // linear engine has no curtain-wall kind — drawing a plain wall and
  // calling it a curtain wall would be a fake. These warn honestly
  // instead of arming nothing under a success toast.
  const planThreeDOnly = new Set([
    "slab", "grid", "level", "ref-plane", "shaft", "ramp", "curtain-wall",
  ]);
  const points: Record<string, { type: PointKind; preset?: string }> = {
    column: { type: "column" },
    footing: { type: "footing" },
    pile: { type: "footing" },
    equipment: { type: "equipment" },
    terminal: { type: "equipment", preset: "air-terminal" },
    accessory: { type: "equipment" },
    fitting: { type: "equipment", preset: "fitting" },
    elbow: { type: "equipment", preset: "elbow" },
    tee: { type: "equipment", preset: "tee" },
    cross: { type: "equipment", preset: "cross" },
    flex: { type: "equipment" },
    equip: { type: "equipment" },
    fixture: { type: "equipment" },
    pump: { type: "equipment", preset: "pump" },
    main: { type: "equipment" },
    outlet: { type: "equipment", preset: "outlet" },
    switch: { type: "equipment", preset: "switch" },
    panel: { type: "equipment", preset: "panel" },
    "junction-box": { type: "equipment", preset: "junction-box" },
    "lighting-fixture": { type: "equipment", preset: "lighting-fixture" },
    sprinkler: { type: "equipment", preset: "sprinkler" },
    "air-terminal": { type: "equipment", preset: "air-terminal" },
    transformer: { type: "equipment", preset: "transformer" },
    generator: { type: "equipment", preset: "generator" },
    // door/window are HOSTED elements (authored as type "door"/"window" on a
    // wall) — never generic equipment. createAuthoredPoint routes them to
    // authoring.addHostedOpening, which finds the wall under the click, hosts
    // the element and lets the wall poché / swing symbol / 3D cut / schedules
    // all see it. The old { type: "equipment", preset: "door" } mapping broke
    // every one of those consumers.
    door: { type: "door" },
    window: { type: "window" },
    // Plain wall opening: a hole with no frame or panel. Reuses the hosted
    // path so it cuts the wall in plan and in 3D like a door/window does.
    opening: { type: "opening" },
    // Batch 0c: MEP accessories / fixtures / fittings the ribbon sends
    // that had no plan branch. Accessories and fixtures place real
    // equipment carrying the preset as its category/family (the same
    // element the 3D tool places); fittings place a real fitting on
    // their parent run kind via createAuthoredPoint.
    "duct-accessory": { type: "equipment", preset: "duct-accessory" },
    "pipe-accessory": { type: "equipment", preset: "pipe-accessory" },
    "plumbing-fixture": { type: "equipment", preset: "plumbing-fixture" },
    "emergency-light": { type: "equipment", preset: "emergency-light" },
    "fire-pump": { type: "equipment", preset: "fire-pump" },
    "lighting-switch": { type: "equipment", preset: "lighting-switch" },
    "duct-fitting": { type: "equipment", preset: "fitting" },
    "pipe-fitting": { type: "equipment", preset: "fitting" },
    "conduit-fitting": { type: "equipment", preset: "fitting" },
    "cable-tray-fitting": { type: "equipment", preset: "fitting" },
  };
  // Parent run kind for a manual fitting (createAuthoredPoint reads
  // planLinearType to decide what the fitting connects to).
  const fittingParent: Record<string, LinearKind> = {
    "duct-fitting": "duct", "pipe-fitting": "pipe",
    "conduit-fitting": "conduit", "cable-tray-fitting": "cable-tray",
  };
  // Remember for Backspace repeat
  try {
    import("./authoring").then((m) => {
      if (tool && tool !== "select") m.setLastCommand?.(tool);
    }).catch(() => {});
  } catch { /* */ }

  if (tool === "room") {
    // Room placement inside the plan: click inside an enclosed wall loop,
    // detected from the walls the level's cut plane passes through (the same
    // detection the 3D Room tool uses). The ribbon Room button routes here
    // whenever the plan is open.
    planMode = "room";
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Modify | Place Room · click inside an enclosed wall loop · Esc cancel";
    footerStatus("Room: click inside walls to place a room · Esc cancel");
    setPlanSelectedElement(null);
    renderPlanProperties();
    try { showWallOpts(false); } catch { /* */ }
    return true;
  }
  if (planThreeDOnly.has(tool)) {
    notify("warn", `${tool} is 3D only — switch to 3D to place it`);
    return false;
  }
  if (linear.includes(tool)) {
    planMode = "linear";
    planLinearType = linearAlias[tool] ?? (tool as LinearKind);
    planChain = [];
    planDrawStart = null;
    applyDefaultSizeForTool(linearAlias[tool] ?? tool);
    canvasWrap.style.cursor = "crosshair";
    // BIM Place order: Type active ? click start ? click end ? continue chain
    toolHint.textContent = `${domT("Modify | Place")} ${tool} · ${domT("Enter finish path · Esc cancel · Space repeat")}`;
    footerStatus(`${domT("Place")} ${tool}: ${domT("click to enter start point · snaps ON")}`);
    setPlanSelectedElement(null);
    renderPlanProperties();
    try {
      // Show wall location-line / chain only for walls; always show W/H/Elev for linear
      showWallOpts(tool === "wall");
    } catch { /* */ }
  } else if (points[tool]) {
    planMode = "point";
    planPointType = points[tool].type;
    planPointPreset = points[tool].preset ?? null;
    if (fittingParent[tool]) planLinearType = fittingParent[tool];
    // Seed the tool size from the type defaults so the panel's Width / Height
    // are the values this tool will place with.
    applyDefaultSizeForTool(tool);
    canvasWrap.style.cursor = "crosshair";
    const hosted = planPointType === "door" || planPointType === "window" || planPointType === "opening";
    toolHint.textContent = hosted
      ? `${tool} · click ON a wall to insert (hosted) · Esc cancel`
      : `${tool} · click to place · Esc cancel · Backspace repeat`;
    footerStatus(hosted
      ? `Plan ${tool}: click on a wall to insert`
      : `Plan ${tool}: click to place`);
    setPlanSelectedElement(null);
    renderPlanProperties();
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "pan" || tool === "navigate") {
    // BIM Pan: only changes navigation mode — NEVER resets zoom/fit
    planMode = "navigate";
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "grab";
    toolHint.textContent = "Pan · drag to pan · wheel zoom · view kept";
    footerStatus("Pan mode · view is not reset");
    try { showWallOpts(false); } catch { /* */ }
    setPlanSelectedElement(null);
    renderPlanProperties();
  } else if (tool === "copy") {
    planMode = "move";
    planCopyArmed = true;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "copy";
    toolHint.textContent = "Modify | Copy · drag selected elements from a base point to the target";
    footerStatus(planSelectedIds.size ? `Copy ${planSelectedIds.size} element(s) · drag base to target` : "Select elements first, then Copy");
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "array") {
    planMode = "move";
    planArrayArmed = true;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = `Modify | Array · click a base point, then a second point: ${PLAN_ARRAY_COPIES} linear copies are placed at that spacing`;
    footerStatus(planSelectedIds.size ? `Array ${planSelectedIds.size} element(s) · click the base point` : "Select elements first, then Array");
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "fillet") {
    planMode = "fillet";
    planFilletFirst = null;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Modify | Fillet \u00b7 type a radius then Enter \u00b7 click the two wall ends to keep";
    footerStatus(`Fillet radius ${planFilletRadius.toFixed(3)} m \u2014 click the first wall near the end to keep`);
    try { showWallOpts(false); } catch { /* */ }
    setPlanSelectedElement(null);
    renderPlanProperties();
  } else if (tool === "offset") {
    planMode = "move";
    planOffsetArmed = true;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Modify | Offset · click on the side and at the distance for the copy of the selected line elements";
    footerStatus(planSelectedIds.size ? `Offset ${planSelectedIds.size} element(s) · click the side and distance` : "Select line elements first, then Offset");
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "mirror") {
    planMode = "move";
    planMirrorArmed = true;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Modify | Mirror · click two points for the axis, a mirrored copy is placed";
    footerStatus(planSelectedIds.size ? `Mirror ${planSelectedIds.size} element(s) · click the first axis point` : "Select elements first, then Mirror");
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "rotate") {
    planMode = "move";
    planRotateArmed = true;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Modify | Rotate · click the centre, then the start ray, then the end ray";
    footerStatus(planSelectedIds.size ? `Rotate ${planSelectedIds.size} element(s) · click the centre` : "Select elements first, then Rotate");
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "select") {
    planMode = "select";
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "default";
    toolHint.textContent = "Modify | Select · click · drag box · Ctrl add · Delete remove";
    footerStatus("Select · ready · L?R window · R?L crossing");
    try { showWallOpts(false); } catch { /* */ }
  } else if (verbForTool(tool)) {
    // R5: the remaining plan modify verbs ride the Views-panel tool state
    // machine — the plan canvas forwards picks to it (mousedown handler
    // above), so one implementation serves both plan surfaces. Copy /
    // Mirror / Rotate / Offset never reach here: the main canvas has its
    // own working tools for them (#456/#459/#461/#463) in the branches
    // above. planMode stays "select" — the tool state carries the mode,
    // and Esc disarms it via cancelAllPlan below.
    const verb = verbForTool(tool)!;
    const meta = PLAN_MODIFY_VERBS.find((v) => v.verb === verb)!;
    if (meta.needsSelection && !planSelectedIds.size) {
      planMode = "select";
      planChain = [];
      planDrawStart = null;
      canvasWrap.style.cursor = "default";
      toolHint.textContent = "Modify | Select · click · drag box · Ctrl add · Delete remove";
      footerStatus(`Select elements first, then ${meta.label}`);
      try { showWallOpts(false); } catch { /* */ }
      return false;
    }
    toolState.setSelection([...planSelectedIds]);
    toolState.setTool(tool as ActiveTool);
    if (toolState.active !== tool) return false; // refused (view-only / review)
    planMode = "select";
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = `Modify | ${meta.label} · ${toolState.getHint()}`;
    footerStatus(toolState.getHint());
    try { showWallOpts(false); } catch { /* */ }
  } else if (tool === "move") {
    planMode = "move";
    planCopyArmed = false;
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "move";
    toolHint.textContent = "Modify | Move · drag selected elements in plan";
    footerStatus(planSelectedIds.size ? `Move ${planSelectedIds.size} element(s) · drag` : "Select elements first, then Move");
    try { showWallOpts(false); } catch { /* */ }
  } else if (
    tool === "dim-aligned" || tool === "measure" ||
    tool === "dim-linear" || tool === "dim-horizontal" || tool === "dim-vertical" ||
    tool === "dim-angular" || tool === "dim-radial" || tool === "dim-diameter" ||
    tool === "dim-arc" || tool === "arc-length" ||
    tool === "spot-elev" || tool === "elevation" ||
    tool === "spot-coord" || tool === "coordinate" ||
    tool === "dim-continuous" || tool === "dim-baseline" || tool === "dim-slope" ||
    tool === "dim-ordinate"
  ) {
    planMode = "dim";
    planDimChainPts = [];
    planAutoPick = null;
    planDrawStart = null;
    planDimStartRef = null;
    planDimSeg1 = null;
    planDimArcPts = [];
    planDimOrdinateOrigin = null;
    planChain = [];
    canvasWrap.style.cursor = "crosshair";
    try { showWallOpts(false); } catch { /* */ }

    if (tool === "dim-linear" || tool === "dim-horizontal" || tool === "dim-vertical") {
      planDimStyle = "linear";
      toolHint.textContent = "Modify | Place Linear Dimension · 2 boundaries · H/V";
      footerStatus("Linear: pick first model boundary");
    } else if (tool === "dim-angular") {
      planDimStyle = "angular";
      toolHint.textContent = "Modify | Place Angular Dimension · 2 edges";
      footerStatus("Angular: pick first line / wall edge");
    } else if (tool === "dim-radial") {
      planDimStyle = "radial";
      toolHint.textContent = "Modify | Place Radial Dimension · center then edge";
      footerStatus("Radial: pick center point");
    } else if (tool === "dim-diameter") {
      planDimStyle = "diameter";
      toolHint.textContent = "Modify | Place Diameter Dimension · center then edge";
      footerStatus("Diameter: pick center point");
    } else if (tool === "dim-arc" || tool === "arc-length") {
      planDimStyle = "arc";
      toolHint.textContent = "Modify | Place Arc Length Dimension · start, point on arc, end";
      footerStatus("Arc length: pick the start point on the arc");
    } else if (tool === "spot-elev" || tool === "elevation") {
      planDimStyle = "elevation";
      toolHint.textContent = "Modify | Spot Elevation · click a point";
      footerStatus("Spot Elevation: click model point or free location");
    } else if (tool === "spot-coord" || tool === "coordinate") {
      planDimStyle = "coordinate";
      toolHint.textContent = "Modify | Spot Coordinate · click a point";
      footerStatus("Spot Coordinate: click a point - survey N/E/EL when georeferenced, model X/Z/EL (model) when not");
    } else if (tool === "dim-ordinate") {
      planDimStyle = "ordinate";
      toolHint.textContent = "Modify | Place Ordinate Dimension · origin, then targets";
      footerStatus("Ordinate: pick the origin boundary");
    } else if (tool === "dim-slope") {
      planDimStyle = "slope";
      toolHint.textContent = "Modify | Slope Dimension · click a sloped run";
      footerStatus("Slope: click a sloped duct / pipe / tray / conduit run, or a sloped floor");
    } else if (tool === "dim-continuous" || tool === "dim-baseline") {
      // G7: Continuous and Baseline are distinct chain kinds on the aligned
      // dimension tool — they share the chain picker, but Continuous chains
      // segments end-to-end while Baseline measures every target from the
      // first picked boundary. The header Chain checkbox follows the mode.
      planDimStyle = "aligned";
      planDimChain = true;
      planDimChainKind = tool === "dim-baseline" ? "baseline" : "continuous";
      try { chainDimInput.checked = true; } catch { /* */ }
      const kindName = tool === "dim-baseline" ? "Baseline" : "Continuous";
      toolHint.textContent = `Modify | Place ${kindName} Dimension · pick boundaries in sequence`;
      footerStatus(`${kindName}: pick boundaries in sequence, then click empty space to place the chain`);
    } else {
      planDimStyle = "aligned";
      toolHint.textContent = "Modify | Place Aligned Dimension · 2 boundaries · snaps ON";
      footerStatus("Aligned: pick first model boundary");
    }
  } else if (tool === "auto-dim" || tool === "dim-auto") {
    planMode = "dim";
    planDimStyle = "auto";
    planAutoPick = {};
    planDrawStart = null;
    planDimStartRef = null;
    planChain = [];
    canvasWrap.style.cursor = "crosshair";
    try { showWallOpts(false); } catch { /* */ }
    toolHint.textContent = "Modify | Auto Dimension \u2014 pick FIRST edge, LAST edge, then place";
    footerStatus("Auto Dimension: pick the FIRST edge (wall, column, door or window face)");
  } else if (tool === "auto-dim-all" || tool === "dim-auto-all") {
    void runAutoDimension();
  } else if (tool === "tag-all") {
    void runTagAll();
  } else if (tool === "tag" || tool === "room-tag" || tool === "material-tag" || tool === "tag-multi" || tool === "tag-area" || tool === "tag-space") {
    // G7: each tag mode filters what the tool accepts and which label it
    // renders (annotate-distinctions.ts). "space" has no model — the click
    // handler says so honestly instead of placing a fake tag.
    planMode = "tag";
    const tagModes: Record<string, AnnotateTagMode> = {
      "room-tag": "room", "material-tag": "material", "tag-multi": "multi", "tag-area": "area", "tag-space": "space",
    };
    obsPlanTagMode = tagModes[tool] ?? "category";
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = `${TAG_MODE_DEFS[obsPlanTagMode as AnnotateTagMode]?.label ?? "Tag"} · click near element`;
  } else if (tool === "text" || tool === "model-text" || tool === "text-3d") {
    planMode = "text";
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = "Text · click to place note";
  } else if (tool === "filled-region" || tool === "masking-region" || tool === "plan-region" || tool === "region") {
    planMode = "region";
    regionDraft = {
      type: tool === "masking-region" ? "masking" : tool === "plan-region" ? "plan-region" : "filled",
      pts: [],
    };
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    try { showWallOpts(false); } catch { /* */ }
    const pat = getPattern(pendingRegionPattern.pattern);
    if (tool === "masking-region") {
      toolHint.textContent = "Masking Region - click polygon points, close on the first point or Enter";
      footerStatus("Masking region: click at least 3 points, close by clicking the first point or Enter");
    } else {
      toolHint.textContent = `Filled Region - click polygon points, pattern: ${pat?.name ?? pendingRegionPattern.pattern}`;
      footerStatus(`Filled region (${pat?.name ?? pendingRegionPattern.pattern}): click at least 3 points, close by clicking the first point or Enter`);
    }
  } else if (tool === "keynote") {
    // Keynote tool: the panel picks the keynote, this arms the pick. It writes
    // an assignment scoped to the plan view on screen, so the sheet legend of
    // the sheet this plan is placed on lists it.
    toolState.setTool("keynote");
    if (toolState.active !== tool) return false;
    planMode = "select";
    planChain = [];
    planDrawStart = null;
    canvasWrap.style.cursor = "crosshair";
    toolHint.textContent = `Keynote | ${toolState.getHint()}`;
    footerStatus(toolState.getHint());
  } else if (tool === "clear-annotations" || tool === "clear") {
    // Scoped to the plan on screen: records bound to other views stay.
    // Legacy unbound records draw here (and on every plan), so clearing
    // this view removes them too — they belong to no view to keep them in.
    const clearView = annoSourceViewId();
    const keepOther = <T extends { viewId?: string }>(arr: T[]): T[] =>
      arr.filter((r) => r.viewId && r.viewId !== clearView);
    const beforeSnap = dimSnapshot();
    const keptDims = keepOther(planDims);
    const removedDims = planDims.length - keptDims.length;
    planDims.length = 0; planDims.push(...keptDims);
    recordDims("Clear dimensions in this view", beforeSnap);
    const beforeAnno = annoSnapshot();
    const keptTags = keepOther(planTags);
    const keptNotes = keepOther(planNotes);
    const removedAnno = (planTags.length - keptTags.length) + (planNotes.length - keptNotes.length);
    planTags.length = 0; planTags.push(...keptTags);
    planNotes.length = 0; planNotes.push(...keptNotes);
    recordAnno("Clear annotations in this view", beforeAnno);
    if (currentPlan) renderPlan(currentPlan);
    footerStatus(clearView !== annoViewId()
      ? `Cleared ${removedDims + removedAnno} annotation(s) — shared with the primary view, so they are gone there too`
      : `Cleared ${removedDims + removedAnno} annotation(s) in this plan view — other views untouched`);
  } else {
    // No branch claimed this id. Say so instead of silently doing nothing:
    // a ribbon button wired to a misspelled plan tool (Material Tag sent
    // "tag-material" for the "material-tag" handler) used to die here with
    // no feedback at all. Modify verbs never reach this else — verbForTool
    // claims them above — so this only fires for truly unknown ids.
    notify("warn", `Unknown plan tool "${tool}" — nothing was armed`);
    return false;
  }
  return true;
}


/* -------------------------------------------------------------------------
   Command line + cancel-all (CAD behaviour)
   ------------------------------------------------------------------------- */
let planCmdLine: PlanCommandLine | null = null;
let lastPlanCommand = "";

/**
 * Esc: cancel every active order in the plan at once - unfinished paths, typed
 * lengths, dimension picks, in-flight drags and box selections, the active
 * tool and the selection. Returns true when anything was active.
 */
export function cancelAllPlan(): boolean {
  const hadSelection = planSelectedIds.size > 0 || !!planAnnoSel || !!planDimSel || !!planRegionSel;
  const active =
    planMode === "region" || planMode !== "select" || planChain.length > 0 || !!planDrawStart || !!planTypedLength ||
    planDimChainPts.length > 0 || !!planAutoPick?.p1 || !!planAutoPick?.p2 || !!planDimStartRef ||
    !!planDimSeg1 || !!planDimPendingRefs || planBoxDragging || planMoveDragging || !!planDimDrag || !!planAnnoDrag ||
    !!regionDraft?.pts.length || toolState.active !== "select" ||
    !!planNoteLeaderFor || !!planTextLeaderTarget;
  if (!active && !hadSelection) return false;

  // Roll back a drag that already changed something so Esc leaves no half edit.
  if (planDimDrag?.moved) restoreDims(planDimDrag.before);
  if (planAnnoDrag?.moved) restoreAnno(planAnnoDrag.before);
  planDimDrag = null;
  planAnnoDrag = null;
  planNoteLeaderFor = null;
  planTextLeaderTarget = null;
  regionDraft = null;
  planRegionSel = null;
  planRegionDrag = null;
  planBoxDragging = false;
  planBoxStart = null;
  planBoxCur = null;
  try { planBoxOverlay?.remove(); } catch { /* */ }
  planBoxOverlay = null;
  planMoveDragging = false;
  planMoveLast = null;
  planCopyStart = null;
  planRotatePts = [];
  planFilletFirst = null;
  planMirrorStart = null;

  try { cancelDimChain(); } catch { /* */ }
  planTypedLength = "";
  planChain = [];
  planDrawStart = null;
  planDimStartRef = null;
  planDimSeg1 = null;
  planDimArcPts = [];
  planDimOrdinateOrigin = null;
  planDimAddRefFor = null;
  planDimPendingRefs = null;
  planAutoPick = null;
  planCursor = null;
  planSnap = null;
  // G3: Esc resets the Tab cycle (its pre-highlight is transient state).
  resetPlanTabCycle();
  // G14: Esc disarms an armed snap override (and any half-typed key sequence).
  planSnapOverride.clear();
  clearPlanOverrideKeyBuffer();
  void import("./authoring").then((m) => m.clearLastPlanLinear?.()).catch(() => {});

  planMode = "select";
  canvasWrap.style.cursor = "default";
  toolHint.textContent = "Modify | Select \u00b7 click \u00b7 box \u00b7 Tab cycles overlapping \u00b7 Delete \u00b7 Ctrl+Z";
  // Esc also disarms the Views-panel annotation tools (Section Line): the plan
  // canvas forwards picks to that state machine, so it must be released here
  // or the tool stays armed after the user cancels.
  try { toolState.cancel(); toolState.setTool("select"); } catch { /* */ }
  try { showWallOpts(false); } catch { /* */ }

  planSelectedIds.clear();
  planAnnoSel = null;
  planDimSel = null;
  try { setPlanSelectedElement(null); } catch { /* */ }
  try { renderPlanProperties(); } catch { /* */ }
  try { updateSnapOverlay(); } catch { /* */ }
  try { clearPlanCursorOverlay(); } catch { /* */ }
  if (currentPlan) renderPlan(currentPlan);
  footerStatus(domT("Cancelled \u2014 all commands ended"));
  planCmdLine?.refresh();
  return true;
}

function planKey(key: string): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

function planPrompt(): string {
  // The authoring prompt in the plan: the tool's own name stays Latin in front,
  // the instruction after it is translated. This is the line a person reads
  // while placing a wall, so it is the most-seen text in the view.
  const T = planLinearType.toUpperCase();
  switch (planMode) {
    case "linear":
      return planChain.length
        ? `${T}  ${domT("next point or length")}`
        : `${T}  ${domT("specify start point")}`;
    case "point": return `${(planPointPreset || planPointType).toUpperCase()}  ${domT("specify insertion point")}`;
    case "dim": return planDimStyle === "auto" ? `AUTODIM  ${domT("pick edges")}` : `DIM  ${domT("pick boundary")}`;
    case "tag": return `TAG  ${domT("pick element")}`;
    case "text": return `TEXT  ${domT("specify location")}`;
    case "region": {
      const label = regionDraft?.type === "revision-cloud" ? "REVISION CLOUD" : "REGION";
      return regionDraft && regionDraft.pts.length ? `${label}  ${domT("next point / close")}` : `${label}  ${domT("specify first point")}`;
    }
    case "move": return planArrayArmed ? (planArrayStart ? `ARRAY  ${domT("specify second point (spacing)")}` : `ARRAY  ${domT("specify base point")}`) : planOffsetArmed ? `OFFSET  ${domT("click the side and distance")}` : planMirrorArmed ? (planMirrorStart ? `MIRROR  ${domT("specify second axis point")}` : `MIRROR  ${domT("specify first axis point")}`) : planRotateArmed ? (planRotatePts.length === 0 ? `ROTATE  ${domT("specify centre")}` : planRotatePts.length === 1 ? `ROTATE  ${domT("specify start ray")}` : `ROTATE  ${domT("specify end ray")}`) : planCopyArmed ? `COPY  ${domT("drag selection from base to target")}` : `MOVE  ${domT("drag selection")}`;
    case "fillet": return planFilletFirst ? `FILLET  ${domT("click the second wall")}` : `FILLET  ${domT("radius")} ${planFilletRadius.toFixed(3)} m, ${domT("click the first wall")}`;
    case "navigate": return `PAN  ${domT("drag to pan")}`;
    default: return domT("Command");
  }
}

function planDirectPoint(text: string): boolean {
  const last = planChain.length ? planChain[planChain.length - 1] : planDrawStart;
  const pe = parsePointEntry(text, last, (raw) => units.parseLength(raw));
  if (!pe) return false;
  if (planMode === "fillet") {
    if (pe.kind !== "distance") return false;
    const rl = units.parseLength(text);
    if (rl == null) { footerStatus("Invalid radius \u2014 type e.g. 300mm or 0.3"); return true; }
    planFilletRadius = Math.min(rl, 1000);
    footerStatus(`Fillet radius ${planFilletRadius.toFixed(3)} m \u2014 click the first wall near the end to keep`);
    return true;
  }
  if (planMode === "point" && pe.kind === "point") {
    void createAuthoredPoint(pe.x, pe.z);
    return true;
  }
  if (planMode !== "linear") return false;
  let p: { x: number; z: number };
  if (pe.kind === "point") p = { x: pe.x, z: pe.z };
  else {
    if (!last) { footerStatus("Enter a start point first, for example 0,0"); return true; }
    const len = units.parseLength(text);
    if (len == null) { footerStatus("Invalid length"); return true; }
    p = pointAtLength(last, planCursor ?? { x: last.x + 1, z: last.z }, len);
  }
  if (!last) {
    planChain.push(p);
    planDrawStart = p;
    footerStatus(`${domT("Start")} ${units.formatLength(p.x, { precision: 3 })}, ${units.formatLength(p.z, { precision: 3 })} \u2014 ${domT("next point (x,z  @dx,dz  d<angle) or a length")} (${units.lengthUnitSuffix()})`);
  } else {
    if (Math.hypot(p.x - last.x, p.z - last.z) < 0.001) { footerStatus("Zero-length segment ignored"); return true; }
    planChain.push(p);
    planDrawStart = p;
    void createAuthoredLinear(last.x, last.z, p.x, p.z);
  }
  planCursor = p;
  return true;
}

function runPlanCommand(text: string): string | void {
  const r = resolveCommand(text);
  if (!r) {
    // Fall back to the user's own shortcut sequences (e.g. a custom "xx").
    const key = text.trim().toLowerCase();
    const sc = shortcuts.list().find((x) => x.keys.toLowerCase() === key && (!x.when || x.when()));
    if (sc) {
      try {
        sc.handler(new KeyboardEvent("keydown", { key }));
        footerStatus(`Shortcut: ${sc.label}`);
        return;
      } catch (err) { console.warn("[plan] shortcut fallback", err); }
    }
    footerStatus(`Unknown command "${text.trim()}" \u2014 type ? for the list`);
    return;
  }
  const { command, arg } = r;
  if (command.action !== "repeat") lastPlanCommand = text.trim();
  if (command.tool) {
    setPlanToolFromRibbon(command.tool);
    return;
  }
  switch (command.action) {
    case "zoom-extents":
      if (arg && !/^(E|EXTENTS|A|ALL)$/i.test(arg)) { footerStatus("ZOOM options: E (extents) or A (all)"); return; }
      fitPlanView();
      return;
    case "pan": setPlanToolFromRibbon("pan"); return;
    case "select": setPlanToolFromRibbon("select"); return;
    case "select-all":
      void (async () => {
        try {
          const a = await import("./authoring");
          const ids = a.getElements().map((e: any) => String(e.id));
          planSelectedIds.clear();
          ids.forEach((id: string) => planSelectedIds.add(id));
          a.setSelectedAuthored(ids, "replace");
          renderPlanProperties();
          if (currentPlan) renderPlan(currentPlan);
          footerStatus(`${ids.length} ${domT("element(s) selected on all levels")}`);
        } catch (err) { console.warn("[plan] select all", err); }
      })();
      return;
    case "undo": void planHistory.undo(); footerStatus("Undo"); return;
    case "redo": void planHistory.redo(); footerStatus("Redo"); return;
    case "delete":
      if (!planSelectedIds.size && !planAnnoSel && !planDimSel) { footerStatus("Nothing selected \u2014 select elements first, then ERASE"); return; }
      planKey("Delete");
      return;
    case "cancel": cancelAllPlan(); return;
    case "finish": planKey("Enter"); return;
    case "repeat":
      if (lastPlanCommand) { footerStatus(`Repeat: ${lastPlanCommand}`); runPlanCommand(lastPlanCommand); }
      else planKey(" ");
      return;
    case "regen": void regenerate(); footerStatus("Regenerating plan"); return;
    case "close-plan": togglePlanView(); return;
    case "help":
      void showTableDialog("2D plan commands", ["Group", "Command", "Aliases", "What it does"], planHelpRows(),
        "Enter or Space on an empty line repeats the last command. While drawing: x,z  @dx,dz  d<angle  or a length. Esc cancels everything.");
      return;
  }
}

function ensurePlanCommandLine(): PlanCommandLine {
  if (planCmdLine) return planCmdLine;
  planCmdLine = createPlanCommandLine({
    run: runPlanCommand,
    point: planDirectPoint,
    isDrawing: () => planMode === "linear" || planMode === "point" || planMode === "fillet",
    promptText: planPrompt,
    cancelAll: () => { if (!cancelAllPlan()) footerStatus("Nothing to cancel"); },
  });
  return planCmdLine;
}

export function setupPlanViewPanel() {
  // Documented read path for the plan's instrumentation: a typed entry on the
  // feature registry, reachable from the page through the existing context
  // bridge (globalThis.__OBS_CTX__.features.planInspect) rather than a new
  // window global - this repo keeps a ratchet on those.
  try {
    (ctx.features as any).planInspect = { stats: getPlanStats, diag: getPlanDiag, outlineDiag: getPlanOutlineDiag };
  } catch {
    /* ctx not ready */
  }


// Keep the authored element cache fresh for snap lookups.
try {
  if (!authoredRefreshTimer) {
    authoredRefreshTimer = setInterval(() => {
      try {
        const auth: any = (ctx.features as any).authoring;
        if (auth?.getElements) {
          authoredCache = auth.getElements();
        }
      } catch { /* */ }
    }, 500);
  }
} catch { /* */ }

  document.body.appendChild(overlay);
  planBody.append(planProps, canvasWrap);
  overlay.append(header, planBody, ensurePlanCommandLine().el, footer);
  renderPlanProperties();
  registerEscapeScope({ id: "plan-view", priority: 900, cancel: () => isPlanViewVisible() && cancelAllPlan() });

  // Flag for 3D handlers to defer when plan is open
  (ctx.features as any).planVisible = () => isPlanViewVisible();
  // Global Select Previous (Ctrl+Left) delegates to the plan's own
  // previous-selection store while the plan is open.
  (ctx.features as any).planSelectPrevious = () => isPlanViewVisible() && selectPlanPrevious();
  // Plan-graphics toggles (modules/bim-gaps/m3-register.ts refreshViews)
  // regenerate the open workspace: a toggle changes no model, so the
  // live sync (model changes only) never fires. No-op while the workspace
  // is closed. The properties panel is re-rendered afterwards so the
  // shared Wall Poché checkbox tracks the palette toggle.
  (ctx.features as any).planViewPanel = {
    regenerate: () => {
      if (!isPlanViewVisible()) return Promise.resolve();
      return regenerate().then(() => { try { renderPlanViewProperties(); } catch { /* */ } });
    },
  };

  window.addEventListener("keydown", (e) => {
    if (!isPlanViewVisible()) return;
    const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea") return;

    // Tab: cycle through the overlapping snap points under the cursor (BIM authoring convention).
    if (e.key === "Tab" && planMode === "dim" && planCursor) {
      e.preventDefault(); e.stopImmediatePropagation();
      planSnapCycle += e.shiftKey ? -1 : 1;
      const hit = findDimensionBoundary(planCursor);
      if (hit) {
        const h = hit as any;
        planSnap = { x: hit.point.x, z: hit.point.z, kind: String(h.kind ?? "face"),
          label: h.label ? String(h.label) + (h.alt ? `  (Tab ${h.alt.index}/${h.alt.count})` : "") : undefined, ref: hit.ref };
        updateSnapOverlay();
        footerStatus(`${domT("Snap:")} ${h.label ?? domT("boundary")}${h.alt ? ` (${h.alt.index}/${h.alt.count}) - Tab for next` : ""}`);
      }
      return;
    }
    // G3: Tab cycles the pre-highlight through the overlapping elements
    // under the cursor in select mode (Shift+Tab steps backwards). Only
    // the pre-highlight moves — a click selects the cycled element, Esc
    // or moving the mouse away resets the cycle. The dim-mode snap cycle
    // above is untouched: this branch runs only in select mode.
    if (e.key === "Tab" && planMode === "select" && planCursor) {
      e.preventDefault(); e.stopImmediatePropagation();
      const cursor = planCursor;
      if (!planTabCyclePoint ||
          Math.hypot(planTabCyclePoint.x - cursor.x, planTabCyclePoint.z - cursor.z) > worldPerPixel() * 6) {
        planTabCyclePoint = { x: cursor.x, z: cursor.z };
        try {
          const auth: any = (ctx.features as any).authoring;
          if (auth?.getElements) authoredCache = auth.getElements();
        } catch { /* cached list is good enough */ }
        const hits = authoredElementsAt(authoredCache as any[], cursor, {
          allowed: (el) => selection.matchesAuthoredCategoryFilter(el?.type ?? "", (el as any)?.properties),
        });
        if (!hits.length) {
          footerStatus("Nothing to cycle — no element under the cursor");
          return;
        }
        planTabCycle.setStack(planHitsToCandidates(hits));
      }
      const current = planTabCycle.advance(e.shiftKey ? -1 : 1);
      if (!current) {
        footerStatus("Only one element here — nothing to cycle");
        return;
      }
      planTabCycleId = current.authoredId ?? null;
      if (currentPlan) renderPlan(currentPlan);
      footerStatus(formatCycleStatus(current, planTabCycle.currentIndex, planTabCycle.count));
      return;
    }
    // Chain dimension: Enter places at the default offset, Esc discards the picked boundaries.
    if (planMode === "dim" && planDimChain && planDimChainPts.length) {
      if (e.key === "Enter") { e.preventDefault(); e.stopImmediatePropagation(); finishDimChain(undefined); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancelDimChain(); footerStatus("Chain cancelled"); return; }
    }
    // Auto Dimension: Enter places the chain 50 cm outside the picked elements.
    if (planMode === "dim" && planDimStyle === "auto" && planAutoPick?.p2 && e.key === "Enter") {
      e.preventDefault(); e.stopImmediatePropagation();
      finishAutoRange(undefined);
      planDrawStart = null;
      return;
    }
    if (planMode === "dim" && planDimStyle === "auto" && planAutoPick?.p1 && e.key === "Escape") {
      planAutoPick = {};
      planDrawStart = null;
      footerStatus("Auto Dimension: pick the FIRST edge");
      e.preventDefault(); e.stopImmediatePropagation();
      return;
    }

    // Typed length while a segment is being drawn: digits, then Enter places it
    // along the current cursor direction (BIM authoring convention temporary-dimension entry).
    if (planMode === "linear" && planDrawStart && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const startsEntry = /^[0-9.,]$/.test(e.key);
      if ((planTypedLength ? isLengthChar(e.key) : startsEntry)) {
        planTypedLength += e.key;
        footerStatus(`${domT("Length:")} ${planTypedLength}   ${domT("(Enter = place, Esc = clear)")}`);
        e.preventDefault(); e.stopImmediatePropagation();
        return;
      }
      if (planTypedLength && e.key === "Backspace") {
        planTypedLength = planTypedLength.slice(0, -1);
        footerStatus(planTypedLength ? `Length: ${planTypedLength}` : "Length cleared");
        e.preventDefault(); e.stopImmediatePropagation();
        return;
      }
      if (planTypedLength && e.key === "Enter") {
        const len = units.parseLength(planTypedLength);
        planTypedLength = "";
        e.preventDefault(); e.stopImmediatePropagation();
        if (len == null) { footerStatus("Invalid length"); return; }
        const prev = planChain[planChain.length - 1] ?? planDrawStart;
        const p = pointAtLength(prev, planCursor ?? { x: prev.x + 1, z: prev.z }, len);
        planChain.push(p);
        planDrawStart = p;
        void createAuthoredLinear(prev.x, prev.z, p.x, p.z);
        return;
      }
      if (planTypedLength && e.key === "Escape") {
        planTypedLength = "";
        footerStatus("Length cleared");
        e.preventDefault(); e.stopImmediatePropagation();
        return;
      }
    }

    // Enter → finish the region polygon (BIM repeat: tool stays active)
    if (e.key === "Enter" && planMode === "region" && regionDraft && regionDraft.pts.length > 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      finishRegionDraft();
      return;
    }

    // Enter — finish continuous path
    if (e.key === "Enter" && planMode === "linear" && planChain.length > 0) {
      finishPlanChain();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }

    // Selected detail item (Batch 5 Wave 4): Delete removes, Esc
    // deselects — before Backspace-repeat so it cannot repeat a
    // command over a selected item.
    if (planDetailItemSel && planMode === "select") {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault(); e.stopImmediatePropagation();
        const viewId = annoSourceViewId();
        const before = detailItemsSnapshot(viewId);
        const gone = removeDetailItem(viewId, planDetailItemSel);
        planDetailItemSel = null;
        if (gone) recordDetailItems("Delete detail item", viewId, before);
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(gone ? "Detail item deleted - Ctrl+Z undo" : "Detail item not found");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        planDetailItemSel = null;
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        return;
      }
    }

    // Space — repeat last command (BIM). Backspace repeats only if nothing selected.
    if (e.key === " " || (e.key === "Backspace" && planSelectedIds.size === 0)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      void (async () => {
        try {
          const { getLastCommand } = await import("./authoring");
          const cmd = getLastCommand();
          if (!cmd) {
            footerStatus("No previous command to repeat");
            return;
          }
          setPlanToolFromRibbon(cmd);
          footerStatus(`Repeat last: ${cmd}`);
          try {
            window.dispatchEvent(new CustomEvent("obs-toast", {
              detail: { message: `Repeat: ${cmd}`, kind: "success" },
            }));
          } catch { /* */ }
        } catch (err) {
          console.warn("[plan] Space/Backspace repeat", err);
        }
      })();
      return;
    }

    // Selected region: Delete removes it, Esc deselects.
    if (planRegionSel && planMode !== "dim" && planMode !== "linear" && planMode !== "region") {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault(); e.stopImmediatePropagation();
        const beforeRegions = regionSnapshot();
        const viewId = annoSourceViewId();
        const gone = removeRegion(viewId, planRegionSel);
        planRegionSel = null;
        if (gone) recordRegions("Delete region", beforeRegions);
        if (currentPlan) renderPlan(currentPlan);
        footerStatus(gone ? "Region deleted - Ctrl+Z undo" : "Region not found");
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); selectRegion(null); return; }
    }

    // Selected tag / note: Delete removes it, Esc deselects.
    if (planAnnoSel && planMode !== "dim" && planMode !== "linear" && planMode !== "tag" && planMode !== "text") {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault(); e.stopImmediatePropagation();
        const beforeAnno = annoSnapshot();
        const sel = planAnnoSel;
        const arr: any[] = sel.kind === "tag" ? planTags : planNotes;
        const i = arr.indexOf(sel.obj); if (i >= 0) arr.splice(i, 1);
        planAnnoSel = null;
        recordAnno(sel.kind === "tag" ? "Delete tag" : "Delete note", beforeAnno);
        if (currentPlan) renderPlan(currentPlan);
        footerStatus(`${sel.kind === "tag" ? domT("Tag") : domT("Note")} ${domT("deleted - Ctrl+Z undo")}`);
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); planAnnoSel = null; if (currentPlan) renderPlan(currentPlan); return; }
    }

    // Selected dimension: Delete removes it (Shift = whole legacy
    // chain), E toggles EQ on a chain, L toggles lock, Esc deselects.
    // A locked dimension refuses delete with a clear message.
    if (planDimSel && planMode !== "dim" && planMode !== "linear") {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault(); e.stopImmediatePropagation();
        const gone = new Set(e.shiftKey ? dimMembers(planDimSel) : [planDimSel]);
        if ([...gone].some((m) => m.locked)) {
          footerStatus("This dimension is locked - unlock it in Properties before deleting.");
          return;
        }
        const beforeSnap = dimSnapshot();
        for (let i = planDims.length - 1; i >= 0; i--) if (gone.has(planDims[i])) planDims.splice(i, 1);
        planDimSel = null;
        recordDims("Delete dimension", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(`${domT("Deleted")} ${gone.size} ${domT("dimension(s) - Ctrl+Z undo")}`);
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); planDimSel = null; planDimAddRefFor = null; if (currentPlan) renderPlan(currentPlan); renderPlanProperties(); return; }
      if ((e.key === "e" || e.key === "E") && !e.ctrlKey && !e.metaKey && !e.altKey &&
          (planDimSel.chainId || planDimSel.style === "chain")) {
        // Toggle equality display (EQ) for the selected chain. Display-only:
        // EQ shows while the segments match but never constrains them -
        // true enforcement needs dimension-span equality constraints in the
        // solver bridge (the stored "equality" constraint covers whole
        // element lengths, not dimension spans), a follow-up, not this flag.
        e.preventDefault(); e.stopImmediatePropagation();
        const beforeSnap = dimSnapshot();
        const on = !planDimSel.eq;
        for (const m of dimMembers(planDimSel)) m.eq = on;
        recordDims("Toggle EQ", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(on ? (dimShowsEq(planDimSel) ? "EQ display on - segments are equal" : "EQ display on - shows EQ while segments match; it does not hold them equal") : "EQ display off");
        return;
      }
      if ((e.key === "l" || e.key === "L") && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault(); e.stopImmediatePropagation();
        const beforeSnap = dimSnapshot();
        const on = !planDimSel.locked;
        for (const m of dimMembers(planDimSel)) m.locked = on;
        recordDims(on ? "Lock dimension" : "Unlock dimension", beforeSnap);
        if (currentPlan) renderPlan(currentPlan);
        renderPlanProperties();
        footerStatus(on ? "Dimension locked - references cannot be moved, removed or deleted" : "Dimension unlocked");
        return;
      }
    }

    // Delete / Backspace on selection — remove selected authored elements
    if ((e.key === "Delete" || e.key === "Backspace") && planSelectedIds.size > 0 && planMode !== "linear") {
      // Backspace also used for repeat when nothing selected — handled above when size==0
      if (e.key === "Backspace" && planSelectedIds.size === 0) {
        /* fall through to repeat */
      } else {
        e.preventDefault();
        e.stopImmediatePropagation();
        void (async () => {
          try {
            const { deleteSelectedElement, getElements, setSelectedAuthored } = await import("./authoring");
            const n = planSelectedIds.size;
            // Prefer multi-delete via selection sync
            setSelectedAuthored([...planSelectedIds], "replace");
            deleteSelectedElement();
            planSelectedIds.clear();
            renderPlanProperties();
            footerStatus(`${domT("Deleted")} ${n} ${domT("element(s) · Ctrl+Z undo")}`);
            void regenerate();
          } catch (err) {
            console.warn("[plan] delete", err);
          }
        })();
        return;
      }
    }

    // Esc: cancel EVERY active order (path, typed length, dimension picks, drags,
    // box selection, active tool, selection) in one press. Never closes the plan;
    // use the Close button or the CLOSE command for that.
    // Consume the key ONLY when something was actually canceled. Unconditional
    // stopImmediatePropagation here starved every other Escape consumer the
    // moment the plan view was open — panels stacked above the plan (Schedules
    // "Esc to close", Sheets, dialogs) never saw Escape at all, which broke the
    // documented escape-all contract ("with nothing active the key is NOT
    // consumed").
    if (e.key === "Escape") {
      // G14: Esc abandons a half-typed override sequence and disarms an
      // armed override (via cancelAllPlan below).
      clearPlanOverrideKeyBuffer();
      if (cancelAllPlan()) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      return;
    }

    // G14 snap overrides: two-letter keys while a plan placement/dim
    // tool is active. This handler is registered before the global
    // shortcut registry (main.ts: plan-view runs before
    // shortcuts-install), so it sees the pair first and consumes it —
    // the registry never sees the second key, which is what makes the
    // context-dependent SC work: SC = snap-centre here, gizmo scale
    // everywhere else (G8's binding, untouched). The first letter is
    // consumed too, so the registry never buffers a stale "s" whose
    // 800 ms timer would otherwise fire gizmo scale after the arm.
    // A lone "s" (no second letter within 800 ms) opens the command
    // line with "s", exactly as the unmodified handler would have.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && /^[a-zA-Z]$/.test(e.key) && isPlanOverrideToolActive()) {
      const k = e.key.toLowerCase();
      if (planOverrideKeyFirst === null) {
        if (isOverrideFirstKey(k)) {
          planOverrideKeyFirst = k;
          if (planOverrideKeyTimer != null) window.clearTimeout(planOverrideKeyTimer);
          planOverrideKeyTimer = window.setTimeout(() => {
            planOverrideKeyFirst = null;
            planOverrideKeyTimer = null;
            ensurePlanCommandLine().focus("s");
          }, 800);
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
      } else {
        const first = planOverrideKeyFirst;
        planOverrideKeyFirst = null;
        if (planOverrideKeyTimer != null) { window.clearTimeout(planOverrideKeyTimer); planOverrideKeyTimer = null; }
        const kind = resolveOverrideKeys(first, k, true);
        if (kind) {
          planSnapOverride.arm(kind);
          footerStatus(`${domT("Snap override:")} ${planSnapOverrideLabel(kind)} — ${domT("next pick only · Esc cancels")}`);
          updateSnapOverlay();
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        // Not an override pair: open the command line with both letters,
        // exactly as the unmodified handler would have opened it with
        // the first (so "sl" still reaches the slab tool via the
        // command-line shortcut fallback on Enter).
        ensurePlanCommandLine().focus(first + k);
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }

    // drawing-style command entry: a bare letter (or @) starts the command line.
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && /[a-zA-Z?@]/.test(e.key)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      ensurePlanCommandLine().focus(e.key);
      return;
    }
  }, true);

  window.addEventListener("resize", () => {
    if (isPlanViewVisible()) layoutUnderRibbon();
  });

  // 3D → 2D live sync (G12 b): model changes regenerate the open plan on
  // their own, debounced and coalesced by PlanLiveSync — no Regenerate
  // press needed. A change that lands mid-regeneration queues one
  // follow-up instead of being dropped (the old handler returned early on
  // `generating`). The plan stays an SVG projection regenerated from the
  // model, not a live view of the 3D scene.
  try {
    import("./authoring").then(({ onAuthoringChange }) => {
      onAuthoringChange(() => {
        if (!isPlanViewVisible()) return;
        planLiveSync.notify();
      });
    }).catch(() => {});
  } catch { /* */ }

  window.addEventListener("obs-history", () => {
    if (!isPlanViewVisible()) return;
    // Rebuild plan after undo/redo without resetting zoom/pan
    void regenerate();
  });

  // An imported model is not an authored edit: it arrives through the
  // fragments list, which fires obs-models-changed, never onAuthoringChange.
  // Without this the plan after an import showed the model the person had
  // before, or an empty sheet — worse than a slow plan, because it reads as a
  // failed import. Coalesced the same way as authored edits.
  window.addEventListener("obs-models-changed", () => {
    if (!isPlanViewVisible()) return;
    planLiveSync.notify();
  });

  // A cloud placed or removed elsewhere (panel, API) redraws the open plan.
  onRevisionStoreChange(() => {
    if (isPlanViewVisible() && currentPlan) renderPlan(currentPlan);
  });

  // A VG save changes annotation-category visibility for this view.
  // Regenerate, not just re-render: M3 marks/room graphics are merged
  // into the plan at generation time, so a re-render alone would keep
  // showing tags the dialog just hid.
  window.addEventListener("obs:vg-changed", (ev) => {
    const detail = (ev as CustomEvent).detail as { source?: string } | undefined;
    // Our own detail-level write already re-rendered; regenerating the
    // whole plan for a stroke-weight change would be wasted work.
    if (detail?.source === "plan-workspace") return;
    if (!isPlanViewVisible()) return;
    // An external VG save (dialog/template) may have changed this view's
    // detail level: re-adopt it before regenerating, or the workspace
    // would keep drawing the old weight while the sheet draws the new.
    try {
      const level = planVgFor(annoViewId()).detailLevel;
      planDetailLevel = level === "coarse" ? "Coarse" : level === "fine" ? "Fine" : "Medium";
    } catch { /* VG store unavailable */ }
    void regenerate();
  });

  ctx.features.planView = {
    toggle: togglePlanView,
    isVisible: isPlanViewVisible,
    /** Keynote tag style: numbered bubble (default) or the keynote code itself. */
    setKeynoteTagMode: (mode: "number" | "code") => {
      setKeynoteTagMode(mode);
      if (currentPlan) renderPlan(currentPlan);
    },
    keynoteTagMode: () => getKeynoteTagMode(),
    regenerate: () => void regenerate(),
    /** Map client mouse position to world XZ on the plan (null when the plan CTM is unavailable). */
    clientToWorld,
    /** G12 (a): current dock mode ("modal" | "docked-right" | "docked-bottom"). */
    dockMode: () => planDockMode,
    isDocked: () => planDockMode !== "modal",
    setDockMode: (mode: PlanDockMode) => setPlanDockMode(mode),
    setTool: setPlanToolFromRibbon,
    /** The view this workspace is bound to (canonical plan, or the
     *  duplicate/dependent/RCP opened in it — Batch 2b). */
    currentViewId: () => annoViewId(),
    /** View id annotations placed on the plan right now belong to:
     *  the primary's, when a dependent view is open. */
    annotationViewId: () => annoSourceViewId(),
    /** Open a specific plan/RCP view in this workspace. */
    openView: (viewId: string) => openPlanViewInWorkspace(viewId),
    /**
     * Polygon capture for annotation tools that place by clicking points
     * (revision cloud). Opens the plan if needed, arms the region-draft
     * machinery, and calls back with the closed polygon in world XZ and
     * the view it was drawn in. Esc cancels with no callback. Returns
     * false when the capture kind is not supported — callers must not
     * fall back to placing anything.
     */
    beginPolygonCapture: (
      kind: string,
      onComplete: (pts: [number, number][], viewId: string) => void,
    ): boolean => {
      if (kind !== "revision-cloud" || typeof onComplete !== "function") return false;
      if (!isPlanViewVisible()) togglePlanView();
      planMode = "region";
      regionDraft = { type: "revision-cloud", pts: [], onComplete, captureViewId: annoSourceViewId() };
      planChain = [];
      planDrawStart = null;
      canvasWrap.style.cursor = "crosshair";
      try { showWallOpts(false); } catch { /* */ }
      toolHint.textContent = "Revision Cloud - click points around the change, close on the first point or Enter";
      footerStatus("Revision cloud: click at least 3 points, close by clicking the first point or Enter, Esc cancels");
      if (currentPlan) renderPlan(currentPlan);
      return true;
    },
    /**
     * Reference-plane authoring (Batch 8 Wave 3): opens the plan and
     * arms the two-click tool. Esc cancels via cancelAllPlan.
     */
    startReferencePlane: (): boolean => {
      if (!isPlanViewVisible()) togglePlanView();
      planMode = "refplane";
      planChain = [];
      planDrawStart = null;
      canvasWrap.style.cursor = "crosshair";
      try { showWallOpts(false); } catch { /* */ }
      toolHint.textContent = "Reference Plane · click two points";
      footerStatus("Reference plane: click the first point (Esc cancels)");
      if (currentPlan) renderPlan(currentPlan);
      return true;
    },
    /** Start the filled/masking region tool, optionally priming the hatch pattern (from the hatch panel or ribbon). */
    startRegion: (
      type: "filled" | "masking" | "plan-region",
      pattern?: string, scale?: number, rotation?: number, cutPlane?: number,
    ) => {
      if (pattern) {
        pendingRegionPattern = {
          pattern,
          patternScale: Math.max(0.1, scale ?? 1),
          patternRotation: ((rotation ?? 0) % 360 + 360) % 360,
        };
      }
      if (type === "plan-region") pendingRegionCutPlane = cutPlane ?? null;
      setPlanToolFromRibbon(
        type === "masking" ? "masking-region" : type === "plan-region" ? "plan-region" : "filled-region",
      );
      return true;
    },
    /** Cut plane (absolute metres) the selected plan region cuts at; null when none is selected. */
    selectedPlanRegionCutPlane: (): number | null => {
      if (!planRegionSel || !currentPlan) return null;
      const viewId = annoSourceViewId();
      const r = getRegions(viewId).find((x) => x.id === planRegionSel);
      return r && typeof r.cutPlane === "number" ? r.cutPlane : null;
    },
    /** Move the selected plan region's cut plane (metres, absolute). */
    setSelectedPlanRegionCutPlane: (cutPlane: number): boolean => {
      if (!planRegionSel || !currentPlan || !Number.isFinite(cutPlane)) return false;
      const viewId = annoSourceViewId();
      const before = regionSnapshot();
      const updated = updateRegion(viewId, planRegionSel, { cutPlane });
      if (!updated) return false;
      recordRegions("Plan region cut plane", before);
      void regenerate();
      if (currentPlan) renderPlan(currentPlan);
      return true;
    },
    /** Apply a pattern to the currently selected region; false when nothing is selected. */
    applyPatternToSelectedRegion: (pattern: string, scale: number, rotation: number) =>
      applyPatternToSelectedRegion(pattern, scale, rotation),
  };
}
