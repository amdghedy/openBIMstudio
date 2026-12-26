/**
 * Object styles, subcategories, line patterns/styles and line weights
 * by scale (Batch 4 Wave 2) — the pure core.
 *
 * Revit's graphics precedence, as implemented here (lowest first):
 *
 *   surface band default (the generator's own ink for the band it drew)
 *   < object style, category        (project-level, this module)
 *   < object style, subcategory
 *   < material graphics             (fill pattern only, Wave 3)
 *   < phase graphic override        (Wave 4; status vs view phase)
 *   < VG category override          (per view / template)
 *   < VG subcategory override
 *   < linked-model override         (Wave 4; per view, per link)
 *   < VG filter override            (Wave 4; named filters in
 *                                    priority order, later wins)
 *   < element override              (Wave 4; per view, per element)
 *
 * Object-style rows store only the fields the user explicitly set.
 * That is deliberate: the surfaces historically disagree on band ink
 * (plan cut 0.35 pt, section cut 0.5 pt, section projection grey
 * 0.2 pt, elevation projection 0.25 pt), and a single default row
 * cannot reproduce all of them. An unset field therefore keeps the
 * drawing surface's own band default exactly — no visual regression
 * by default — while a set field unifies every surface that draws
 * that category/band. The dialog shows the nominal default values
 * (DEFAULT_OBJECT_STYLES, plan-derived) and marks set fields.
 *
 * Subcategories are keyed "Category.Subcategory" everywhere a
 * category key is used (VG overrides, object styles), so template
 * Include copy/strip and project persistence carry them unchanged.
 * Visibility is AND: a hidden category hides its subcategories; a
 * hidden subcategory hides only that part. Graphic fields cascade:
 * a subcategory with no explicit field inherits the category's
 * resolved field, exactly as Revit cascades a parent override.
 *
 * Line patterns are BIM patterns (paper millimetres), separate from
 * the CAD linetype library (drawings/cad-styles.ts); the two are not
 * entangled. Dash arrays are paper mm, the Scene2D stroke unit.
 *
 * Pure and dependency-free (type-only imports) so node tests compile
 * it standalone; the store (./store) holds the project state.
 */

import { STANDARD_CATEGORIES, type CategoryGraphicOverride } from "../view-templates/types";

/* ── Subcategory taxonomy ─────────────────────────────────────────── */

export interface SubcategoryDef {
  /** Key part after the dot, e.g. "Panel" in "Doors.Panel". */
  id: string;
  label: string;
}

/**
 * Subcategories for the categories whose generators distinguish
 * symbol sub-parts. Every entry here is tagged by at least one
 * generator (plan openings, grid/level/section/elevation/callout
 * markers, dimension/tag/keynote/matchline/cloud parts, wall common
 * edges); a taxonomy row no generator tags would be a dead control.
 */
export const SUBCATEGORIES: Record<string, SubcategoryDef[]> = {
  Walls: [{ id: "CommonEdges", label: "Common Edges" }],
  Doors: [
    { id: "Panel", label: "Panel" },
    { id: "Swing", label: "Swing" },
    { id: "Frame", label: "Frame" },
  ],
  Windows: [
    { id: "Frame", label: "Frame" },
    { id: "Glass", label: "Glass" },
    { id: "Sash", label: "Sash" },
    { id: "Swing", label: "Swing" },
  ],
  Grids: [
    { id: "Line", label: "Grid Line" },
    { id: "Bubble", label: "Bubble" },
  ],
  Levels: [
    { id: "Line", label: "Level Line" },
    { id: "Head", label: "Head" },
  ],
  Sections: [
    { id: "Line", label: "Section Line" },
    { id: "Head", label: "Head" },
  ],
  Elevations: [
    { id: "Head", label: "Head" },
    { id: "Arrow", label: "Arrow" },
  ],
  Callouts: [
    { id: "Line", label: "Callout Line" },
    { id: "Head", label: "Head" },
  ],
  Dimensions: [
    { id: "Line", label: "Dimension Line" },
    { id: "Text", label: "Text" },
  ],
  Tags: [
    { id: "Leader", label: "Leader" },
    { id: "Bubble", label: "Tag Head" },
  ],
  Keynotes: [
    { id: "Leader", label: "Leader" },
    { id: "Bubble", label: "Bubble" },
  ],
  Matchlines: [
    { id: "Line", label: "Matchline" },
    { id: "Label", label: "Label" },
  ],
  RevisionClouds: [
    { id: "Cloud", label: "Cloud" },
    { id: "Delta", label: "Delta Tag" },
  ],
  ViewReferences: [
    { id: "Head", label: "Reference Head" },
    { id: "Label", label: "Label" },
  ],
  DetailItems: [
    { id: "BreakLine", label: "Break Line" },
    { id: "NorthArrow", label: "North Arrow" },
  ],
  ScopeBoxes: [
    { id: "Line", label: "Scope Box Outline" },
    { id: "Label", label: "Label" },
  ],
  ReferencePlanes: [
    { id: "Line", label: "Reference Plane Line" },
    { id: "Label", label: "Label" },
  ],
};

export function subcategoriesOf(category: string): SubcategoryDef[] {
  return SUBCATEGORIES[category] ?? [];
}

export function subcategoryKey(category: string, subcategory: string): string {
  return `${category}.${subcategory}`;
}

/** Split "Doors.Panel" into its parts; a plain category has no sub. */
export function parseCategoryKey(key: string): { category: string; subcategory: string | null } {
  const dot = key.indexOf(".");
  if (dot <= 0) return { category: key, subcategory: null };
  return { category: key.slice(0, dot), subcategory: key.slice(dot + 1) || null };
}

export function isSubcategoryKey(key: string): boolean {
  return parseCategoryKey(key).subcategory !== null;
}

/* ── Line patterns ────────────────────────────────────────────────── */

export interface LinePatternDef {
  id: string;
  name: string;
  /** Dash array in paper mm, or null for solid. */
  dash: number[] | null;
  builtin: boolean;
}

/**
 * Built-in BIM line patterns. "overhead", "beyond", "grid" and
 * "level" carry the exact dash arrays the generators historically
 * hardcoded, so naming them changes nothing by default.
 */
export const BUILTIN_LINE_PATTERNS: LinePatternDef[] = [
  { id: "solid", name: "Solid", dash: null, builtin: true },
  { id: "hidden", name: "Hidden", dash: [1.6, 0.8], builtin: true },
  { id: "center", name: "Center", dash: [6, 1.2, 1.2, 1.2], builtin: true },
  { id: "phantom", name: "Phantom", dash: [8, 1.2, 1.2, 1.2, 1.2, 1.2], builtin: true },
  { id: "overhead", name: "Overhead", dash: [1.2, 0.8], builtin: true },
  { id: "dash", name: "Dash", dash: [3, 1.5], builtin: true },
  { id: "dot", name: "Dot", dash: [0.4, 1.2], builtin: true },
  { id: "dash-dot", name: "Dash Dot", dash: [4, 1.2, 0.4, 1.2], builtin: true },
  { id: "dash-dot-dot", name: "Dash Dot Dot", dash: [4, 1.2, 0.4, 1.2, 0.4, 1.2], builtin: true },
  { id: "beyond", name: "Beyond", dash: [0.4, 1.0], builtin: true },
  { id: "grid", name: "Grid", dash: [3, 0.6, 0.6, 0.6], builtin: true },
  { id: "level", name: "Level", dash: [3, 1, 0.6, 1], builtin: true },
];

/* ── Line styles ──────────────────────────────────────────────────── */

export interface LineStyleDef {
  id: string;
  name: string;
  /** BIM pen weight 1–16. */
  weight: number;
  color: string;
  patternId: string;
  builtin: boolean;
}

/** Built-in line styles, the set Revit ships in spirit. */
export const BUILTIN_LINE_STYLES: LineStyleDef[] = [
  { id: "thin-lines", name: "Thin Lines", weight: 2, color: "#111827", patternId: "solid", builtin: true },
  { id: "medium-lines", name: "Medium Lines", weight: 4, color: "#111827", patternId: "solid", builtin: true },
  { id: "wide-lines", name: "Wide Lines", weight: 6, color: "#111827", patternId: "solid", builtin: true },
  { id: "hidden-lines", name: "Hidden Lines", weight: 3, color: "#6b7280", patternId: "hidden", builtin: true },
  { id: "centerline", name: "Centerline", weight: 3, color: "#b91c1c", patternId: "center", builtin: true },
  { id: "overhead", name: "Overhead", weight: 3, color: "#6b7280", patternId: "overhead", builtin: true },
  { id: "demolition", name: "Demolition", weight: 5, color: "#dc2626", patternId: "dash", builtin: true },
  { id: "beyond", name: "Beyond", weight: 2, color: "#b6bcc8", patternId: "beyond", builtin: true },
];

/* ── Line weights by scale ────────────────────────────────────────── */

/** Scale denominators the weight table is keyed by (Revit columns). */
export const LINE_WEIGHT_SCALE_BANDS: number[] = [10, 20, 25, 50, 100, 200, 500];

/**
 * The historical fixed pen ladder (points), now the table's 1:50
 * column: weight 1 is a hairline, 16 a heavy section line.
 */
export const LINE_WEIGHT_PT_50: ReadonlyArray<number> = [
  0.10, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 0.90,
  1.20, 1.50, 1.80, 2.10, 2.50, 3.00, 3.50, 4.00,
];

export const PT_PER_MM = 72 / 25.4;

/**
 * Default weight table, millimetres: [weight-1][band]. The 1:50
 * column is the old ladder exactly. Other bands scale it: a smaller
 * drawing scale (larger denominator) draws relatively heavier pens,
 * as Revit's table does, with heavy pens growing less than fine
 * ones so a section line does not become a bar at 1:500.
 */
export function defaultLineWeightTable(): number[][] {
  const bandFactor: Record<number, number> = {
    10: 0.75, 20: 0.85, 25: 0.9, 50: 1, 100: 1.2, 200: 1.45, 500: 1.8,
  };
  return LINE_WEIGHT_PT_50.map((pt, i) => {
    const baseMm = pt / PT_PER_MM;
    const damp = 1 - 0.6 * (i / 15); // fine pens scale most, heavy least
    return LINE_WEIGHT_SCALE_BANDS.map((band) => {
      const f = 1 + (bandFactor[band] - 1) * damp;
      return baseMm * f;
    });
  });
}

/** Band index for a view scale denominator: smallest band >= scale. */
export function lineWeightBandIndex(viewScale: number | null | undefined): number {
  const s = Number(viewScale);
  if (!Number.isFinite(s) || s <= 0) return LINE_WEIGHT_SCALE_BANDS.indexOf(50);
  for (let i = 0; i < LINE_WEIGHT_SCALE_BANDS.length; i++) {
    if (s <= LINE_WEIGHT_SCALE_BANDS[i]) return i;
  }
  return LINE_WEIGHT_SCALE_BANDS.length - 1;
}

function clampWeight(w: number): number {
  return Math.min(16, Math.max(1, Math.round(w)));
}

/** Paper width in mm for a pen weight at a view scale, from a table. */
export function lineWeightMm(
  table: number[][],
  weight: number | null | undefined,
  viewScale?: number | null,
): number | null {
  if (weight === null || weight === undefined || !Number.isFinite(Number(weight))) return null;
  const row = table[clampWeight(Number(weight)) - 1];
  if (!row) return null;
  const mm = row[lineWeightBandIndex(viewScale)];
  return Number.isFinite(mm) && mm > 0 ? mm : null;
}

/** Paper width in points (the Scene2D stroke unit) for a pen weight. */
export function lineWeightPt(
  table: number[][],
  weight: number | null | undefined,
  viewScale?: number | null,
): number | null {
  const mm = lineWeightMm(table, weight, viewScale);
  return mm === null ? null : mm * PT_PER_MM;
}

/* ── Object styles ────────────────────────────────────────────────── */

export type GraphicsBand = "cut" | "projection";

/** One band of an object style; every field optional (explicit only). */
export interface ObjectStyleBand {
  weight?: number | null;
  color?: string | null;
  patternId?: string | null;
  /** Fill pattern id (fill-pattern registry) for this band's faces:
   *  projection band = surface pattern, cut band = cut pattern.
   *  "none" = no pattern; absent = material/heuristic decides
   *  (Batch 4 Wave 3). Material graphics outrank this field. */
  fillPattern?: string | null;
}

export interface ObjectStyleRow {
  projection?: ObjectStyleBand;
  cut?: ObjectStyleBand;
}

/** A fully-specified band, for defaults and dialog display. */
export interface ResolvedObjectStyleBand {
  weight: number;
  color: string;
  patternId: string;
}

const MODEL_DEFAULT: { projection: ResolvedObjectStyleBand; cut: ResolvedObjectStyleBand } = {
  projection: { weight: 4, color: "#111827", patternId: "solid" },
  cut: { weight: 5, color: "#111827", patternId: "solid" },
};

/**
 * Nominal default object styles shown in the dialog, derived from
 * the ink the generators historically hardcoded (plan cut #111827
 * 0.35 pt = weight 5, elevation outline 0.25 pt = weight 4, grid
 * #b91c1c dashed, level datum blue, opening ink #374151, …).
 * These are display defaults: an unset field keeps each surface's
 * exact band ink (see the module header), so a category whose
 * surfaces disagree (section projection grey) keeps disagreeing
 * until the user sets the field here.
 */
export const DEFAULT_OBJECT_STYLES: Record<
  string,
  { projection: ResolvedObjectStyleBand; cut: ResolvedObjectStyleBand }
> = (() => {
  const out: Record<string, { projection: ResolvedObjectStyleBand; cut: ResolvedObjectStyleBand }> = {};
  for (const c of STANDARD_CATEGORIES) {
    out[c.id] = {
      projection: { ...MODEL_DEFAULT.projection },
      cut: { ...MODEL_DEFAULT.cut },
    };
  }
  const set = (
    key: string,
    projection: Partial<ResolvedObjectStyleBand>,
    cut: Partial<ResolvedObjectStyleBand> = {},
  ) => {
    const base = out[key] ?? {
      projection: { ...MODEL_DEFAULT.projection },
      cut: { ...MODEL_DEFAULT.cut },
    };
    out[key] = {
      projection: { ...base.projection, ...projection },
      cut: { ...base.cut, ...cut },
    };
  };
  // Openings read lighter than the wall that hosts them in elevation.
  set("Doors", { weight: 3, color: "#374151" });
  set("Windows", { weight: 3, color: "#374151" });
  set("Doors.Panel", { weight: 3, color: "#374151" });
  set("Doors.Swing", { weight: 3, color: "#374151" });
  set("Doors.Frame", { weight: 3, color: "#374151" });
  set("Windows.Frame", { weight: 3, color: "#374151" });
  set("Windows.Glass", { weight: 3, color: "#7f8ea3" });
  set("Windows.Sash", { weight: 3, color: "#374151" });
  set("Windows.Swing", { weight: 3, color: "#374151" });
  // Annotation ink, as the generators draw it today.
  set("Grids", { weight: 3, color: "#b91c1c", patternId: "grid" });
  set("Grids.Line", { weight: 3, color: "#b91c1c", patternId: "grid" });
  set("Grids.Bubble", { weight: 5, color: "#a04a4a", patternId: "solid" });
  set("Levels", { weight: 2, color: "#2563eb", patternId: "level" });
  set("Levels.Line", { weight: 2, color: "#2563eb", patternId: "level" });
  set("Levels.Head", { weight: 4, color: "#2563eb", patternId: "solid" });
  set("Sections", { weight: 5, color: "#111827", patternId: "solid" });
  set("Sections.Line", { weight: 5, color: "#111827", patternId: "solid" });
  set("Sections.Head", { weight: 4, color: "#111827", patternId: "solid" });
  set("Elevations", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Elevations.Head", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Elevations.Arrow", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Callouts", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Callouts.Line", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Callouts.Head", { weight: 5, color: "#7c3aed", patternId: "solid" });
  set("Dimensions", { weight: 3, color: "#1d4ed8", patternId: "solid" });
  set("Dimensions.Line", { weight: 3, color: "#1d4ed8", patternId: "solid" });
  set("Dimensions.Text", { weight: 3, color: "#1d4ed8", patternId: "solid" });
  set("Keynotes", { weight: 4, color: "#111827", patternId: "solid" });
  set("Keynotes.Leader", { weight: 4, color: "#111827", patternId: "solid" });
  set("Keynotes.Bubble", { weight: 4, color: "#111827", patternId: "solid" });
  set("Matchlines", { weight: 7, color: "#7c2d12", patternId: "dash" });
  set("Matchlines.Line", { weight: 7, color: "#7c2d12", patternId: "dash" });
  set("Matchlines.Label", { weight: 7, color: "#7c2d12", patternId: "solid" });
  set("RevisionClouds", { weight: 4, color: "#ef4444", patternId: "solid" });
  set("RevisionClouds.Cloud", { weight: 4, color: "#ef4444", patternId: "solid" });
  set("RevisionClouds.Delta", { weight: 5, color: "#ef4444", patternId: "solid" });
  set("ViewReferences", { weight: 4, color: "#1d4ed8", patternId: "solid" });
  set("ViewReferences.Head", { weight: 4, color: "#1d4ed8", patternId: "solid" });
  set("ViewReferences.Label", { weight: 4, color: "#1d4ed8", patternId: "solid" });
  set("DetailItems", { weight: 4, color: "#111827", patternId: "solid" });
  set("DetailItems.BreakLine", { weight: 5, color: "#111827", patternId: "solid" });
  set("DetailItems.NorthArrow", { weight: 5, color: "#111827", patternId: "solid" });
  set("ScopeBoxes", { weight: 4, color: "#2563eb", patternId: "dash" });
  set("ScopeBoxes.Line", { weight: 4, color: "#2563eb", patternId: "dash" });
  set("ScopeBoxes.Label", { weight: 4, color: "#2563eb", patternId: "solid" });
  set("ReferencePlanes", { weight: 3, color: "#0d9488", patternId: "dash" });
  set("ReferencePlanes.Line", { weight: 3, color: "#0d9488", patternId: "dash" });
  set("ReferencePlanes.Label", { weight: 3, color: "#0d9488", patternId: "solid" });
  return out;
})();

export function defaultObjectStyle(key: string): {
  projection: ResolvedObjectStyleBand;
  cut: ResolvedObjectStyleBand;
} {
  const { category } = parseCategoryKey(key);
  return DEFAULT_OBJECT_STYLES[key] ?? DEFAULT_OBJECT_STYLES[category] ?? {
    projection: { ...MODEL_DEFAULT.projection },
    cut: { ...MODEL_DEFAULT.cut },
  };
}

/* ── Project state ────────────────────────────────────────────────── */

export interface ObjectStylesState {
  /** Explicit object-style fields by category / subcategory key. */
  objectStyles: Record<string, ObjectStyleRow>;
  /** User line patterns (built-ins are code, not state). */
  linePatterns: LinePatternDef[];
  /** User line styles plus edits to built-ins, by id. */
  lineStyles: LineStyleDef[];
  /** Line weights by scale, mm: [weight-1][band]. */
  lineWeightTable: number[][];
}

export function defaultObjectStylesState(): ObjectStylesState {
  return {
    objectStyles: {},
    linePatterns: [],
    lineStyles: [],
    lineWeightTable: defaultLineWeightTable(),
  };
}

/** Every line pattern: built-ins first, then the project's own. */
export function allLinePatterns(state: ObjectStylesState): LinePatternDef[] {
  const user = state.linePatterns.filter(
    (p) => !BUILTIN_LINE_PATTERNS.some((b) => b.id === p.id),
  );
  return [...BUILTIN_LINE_PATTERNS, ...user];
}

export function findLinePattern(
  state: ObjectStylesState,
  id: string | null | undefined,
): LinePatternDef | null {
  if (!id) return null;
  return allLinePatterns(state).find((p) => p.id === id) ?? null;
}

/** Dash array for a pattern id; undefined = unknown pattern (keep ink). */
export function patternDash(
  state: ObjectStylesState,
  id: string | null | undefined,
): number[] | null | undefined {
  const p = findLinePattern(state, id);
  return p ? (p.dash ? [...p.dash] : null) : undefined;
}

/** Every line style: built-ins (with project edits applied), then user. */
export function allLineStyles(state: ObjectStylesState): LineStyleDef[] {
  const edits = new Map(state.lineStyles.map((s) => [s.id, s]));
  const out = BUILTIN_LINE_STYLES.map((b) => edits.get(b.id) ?? b);
  for (const s of state.lineStyles) {
    if (!BUILTIN_LINE_STYLES.some((b) => b.id === s.id)) out.push(s);
  }
  return out;
}

export function findLineStyle(
  state: ObjectStylesState,
  id: string | null | undefined,
): LineStyleDef | null {
  if (!id) return null;
  return allLineStyles(state).find((s) => s.id === id) ?? null;
}

/**
 * Explicit object-style fields for a category (and subcategory),
 * merged category-then-subcategory per band per field. Returns null
 * when the user has set nothing that applies — the common case, in
 * which generators paint exactly as before.
 */
export function explicitObjectStyle(
  state: ObjectStylesState,
  category: string,
  subcategory?: string | null,
): ObjectStyleRow | null {
  const cat = state.objectStyles[category];
  const sub = subcategory
    ? state.objectStyles[subcategoryKey(category, subcategory)]
    : undefined;
  if (!cat && !sub) return null;
  const mergeBand = (
    a: ObjectStyleBand | undefined,
    b: ObjectStyleBand | undefined,
  ): ObjectStyleBand | undefined => {
    if (!a && !b) return undefined;
    const out: ObjectStyleBand = { ...(a ?? {}) };
    for (const k of ["weight", "color", "patternId", "fillPattern"] as const) {
      if (b && b[k] !== undefined) out[k] = b[k] as never;
    }
    return out;
  };
  const row: ObjectStyleRow = {
    projection: mergeBand(cat?.projection, sub?.projection),
    cut: mergeBand(cat?.cut, sub?.cut),
  };
  return row.projection || row.cut ? row : null;
}

/** True when any explicit object-style field applies to the key. */
export function hasExplicitObjectStyle(
  state: ObjectStylesState,
  category: string,
  subcategory?: string | null,
): boolean {
  return explicitObjectStyle(state, category, subcategory) !== null;
}

/* ── Precedence resolution ────────────────────────────────────────── */

/**
 * The VG fields that paint one band, after category → subcategory →
 * filter cascade. Legacy rows set only the projection fields; those
 * paint both bands unless a cut field is set (documented in types).
 */
export interface BandVgFields {
  lineColor: string | null;
  lineWeight: number | null;
  linePattern: string | null;
}

function bandFieldsOf(
  ov: Partial<CategoryGraphicOverride> | undefined,
  band: GraphicsBand,
): Partial<BandVgFields> {
  if (!ov) return {};
  if (band === "cut") {
    return {
      lineColor: ov.cutLineColor ?? ov.lineColor ?? undefined,
      lineWeight: ov.cutLineWeight ?? ov.lineWeight ?? undefined,
      linePattern: ov.cutLinePattern ?? ov.linePattern ?? undefined,
    };
  }
  return {
    lineColor: ov.lineColor ?? undefined,
    lineWeight: ov.lineWeight ?? undefined,
    linePattern: ov.linePattern ?? undefined,
  };
}

/**
 * Resolve the line fields for one band through the precedence chain
 * above the surface default: object style (category, then
 * subcategory) < phase < VG category < VG subcategory < linked <
 * filter < element. A field no layer sets comes back null, meaning
 * "keep the surface's ink".
 */
export function resolveBandLineFields(args: {
  state: ObjectStylesState;
  category: string;
  subcategory?: string | null;
  band: GraphicsBand;
  /** Phase status override — below VG, above object style (Wave 4). */
  phaseOverride?: Partial<CategoryGraphicOverride> | null;
  vgCategory?: Partial<CategoryGraphicOverride> | null;
  vgSubcategory?: Partial<CategoryGraphicOverride> | null;
  /** Linked-model override — above VG subcategory (Wave 4). */
  linkedOverride?: Partial<CategoryGraphicOverride> | null;
  filterOverride?: Partial<CategoryGraphicOverride> | null;
  /** Element override — the top of the cascade (Wave 4). */
  elementOverride?: Partial<CategoryGraphicOverride> | null;
}): BandVgFields {
  const out: BandVgFields = { lineColor: null, lineWeight: null, linePattern: null };
  const obj = explicitObjectStyle(args.state, args.category, args.subcategory);
  const objBand = obj?.[args.band];
  if (objBand) {
    if (objBand.color) out.lineColor = objBand.color;
    if (objBand.weight != null) out.lineWeight = objBand.weight;
    if (objBand.patternId) out.linePattern = objBand.patternId;
  }
  for (const ov of [
    args.phaseOverride, args.vgCategory, args.vgSubcategory,
    args.linkedOverride, args.filterOverride, args.elementOverride,
  ]) {
    if (!ov) continue;
    const f = bandFieldsOf(ov, args.band);
    if (f.lineColor) out.lineColor = f.lineColor;
    if (f.lineWeight != null) out.lineWeight = f.lineWeight;
    if (f.linePattern) out.linePattern = f.linePattern;
  }
  return out;
}

/* ── Validation (project file is untrusted input) ─────────────────── */

const SAFE_KEY = (k: string): boolean =>
  k !== "__proto__" && k !== "constructor" && k !== "prototype" && k.length > 0 && k.length < 80;

function cleanBand(raw: unknown): ObjectStyleBand | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const b = raw as Record<string, unknown>;
  const out: ObjectStyleBand = {};
  if (typeof b.weight === "number" && Number.isFinite(b.weight)) {
    out.weight = clampWeight(b.weight);
  }
  if (typeof b.color === "string" && b.color) out.color = b.color;
  if (typeof b.patternId === "string" && b.patternId) out.patternId = b.patternId;
  if (typeof b.fillPattern === "string" && b.fillPattern) out.fillPattern = b.fillPattern;
  return Object.keys(out).length ? out : undefined;
}

function cleanDash(raw: unknown): number[] | null | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw) || !raw.length || raw.length > 24) return undefined;
  const dash = raw.map((n) => Number(n));
  return dash.every((n) => Number.isFinite(n) && n > 0 && n < 100) ? dash : undefined;
}

/**
 * Validate a stored object-styles state; returns a repaired copy or
 * null when the value is not state-shaped at all. Never throws.
 */
export function normalizeObjectStylesState(raw: unknown): ObjectStylesState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const out = defaultObjectStylesState();

  if (r.objectStyles && typeof r.objectStyles === "object" && !Array.isArray(r.objectStyles)) {
    for (const [key, rowRaw] of Object.entries(r.objectStyles as Record<string, unknown>)) {
      if (!SAFE_KEY(key) || !rowRaw || typeof rowRaw !== "object" || Array.isArray(rowRaw)) continue;
      const row = rowRaw as Record<string, unknown>;
      const clean: ObjectStyleRow = {
        projection: cleanBand(row.projection),
        cut: cleanBand(row.cut),
      };
      if (clean.projection || clean.cut) out.objectStyles[key] = clean;
    }
  }
  if (Array.isArray(r.linePatterns)) {
    for (const p of r.linePatterns) {
      if (!p || typeof p !== "object" || Array.isArray(p)) continue;
      const d = p as Record<string, unknown>;
      if (typeof d.id !== "string" || !SAFE_KEY(d.id)) continue;
      if (BUILTIN_LINE_PATTERNS.some((b) => b.id === d.id)) continue;
      const dash = cleanDash(d.dash);
      if (dash === undefined) continue;
      out.linePatterns.push({
        id: d.id,
        name: typeof d.name === "string" && d.name ? d.name : d.id,
        dash,
        builtin: false,
      });
    }
  }
  if (Array.isArray(r.lineStyles)) {
    for (const s of r.lineStyles) {
      if (!s || typeof s !== "object" || Array.isArray(s)) continue;
      const d = s as Record<string, unknown>;
      if (typeof d.id !== "string" || !SAFE_KEY(d.id)) continue;
      out.lineStyles.push({
        id: d.id,
        name: typeof d.name === "string" && d.name ? d.name : d.id,
        weight: typeof d.weight === "number" && Number.isFinite(d.weight)
          ? clampWeight(d.weight) : 4,
        color: typeof d.color === "string" && d.color ? d.color : "#111827",
        patternId: typeof d.patternId === "string" && d.patternId ? d.patternId : "solid",
        builtin: BUILTIN_LINE_STYLES.some((b) => b.id === d.id),
      });
    }
  }
  if (Array.isArray(r.lineWeightTable)) {
    const table = defaultLineWeightTable();
    r.lineWeightTable.forEach((rowRaw, i) => {
      if (i >= 16 || !Array.isArray(rowRaw)) return;
      rowRaw.forEach((cell, j) => {
        if (j >= LINE_WEIGHT_SCALE_BANDS.length) return;
        const mm = Number(cell);
        if (Number.isFinite(mm) && mm > 0 && mm < 20) table[i][j] = mm;
      });
    });
    out.lineWeightTable = table;
  }
  return out;
}

/** True when the state differs from defaults (worth persisting). */
export function objectStylesStateIsDefault(state: ObjectStylesState): boolean {
  if (Object.keys(state.objectStyles).length) return false;
  if (state.linePatterns.length || state.lineStyles.length) return false;
  const dflt = defaultLineWeightTable();
  return state.lineWeightTable.every((row, i) =>
    row.every((mm, j) => Math.abs(mm - dflt[i][j]) < 1e-9));
}
