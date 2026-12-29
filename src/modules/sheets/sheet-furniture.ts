/**
 * Sheet furniture — the production-sheet chrome every deliverable carries:
 *
 *   - view title line  (name · scale, Revit-style caption below each viewport)
 *   - graphic scale bar (alternating filled segments with world-length labels)
 *   - north arrow      (circle + two-triangle needle + N)
 *   - titleblock rows  (normalized from the sheet's own TitleblockDef)
 *
 * ONE layout, MANY drawers: the SVG sheet composer (`sheet-composer.ts`) and
 * the live sheet panel build SVG from these numbers, the PDF composer
 * (`export/sheet-pdf.ts`) maps the same numbers to pdf-lib calls — so the
 * screen, the exported SVG and the printed PDF all tell the same truth.
 *
 * Pure data + geometry: no DOM, no pdf-lib, no imports beyond types — the
 * unit test compiles this file standalone in Node.
 */
import type {
  SheetDef, SheetViewport, TitleblockDef, ViewportTitleStyle,
} from "../projects/types";

// ── scale text normalization ──────────────────────────────────────────────

/** "100" / 100 / "1:100" / "1 : 100" → "1:100"; empty/invalid → "". */
export function normalizeScaleText(scale: string | number | undefined): string {
  if (scale === undefined || scale === null || scale === "") return "";
  const raw = String(scale).trim();
  if (!raw) return "";
  // A fitted plot carries an exact denominator, and printing it raw put
  // "1:1.218697796386167" in the title block and under the viewport. Two
  // decimals below 1:10 reads as a scale; above that the whole number is the
  // scale and the fraction is noise.
  const shown = (n: number) => (n < 10 ? Math.round(n * 100) / 100 : Math.round(n));
  if (raw.includes(":")) {
    const m = raw.match(/1\s*:\s*(\d+(?:\.\d+)?)/);
    return m && Number(m[1]) > 0 ? `1:${shown(Number(m[1]))}` : "";
  }
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? `1:${shown(n)}` : "";
}

// ── view title caption ────────────────────────────────────────────────────

/**
 * Revit-style viewport caption: `Name · 1:100` below the viewport.
 *
 * `drawnScaleDenom` is the scale the viewport is actually drawn at. A viewport
 * that fits its content is not drawn at its declared scale, and the graphic
 * scale bar below the caption is built from the drawn scale: captions that kept
 * printing the declared number disagreed with the bar on the same sheet. When
 * the two differ the caption states the drawn scale and marks it, so caption,
 * bar and drawing all say one thing.
 */
/**
 * The scale a viewport is drawn at, as printed: `1:100` when the viewport is
 * drawn at its declared scale, `1:34 (fitted)` when content-fit moved it.
 *
 * One builder for every place a scale appears on the sheet — the viewport
 * caption, the titleblock Scale row — so a sheet cannot state two different
 * scales for the same viewport.
 */
export function viewportScaleText(
  declaredScale: string | number | undefined, drawnScaleDenom?: number,
): string {
  const declared = normalizeScaleText(declaredScale);
  const drawn = normalizeScaleText(drawnScaleDenom);
  if (drawn && declared && drawn !== declared) return `${drawn} (fitted)`;
  return declared || drawn;
}

/**
 * Caption text for one viewport. `style` is the RESOLVED title style
 * (override → viewport type → standard, see viewport-types.ts); when the
 * caller does not resolve a type, the viewport's own override applies and
 * the historic "standard" form is the fallback, so existing callers and
 * saved sheets print exactly what they printed before types existed.
 * "none" returns "" — drawers must print nothing, not a fallback caption.
 */
export function viewTitleText(
  vp: Pick<SheetViewport, "title" | "scale" | "detailNumber" | "viewType" | "titleStyle">,
  viewName: string, drawnScaleDenom?: number, style?: ViewportTitleStyle,
): string {
  const titleStyle = style ?? vp.titleStyle ?? "standard";
  if (titleStyle === "none") return "";
  const name = (vp.title || viewName || "View").trim();
  const scale = viewportScaleText(vp.scale, drawnScaleDenom);
  const hasNumber = typeof vp.detailNumber === "number" && vp.detailNumber > 0;
  if (titleStyle === "name") return name;
  if (titleStyle === "name-scale") return scale ? `${name} · ${scale}` : name;
  if (titleStyle === "number-name") {
    // The user asked for the number on every kind — plans included.
    return hasNumber ? `${vp.detailNumber} · ${name}` : name;
  }
  // Standard: the detail number leads the caption only where a callout can
  // point at it: a detail or drafting view, whose bubble on the parent plan
  // reads "N / SHEETNO". A plan, section, schedule or legend caption stays
  // `Name · 1:100` — that is the form the sheet specs, the SVG composer and
  // the printed PDF all read, and a legend numbered "1 · Keynote Legend ·
  // 1:1" read as a detail callout that does not exist.
  const calloutTarget = vp.viewType === "detail" || vp.viewType === "drafting";
  const numbered = calloutTarget && hasNumber
    ? `${vp.detailNumber} · ${name}`
    : name;
  return scale ? `${numbered} · ${scale}` : numbered;
}

export interface ViewportCaptionLayout {
  /** Baseline (top-down mm) of the title text below the viewport. */
  titleY: number;
  /** Baseline (top-down mm) of the scale-bar bottom edge; bar grows upward. */
  barBaselineY: number;
  /** True when the caption had to be clamped to stay inside the sheet. */
  clamped: boolean;
}

/**
 * Caption position for a viewport whose bottom edge sits at `vpBottomMm`
 * (top-down mm). The caption must never cross the drawing-area bottom
 * (`drawingBottomMm`).
 */
export function viewportCaptionY(vpBottomMm: number, drawingBottomMm: number): ViewportCaptionLayout {
  let titleY = vpBottomMm + 3.2;
  let clamped = false;
  if (titleY > drawingBottomMm - 1) {
    titleY = drawingBottomMm - 1;
    clamped = true;
  }
  let barBaselineY = titleY + 4.6;
  if (barBaselineY > drawingBottomMm) {
    barBaselineY = drawingBottomMm;
    clamped = true;
  }
  return { titleY, barBaselineY, clamped };
}

// ── graphic scale bar ─────────────────────────────────────────────────────

export interface ScaleBarLayout {
  /** Paper mm per alternating segment. */
  segmentMm: number;
  /** Number of segments (default 4). */
  segments: number;
  /** World metres represented by one segment. */
  worldPerSegmentM: number;
  /** World metres represented by the whole bar. */
  totalWorldM: number;
  /** Paper mm the full bar spans. */
  barLengthMm: number;
  /** Tick labels: paper offset from bar start + text (world length). */
  labels: Array<{ offsetMm: number; text: string }>;
  /** Fill pattern per segment, starting filled (even indices filled). */
  filled: boolean[];
}

const NICE_SEGMENTS_M = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];

function trimNum(n: number): string {
  return String(+n.toFixed(2));
}

/** Format a world length for scale-bar labels (m / cm / mm / km). */
export function formatWorldLength(m: number): string {
  if (m >= 1000) return `${trimNum(m / 1000)} km`;
  if (m >= 1) return `${trimNum(m)} m`;
  if (m >= 0.01) return `${trimNum(m * 100)} cm`;
  return `${trimNum(m * 1000)} mm`;
}

/**
 * Graphic scale bar for a viewport scale. Segment world lengths snap to
 * "nice" numbers (1, 2, 5 × 10^k) so labels read naturally; the bar lands
 * between minBarMm and maxBarMm (target ~30 mm). Falls back to an exact
 * 30 mm bar with unrounded world length for extreme scales.
 */
export function scaleBarLayout(
  scaleDenom: number,
  opts?: { targetBarMm?: number; minBarMm?: number; maxBarMm?: number; segmentCount?: number },
): ScaleBarLayout {
  const target = opts?.targetBarMm ?? 30;
  const min = opts?.minBarMm ?? 16;
  const max = opts?.maxBarMm ?? 44;
  const segments = Math.max(2, opts?.segmentCount ?? 4);
  const metersPerMm = scaleDenom / 1000;

  let best: { segmentMm: number; worldM: number } | null = null;
  for (const worldM of NICE_SEGMENTS_M) {
    const segmentMm = worldM / metersPerMm;
    if (!Number.isFinite(segmentMm) || segmentMm <= 0) continue;
    const barMm = segmentMm * segments;
    if (barMm < min || barMm > max) continue;
    const dist = Math.abs(barMm - target);
    if (!best || dist < Math.abs(best.segmentMm * segments - target) - 1e-9) {
      best = { segmentMm, worldM };
    }
  }
  if (!best) {
    const segmentMm = target / segments;
    best = { segmentMm, worldM: segmentMm * metersPerMm };
  }

  const barLengthMm = best.segmentMm * segments;
  const totalWorldM = best.worldM * segments;
  return {
    segmentMm: best.segmentMm,
    segments,
    worldPerSegmentM: best.worldM,
    totalWorldM,
    barLengthMm,
    labels: [
      { offsetMm: 0, text: "0" },
      { offsetMm: barLengthMm / 2, text: formatWorldLength(totalWorldM / 2) },
      { offsetMm: barLengthMm, text: formatWorldLength(totalWorldM) },
    ],
    filled: Array.from({ length: segments }, (_, i) => i % 2 === 0),
  };
}

export const SCALE_BAR_HEIGHT_MM = 1.6;
export const SCALE_BAR_LABEL_GAP_MM = 0.6;

/** SVG fragment for the scale bar; origin = bar start x, bar bottom baseline y (top-down mm). */
export function scaleBarSvg(xMm: number, baselineYMm: number, layout: ScaleBarLayout, stroke = "#0f172a"): string {
  const h = SCALE_BAR_HEIGHT_MM;
  let rects = "";
  for (let i = 0; i < layout.segments; i++) {
    const x = xMm + i * layout.segmentMm;
    rects +=
      `<rect x="${x.toFixed(3)}" y="${(baselineYMm - h).toFixed(3)}" ` +
      `width="${layout.segmentMm.toFixed(3)}" height="${h}" ` +
      `fill="${layout.filled[i] ? stroke : "#ffffff"}" stroke="${stroke}" stroke-width="0.25"/>`;
  }
  const labels = layout.labels
    .map((l) => {
      const anchor = l.offsetMm === 0 ? "start" : "middle";
      return (
        `<text x="${(xMm + l.offsetMm).toFixed(3)}" y="${(baselineYMm - h - SCALE_BAR_LABEL_GAP_MM).toFixed(3)}" ` +
        `text-anchor="${anchor}" font-size="1.8" fill="${stroke}" font-family="sans-serif">${l.text}</text>`
      );
    })
    .join("");
  return `<g class="scale-bar" pointer-events="none">${rects}${labels}</g>`;
}

// ── north arrow ───────────────────────────────────────────────────────────

export interface NorthArrowGeometry {
  r: number;
  /** Clockwise degrees from sheet-up to true north. */
  angleDeg: number;
  /** All points centered on (0,0), in top-down sheet coordinates. */
  needleTip: [number, number];
  needleLeft: [number, number];
  needleRight: [number, number];
  southTip: [number, number];
  /** Centre of the upright N glyph, just beyond the needle tip. */
  labelPos: [number, number];
}

/**
 * Classic two-triangle needle inside a circle of radius r.
 *
 * Sheet plan scenes are drawn project-north-up, so true north sits
 * `angleDeg` clockwise from sheet-up. Rotating in top-down sheet
 * coordinates is the same transform as SVG rotate(angleDeg).
 */
export function northArrowGeometry(r: number, angleDeg = 0): NorthArrowGeometry {
  const a = Number.isFinite(angleDeg) ? angleDeg : 0;
  const rad = (a * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rot = (p: [number, number]): [number, number] => [
    p[0] * cos - p[1] * sin,
    p[0] * sin + p[1] * cos,
  ];
  return {
    r,
    angleDeg: a,
    needleTip: rot([0, -r * 0.92]),
    needleLeft: rot([-r * 0.28, r * 0.3]),
    needleRight: rot([r * 0.28, r * 0.3]),
    southTip: rot([0, r * 0.62]),
    labelPos: rot([0, -(r + 3)]),
  };
}

export interface NorthArrowPlacement {
  cx: number;
  cy: number;
  /** False when any viewport collides with the symbol — drawer skips it. */
  visible: boolean;
}

/** Top-right corner placement, inside the drawing border; skipped on collision. */
export function northArrowPlacement(
  sheetW: number,
  sheetH: number,
  margin: number,
  r: number,
  viewports: SheetViewport[],
  angleDeg = 0,
): NorthArrowPlacement {
  const cx = sheetW - margin - r - 2;
  const cy = margin + r + 3;
  const pad = 2;
  const label = northArrowGeometry(r, angleDeg).labelPos;
  // The N glyph travels with the needle, so reserve space on whichever
  // side of the circle it lands (above at 0 degrees, below at 180).
  const top = Math.min(cy - r - pad, cy + label[1] - 4);
  const bottom = Math.max(cy + r + pad, cy + label[1] + 4);
  const left = Math.min(cx - r - pad, cx + label[0] - 4);
  const right = Math.max(cx + r + pad, cx + label[0] + 4);
  const overlaps = viewports.some(
    (v) => v.x < right && v.x + v.width > left && v.y < bottom && v.y + v.height > top,
  );
  void sheetH;
  return { cx, cy, visible: !overlaps };
}

export function northArrowSvg(
  cxMm: number,
  cyMm: number,
  rMm: number,
  angleDeg = 0,
  stroke = "#0f172a",
): string {
  const g = northArrowGeometry(rMm, angleDeg);
  const P = (p: [number, number]) => `${(cxMm + p[0]).toFixed(3)},${(cyMm + p[1]).toFixed(3)}`;
  const fontSize = rMm * 0.62;
  return (
    `<g class="north-arrow" data-north-angle="${g.angleDeg}" pointer-events="none">` +
    `<circle cx="${cxMm.toFixed(3)}" cy="${cyMm.toFixed(3)}" r="${rMm.toFixed(3)}" fill="none" stroke="${stroke}" stroke-width="0.5"/>` +
    `<polygon points="${P(g.needleTip)} ${P(g.needleLeft)} ${P(g.southTip)}" fill="${stroke}"/>` +
    `<polygon points="${P(g.needleTip)} ${P(g.needleRight)} ${P(g.southTip)}" fill="#ffffff" stroke="${stroke}" stroke-width="0.4"/>` +
    `<text x="${(cxMm + g.labelPos[0]).toFixed(3)}" y="${(cyMm + g.labelPos[1] + fontSize * 0.35).toFixed(3)}" text-anchor="middle" ` +
    `font-size="${fontSize.toFixed(2)}" font-weight="700" fill="${stroke}" font-family="sans-serif">N</text>` +
    `</g>`
  );
}

// ── titleblock rows ───────────────────────────────────────────────────────

export interface TitleblockRow {
  label: string;
  value: string;
}

/** Project identity a titleblock field can bind to (Project Info dialog). */
export interface TitleblockProjectContext {
  name?: string;
  projectNumber?: string;
  client?: string;
  phase?: string;
  owner?: string;
}

export interface TitleblockContext {
  project?: TitleblockProjectContext;
  /** Current revision label for `revision.current` bindings (Wave 4 wires it fully). */
  revisionLabel?: string;
}

interface TitleblockFieldLike {
  key: string;
  label: string;
  value: string;
  source?: string;
}

const DEFAULT_TITLEBLOCK_FIELDS: TitleblockFieldLike[] = [
  { key: "project", label: "Project", value: "", source: "project.name" },
  { key: "project_number", label: "Project No.", value: "", source: "project.number" },
  { key: "client", label: "Client", value: "", source: "project.client" },
  { key: "drawn_by", label: "Drawn", value: "", source: "sheet.parameter.drawnBy" },
  { key: "checked_by", label: "Checked", value: "", source: "sheet.parameter.checkedBy" },
  { key: "date", label: "Date", value: "", source: "sheet.parameter.date" },
  { key: "scale", label: "Scale", value: "As noted", source: "scale" },
  { key: "rev", label: "Rev", value: "0", source: "revision.current" },
];

/**
 * The binding a legacy field (no explicit `source`) resolves through,
 * inferred from its key/label so titleblocks saved before Batch 6 print
 * Project Info and per-sheet parameters without being migrated in place.
 */
export function legacyTitleblockSource(field: { key?: string; label?: string }): string | undefined {
  const key = (field.key || "").trim().toLowerCase();
  const label = (field.label || "").trim().toLowerCase();
  const byKey: Record<string, string> = {
    project: "project.name",
    project_name: "project.name",
    project_number: "project.number",
    project_no: "project.number",
    client: "project.client",
    phase: "project.phase",
    owner: "project.owner",
    drawn_by: "sheet.parameter.drawnBy",
    drawn: "sheet.parameter.drawnBy",
    checked_by: "sheet.parameter.checkedBy",
    checked: "sheet.parameter.checkedBy",
    approved_by: "sheet.parameter.approvedBy",
    approved: "sheet.parameter.approvedBy",
    date: "sheet.parameter.date",
    discipline: "sheet.parameter.discipline",
    status: "sheet.parameter.status",
    rev: "revision.current",
    revision: "revision.current",
    scale: "scale",
  };
  if (byKey[key]) return byKey[key];
  const byLabel: Record<string, string> = {
    project: "project.name",
    "project no.": "project.number",
    "project no": "project.number",
    "project number": "project.number",
    client: "project.client",
    phase: "project.phase",
    owner: "project.owner",
    drawn: "sheet.parameter.drawnBy",
    "drawn by": "sheet.parameter.drawnBy",
    checked: "sheet.parameter.checkedBy",
    "checked by": "sheet.parameter.checkedBy",
    approved: "sheet.parameter.approvedBy",
    "approved by": "sheet.parameter.approvedBy",
    date: "sheet.parameter.date",
    discipline: "sheet.parameter.discipline",
    status: "sheet.parameter.status",
    rev: "revision.current",
    revision: "revision.current",
    scale: "scale",
  };
  return byLabel[label];
}

/**
 * Resolve one binding source against the sheet + context. Returns "" when
 * the bound value is unset (the caller then falls back to the stored field
 * value). `scale`/`date` are special: scale is computed by titleblockRows
 * from the viewports, date falls back to the sheet parameter then today.
 */
export function resolveTitleblockSource(
  source: string | undefined,
  sheet: SheetDef,
  context?: TitleblockContext,
): string {
  if (!source) return "";
  const project = context?.project ?? {};
  switch (source) {
    case "project.name": return (project.name ?? "").trim();
    case "project.number": return (project.projectNumber ?? "").trim();
    case "project.client": return (project.client ?? "").trim();
    case "project.phase": return (project.phase ?? "").trim();
    case "project.owner": return (project.owner ?? "").trim();
    case "sheet.number": return (sheet.number ?? "").trim();
    case "sheet.name": return (sheet.name ?? "").trim();
    case "sheet.placeholder": return sheet.placeholder ? "Placeholder" : "";
    case "revision.current": return (context?.revisionLabel ?? "").trim();
    case "date": return (sheet.parameters?.date ?? "").trim();
    case "scale": return "";
    default: {
      const m = /^sheet\.parameter\.(.+)$/.exec(source);
      if (m) return (sheet.parameters?.[m[1]] ?? "").trim();
      return "";
    }
  }
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

/**
 * Titleblock rows for a sheet — the sheet's own TitleblockDef is the source
 * of truth (its editable fields), with live overrides:
 *   - sheet number / name fields are dropped (drawn prominently elsewhere),
 *     unless a field explicitly binds to sheet.number / sheet.name
 *   - bound fields (explicit `source`, or a legacy key/label binding) print
 *     Project Info / per-sheet parameter values; a stored field value is
 *     the fallback when the bound value is unset — except the legacy
 *     Project row, where a typed value wins over Project Info (that is
 *     what existing sheets already print)
 *   - the Scale row reflects the scale each viewport is DRAWN at
 *     (`viewportDrawnScales`, aligned by index with `viewportScales`), the same
 *     value the viewport caption and graphic scale bar print — a fitted
 *     viewport used to leave the titleblock claiming the declared scale
 *   - an empty Date falls back to today
 *   - a placeholder sheet says so in its Status row (added when absent)
 */
export function titleblockRows(
  tb: TitleblockDef | undefined,
  sheet: SheetDef,
  fallbackDate: string,
  viewportScales: string[],
  viewportDrawnScales?: Array<number | undefined>,
  context?: TitleblockContext,
): TitleblockRow[] {
  const fields: TitleblockFieldLike[] = tb?.fields?.length
    ? tb.fields.map((f) => ({ key: f.key, label: f.label, value: f.value, source: f.source }))
    : DEFAULT_TITLEBLOCK_FIELDS.map((r) => ({ ...r }));

  const rows = fields
    .filter((f) => {
      const key = (f.label || "").trim().toLowerCase();
      const identity = key === "sheet no." || key === "sheet no" || key === "sheet name"
        || f.key === "sheet_no" || f.key === "sheet_name";
      // Identity rows are drawn prominently elsewhere — unless the field
      // was explicitly bound, which is the user asking for it as a row.
      return !identity || f.source === "sheet.number" || f.source === "sheet.name";
    })
    .map((f) => {
      const labelKey = (f.label || "").trim().toLowerCase();
      const source = f.source ?? legacyTitleblockSource(f);
      if (source === "scale" || labelKey === "scale") {
        const live = dedupe(
          viewportScales.map((s, i) => viewportScaleText(s, viewportDrawnScales?.[i])),
        );
        return { label: f.label, value: live.length ? live.join(", ") : f.value || "As noted" };
      }
      const bound = resolveTitleblockSource(source, sheet, context);
      const isDate = source === "sheet.parameter.date" || source === "date" || labelKey === "date";
      if (isDate) return { label: f.label, value: bound || f.value || fallbackDate };
      // Legacy Project row: a value typed into the titleblock before
      // Project Info binding existed keeps printing; binding fills blanks.
      if (!f.source && source === "project.name" && f.value) {
        return { label: f.label, value: f.value };
      }
      return { label: f.label, value: bound || f.value || "—" };
    });

  if (sheet.placeholder) {
    const status = rows.find((r) => r.label.trim().toLowerCase() === "status");
    if (status) {
      if (!status.value || status.value === "—") status.value = "Placeholder";
    } else {
      rows.push({ label: "Status", value: "Placeholder" });
    }
  }
  return rows;
}

/** Sheet identity line drawn prominently in the titleblock: "A-101 — Level 1 Plan". */
export function sheetIdentityText(
  sheet: Pick<SheetDef, "number" | "name" | "placeholder">,
): string {
  const base = `${sheet.number || "—"} — ${sheet.name || "—"}`;
  return sheet.placeholder ? `${base} (Placeholder)` : base;
}

// ── titleblock layout geometry ────────────────────────────────────────────

export interface TitleblockRect { x: number; y: number; width: number; height: number }

export interface TitleblockLayoutGeometry {
  layout: "bottom-band" | "right-strip" | "compact" | "studio-strip";
  /** Outer titleblock rect, top-down sheet mm. */
  rect: TitleblockRect;
  /** Where the sheet identity line sits (baseline origin, top-down mm). */
  identity: { x: number; y: number };
  /**
   * True when the identity line reads up the sheet (rotated -90 about its
   * origin). The studio strip sets the project name vertically, the way a
   * narrow right-edge title strip is normally set.
   */
  identityRotated: boolean;
  /**
   * True when a field row prints its label above its value instead of beside
   * it. A narrow right-edge strip has no room for a label column.
   */
  fieldStacked: boolean;
  /** Logo box (top-down mm); drawers fit the image inside it. */
  logo: TitleblockRect;
  /** First field-row origin + row pitch; rows flow in `columns` columns. */
  fields: { x: number; y: number; rowPitch: number; columnWidth: number; columns: number };
  /** Drawing-area bottom (top-down mm): captions must stay above this. */
  drawingBottom: number;
  /** Drawing-area right edge (top-down mm) for right-strip layouts. */
  drawingRight: number;
}

/**
 * One titleblock geometry for every drawer (live panel, SVG composer,
 * PDF): bottom-band spans the sheet width along the bottom (the historic
 * composer layout), right-strip runs down the right edge, compact is the
 * small bottom-right block the live panel/PDF used to hard-code.
 * `margin` is the sheet border inset the drawer already uses.
 */
/**
 * Rough advance width of a sans-serif string, in the same units as `size`.
 * The live panel and the SVG composer draw text without a font-metrics pass,
 * so they estimate; the PDF drawer passes its own `widthOfTextAtSize`.
 */
export function estimateTextWidth(text: string, size: number): number {
  return (text ?? "").length * size * 0.52;
}

/** Trim a single line to `maxWidth` with an ellipsis. Never shrinks the type. */
export function ellipsiseToWidth(
  text: string,
  maxWidth: number,
  size: number,
  measure: (text: string, size: number) => number = estimateTextWidth,
): string {
  const t = (text ?? "").trim();
  if (!t || maxWidth <= 0) return t;
  if (measure(t, size) <= maxWidth) return t;
  const ell = "\u2026";
  if (measure(ell, size) > maxWidth) return "";
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(t.slice(0, mid).trimEnd() + ell, size) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return t.slice(0, lo).trimEnd() + ell;
}

/**
 * Wrap a stacked field value to at most `maxLines` lines at its own size,
 * breaking on words and ellipsising the last line. It never shrinks: on a
 * title block the value outranks its label, so a long project name wraps the
 * way a real title block wraps one - "Cairo Metro Line 6 Depot -" /
 * "Phase Two Documentation..." - rather than shrinking under its own label.
 */
export function wrapStackedValue(
  value: string,
  maxWidth: number,
  size: number,
  measure: (text: string, size: number) => number = estimateTextWidth,
  maxLines = 2,
): string[] {
  const text = (value ?? "").trim();
  if (!text) return [""];
  if (maxWidth <= 0 || measure(text, size) <= maxWidth) return [text];
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let i = 0;
  while (i < words.length && lines.length < maxLines) {
    if (lines.length === maxLines - 1) {
      lines.push(ellipsiseToWidth(words.slice(i).join(" "), maxWidth, size, measure));
      break;
    }
    let cur = words[i++];
    if (measure(cur, size) > maxWidth) {
      // A single token wider than the column: break it, keep the rest flowing.
      lines.push(ellipsiseToWidth(cur, maxWidth, size, measure));
      continue;
    }
    while (i < words.length && measure(`${cur} ${words[i]}`, size) <= maxWidth) {
      cur += ` ${words[i++]}`;
    }
    lines.push(cur);
  }
  return lines;
}

/**
 * Where each stacked row starts, and what its value wraps to. A row advances by
 * the geometry's row pitch, plus one value line of height for each extra line
 * the value wraps to, so a two-line value pushes the rows below it down instead
 * of printing over the next label. Every drawer walks these slots, so the
 * panel, the SVG and the PDF agree on where each row sits.
 */
export function stackedRowSlots(
  geo: TitleblockLayoutGeometry,
  rows: Array<{ label: string; value: string }>,
  measure: (text: string, size: number) => number = estimateTextWidth,
  valueSize = 3.1,
  lineGap = 3.4,
  maxWidth = geo.fields.columnWidth,
): Array<{ labelY: number; lines: string[] }> {
  const slots: Array<{ labelY: number; lines: string[] }> = [];
  let y = geo.fields.y;
  for (const r of rows) {
    const lines = wrapStackedValue(r.value, maxWidth, valueSize, measure);
    slots.push({ labelY: y, lines });
    y += geo.fields.rowPitch + (lines.length - 1) * lineGap;
  }
  return slots;
}

export function titleblockLayout(
  sheetW: number,
  sheetH: number,
  tb: Pick<TitleblockDef, "layout"> | undefined,
  margin = 10,
): TitleblockLayoutGeometry {
  const layout = tb?.layout ?? "bottom-band";
  if (layout === "studio-strip") {
    // The narrow studio strip: a slim column down the right edge, the project
    // name set vertically, the field rows stacked beneath the logo.
    const width = Math.min(34, Math.max(26, sheetW * 0.07));
    const rect = { x: sheetW - margin - width, y: margin, width, height: sheetH - margin * 2 };
    return {
      layout,
      rect,
      identity: { x: rect.x + width - 8, y: rect.y + rect.height - 8 },
      identityRotated: true,
      fieldStacked: true,
      logo: { x: rect.x + 4, y: rect.y + 4, width: width - 8, height: 20 },
      // 7.5 mm pitch, not 6: a stacked row prints its label at y and its
      // value at y + 3, so at 6 the value's descenders sat on the next row's
      // label. The strip is 582 mm tall on A1 and holds six rows, so the air
      // costs nothing.
      fields: { x: rect.x + 4, y: rect.y + 30, rowPitch: 7.5, columnWidth: width - 8, columns: 1 },
      drawingBottom: sheetH - margin,
      drawingRight: rect.x - 2,
    };
  }
  if (layout === "right-strip") {
    const width = Math.min(64, Math.max(44, sheetW * 0.16));
    const rect = { x: sheetW - margin - width, y: margin, width, height: sheetH - margin * 2 };
    return {
      layout,
      rect,
      identity: { x: rect.x + 4, y: rect.y + rect.height - 26 },
      identityRotated: false,
      fieldStacked: false,
      logo: { x: rect.x + 4, y: rect.y + 4, width: width - 8, height: 24 },
      fields: { x: rect.x + 4, y: rect.y + 36, rowPitch: 6, columnWidth: width - 8, columns: 1 },
      drawingBottom: sheetH - margin,
      drawingRight: rect.x - 2,
    };
  }
  if (layout === "compact") {
    const width = Math.min(180, sheetW - margin * 2);
    const height = 40;
    const rect = { x: sheetW - margin - width, y: sheetH - margin - height, width, height };
    return {
      layout,
      rect,
      identity: { x: rect.x + 4, y: rect.y + 9 },
      identityRotated: false,
      fieldStacked: false,
      logo: { x: rect.x + width - 44, y: rect.y + 3, width: 40, height: 12 },
      fields: { x: rect.x + 4, y: rect.y + 20, rowPitch: 5.5, columnWidth: (width - 8) / 2, columns: 2 },
      drawingBottom: rect.y - 2,
      drawingRight: sheetW - margin,
    };
  }
  const height = 40;
  const rect = { x: margin, y: sheetH - margin - height, width: sheetW - margin * 2, height };
  const fieldsX = Math.max(rect.x + rect.width * 0.42, sheetW - margin - 150);
  return {
    layout: "bottom-band",
    rect,
    identity: { x: rect.x + 4, y: rect.y + 12 },
    identityRotated: false,
    fieldStacked: false,
    logo: { x: rect.x + 4, y: rect.y + height - 17, width: 52, height: 14 },
    fields: {
      x: fieldsX, y: rect.y + 8, rowPitch: 5,
      columnWidth: Math.max(40, (rect.x + rect.width - fieldsX - 4) / 2), columns: 2,
    },
    drawingBottom: rect.y - 2,
    drawingRight: sheetW - margin,
  };
}
