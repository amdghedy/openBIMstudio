/**
 * Built-in sheet styles — a named output look for a drawing, without a CTB
 * file on disk.
 *
 * A sheet style is the drawing's own presentation: one ink colour, a weight
 * ladder (hair → heavy), hatches as a soft wash rather than a black mass, and
 * context linework (site, property, landscape) drawn as a light dashed line.
 * It rides on the plot-style machinery the viewer already runs — a style is a
 * `PlotStyleTable` plus the two presentation rules a pen table cannot express
 * (hatch wash, context dash).
 *
 * Additive by design: nothing here replaces the by-layer, black-and-white or
 * inverted colour modes, or a CTB/STB the user loads. Applying a style is a
 * colour-mode switch plus a pen table, and switching away restores the drawing
 * as it was.
 */
import {
  DEFAULT_LINEWEIGHTS_MM,
  USE_OBJECT_LINETYPE,
  type PlotStyleEntry,
  type PlotStyleTable,
} from "./plot-styles";

export interface SheetStyleDef {
  id: string;
  name: string;
  /** One line shown next to the control: what the style does to the sheet. */
  hint: string;
  /** Paper the style is drawn on. */
  paper: "white" | "black";
  /** The single ink every pen resolves to. */
  ink: [number, number, number];
  /** Opacity of hatch fills — a wash, not a fill. */
  hatchAlpha: number;
  /** Dash pattern for context linework (site, property, landscape), or null. */
  siteDash: number[] | null;
  /** Pen table the viewer and the plotter apply. */
  table: PlotStyleTable;
}

/** Ink of the studio sheet: warm near-black, never pure #000 (it reads harsh). */
const STUDIO_INK: [number, number, number] = [28, 28, 26];

/** Weights (mm) the studio ladder uses. */
export const STUDIO_WEIGHTS_MM = {
  hair: 0.05,
  thin: 0.09,
  medium: 0.18,
  heavy: 0.35,
} as const;

/** Index into DEFAULT_LINEWEIGHTS_MM for a weight, or 0 (use the object's). */
function weightIndex(mm: number): number {
  const i = DEFAULT_LINEWEIGHTS_MM.findIndex((v) => Math.abs(v - mm) < 1e-6);
  return i > 0 ? i : 0;
}

function pen(index: number, ink: [number, number, number], mm: number, screen = 100): PlotStyleEntry {
  return {
    index,
    name: `Pen ${index + 1}`,
    color: ink,
    screen,
    colorPolicy: 0,
    lineweightIndex: weightIndex(mm),
    linetype: USE_OBJECT_LINETYPE,
  };
}

/**
 * The studio pen table: a CTB-kind table indexed by ACI, so a drawing keeps
 * its own colour assignments while every pen prints the same ink.
 *
 * Weight ladder by ACI class, which is how a plot-style sheet is normally
 * built: 7 (the "white"/ink pen most wall and outline work sits on) takes the
 * medium weight, the bright plot colours take thin, 8/9 take hair, and the
 * 250–255 greys take thin so a shaded or screened layer stays legible.
 */
export function studioLineTable(): PlotStyleTable {
  const styles: PlotStyleEntry[] = [];
  for (let aci = 1; aci <= 255; aci++) {
    let mm: number = STUDIO_WEIGHTS_MM.thin;
    if (aci === 7) mm = STUDIO_WEIGHTS_MM.medium;
    else if (aci === 8 || aci === 9) mm = STUDIO_WEIGHTS_MM.hair;
    else if (aci >= 250) mm = STUDIO_WEIGHTS_MM.thin;
    else if (aci >= 10) mm = STUDIO_WEIGHTS_MM.thin;
    styles.push(pen(aci - 1, STUDIO_INK, mm));
  }
  return {
    kind: "ctb",
    description: "Studio Line — one ink, hair-to-heavy ladder, hatches as a wash",
    scaleFactor: 1,
    applyFactor: false,
    lineweights: [...DEFAULT_LINEWEIGHTS_MM],
    styles,
  };
}

/** The studio sheet style — thin dark linework, soft poche, dashed context. */
export const STUDIO_SHEET_STYLE: SheetStyleDef = {
  id: "studio-line",
  name: "Studio Line",
  hint: "One dark ink on white, hair-to-heavy weights, hatches as a light wash, site linework dashed",
  paper: "white",
  ink: STUDIO_INK,
  hatchAlpha: 0.35,
  siteDash: [8, 4],
  table: studioLineTable(),
};

/** Every built-in sheet style. Order is the order the picker lists them. */
export const SHEET_STYLES: SheetStyleDef[] = [STUDIO_SHEET_STYLE];

/** The style a fresh sheet takes when the user asks for "the studio look". */
export const DEFAULT_SHEET_STYLE_ID = STUDIO_SHEET_STYLE.id;

export function sheetStyleById(id: string | null | undefined): SheetStyleDef | undefined {
  if (!id) return undefined;
  return SHEET_STYLES.find((s) => s.id === id);
}

/**
 * Context layers — site, property line, landscape, survey, context. Their
 * linework is drawn as a light dashed line in the studio style, the way a
 * site plan sets the building against its ground.
 */
const CONTEXT_LAYER = /(site|landsc|prop(erty)?[-_ ]?line|setback|grading|planting|context|survey|topo)/i;

export function isContextLayer(layer: string | null | undefined): boolean {
  return !!layer && CONTEXT_LAYER.test(layer);
}

/** Dash pattern this style gives an entity, or null to keep the drawing's own. */
export function sheetStyleDashFor(
  style: SheetStyleDef | undefined,
  layer: string | null | undefined,
): number[] | null {
  if (!style?.siteDash) return null;
  return isContextLayer(layer) ? style.siteDash : null;
}

/** Opacity for an entity's fill under this style: hatches wash, solids stay. */
export function sheetStyleAlphaFor(style: SheetStyleDef | undefined, isHatch: boolean): number {
  if (!style) return 1;
  return isHatch ? Math.min(1, Math.max(0.02, style.hatchAlpha)) : 1;
}
