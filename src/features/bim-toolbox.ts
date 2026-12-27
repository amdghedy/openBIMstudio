/**
 * BIM Command Center — cross-discipline BIM-style behavior layer.
 *
 * This is deliberately broader than a single discipline ribbon: it groups
 * the command order users expect while authoring and documenting BIM:
 * selection -> placement -> constraints -> modify -> annotation -> graphics.
 * Actions call the native Open BIM Studio authoring / view services so the
 * panel stays consistent with ribbon and keyboard workflows.
 */
import { ctx } from "../core/context";
import { currentDomLang } from "../core/dom-translate";
import { makeDockable, type DockHandle } from "./dockable";
import {
  setAuthoringTool,
  getActiveTool,
  getLastCommand,
  getSelectedIds,
  getElementById,
  createSimilarFromSelection,
  pinSelected,
  splitSelectedAtMidpoint,
  alignSelectedAxis,
  joinSelectedWalls,
  getWallLocationLine,
  setWallLocationLine,
  getWallChain,
  setWallChain,
  getWallOffset,
  setWallOffset,
  getWallJoinStatus,
  setWallJoinStatus,
  onAuthoringChange,
} from "./authoring";
import { selection } from "./selection";
import { clearAllSelection, selectAllObjects } from "./select-all";
import { togglePlanView, isPlanViewVisible } from "./plan-view-panel";
import { togglePropertyPalette, isPropertyPaletteVisible } from "./property-palette";
import { toggleProjectBrowser, isProjectBrowserVisible } from "./project-browser";
import { toggleModelTreePanel, isModelTreePanelVisible } from "./model-tree-panel";
import { toggleSchedules, isSchedulesVisible } from "./schedules-panel";
import { toggleSheetsPanel, isSheetsPanelVisible } from "./sheets-panel";
import { toggleSavedViewsPanel, isSavedViewsPanelVisible } from "./saved-views";
import { toggleIssuesPanel, isIssuesPanelVisible } from "./issues-panel";
import { toggleTimelinePanel, isTimelinePanelVisible } from "./timeline-panel";
import { toggleIdsPanel, isIdsPanelVisible } from "./ids-panel";
import { toggleMepColors, isMepColoringActive } from "./mep-coloring";
import {
  getVisualPreset,
  setVisualPreset,
  setSceneTransparency,
  getSceneTransparency,
  setSunEnabled,
  isSunEnabled,
  setSceneBackground,
  getSceneBackground,
  type VisualPreset,
} from "./view-graphics";

const panel = document.createElement("div");
panel.id = "obs-bim-toolbox";
panel.style.cssText =
  "display:none;flex-direction:column;z-index:58;background:var(--bg-floating,#1c1e28);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:10px;" +
  "box-shadow:0 16px 50px rgba(0,0,0,.5);color:var(--text-primary,#e8eaf0);" +
  "font:12px system-ui,sans-serif;overflow:hidden";
panel.addEventListener("mousedown", (e) => e.stopPropagation());

const header = document.createElement("div");
header.style.cssText =
  "display:flex;align-items:center;gap:8px;padding:9px 10px;border-bottom:1px solid var(--border-subtle);" +
  "background:var(--bg-elevated);cursor:move;user-select:none";

const title = document.createElement("div");
title.style.cssText = "font-weight:700;flex:1;letter-spacing:.1px";
title.textContent = "BIM Command Center";

const statePill = document.createElement("span");
statePill.style.cssText =
  "font:700 9px ui-monospace,monospace;letter-spacing:.4px;color:var(--accent);" +
  "border:1px solid var(--accent-dim);background:var(--accent-dim);border-radius:999px;padding:3px 6px";

const body = document.createElement("div");
body.style.cssText = "overflow:auto;padding:8px 8px 12px;display:flex;flex-direction:column;gap:8px";

header.append(title, statePill);
panel.append(header, body);

type SectionState = { root: HTMLElement; content: HTMLElement; button: HTMLButtonElement };
const sections = new Map<string, SectionState>();

function makeSection(id: string, label: string, subtitle?: string, open = true): SectionState {
  const root = document.createElement("section");
  root.style.cssText =
    "border:1px solid var(--border-subtle);border-radius:8px;background:rgba(255,255,255,.015);overflow:hidden";
  const button = document.createElement("button");
  button.style.cssText =
    "width:100%;display:flex;align-items:center;gap:7px;padding:7px 9px;text-align:start;" +
    "background:var(--bg-elevated);color:var(--text-primary);border-bottom:1px solid var(--border-subtle);" +
    "font-weight:700;cursor:pointer";
  const caret = document.createElement("span");
  caret.style.width = "11px";
  const name = document.createElement("span");
  name.textContent = label;
  const note = document.createElement("span");
  note.textContent = subtitle ?? "";
  note.style.cssText = "margin-inline-start:auto;font-size:9px;color:var(--text-tertiary);font-weight:500";
  button.append(caret, name, note);
  const content = document.createElement("div");
  content.style.cssText = "padding:7px;display:grid;gap:6px";
  const state = { root, content, button };
  function apply() {
    const isOpen = root.dataset.open !== "0";
    content.style.display = isOpen ? "grid" : "none";
    caret.textContent = isOpen ? "▾" : "▸";
  }
  root.dataset.open = open ? "1" : "0";
  button.onclick = () => { root.dataset.open = root.dataset.open === "0" ? "1" : "0"; apply(); };
  root.append(button, content);
  body.appendChild(root);
  apply();
  sections.set(id, state);
  return state;
}

function action(label: string, run: () => void | Promise<void>, accent = false): HTMLButtonElement {
  const b = document.createElement("button");
  b.textContent = label;
  b.style.cssText =
    "min-height:28px;padding:5px 8px;border:1px solid var(--border-default);border-radius:6px;" +
    `background:${accent ? "var(--accent-dim)" : "var(--bg-inset)"};` +
    `color:${accent ? "var(--accent)" : "var(--text-secondary)"};` +
    "font-weight:650;font-size:10.5px;cursor:pointer;text-align:start;transition:.14s ease";
  b.onmouseenter = () => { b.style.background = accent ? "var(--accent-glow)" : "var(--bg-hover)"; b.style.color = "var(--text-primary)"; };
  b.onmouseleave = () => { b.style.background = accent ? "var(--accent-dim)" : "var(--bg-inset)"; b.style.color = accent ? "var(--accent)" : "var(--text-secondary)"; };
  b.onclick = async () => {
    try { await run(); refresh(); }
    catch (err) { console.error("[bim-toolbox] action failed", err); toast(tMsg("Action failed — see console."), "warn"); }
  };
  return b;
}

function row(...children: HTMLElement[]): HTMLElement {
  const r = document.createElement("div");
  r.style.cssText = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px";
  r.append(...children);
  return r;
}

function select<T extends string>(label: string, value: T, options: { v: T; label: string }[], on: (v: T) => void): HTMLElement {
  const wrap = document.createElement("label");
  wrap.style.cssText = "display:grid;gap:3px;font-size:9px;color:var(--text-tertiary)";
  const l = document.createElement("span"); l.textContent = label;
  const s = document.createElement("select");
  s.style.cssText =
    "width:100%;padding:5px 6px;background:var(--bg-inset);border:1px solid var(--border-default);" +
    "border-radius:6px;color:var(--text-primary);font-size:10.5px";
  for (const o of options) {
    const op = document.createElement("option"); op.value = o.v; op.textContent = o.label; s.appendChild(op);
  }
  s.value = value;
  s.onchange = () => on(s.value as T);
  wrap.append(l, s);
  return wrap;
}

function numberField(label: string, value: number, step: number, on: (v: number) => void): HTMLElement {
  const wrap = document.createElement("label");
  wrap.style.cssText = "display:grid;gap:3px;font-size:9px;color:var(--text-tertiary)";
  const l = document.createElement("span"); l.textContent = label;
  const i = document.createElement("input"); i.type = "number"; i.step = String(step); i.value = String(value);
  i.style.cssText = "width:100%;padding:5px 6px;background:var(--bg-inset);border:1px solid var(--border-default);border-radius:6px;color:var(--text-primary);font-size:10.5px";
  i.onchange = () => on(Number(i.value) || 0);
  wrap.append(l, i);
  return wrap;
}

/**
 * Toast copy. The English sentence is the key, the Arabic one is the
 * translation; a sentence that carries a count or a type name uses
 * {placeholders} so one key serves every value ("Joined 3 wall run(s).").
 * English stays the source string everywhere else in this file too — the
 * labels go through the DOM dictionary, toasts cannot, because they are
 * built at runtime and never appear in the page markup.
 */
const MSG_AR: Record<string, string> = {
  "Action failed — see console.": "فشل الإجراء — راجع وحدة التحكم.",
  "No previous command to repeat.": "لا يوجد أمر سابق لتكراره.",
  "Select one authored element first.": "حدّد عنصرًا منشأً واحدًا أولًا.",
  "Create Similar → {type}": "إنشاء مشابه → {type}",
  "Wall chain enabled.": "تسلسل الجدران مفعّل.",
  "Wall chain disabled.": "تسلسل الجدران معطّل.",
  "Joined {n} wall run(s).": "تم ضم {n} من مقاطع الجدران.",
  "Select authored walls near a corner.": "حدّد جدرانًا منشأة قرب زاوية.",
  "Nothing to heal: these walls already meet within tolerance.": "لا شيء لضمّه: هذه الجدران تلتقي أصلًا ضمن حدود التفاوت.",
  "Moved {n} wall end(s) to meet their neighbour.": "تم تحريك {n} من نهايات الجدران لتلتقي بجارها.",
  "Reference planes module not loaded yet.": "وحدة مستويات الإسناد لم تُحمَّل بعد.",
  "Work plane: Floor (XY)": "مستوى العمل: الأرضية (XY)",
  "Work plane: Front (XZ)": "مستوى العمل: الواجهة (XZ)",
  "Pinned {n} element(s).": "تم تثبيت {n} عنصر.",
  "Select authored element(s).": "حدّد عناصر منشأة.",
  "Unpinned {n} element(s).": "تم إلغاء تثبيت {n} عنصر.",
  "No authored selection.": "لا يوجد تحديد لعناصر منشأة.",
  "Split {n} line-based element(s).": "تم تقسيم {n} عنصر خطي.",
  "Select wall / beam / MEP run(s) first.": "حدّد جدارًا أو كمرة أو مسار MEP أولًا.",
  "Processed {n} wall join(s).": "تمت معالجة {n} وصلة جدار.",
  "No joinable authored walls found.": "لا توجد جدران منشأة قابلة للضم.",
  "Aligned {n} element(s) to the first selection.": "تمت محاذاة {n} عنصر إلى أول تحديد.",
  "Select at least two authored elements.": "حدّد عنصرين منشأين على الأقل.",
  "Native IFC workflow still loading…": "مسار IFC الأصلي لا يزال قيد التحميل…",
  "Constraint tools still loading…": "أدوات القيود لا تزال قيد التحميل…",
  "Keynote/label data is driven from element properties and schedules.":
    "بيانات الرموز والتسميات تأتي من خصائص العناصر والجداول.",
  "Sun enabled.": "الشمس مفعّلة.",
  "Sun disabled.": "الشمس معطّلة.",
  "MEP colors enabled.": "ألوان MEP مفعّلة.",
  "MEP colors disabled.": "ألوان MEP معطّلة.",
  "Use the Model Tree eye controls for category/object visibility and review.":
    "استخدم أيقونات العين في شجرة النموذج لإظهار الفئات والكائنات ومراجعتها.",
  "Selected {n} objects.": "تم تحديد {n} كائن.",
};

/** Localize one toast sentence; `{name}` placeholders come from `vars`. */
function tMsg(en: string, vars?: Record<string, string | number>): string {
  const tpl = (currentDomLang() === "ar" ? MSG_AR[en] : undefined) ?? en;
  return vars
    ? tpl.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars[k] ?? ""))
    : tpl;
}

function toast(message: string, kind: "info" | "success" | "warn" = "info") {
  window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } }));
}

function selectedAuthored() {
  return getSelectedIds().map((id) => getElementById(id)).filter((el): el is NonNullable<ReturnType<typeof getElementById>> => Boolean(el));
}

function setPlanTool(tool: string): void {
  if (!isPlanViewVisible()) togglePlanView();
  const pv = (ctx.features as any).planView;
  pv?.setTool?.(tool);
}

// The state pill and the selection line read in Arabic like the rest of the
// panel. The tool ids themselves are internal, so they are named here rather
// than shown raw.
const TOOL_NAMES_AR: Record<string, string> = {
  select: "تحديد", move: "نقل", copy: "نسخ", rotate: "تدوير", mirror: "انعكاس",
  array: "مصفوفة", offset: "إزاحة", wall: "جدار", slab: "أرضية",
  "vertical-opening": "فتحة رأسية", beam: "كمرة", column: "عمود",
  footing: "أساس منفرد", duct: "مجرى هواء", pipe: "ماسورة",
  "cable-tray": "صينية كابلات", conduit: "مجرى كابلات", door: "باب",
  window: "نافذة", level: "منسوب", grid: "شبكة", ramp: "منحدر",
};

const modeling = makeSection("modeling", "1 · Modeling Orders", "place → constrain → modify");
modeling.content.append(
  row(
    action("Select / Esc", () => setAuthoringTool("select"), true),
    action("Repeat Last", () => { const cmd = getLastCommand(); if (cmd) setAuthoringTool(cmd); else toast(tMsg("No previous command to repeat.")); }),
  ),
  row(
    action("Create Similar", () => { const type = createSimilarFromSelection(); if (!type) toast(tMsg("Select one authored element first."), "warn"); else toast(tMsg("Create Similar → {type}", { type }), "success"); }),
    action("Finish / Cancel", () => setAuthoringTool(null)),
  ),
  row(
    action("Move", () => setAuthoringTool("move")),
    action("Copy", () => setAuthoringTool("copy")),
  ),
  row(
    action("Rotate", () => setAuthoringTool("rotate")),
    action("Mirror", () => setAuthoringTool("mirror")),
  ),
  row(
    action("Array", () => setAuthoringTool("array")),
    action("Offset", () => setAuthoringTool("offset")),
  ),
  row(
    action("Wall", () => setAuthoringTool("wall"), true),
    action("Floor / Roof", () => setAuthoringTool("slab")),
  ),
  row(
    action("Vertical Opening", () => setAuthoringTool("vertical-opening")),
    action("Beam / Brace", () => setAuthoringTool("beam")),
  ),
  row(
    action("Column", () => setAuthoringTool("column")),
    action("Isolated Foundation", () => setAuthoringTool("footing")),
  ),
  row(
    action("Duct", () => setAuthoringTool("duct")),
    action("Pipe", () => setAuthoringTool("pipe")),
  ),
  row(
    action("Cable Tray", () => setAuthoringTool("cable-tray")),
    action("Conduit", () => setAuthoringTool("conduit")),
  ),
  row(
    action("Door", () => setAuthoringTool("door")),
    action("Window", () => setAuthoringTool("window")),
  ),
);

const constraints = makeSection("constraints", "2 · Constraints & Hosts", "BIM-style placement behavior");
constraints.content.append(
  row(
    select("Wall Location Line", getWallLocationLine(), [
      { v: "wall-centerline", label: "Wall Centerline" },
      { v: "core-centerline", label: "Core Centerline" },
      { v: "finish-exterior", label: "Finish Exterior" },
      { v: "finish-interior", label: "Finish Interior" },
      { v: "core-exterior", label: "Core Exterior" },
      { v: "core-interior", label: "Core Interior" },
    ], (v) => setWallLocationLine(v as any)),
    select("Join Behavior", getWallJoinStatus(), [
      { v: "allow", label: "Allow Join" },
      { v: "disallow", label: "Disallow Join" },
      { v: "butt", label: "Butt" },
      { v: "chamfer", label: "Chamfer" },
      { v: "extended", label: "Extended" },
    ], (v) => setWallJoinStatus(v as any)),
  ),
  row(
    action("Chain: ON / OFF", () => { setWallChain(!getWallChain()); toast(tMsg(getWallChain() ? "Wall chain enabled." : "Wall chain disabled."), "success"); }),
    numberField("Wall Offset (m)", getWallOffset(), 0.01, (v) => setWallOffset(v)),
  ),
  row(
    action("Join Selected Walls", () => { const n = joinSelectedWalls(); toast(n ? tMsg("Moved {n} wall end(s) to meet their neighbour.", { n }) : tMsg("Nothing to heal: these walls already meet within tolerance."), n ? "success" : "warn"); }),
    action("Work Plane XY", () => { const rp = (ctx.features as any)?.refPlanes; if (!rp?.setActiveWorkPlane) { toast(tMsg("Reference planes module not loaded yet."), "warn"); return; } rp.setActiveWorkPlane("rp-xy"); toast(tMsg("Work plane: Floor (XY)"), "success"); }),
  ),
  row(
    action("Work Plane XZ (Front)", () => { const rp = (ctx.features as any)?.refPlanes; if (!rp?.setActiveWorkPlane) { toast(tMsg("Reference planes module not loaded yet."), "warn"); return; } rp.setActiveWorkPlane("rp-xz"); toast(tMsg("Work plane: Front (XZ)"), "success"); }),
    action("Level / Datum", () => setAuthoringTool("level")),
  ),
  row(
    action("Grid / Datum", () => setAuthoringTool("grid")),
    action("Ramp", () => setAuthoringTool("ramp")),
  ),
);

const modify = makeSection("modify", "3 · Modify & Constraints", "selection aware");
modify.content.append(
  row(
    action("Pin Selected", () => { const n = pinSelected(true); toast(n ? tMsg("Pinned {n} element(s).", { n }) : tMsg("Select authored element(s)."), n ? "success" : "warn"); }),
    action("Unpin Selected", () => { const n = pinSelected(false); toast(n ? tMsg("Unpinned {n} element(s).", { n }) : tMsg("No authored selection."), n ? "success" : "warn"); }),
  ),
  row(
    action("Split @ Midpoint", () => { const n = splitSelectedAtMidpoint(); toast(n ? tMsg("Split {n} line-based element(s).", { n }) : tMsg("Select wall / beam / MEP run(s) first."), n ? "success" : "warn"); }),
    action("Join / Heal Walls", () => { const n = joinSelectedWalls(); toast(n ? tMsg("Moved {n} wall end(s) to meet their neighbour.", { n }) : tMsg("Nothing to heal: these walls already meet within tolerance."), n ? "success" : "warn"); }),
  ),
  row(
    action("Align X", () => { const n = alignSelectedAxis("x"); toast(n ? tMsg("Aligned {n} element(s) to the first selection.", { n }) : tMsg("Select at least two authored elements."), n ? "success" : "warn"); }),
    action("Align Z", () => { const n = alignSelectedAxis("z"); toast(n ? tMsg("Aligned {n} element(s) to the first selection.", { n }) : tMsg("Select at least two authored elements."), n ? "success" : "warn"); }),
  ),
  row(
    action("Native IFC: Make editable", () => {
      const n = (ctx as any).features?.nativeIfc;
      if (!n?.makeModelEditable) { toast(tMsg("Native IFC workflow still loading…"), "warn"); return; }
      void n.makeModelEditable();
    }),
    action("Native IFC: Export IFC4", () => {
      const n = (ctx as any).features?.nativeIfc;
      if (!n?.exportUpdatedIfc) { toast(tMsg("Native IFC workflow still loading…"), "warn"); return; }
      n.exportUpdatedIfc();
    }),
    action("Native IFC: Workflow panel", () => {
      const n = (ctx as any).features?.nativeIfc;
      if (!n?.open) { toast(tMsg("Native IFC workflow still loading…"), "warn"); return; }
      n.open();
    }),
    action("Lock Distance", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.lockDistance(); }),
    action("Equal Length", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.equalLength(); }),
  ),
  row(
    action("Parallel", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.parallel(); }),
    action("Perpendicular", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.perpendicular(); }),
  ),
  row(
    action("Align (Constraint)", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.alignment(); }),
    action("Manage Constraints", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.manage(); }),
  ),
  row(
    action("Solve Constraints", () => { const t = (ctx as any).features?.constraintTools; if (!t) { toast(tMsg("Constraint tools still loading…"), "warn"); return; } t.solve(); }),
    action("Properties", () => { if (!isPropertyPaletteVisible()) togglePropertyPalette(); }),
  ),
  row(
    action("Project Browser", () => { if (!isProjectBrowserVisible()) toggleProjectBrowser(); }),
  ),
);

const annotation = makeSection("annotation", "4 · Annotation & Dimensioning", "document the model");
annotation.content.append(
  row(
    action("Aligned Dimension", () => setPlanTool("dim-aligned"), true),
    action("Linear Dimension", () => setPlanTool("dim-linear")),
  ),
  row(
    action("Angular Dimension", () => { setPlanTool("dim-angular"); }),
    action("Spot Elevation", () => { setPlanTool("spot-elev"); }),
  ),
  row(
    action("Tag Element", () => setPlanTool("tag")),
    action("Room / Space Tag", () => setPlanTool("room-tag")),
  ),
  row(
    action("Material Tag", () => setPlanTool("material-tag")),
    action("Text Note", () => setPlanTool("text")),
  ),
  row(
    action("Revision Cloud", () => { void import("./revision-cloud").then((m) => m.beginCloudPlacement()); }),
    action("Keynote / Label", () => { if (!isPropertyPaletteVisible()) togglePropertyPalette(); toast(tMsg("Keynote/label data is driven from element properties and schedules.")); }),
  ),
  row(
    action("Schedules", () => { if (!isSchedulesVisible()) toggleSchedules(); }),
    action("Sheets", () => { if (!isSheetsPanelVisible()) toggleSheetsPanel(); }),
  ),
);

const graphics = makeSection("graphics", "5 · View & Visual Appearance", "presentation / QA");
graphics.content.append(
  row(
    select<VisualPreset>("Visual Style", getVisualPreset(), [
      { v: "wireframe", label: "Wireframe" },
      { v: "hidden-line", label: "Hidden Line" },
      { v: "shaded", label: "Shaded" },
      { v: "shaded-edges", label: "Shaded + Edges" },
      { v: "consistent-colors", label: "Consistent Colors" },
      { v: "realistic", label: "Realistic" },
      { v: "ray-trace", label: "Ray Trace" },
    ], (v) => setVisualPreset(v)),
    select("Background", getSceneBackground(), [
      { v: "studio", label: "Studio" },
      { v: "paper", label: "Paper" },
      { v: "night", label: "Night" },
    ], (v) => setSceneBackground(v as any)),
  ),
  row(
    numberField("Transparency %", getSceneTransparency(), 5, (v) => setSceneTransparency(Math.max(0, Math.min(90, v)))),
    action("Sun / Shadows", () => { setSunEnabled(!isSunEnabled()); toast(tMsg(isSunEnabled() ? "Sun enabled." : "Sun disabled.")); }),
  ),
  row(
    action("MEP Discipline Colors", () => { toggleMepColors(); toast(tMsg(isMepColoringActive() ? "MEP colors enabled." : "MEP colors disabled.")); }),
    action("Saved Views / Gallery", () => { if (!isSavedViewsPanelVisible()) toggleSavedViewsPanel(); }),
  ),
  row(
    action("Category Visibility", () => { if (!isModelTreePanelVisible()) toggleModelTreePanel(); toast(tMsg("Use the Model Tree eye controls for category/object visibility and review.")); }),
    action("Reveal / Show All", () => { try { (ctx.hider as any)?.show?.(); } catch {} }),
  ),
  row(
    action("Section Box / Cut", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.toggleSectionBox3d());
    }),
    action("Reset Section Box", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.resetSectionBox3d());
    }),
  ),
  row(
    action("Section Plane", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.toggleSectionPlane3d());
    }),
    action("View Templates", () => { window.dispatchEvent(new CustomEvent("obs:bim-command", { detail: { id: "view.templates" } })); }),
  ),
  row(
    action("Zoom Extents", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.zoomExtents3d(false));
    }),
    action("Zoom Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.zoomExtents3d(true));
    }),
  ),
  row(
    action("Camera Home", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.cameraHome3d());
    }),
    action("Reveal / Show All", () => {
      try { (ctx.hider as any)?.show?.(); } catch {}
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.resetVisibility3d());
    }),
  ),
);

const visibility = makeSection("visibility", "6 · Visibility & Selection", "temporary review controls");
visibility.content.append(
  row(
    action("Select All", async () => { const r = await selectAllObjects(); toast(tMsg("Selected {n} objects.", { n: r.fragments + r.authored }), "success"); }),
    action("Clear Selection", () => { void clearAllSelection(); }),
  ),
  row(
    action("Isolate Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.isolateSelection3d());
    }),
    action("Hide Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.hideSelection3d());
    }),
  ),
  row(
    action("Reset Visibility", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.resetVisibility3d());
    }),
    action("Model Health", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.modelHealthAudit());
    }),
  ),
  row(
    action("Element Census", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.modelCensus());
    }),
    action("Export Sel CSV", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.exportSelectionCsv());
    }),
  ),
  row(
    action("IFC Interop Report", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.showIfcInteropReport());
    }),
    action("Family Creator", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.openFamilyCreator());
    }),
  ),
  row(
    action("Similar Type", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.selectSimilarType());
    }),
    action("Hide Category", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.hideSelectedCategories());
    }),
  ),
  row(
    action("Level Report", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.levelReport());
    }),
    action("Linked Models", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.linkedModelsSummary());
    }),
  ),
  row(
    action("Select by Level", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.selectByActiveLevel());
    }),
    action("Units Report", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-12").then((m) => m.unitsReport());
    }),
  ),
  row(
    action("Count by Type", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-13").then((m) => m.countByType());
    }),
    action("Zoom Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-13").then((m) => m.zoomToSelection());
    }),
  ),
  row(
    action("Project Summary", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-14").then((m) => m.projectSummary());
    }),
    action("Search Elements", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-14").then((m) => m.elementSearch());
    }),
  ),
  row(
    action("Copy IDs", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-14").then((m) => m.copySelectedIds());
    }),
    action("Diagnostics", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-14").then((m) => m.runDiagnosticsDump());
    }),
  ),
  row(
    action("Recovery", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-11").then((m) => m.openRecoveryUi());
    }),
    action("Show All", () => { try { (ctx.hider as any)?.show?.(); } catch {} void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.resetVisibility3d()); }),
  ),
  row(
    action("Hide Category", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.hideSelectedCategory3d());
    }),
    action("Selection Report", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-9").then((m) => m.selectionReport3d());
    }),
  ),
  row(
    action("Select Similar", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.selectSimilar3d());
    }),
    action("Invert Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.invertSelection3d());
    }),
  ),
  row(
    action("Ghost Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.ghostSelection3d());
    }),
    action("Clear Ghost", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.unghostAll3d());
    }),
  ),
  row(
    action("Measure Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.measureSelection3d());
    }),
    action("Clear Selection", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.clearSelection3d());
    }),
  ),
  row(
    action("Toggle Wireframe", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.cycleWireframe3d());
    }),
    action("Toggle Ortho", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.toggleOrtho3d());
    }),
  ),
  row(
    action("Toggle Grids", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.toggleGrids3d());
    }),
    action("Toggle Levels", () => {
      void import("../modules/bim-gaps/critical-workflow-pack-10").then((m) => m.toggleLevels3d());
    }),
  ),
  row(
    action("Properties", () => { if (!isPropertyPaletteVisible()) togglePropertyPalette(); }),
    action("Category / Filters", () => { if (!isModelTreePanelVisible()) toggleModelTreePanel(); }),
  ),
  row(
    action("Issues / BCF", () => { if (!isIssuesPanelVisible()) toggleIssuesPanel(); }),
    action("Project Browser", () => { if (!isProjectBrowserVisible()) toggleProjectBrowser(); }),
  ),
  row(
    action("IDS Validation", () => { if (!isIdsPanelVisible()) toggleIdsPanel(); }),
    action("4D Simulation", () => { if (!isTimelinePanelVisible()) toggleTimelinePanel(); }),
  ),
);

const production = makeSection("production", "7 · BIM Delivery", "information → sheets → handover", false);
production.content.append(
  row(
    action("Project Browser", () => { if (!isProjectBrowserVisible()) toggleProjectBrowser(); }),
    action("Schedules", () => { if (!isSchedulesVisible()) toggleSchedules(); }),
  ),
  row(
    action("Sheets / Documentation", () => { if (!isSheetsPanelVisible()) toggleSheetsPanel(); }),
    action("Saved Views", () => { if (!isSavedViewsPanelVisible()) toggleSavedViewsPanel(); }),
  ),
  row(
    action("Issues / BCF", () => { if (!isIssuesPanelVisible()) toggleIssuesPanel(); }),
    action("IDS", () => { if (!isIdsPanelVisible()) toggleIdsPanel(); }),
  ),
  row(
    action("Plan Workspace", () => { if (!isPlanViewVisible()) togglePlanView(); }, true),
    action("Model Browser", () => { if (!isProjectBrowserVisible()) toggleProjectBrowser(); }),
  ),
);

const selectionInfo = document.createElement("div");
selectionInfo.style.cssText =
  "padding:7px 9px;border:1px dashed var(--border-default);border-radius:8px;color:var(--text-tertiary);" +
  "font:10px/1.45 ui-monospace,monospace;background:rgba(255,255,255,.012)";
body.appendChild(selectionInfo);

let dock: DockHandle | null = null;
let visible = false;

function refresh(): void {
  const authored = selectedAuthored().filter(Boolean);
  const tool = getActiveTool();
  statePill.textContent = authored.length
    ? `${authored.length} عنصر محرَّر محدد`
    : selection.size()
      ? `${selection.size()} عنصر نموذج محدد`
      : tool ? `الأمر: ${TOOL_NAMES_AR[tool] ?? tool}` : "جاهز";

  const first = authored[0];
  selectionInfo.textContent = first
    ? `التحديد: ${first.name} · الفئة=${first.type} · ${first.properties?.pinned ? "مثبت" : "قابل للتحرير"}`
    : selection.size()
      ? `التحديد: ${selection.size()} عنصر مدمج في ${selection.modelCount()} نموذج`
      : "التحديد: لا شيء · ابدأ بـ تحديد ثم أدرج أو عدّل أو علّق بالترتيب.";
}

export function toggleBimToolbox(): void {
  visible ? hideBimToolbox() : showBimToolbox();
}

export function showBimToolbox(): void {
  visible = true;
  if (!panel.parentElement) ctx.rightHost.appendChild(panel);
  panel.style.display = "flex";
  if (!dock) {
    dock = makeDockable(panel, { id: "bim-toolbox", host: ctx.rightHost, header, minWidth: 330, minHeight: 360, defaultDock: "right", defaultWidth: 370, defaultHeight: 690 });
  }
  dock.show();
  refresh();
}

export function hideBimToolbox(): void {
  visible = false;
  dock?.hide();
  panel.style.display = "none";
}

export function isBimToolboxVisible(): boolean { return visible; }

export function setupBimToolbox(): void {
  if (panel.parentElement !== ctx.rightHost) ctx.rightHost.appendChild(panel);
  dock = makeDockable(panel, { id: "bim-toolbox", host: ctx.rightHost, header, minWidth: 330, minHeight: 360, defaultDock: "right", defaultWidth: 370, defaultHeight: 690 });
  panel.style.display = "none";
  selection.onChange(refresh);
  window.addEventListener("obs-toast", refresh as EventListener);
  onAuthoringChange(refresh);
  refresh();
  // openbim-fix:workspace-layout -- expose the panel via the feature
  // registry so workspace-layout can save/restore its open state.
  (ctx.features as any).bimToolbox = {
    open: showBimToolbox,
    close: hideBimToolbox,
    toggle: toggleBimToolbox,
    isVisible: isBimToolboxVisible,
  };
  // openbim-fix:workspace-layout -- expose the panel via the feature
  // registry so workspace-layout can save/restore its open state.
  ctx.features.bimToolbox = {
    open: showBimToolbox,
    close: hideBimToolbox,
    toggle: toggleBimToolbox,
    isVisible: isBimToolboxVisible,
  };
}