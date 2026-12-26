/**
 * Critical workflow pack — 10 documentation / production gaps closed as one unit:
 *  1. AUTOTAGALL        assign Marks to doors, windows, rooms, columns
 *                         (drawn tags are Plan Workspace Tag All's job)
 *  2. DOORSCHEDULE      open the Door Schedule template in the Schedules panel
 *  3. WINDOWSCHEDULE    open the Window Schedule template in the panel
 *  4. WALLSCHEDULE      open the Wall Schedule template in the panel
 *  5. CREATESHEETPACK   standard A-101/A-201/A-301 sheets
 *  6. CREATEVIEWS       plan per level + 4 elevations
 *  7. MATERIALTAKEOFF   open the Material Takeoff template in the panel
 *  8. COLUMNSONGRID     columns at grid intersections
 *  9. MATCHPROP         copy type props between same-category elements
 * 10. SPACEELEMENTS     equal spacing along a line for selected point elements
 */
import { ctx } from "../../core/context";
import { notify } from "../../core/notify";
import {
  addSheetAnnotation, addViewport, createSheet, duplicatePlacementMessage, listSheets,
} from "../sheets/sheets";
import { createView, ensureColorSchemeLegendView, ensureKeynoteLegendView, listViews, updateView } from "../views/store";
import { defaultElevationOrigin } from "../views/elevation-marker";
import { registerCommand } from "../../features/command-palette";
import { cloneTemplate, getTemplate } from "../schedules/schedule-templates";
import { undoable } from "../../core/undoable";
import { toggleGridBubbles } from "../grid-bubbles/types";
import { matchlineAcrossModel, matchlineLength, type MatchlineRecord } from "../matchline/matchline-store";
import { notifyAnnotationChange } from "../views/annotation-store";

/* ── Module-local result state (retrieved via ctx.features.workflowPack) ── */
let lastSchedule: { title: string; rows: ScheduleRow[]; at: number } | null = null;
let lastTakeoff: Array<{ category: string; qty: number; unit: string }> = [];

type Any = Record<string, any>;

function authoring(): Any | null {
  return (ctx.features as Any)?.authoring ?? null;
}

function elements(): Any[] {
  return authoring()?.getElements?.() ?? [];
}

function levels(): Any[] {
  return (authoring()?.getLevels?.() ?? []).slice().sort((a: Any, b: Any) => a.elevation - b.elevation);
}

function grids(): Any[] {
  return authoring()?.getGrids?.() ?? [];
}

/* ── 1. Assign marks ─────────────────────────────────────────────── */
// Honest scope: this only stamps missing Mark properties. It does not draw
// tags — drawn tags belong to the plan view (Plan Workspace Tag All), and a
// previous version wrote tag records to an unread localStorage key while
// toasting "Tagged N" for tags nothing rendered.

export function autoTagAll(): number {
  const targets = elements().filter((e) =>
    ["door", "window", "column", "room", "equipment", "stairs"].includes(e.type),
  );
  let marked = 0;
  const byType = new Map<string, number>();
  for (const e of targets) {
    if (e.properties?.Mark || e.properties?.mark) continue;
    const n = (byType.get(e.type) ?? 0) + 1;
    byType.set(e.type, n);
    const prefix = e.type === "door" ? "D" : e.type === "window" ? "W" : e.type === "column" ? "C" : "E";
    e.properties = { ...(e.properties ?? {}), Mark: `${prefix}${String(n).padStart(2, "0")}` };
    marked++;
  }
  try {
    authoring()?.rebuildAuthored?.() ?? authoring()?.rebuild?.();
  } catch { /* */ }
  notify(
    marked ? "success" : "info",
    marked
      ? `Assigned ${marked} mark(s) — use Plan Workspace Tag All for drawn tags`
      : "All doors/windows/columns/rooms already have marks — use Plan Workspace Tag All for drawn tags",
  );
  return marked;
}

/* ── 2–4. Schedules ──────────────────────────────────────────────── */

export interface ScheduleRow {
  mark: string;
  type: string;
  size: string;
  count: number;
  level?: string;
  length?: number;
  notes?: string;
}

function doorWindowRows(kind: "door" | "window"): ScheduleRow[] {
  const map = new Map<string, ScheduleRow>();
  for (const e of elements()) {
    if (e.type !== kind) continue;
    const mark = String(e.properties?.Mark ?? e.properties?.mark ?? e.name ?? e.id);
    const w = Number(e.params?.width ?? 0.9);
    const h = Number(e.params?.height ?? (kind === "door" ? 2.1 : 1.4));
    const size = `${Math.round(w * 1000)}×${Math.round(h * 1000)}`;
    const key = `${mark}|${size}`;
    const prev = map.get(key);
    if (prev) prev.count++;
    else map.set(key, { mark, type: kind, size, count: 1, notes: String(e.properties?.family ?? "") });
  }
  return [...map.values()].sort((a, b) => a.mark.localeCompare(b.mark));
}

function wallRows(): ScheduleRow[] {
  const map = new Map<string, ScheduleRow>();
  for (const e of elements()) {
    if (e.type !== "wall" && e.type !== "curtain-wall") continue;
    const typeName = String(e.properties?.wallTypeId ?? e.properties?.family ?? e.type);
    const th = Number(e.params?.thickness ?? 0.2);
    const len =
      e.params?.start && e.params?.end
        ? Math.hypot(e.params.end[0] - e.params.start[0], e.params.end[1] - e.params.start[1])
        : 0;
    const key = `${typeName}|${th.toFixed(3)}`;
    const prev = map.get(key);
    if (prev) {
      prev.count++;
      prev.length = (prev.length ?? 0) + len;
    } else {
      map.set(key, {
        mark: typeName,
        type: e.type,
        size: `${Math.round(th * 1000)} mm`,
        count: 1,
        length: len,
      });
    }
  }
  return [...map.values()];
}

/**
 * Open a built-in schedule template in the real Schedules panel. The panel
 * handle with setDefinition lives on ctx.features.schedules (the
 * "schedulesPanel" service facade only exposes toggle/isVisible).
 * Returns false (with a warn toast) when the panel is not ready — never a
 * success toast for a schedule nobody can see.
 */
function openScheduleTemplate(templateId: string, title: string): boolean {
  const panel = (ctx.features as Any)?.schedules;
  const tpl = getTemplate(templateId);
  if (!tpl || typeof panel?.setDefinition !== "function") {
    notify("warn", `${title}: Schedules panel not ready`);
    return false;
  }
  panel.setDefinition(cloneTemplate(tpl));
  if (typeof panel.isVisible === "function" && !panel.isVisible()) panel.toggle?.();
  return true;
}

function emitSchedule(title: string, rows: ScheduleRow[], templateId: string): ScheduleRow[] {
  lastSchedule = { title, rows, at: Date.now() };
  // The panel is the work, but a command that shows nothing in the command
  // line reads as a no-op — report the rows that reached the panel.
  if (openScheduleTemplate(templateId, title)) notify("success", `${title}: ${rows.length} row(s) in the Schedules panel`);
  return rows;
}

export const buildDoorSchedule = () => emitSchedule("Door Schedule", doorWindowRows("door"), "tpl-door");
export const buildWindowSchedule = () => emitSchedule("Window Schedule", doorWindowRows("window"), "tpl-window");
export const buildWallSchedule = () => emitSchedule("Wall Schedule", wallRows(), "tpl-wall");

/* ── 5. Sheet pack ───────────────────────────────────────────────── */

/**
 * What a pack sheet carries the moment it exists.
 *
 * A sheet with nothing on it exports a blank PDF, and a plan viewport on the
 * Schedules sheet would be wrong content rather than empty content, so each
 * sheet gets what its name implies: the plan sheet gets the level plan view,
 * the cover gets its note, and the rest say in one line what belongs there.
 */
const PACK_NOTES: Record<string, string> = {
  "A-001": "Cover sheet — project name, issue date and revision history go here. Use + Note to add text.",
  "A-201": "Elevations go here — create an elevation view in the Views panel, then + Viewport to place it.",
  "A-301": "Sections go here — create a section view in the Views panel, then + Viewport to place it.",
  "A-401": "Schedules go here — create a schedule, then Place on sheet from the Schedules panel.",
  "A-501": "Details go here — draw the detail, then place it as a view.",
};

function placePackContent(sheet: ReturnType<typeof createSheet>): void {
  const note = PACK_NOTES[sheet.number];
  if (sheet.number === "A-101") {
    // The plan sheet is the one a plan belongs on. Standard views are created
    // first when the project has none yet, so a fresh pack is printable.
    if (!listViews().some((v: Any) => v.kind === "plan")) {
      try { createStandardViews(); } catch (e) { console.warn("[sheet-pack] views", e); }
    }
    const plan = listViews().find((v: Any) => v.kind === "plan");
    if (plan) {
      // One-sheet rule: if the plan already sits on another sheet the
      // store refuses — leave a note saying where it lives instead of
      // stacking a second copy or pretending the sheet has the plan.
      const placed = addViewport(sheet.id, {
        viewId: plan.id,
        viewType: "plan",
        x: 20,
        y: 20,
        width: 400,
        height: 280,
        scale: "1:" + (Number(plan.scale) || 100),
        title: plan.name,
      });
      if (!placed) {
        addSheetAnnotation(sheet.id, {
          text: duplicatePlacementMessage(plan.name, plan.id), x: 24, y: 24,
        });
      }
      return;
    }
  }
  if (note) addSheetAnnotation(sheet.id, { text: note, x: 24, y: 24 });
}

/* ── 5b. Keynote legend ──────────────────────────────────────────── */

/**
 * Create the project's keynote legend view and place it on the sheet on screen.
 *
 * A legend lists the keynotes of the sheet it sits on, so it needs a sheet: with
 * none open the command says that instead of placing the table somewhere the
 * user cannot see it.
 */
export function createKeynoteLegend(): string | null {
  const panel = (ctx.features as Any).sheets2dPanel;
  const sheetId: string | null = panel?.currentSheetId?.() ?? null;
  if (!sheetId) {
    notify("warn", "Open a sheet first - the legend lists the keynotes on that sheet");
    return null;
  }
  return placeLegendOnSheet(sheetId, ensureKeynoteLegendView("sheet"), "Keynote legend");
}

/**
 * Place the colour-fill legend on the sheet on screen (Batch 3 Wave
 * 3): it lists the colour scheme of a plan view on that sheet. With
 * no sheet open it returns null WITHOUT a toast — the ribbon caller
 * creates the legend view and opens it in the Views panel instead,
 * saying so; the palette row notifies. One placement path either way.
 */
export function createColorFillLegend(): string | null {
  const panel = (ctx.features as Any).sheets2dPanel;
  const sheetId: string | null = panel?.currentSheetId?.() ?? null;
  if (!sheetId) return null;
  return placeLegendOnSheet(sheetId, ensureColorSchemeLegendView("sheet"), "Color fill legend");
}

function placeLegendOnSheet(sheetId: string, view: Any, label: string): string {
  // (body below is the shared keynote placement, label-parameterised)
  const sheet = (listSheets() ?? []).find((s: Any) => s.id === sheetId);
  const already = sheet?.viewports?.some((vp: Any) => vp.viewId === view.id);
  let placed = already;
  if (!already) {
    const offset = (sheet?.viewports?.length ?? 0) * 12;
    // Legends may repeat across sheets; null means the sheet is gone.
    placed = !!addViewport(sheetId, {
      viewId: view.id,
      viewType: "legend",
      x: 24 + offset,
      y: 24 + offset,
      width: 140,
      height: 70,
      scale: "1:1",
      // A legend is paper space: its table is laid out in millimetres and its
      // text is sized against the row pitch. Content-fitting the viewport (the
      // default) scales the whole table down to fit the sheet and the text with
      // it, so the rows print on top of each other; 1:1 prints it as drawn.
      fitMode: "scale",
      title: view.name,
    });
  }
  notify(
    placed ? "success" : "error",
    already ? `${label} is already on this sheet`
      : placed ? `${label} placed on this sheet`
        : `${label} could not be placed — the sheet no longer exists`,
  );
  return view.id;
}

export function createSheetPack(): number {
  const existing = new Set((listSheets() ?? []).map((s: Any) => s.number));
  const pack = [
    { number: "A-001", name: "Cover / Notes" },
    { number: "A-101", name: "Floor Plans" },
    { number: "A-201", name: "Elevations" },
    { number: "A-301", name: "Sections" },
    { number: "A-401", name: "Schedules" },
    { number: "A-501", name: "Details" },
  ];
  let n = 0;
  for (const s of pack) {
    if (existing.has(s.number)) continue;
    try {
      const sheet = createSheet({ number: s.number, name: s.name, size: "A1" });
      placePackContent(sheet);
      n++;
    } catch (e) {
      console.warn("[sheet-pack]", e);
    }
  }
  notify("success", n ? `Created ${n} sheet(s)` : "Sheet pack already exists");
  return n;
}

/* ── 6. Views pack ───────────────────────────────────────────────── */

export function createStandardViews(): number {
  let n = 0;
  const existing = new Set((listViews() ?? []).map((v: Any) => v.name));
  for (const lv of levels()) {
    const name = `Plan — ${lv.name ?? lv.id}`;
    if (existing.has(name)) continue;
    try {
      const def = createView("plan", name, "ARC");
      if (def?.plan) {
        def.plan.levelElevation = Number(lv.elevation) || 0;
        def.plan.cutHeight = 1.2;
      }
      n++;
    } catch (e) {
      console.warn("[views]", e);
    }
  }
  for (const dir of ["north", "south", "east", "west"] as const) {
    const name = `Elevation — ${dir}`;
    if (existing.has(name)) continue;
    try {
      const def = createView("elevation", name, "ARC");
      // Direction AND its viewer-side origin, persisted through
      // updateView (mutating the returned def alone never marked the
      // project dirty).
      if (def?.elevation) {
        updateView(def.id, {
          elevation: { ...def.elevation, direction: dir, origin: defaultElevationOrigin(dir) },
        });
      }
      n++;
    } catch (e) {
      console.warn("[elev]", e);
    }
  }
  if (!existing.has("Section — A")) {
    try {
      createView("section", "Section — A", "ARC");
      n++;
    } catch { /* */ }
  }
  notify("success", n ? `Created ${n} view(s)` : "Standard views already present");
  return n;
}

/* ── 7. Material takeoff ─────────────────────────────────────────── */

export function materialTakeoff(): Array<{ category: string; qty: number; unit: string }> {
  const out: Array<{ category: string; qty: number; unit: string }> = [];
  let wallLen = 0, wallArea = 0, slabArea = 0, doorN = 0, winN = 0, colN = 0;
  for (const e of elements()) {
    if (e.type === "wall" || e.type === "curtain-wall") {
      const len =
        e.params?.start && e.params?.end
          ? Math.hypot(e.params.end[0] - e.params.start[0], e.params.end[1] - e.params.start[1])
          : 0;
      const h = Number(e.params?.height) || 3;
      wallLen += len;
      wallArea += len * h;
    } else if (e.type === "slab" || e.type === "roof" || e.type === "ceiling") {
      const poly = e.params?.polygon as Array<[number, number]> | undefined;
      if (poly && poly.length >= 3) {
        let a = 0;
        for (let i = 0; i < poly.length; i++) {
          const p = poly[i], q = poly[(i + 1) % poly.length];
          a += p[0] * q[1] - q[0] * p[1];
        }
        slabArea += Math.abs(a) * 0.5;
      }
    } else if (e.type === "door") doorN++;
    else if (e.type === "window") winN++;
    else if (e.type === "column") colN++;
  }
  out.push(
    { category: "Walls length", qty: +wallLen.toFixed(2), unit: "m" },
    { category: "Walls area (gross)", qty: +wallArea.toFixed(2), unit: "m²" },
    { category: "Floor/roof area", qty: +slabArea.toFixed(2), unit: "m²" },
    { category: "Doors", qty: doorN, unit: "ea" },
    { category: "Windows", qty: winN, unit: "ea" },
    { category: "Columns", qty: colN, unit: "ea" },
  );
  lastTakeoff = out;
  if (openScheduleTemplate("tpl-material", "Material takeoff"))
    notify("success", `Material takeoff: ${out.length} categories in the Schedules panel`);
  return out;
}

/* ── 8. Columns on grid ──────────────────────────────────────────── */

export async function columnsOnGrid(): Promise<number> {
  const a = authoring();
  const gs = grids();
  if (gs.length < 2) {
    notify("warn", "Need at least 2 grids");
    return 0;
  }
  // Intersect axis-aligned / general grid lines
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < gs.length; i++) {
    for (let j = i + 1; j < gs.length; j++) {
      const A = gs[i], B = gs[j];
      if (!A.start || !A.end || !B.start || !B.end) continue;
      const hit = segIntersect(
        A.start[0], A.start[1], A.end[0], A.end[1],
        B.start[0], B.start[1], B.end[0], B.end[1],
      );
      if (hit) pts.push(hit);
    }
  }
  // Dedupe
  const seen = new Set<string>();
  const unique = pts.filter(([x, z]) => {
    const k = `${x.toFixed(2)},${z.toFixed(2)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  let n = 0;
  for (const [x, z] of unique) {
    try {
      const id = await a?.createElementByType?.("column", { point: [x, z] });
      if (id) n++;
    } catch { /* */ }
  }
  notify("success", n ? `Placed ${n} column(s) on grid intersections` : "No intersections or create failed");
  return n;
}

function segIntersect(
  x1: number, y1: number, x2: number, y2: number,
  x3: number, y3: number, x4: number, y4: number,
): [number, number] | null {
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(den) < 1e-12) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
  const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

/* ── 9. Match properties ─────────────────────────────────────────── */

function matchPropertiesImpl(sourceId: string, targetIds: string[]): number {
  const els = elements();
  const src = els.find((e) => e.id === sourceId);
  if (!src) {
    notify("warn", "Source element not found");
    return 0;
  }
  let n = 0;
  for (const id of targetIds) {
    if (id === sourceId) continue;
    const t = els.find((e) => e.id === id);
    if (!t || t.type !== src.type) continue;
    t.properties = {
      ...(t.properties ?? {}),
      wallTypeId: src.properties?.wallTypeId,
      family: src.properties?.family,
      layers: src.properties?.layers,
      Material: src.properties?.Material ?? src.properties?.material,
      material: src.properties?.material ?? src.properties?.Material,
    };
    if (src.params?.thickness != null) t.params.thickness = src.params.thickness;
    if (src.params?.height != null && (t.type === "wall" || t.type === "column")) {
      t.params.height = src.params.height;
    }
    n++;
  }
  try {
    authoring()?.rebuildAuthored?.() ?? authoring()?.rebuild?.();
  } catch { /* */ }
  notify("success", `Matched properties onto ${n} element(s)`);
  return n;
}

/** Match from first selected onto rest (via authoring selection if available). */
export function matchPropertiesFromSelection(): number {
  const a = authoring();
  const ids: string[] =
    a?.getSelectedIds?.() ??
    a?.getSelection?.() ??
    [];
  if (!ids.length) {
    notify("warn", "Select source then targets (source = first)");
    return 0;
  }
  return matchProperties(ids[0], ids.slice(1));
}

/* ── 10. Space point elements evenly ─────────────────────────────── */

function spaceElementsEvenlyImpl(ids?: string[]): number {
  const a = authoring();
  const sel: string[] =
    ids ??
    a?.getSelectedIds?.() ??
    [];
  const pts = elements().filter(
    (e) => sel.includes(e.id) && e.params?.point,
  );
  if (pts.length < 3) {
    notify("warn", "Select 3+ point elements (columns, equipment) to space");
    return 0;
  }
  pts.sort((a, b) => a.params.point[0] - b.params.point[0] || a.params.point[1] - b.params.point[1]);
  const first = pts[0].params.point as [number, number];
  const last = pts[pts.length - 1].params.point as [number, number];
  for (let i = 0; i < pts.length; i++) {
    const t = i / (pts.length - 1);
    pts[i].params.point = [
      first[0] + (last[0] - first[0]) * t,
      first[1] + (last[1] - first[1]) * t,
    ];
  }
  try {
    a?.rebuildAuthored?.() ?? a?.rebuild?.();
  } catch { /* */ }
  notify("success", `Spaced ${pts.length} elements evenly`);
  return pts.length;
}

/* ── Boot ────────────────────────────────────────────────────────── */

/**
 * Place a matchline across the model's extents and repaint the plan. Shared by
 * the palette row and the ribbon button so both do exactly the same thing.
 */
export function createMatchline(): MatchlineRecord | null {
  const els = (ctx.features as Any)?.authoring?.getElements?.() ?? [];
  // Matchlines are annotation: bind to the annotation source (the
  // primary's set when a dependent view is open in the workspace).
  const pv = (ctx.features as Any)?.planView;
  const viewId = pv?.annotationViewId?.() ?? pv?.currentViewId?.() ?? null;
  const rec = matchlineAcrossModel(els, viewId);
  if (!rec) { notify("warn", "Matchline: nothing in the model to span"); return null; }
  notifyAnnotationChange();
  (ctx.features as Any)?.planView?.regenerate?.();
  notify("success", `Matchline ${rec.id} placed (${matchlineLength(rec).toFixed(1)} m, labels ${rec.leftLabel}/${rec.rightLabel})`);
  return rec;
}

export function setupCriticalWorkflowPack(): void {
  const api = {
    autoTagAll,
    buildDoorSchedule,
    buildWindowSchedule,
    buildWallSchedule,
    createSheetPack,
    createKeynoteLegend,
    createColorFillLegend,
    createStandardViews,
    materialTakeoff,
    columnsOnGrid,
    matchProperties,
    matchPropertiesFromSelection,
    spaceElementsEvenly,
    createMatchline,
    getLastSchedule: () => lastSchedule,
    getLastTakeoff: () => lastTakeoff,
  };
  (ctx.features as Any).workflowPack = api;

  const cmds: Array<[string, string, string, () => void]> = [
    ["rg-autotag", "Assign marks to doors/windows/columns/rooms", "Documentation", () => void autoTagAll()],
    ["rg-door-sch", "Schedule: doors", "Documentation", () => void buildDoorSchedule()],
    ["rg-win-sch", "Schedule: windows", "Documentation", () => void buildWindowSchedule()],
    ["rg-wall-sch", "Schedule: walls", "Documentation", () => void buildWallSchedule()],
    ["rg-sheet-pack", "Sheets: create standard pack", "Documentation", () => void createSheetPack()],
    ["rg-keynote-legend", "Sheets: keynote legend", "Documentation", () => void createKeynoteLegend()],
    ["rg-color-legend", "Sheets: color fill legend", "Documentation", () => {
      if (!createColorFillLegend()) notify("warn", "Open a sheet first - the legend lists the colour scheme on that sheet");
    }],
    ["rg-views-pack", "Views: plans + elevations", "Documentation", () => void createStandardViews()],
    ["rg-takeoff", "Material takeoff", "Documentation", () => void materialTakeoff()],
    ["rg-cols-grid", "Columns on grid intersections", "Structure", () => void columnsOnGrid()],
    ["rg-matchprop", "Match properties (selection)", "Modify", () => void matchPropertiesFromSelection()],
    ["rg-space", "Space elements evenly", "Modify", () => void spaceElementsEvenly()],
    // Matchline: a real dashed line with an A/B label at each end, saved so it
    // survives a reload and drawn on the plan and every sheet that carries it.
    ["rg-matchline", "Matchline: create ML-1", "Documentation", () => void createMatchline()],
    // Detail catalogue: the built-in detail components land as real line art in
    // the Drawing Editor, so the row needs the editor open to do its work.
    ["rg-details", "Details: seed catalog", "Documentation", () => {
      const ran = (ctx.features as Any)?.cadRun?.("DETAILCATALOG");
      if (!ran) notify("warn", "Details: open the Drawing Editor, then run this again");
    }],
    // Grid bubbles: every grid end gets a labelled bubble on the annotation
    // layer (see grid-bubbles/types.ts), and this row is the show/hide flag —
    // it ensures the records idempotently, flips them, and repaints the plan.
    ["rg-grid-bubbles", "Grid bubbles: show/hide", "Documentation", () => {
      const grids = (ctx.features as Any)?.authoring?.getGrids?.() ?? [];
      if (!grids.length) { notify("warn", "Grid bubbles: no grids in this model"); return; }
      const r = toggleGridBubbles(grids);
      notifyAnnotationChange();
      (ctx.features as Any)?.planView?.regenerate?.();
      notify("success", r.shown
        ? `Grid bubbles: ${r.visible} shown`
        : `Grid bubbles: hidden (${r.total})`);
    }],
  ];

  // Register into the real command palette (the legacy window registry and the
  // CustomEvent channel had no backing — commands registered there never appeared).
  for (const [id, label, category, run] of cmds) {
    try {
      registerCommand({ id, label, category, run });
    } catch (e) {
      console.warn("[workflow-pack] register failed", id, e);
    }
  }

  console.log(`[workflow-pack] ${cmds.length} critical documentation/production commands registered`);
}

export function matchProperties(sourceId: string, targetIds: string[]) {
  return undoable('Match properties', () => matchPropertiesImpl(sourceId, targetIds));
}

export function spaceElementsEvenly(ids?: string[]) {
  return undoable('Space evenly', () => spaceElementsEvenlyImpl(ids));
}
