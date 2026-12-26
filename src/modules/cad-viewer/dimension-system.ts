/**
 * Dimension system for the 2D CAD drawing editor — DIMSTYLE + associativity.
 *
 * Dimensions used to be "baked": exploded to plain LINE + TEXT at creation
 * with a hardcoded 2.5 mm text height, no style and no way to follow edited
 * geometry. This module gives dimensions three professional properties:
 *
 * 1. Styles (DIMSTYLE) — text height, arrow (tick) size, measurement
 *    precision, suffix and a linear measurement factor (DIMLFAC) live in a
 *    `DimStyle`; applying a style re-renders every dimension that references
 *    it.
 * 2. Identity — each dimension owns a stable `dimId`; its LINE/TEXT entities
 *    carry `meta: { dimId, role }` (in-memory only, never written to
 *    DXF/DWG), so a dimension can be found, restyled and rebuilt.
 * 3. Associativity — a dimension stores its definition points (`p1`, `p2`,
 *    the measured endpoints, and `placement`). After any transform commit
 *    (MOVE / ROTATE / SCALE / STRETCH / grip edit) the caller feeds the
 *    before/after entity pairs into `trackDimensionDefpoints`, which slides
 *    each definition point along with the geometry endpoint it coincides
 *    with — the AutoCAD defpoint model. The rebuilt dimension then measures
 *    the *new* geometry.
 *
 * Everything here is pure and DOM-free so it can be unit-tested headlessly.
 */
import type { DxfDocument, DxfEntity } from "../drawings/dxf-types";
import { readDxfDimTolerance, type DimTolerance } from "../drawings/dxf-dimstyle-tolerance";
import { textBox, formatFeetInches } from "./viewer-math";
export type { DimTolerance } from "../drawings/dxf-dimstyle-tolerance";
import { readDxfDimAlternate, type DimAlternate } from "../drawings/dxf-dimstyle-alternate";
export type { DimAlternate } from "../drawings/dxf-dimstyle-alternate";
import {
  buildLinearDimension,
  buildRadialDimension,
  buildDiameterDimension,
  buildAngularDimension,
  buildArcLengthDimension,
  buildCenterMark,
  buildOrdinateDimension,
  resolveArrowType,
  type ArrowType,
  type LinearDimensionMode,
} from "./dimension-tools";

export interface Pt { x: number; y: number }

/** Every dimension kind the editor can place (DIMMODE union). */
export type DimMode = LinearDimensionMode | "radial" | "diameter" | "angular" | "arclen" | "center" | "ordinate";

/** A named dimension style (subset of AutoCAD's DIMSTYLE that matters here). */
export interface DimStyle {
  name: string;
  /** Dimension text height in drawing units. */
  textHeight: number;
  /** Tick/arrow stroke length in drawing units (0 → derive from text height). */
  arrowSize: number;
  /** Decimal places of the measurement text (DIMDEC). */
  precision: number;
  /** Appended to every measurement text (DIMPOST, e.g. " mm"). */
  suffix: string;
  /** Linear measurement factor (DIMLFAC) — 1 = as drawn. */
  linearScale: number;
  /** ACI colour override for the whole dimension; undefined = BYLAYER. */
  colorAci?: number;
  /**
   * DIMBLK form. Unset keeps the legacy tick so existing drawings retain their look.
   */
  arrowType?: ArrowType;
  /** DIMBLK1 — the first end's form when DIMSAH is on (unset = DIMBLK). */
  arrowType1?: ArrowType;
  /** DIMBLK2 — the second end's form when DIMSAH is on (unset = DIMBLK). */
  arrowType2?: ArrowType;
  /**
   * DIMSAH — draw the two ends with DIMBLK1 and DIMBLK2 instead of one form.
   * Off keeps both DIMBLK1 and DIMBLK2 stored but unused, as AutoCAD does, so
   * turning DIMSAH back on restores the two forms the user typed.
   */
  arrowSeparate?: boolean;
  /** DIMEXO — clearance between the measured point and its extension line (unset = touching, the historical look). */
  extOffset?: number;
  /** DIMEXE — how far an extension line runs past the dimension line (unset = derived from text height and arrow size). */
  extExtend?: number;
  /** DIMGAP — gap between the dimension line and its text (unset = 0.8 × text height, the historical look). */
  textGap?: number;
  /** Tolerance display and signed values; unset preserves the legacy label. */
  tolerance?: DimTolerance;
  /** Alternate units (DIMALT); unset = off, the legacy single reading. */
  alternate?: DimAlternate;
}

export interface DimRecord {
  id: string;
  styleName: string;
  mode: DimMode;
  layer: string;
  /** Definition points — meaning per mode:
   *  linear/aligned: p1, p2 measured endpoints, placement = dim-line location.
   *  radial/diameter: p1 = centre, p2 = picked edge point, placement = same edge.
   *  angular: p1 = vertex, p2 = point on first ray, placement = point on second ray.
   *  arclen: p1 = arc centre, p2 = arc start point, placement = arc end point.
   *  center: p1 = centre (p2/placement mirror it).
   *  ordinate: p1 = feature point, p2 = leader end, placement = leader end. */
  p1: Pt;
  p2: Pt;
  placement: Pt;
  /**
   * Which measurement a record carries. For ordinate it is the datum:
   * "x" measures the feature's X coordinate from the drawing origin, "y"
   * its Y coordinate (set by DIMORDINATE from the leader endpoint, see
   * ordinateAxis in cad-annotation.ts; always set for ordinate records).
   * For linear it is the direction picked by where the dimension line was
   * placed: "x" = horizontal dim line measuring dx, "y" = vertical dim
   * line measuring dy (see linearAxis). Unset on older records keeps the
   * historical larger-delta rule.
   */
  axis?: "x" | "y";
  /**
   * DIMEDIT N: the text the dimension shows instead of its measurement. AutoCAD
   * keeps the measurement and stores the replacement beside it, so clearing
   * the override (DIMEDIT H) brings the measured value back.
   */
  textOverride?: string;
  /** DIMTEDIT: where the text sits, in drawing units, instead of its computed spot. */
  textPos?: Pt;
  /** DIMEDIT R / DIMTEDIT A: the text rotation in degrees. */
  textAngle?: number;
  /** DIMTEDIT L / C / R: the text's horizontal anchor. */
  textAlign?: "left" | "center" | "right";
}

/** The stock styles every drawing starts with (ISO-25 flavour). */
export function defaultDimStyles(): DimStyle[] {
  return [
    { name: "ISO-25", textHeight: 2.5, arrowSize: 2.5, precision: 2, suffix: "", linearScale: 1 },
    { name: "ISO-25 Large", textHeight: 5, arrowSize: 5, precision: 2, suffix: "", linearScale: 1 },
    { name: "Site (m)", textHeight: 3.5, arrowSize: 3.5, precision: 2, suffix: " m", linearScale: 1 },
  ];
}

/** Editor precision matches the existing DXF DIMDEC reader's supported range. */
export const MAX_DIM_PRECISION = 8;

/** Seed a document's editor styles without rebuilding its loaded dimension geometry. */
export function dimStylesFromDxf(doc: Pick<DxfDocument, "dimStyleTable" | "dimStyles">): DimStyle[] {
  const defaults = defaultDimStyles();
  const styles = new Map(defaults.map((style) => [style.name.toUpperCase(), style]));
  const originalNames = new Map((doc.dimStyles ?? []).map((name) => [name.toUpperCase(), name]));
  const nonnegative = (value: number | undefined): value is number =>
    value != null && Number.isFinite(value) && value >= 0;
  const positive = (value: number | undefined): value is number => nonnegative(value) && value > 0;
  for (const [label, native] of Object.entries(doc.dimStyleTable ?? {})) {
    const key = label.trim().toUpperCase();
    if (!key) continue;
    const base = styles.get(key) ?? defaults[0];
    // DIMPOST may have a native prefix and the <> measurement placeholder.
    // The current editor field represents only the suffix after that placeholder.
    const postFix = native.postFix;
    const tolerance = readDxfDimTolerance(native);
    const alternate = readDxfDimAlternate(native);
    const placeholder = postFix?.indexOf("<>") ?? -1;
    styles.set(key, {
      ...base, name: originalNames.get(key) ?? label.trim(),
      textHeight: positive(native.textHeight) ? native.textHeight : base.textHeight,
      arrowSize: nonnegative(native.arrowSize) ? native.arrowSize : base.arrowSize,
      // DIMBLK: the form a reopened file names, so heads come back as they were
      // drawn rather than as the stock tick. DIMBLK1/DIMBLK2 and DIMSAH ride
      // with it, so a file with separate ends reopens with them intact.
      ...(native.arrowType ? { arrowType: native.arrowType } : {}),
      ...(native.arrowType1 ? { arrowType1: native.arrowType1 } : {}),
      ...(native.arrowType2 ? { arrowType2: native.arrowType2 } : {}),
      ...(native.arrowSeparate ? { arrowSeparate: true } : {}),
      precision: nonnegative(native.decimals) ? Math.min(MAX_DIM_PRECISION, Math.round(native.decimals)) : base.precision,
      suffix: postFix == null ? base.suffix : placeholder < 0 ? postFix : postFix.slice(placeholder + 2),
      linearScale: positive(native.linearFactor) ? native.linearFactor : base.linearScale,
      ...(nonnegative(native.extOffset) ? { extOffset: native.extOffset } : {}),
      ...(nonnegative(native.extExtend) ? { extExtend: native.extExtend } : {}),
      ...(nonnegative(native.textGap) ? { textGap: native.textGap } : {}),
      ...(tolerance ? { tolerance } : {}),
      ...(alternate ? { alternate } : {}),
    });
  }
  return [...styles.values()];
}

export function cloneStyle(s: DimStyle): DimStyle {
  return { ...s, ...(s.tolerance ? { tolerance: { ...s.tolerance } } : {}), ...(s.alternate ? { alternate: { ...s.alternate } } : {}) };
}

/**
 * The arrowhead form each end of a dimension draws, with DIMSAH applied.
 *
 * DIMSAH off: both ends use DIMBLK, the historical single form. DIMSAH on:
 * the first end uses DIMBLK1 and the second DIMBLK2, each falling back to
 * DIMBLK when its own value is empty — AutoCAD's reading of an empty
 * DIMBLK1/DIMBLK2. One resolver, so the drawing, the DIMSTYLE report and the
 * bare DIMBLK1/DIMBLK2 variables cannot disagree about what an end draws.
 */
export function dimArrowEnds(style: DimStyle): { first: ArrowType; second: ArrowType } {
  const base = resolveArrowType(style.arrowType);
  if (!style.arrowSeparate) return { first: base, second: base };
  return {
    first: resolveArrowType(style.arrowType1 ?? style.arrowType),
    second: resolveArrowType(style.arrowType2 ?? style.arrowType),
  };
}

/** Measurement endpoints / anchors of any entity the editor transforms. */
export function endpointsOf(e: DxfEntity): Pt[] {
  switch (e.type) {
    case "LINE":
      return [e.start, e.end];
    case "CIRCLE":
    case "ARC":
      return [e.center];
    case "LWPOLYLINE":
      return e.points;
    case "TEXT":
      return [e.position];
    case "POINT":
      return [e.position];
    case "RAY":
    case "XLINE":
      return [e.start];
    default:
      return [];
  }
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

const norm360 = (d: number): number => ((d % 360) + 360) % 360;

/** Text prefix for a dimension mode (AutoCAD DIMPOST R / Ø equivalents).
 *  Ø is U+00D8 (WinAnsi-safe), not ⌀ U+2300, which the bundled PDF font
 *  cannot print. Arc length takes ASCII "ARC" for the same reason (⌒
 *  U+2312 would print as a box); callers add the separating space. */
export function dimPrefix(mode: DimMode): string {
  if (mode === "radial") return "R";
  if (mode === "diameter") return "Ø";
  if (mode === "arclen") return "ARC";
  return "";
}

/** Formats an angular measurement (DIMDEC precision + degree sign). */
export function formatAngleMeasurement(deg: number, style: DimStyle): string {
  const p = Math.max(0, Math.min(MAX_DIM_PRECISION, Math.round(style.precision)));
  const text = norm360(deg).toFixed(p);
  return text + "\u00B0";
}

/** Formats a converted measurement value with the style's precision + suffix. */
export function formatMeasurement(value: number, style: DimStyle): string {
  const v = value * (Number.isFinite(style.linearScale) && style.linearScale !== 0 ? style.linearScale : 1);
  const p = Math.max(0, Math.min(MAX_DIM_PRECISION, Math.round(style.precision)));
  const text = v.toFixed(p);
  return style.suffix ? text + style.suffix : text;
}

/** The length formats DIMALTU asks for that this editor draws. */
export type DimLengthFormat = NonNullable<DimAlternate["format"]>;

export interface DimLengthFormatOptions {
  /** Number format; unset reads as decimal. */
  format?: DimLengthFormat;
  /** Decimal places, or the fraction denominator exponent for the stacked forms. */
  precision: number;
  /** DIMALTZ: 4 suppresses both, 8 leading, 12 trailing zeros (0-3 are feet-inch only). */
  zeroSuppress?: number;
  /** DIMALTRND: round the value to this multiple; 0 leaves it alone. */
  rounding?: number;
}

const gcdInt = (a: number, b: number): number => (b ? gcdInt(b, a % b) : a);

/** 1.2345E+01 — AutoCAD's scientific notation, exponent always two digits. */
function scientificText(v: number, p: number): string {
  const [mantissa, exponent] = v.toExponential(p).split("e");
  const sign = exponent.startsWith("-") ? "-" : "+";
  return `${mantissa}E${sign}${exponent.replace(/^[-+]/, "").padStart(2, "0")}`;
}

/** Leading (8 or 4) and trailing (12 or 4) zero suppression, as DIMALTZ defines them. */
function suppressZeros(text: string, code: number | undefined): string {
  let out = text;
  if (code === 4 || code === 8) out = out.replace(/^(-?)0\./, "$1.");
  if ((code === 4 || code === 12) && out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
  return out;
}

/** Inches only, as a stacked fraction: 3 1/4" (the fractional format). */
function fractionInchesText(v: number, denom: number): string {
  const units = Math.round(Math.abs(v) * denom);
  const whole = Math.floor(units / denom);
  let num = units % denom, den = denom;
  if (num) { const g = gcdInt(num, den); num /= g; den /= g; }
  const frac = num ? `${num}/${den}` : "";
  const body = whole && frac ? `${whole} ${frac}"` : whole ? `${whole}"` : frac ? `${frac}"` : `0"`;
  return (v < 0 ? "-" : "") + body;
}

/** Feet and decimal inches: 5'-3.25" (the engineering format). */
function engineeringText(v: number, p: number): string {
  const abs = Math.abs(v);
  const feet = Math.floor(abs / 12);
  return `${v < 0 ? "-" : ""}${feet}'-${(abs - feet * 12).toFixed(p)}"`;
}

/** One measured length in the requested format — the shared number formatter. */
export function formatLengthValue(value: number, opts: DimLengthFormatOptions): string {
  const p = Math.max(0, Math.min(MAX_DIM_PRECISION, Math.round(opts.precision)));
  const r = opts.rounding;
  const v = r != null && r > 0 ? Math.round(value / r) * r : value;
  switch (opts.format ?? "decimal") {
    case "scientific": return scientificText(v, p);
    case "engineering": return engineeringText(v, p);
    // Architectural and fractional pick their fraction from the precision the
    // same way AutoCAD's 1/1 … 1/256 list does. Architectural always states
    // the feet, so a reading under a foot is "0'-5 7/8\"" and not the bare
    // inches the fractional format shows.
    case "architectural": {
      const text = formatFeetInches(v, 2 ** Math.min(8, p));
      if (text.includes("'")) return text;
      return text.startsWith("-") ? "-0'-" + text.slice(1) : "0'-" + text;
    }
    case "fractional": return fractionInchesText(v, 2 ** Math.min(8, p));
    default: return suppressZeros(v.toFixed(p), opts.zeroSuppress);
  }
}

/**
 * The alternate reading in brackets, e.g. "[3.94 in]". `primary` is the value
 * already shown in the primary units (DIMLFAC applied); DIMALTF converts it.
 */
export function alternateText(primary: number, alt: DimAlternate): string {
  const factor = Number.isFinite(alt.factor) && alt.factor > 0 ? alt.factor : 1;
  const text = formatLengthValue(primary * factor, {
    ...(alt.format ? { format: alt.format } : {}),
    precision: alt.precision,
    ...(alt.zeroSuppress != null ? { zeroSuppress: alt.zeroSuppress } : {}),
    ...(alt.rounding != null ? { rounding: alt.rounding } : {}),
  });
  return `[${text}${alt.suffix}]`;
}

/** DIMALT for one measurement: undefined when the style shows no alternate units. */
export function formatAlternate(primary: number, style: DimStyle): string | undefined {
  const alt = style.alternate;
  if (!alt || !alt.enabled) return undefined;
  const scale = Number.isFinite(style.linearScale) && style.linearScale !== 0 ? style.linearScale : 1;
  return alternateText(primary * scale, alt);
}

/** DIMALT on a limits pair: one alternate reading per stacked line. */
export function alternateLimits(
  label: Extract<DimLabel, { kind: "limits" }>, value: number, style: DimStyle,
): Extract<DimLabel, { kind: "limits" }> {
  const alt = style.alternate, t = style.tolerance;
  if (!alt || !alt.enabled || !t) return label;
  const scale = Number.isFinite(style.linearScale) && style.linearScale !== 0 ? style.linearScale : 1;
  const withAlt = (text: string, limit: number): string => `${text} ${alternateText(limit * scale, alt)}`;
  return { kind: "limits", upper: withAlt(label.upper, value + t.upper), lower: withAlt(label.lower, value - t.lower) };
}

/** One ordinary dimension label, or a pair of stacked tolerance values. */
export type DimLabel = string | { kind: "deviation"; nominal: string; upper: string; lower: string } |
  { kind: "limits"; upper: string; lower: string };

export function toleranceLabel(
  nominal: string, value: number, style: DimStyle, head: string, trailer: string, angular = false,
): DimLabel {
  const t = style.tolerance;
  if (!t || t.mode === "none") return nominal;
  const p = Math.max(0, Math.min(MAX_DIM_PRECISION, Math.round(style.precision)));
  const fixed = (n: number): string => n.toFixed(p);
  const signed = (n: number): string => (n < 0 ? "−" : "+") + fixed(Math.abs(n));
  if (t.mode === "symmetrical") return `${nominal} ±${fixed(Math.abs(t.upper))}${angular ? "°" : ""}`;
  if (t.mode === "deviation") {
    const degree = angular ? "°" : "";
    return { kind: "deviation", nominal, upper: signed(t.upper) + degree, lower: signed(-t.lower) + degree };
  }
  const factor = Number.isFinite(style.linearScale) && style.linearScale !== 0 ? style.linearScale : 1;
  const total = angular ? norm360(value) : value * factor;
  return { kind: "limits", upper: head + fixed(total + t.upper) + trailer, lower: head + fixed(total - t.lower) + trailer };
}

type DimText = Extract<DxfEntity, { type: "TEXT" }>;

/** Offset along the text's own baseline/normal, preserving entity tags for save and restyle. */
function moveLabel(e: DimText, x: number, y: number): DimText {
  const rot = (e.rotation ?? 0) * Math.PI / 180;
  const c = Math.cos(rot), s = Math.sin(rot);
  return { ...e, position: { ...e.position, x: e.position.x + x * c - y * s, y: e.position.y + x * s + y * c } };
}

function stackToleranceLabels(entities: DxfEntity[], label: Exclude<DimLabel, string>): DxfEntity[] {
  const i = entities.findIndex((e) => e.type === "TEXT");
  if (i < 0) return entities;
  const first = entities[i] as DimText;
  const line = entities.find((e): e is Extract<DxfEntity, { type: "LINE" }> => e.type === "LINE" && e.meta?.role === "dimline");
  const rot = (first.rotation ?? 0) * Math.PI / 180;
  const projectedOffset = line
    ? (first.position.x - line.start.x) * -Math.sin(rot) + (first.position.y - line.start.y) * Math.cos(rot)
    : 0;
  const side = projectedOffset < 0 ? -1 : 1;
  let texts: DimText[];
  if (label.kind === "deviation") {
    const upper = { ...first, value: label.upper, height: first.height * 0.67, align: "left" as const, valign: "middle" as const };
    const lower = { ...upper, value: label.lower };
    const width = Math.max(textBox(upper).w, textBox(lower).w);
    const gap = first.height * 0.24;
    const stackLeft = textBox(first).w / 2 + gap - (gap + width) / 2;
    const pitch = upper.height * 0.63;
    // Keep the lower stack from eating the clearance the nominal label had.
    const clearance = side * Math.max(0, pitch + upper.height / 2 - first.height / 2);
    const nominalLeft = moveLabel(first, -(gap + width) / 2, clearance);
    texts = [nominalLeft, moveLabel(upper, stackLeft, clearance + pitch), moveLabel(lower, stackLeft, clearance - pitch)];
  } else {
    const pitch = first.height * 1.12;
    texts = [moveLabel(first, 0, side > 0 ? pitch : 0), moveLabel({ ...first, value: label.lower }, 0, side < 0 ? -pitch : 0)];
  }
  return [...entities.slice(0, i), ...texts, ...entities.slice(i + 1)];
}

/**
 * Direction of a linear dimension, from where the third pick put the
 * dimension line — the same rule AutoCAD's DIMLINEAR uses. A pointer that
 * sits beyond the measured points vertically asks for a horizontal
 * dimension line measuring dx; beyond them horizontally asks for a vertical
 * one measuring dy. A pointer off both sides at once takes the larger
 * offset relative to the span, so a diagonal drag still resolves.
 */
export function linearAxis(p1: Pt, p2: Pt, placement: Pt): "x" | "y" {
  const loX = Math.min(p1.x, p2.x), hiX = Math.max(p1.x, p2.x);
  const loY = Math.min(p1.y, p2.y), hiY = Math.max(p1.y, p2.y);
  const beyondY = placement.y < loY || placement.y > hiY;
  const beyondX = placement.x < loX || placement.x > hiX;
  if (beyondY && !beyondX) return "x";
  if (beyondX && !beyondY) return "y";
  const midX = (p1.x + p2.x) / 2, midY = (p1.y + p2.y) / 2;
  const spanX = Math.abs(p2.x - p1.x) || 1, spanY = Math.abs(p2.y - p1.y) || 1;
  return Math.abs(placement.y - midY) / spanY >= Math.abs(placement.x - midX) / spanX ? "x" : "y";
}

/** Raw measurement of a record, mirroring the DIM* tool maths. */
export function measureRecord(rec: Pick<DimRecord, "mode" | "p1" | "p2" | "placement" | "axis">): number {
  const dx = Math.abs(rec.p2.x - rec.p1.x);
  const dy = Math.abs(rec.p2.y - rec.p1.y);
  switch (rec.mode) {
    case "linear":
      // A placed linear dimension carries the direction its dimension line
      // was put in; records from before that was stored keep the historical
      // larger-delta reading.
      if (rec.axis === "x") return dx;
      if (rec.axis === "y") return dy;
      return Math.max(dx, dy);
    case "ordinate":
      // Datum dimension: the feature's WCS coordinate from the origin.
      return rec.axis === "y" ? rec.p1.y : rec.p1.x;
    case "radial":
      return dist(rec.p1, rec.p2);
    case "diameter":
      return 2 * dist(rec.p1, rec.p2);
    case "angular": {
      // Counter-clockwise sweep from ray p1→p2 to ray p1→placement (0–360°).
      const a1 = Math.atan2(rec.p2.y - rec.p1.y, rec.p2.x - rec.p1.x);
      const a2 = Math.atan2(rec.placement.y - rec.p1.y, rec.placement.x - rec.p1.x);
      const sweep = ((a2 - a1) * 180) / Math.PI;
      return norm360(sweep);
    }
    case "arclen": {
      // Radius × counter-clockwise sweep between the two arc defpoints.
      const r = dist(rec.p1, rec.p2);
      const a1 = Math.atan2(rec.p2.y - rec.p1.y, rec.p2.x - rec.p1.x);
      const a2 = Math.atan2(rec.placement.y - rec.p1.y, rec.placement.x - rec.p1.x);
      const sweep = ((a2 - a1) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
      return r * sweep;
    }
    case "center":
      return 0;
    default:
      return Math.hypot(dx, dy);
  }
}

/** Builds the tagged drawing entities for a record under a style. */
export function buildDimEntities(rec: DimRecord, style: DimStyle, label: DimLabel): DxfEntity[] {
  const text = typeof label === "string" ? label : label.kind === "deviation" ? label.nominal : label.upper;
  const ends = dimArrowEnds(style);
  const common = {
    layer: rec.layer,
    text,
    textHeight: Math.max(1e-6, style.textHeight),
    arrowSize: style.arrowSize > 0 ? style.arrowSize : undefined,
    arrowType: ends.first,
    arrowType2: ends.second,
    dimId: rec.id,
  };
  let built: DxfEntity[];
  switch (rec.mode) {
    case "radial":
      built = buildRadialDimension({ ...common, center: rec.p1, edge: rec.p2 });
      break;
    case "diameter":
      built = buildDiameterDimension({ ...common, center: rec.p1, edge: rec.p2 });
      break;
    case "angular":
      built = buildAngularDimension({ ...common, vertex: rec.p1, a: rec.p2, b: rec.placement });
      break;
    case "arclen":
      built = buildArcLengthDimension({ ...common, center: rec.p1, start: rec.p2, end: rec.placement });
      break;
    case "center":
      built = buildCenterMark({ center: rec.p1, layer: rec.layer, size: style.arrowSize > 0 ? style.arrowSize : style.textHeight * 2.5, dimId: rec.id });
      break;
    case "ordinate":
      built = buildOrdinateDimension({ ...common, feature: rec.p1, leaderEnd: rec.p2, axis: rec.axis ?? "x" });
      break;
    default:
      built = buildLinearDimension({
        first: rec.p1,
        second: rec.p2,
        placement: rec.placement,
        mode: rec.mode,
        ...(rec.mode === "linear" && rec.axis ? { axis: rec.axis } : {}),
        extOffset: style.extOffset,
        extExtend: style.extExtend,
        textGap: style.textGap,
        ...common,
      });
  }
  if (typeof label !== "string") built = stackToleranceLabels(built, label);
  built = applyTextOverrides(built, rec);
  return built.map((e) => (style.colorAci !== undefined ? { ...e, color: style.colorAci } : e));
}

/**
 * DIMTEDIT / DIMEDIT R: moves, re-anchors or rotates the annotation's text after
 * the builders have placed it. Doing it as a post-pass keeps every builder
 * unaware of the overrides: they still compute the natural position, and this
 * only replaces it when the record says the user chose another one.
 */
function applyTextOverrides(built: DxfEntity[], rec: DimRecord): DxfEntity[] {
  if (!rec.textPos && rec.textAngle == null && !rec.textAlign) return built;
  // The dimension line and the text's natural place are both already in
  // `built`, so the override pass reads them instead of recomputing the
  // dimension a second way: what DIMTEDIT moves is the text of the line that
  // was actually drawn.
  const dimline = built.find((e): e is Extract<DxfEntity, { type: "LINE" }> => e.type === "LINE" && e.meta?.role === "dimline");
  const textEnt = built.find((e): e is Extract<DxfEntity, { type: "TEXT" }> => e.type === "TEXT");
  const placed = dimline && textEnt
    ? dimTextPlacement({
        lineA: dimline.start,
        lineB: dimline.end,
        natural: textEnt.position,
        textHeight: textEnt.height,
        value: textEnt.value,
        lineAngleDeg: textEnt.rotation ?? 0,
        ...(rec.textAngle != null ? { angleDeg: rec.textAngle } : {}),
        ...(rec.textPos ? { picked: rec.textPos } : {}),
        ...(rec.textAlign ? { align: rec.textAlign } : {}),
      })
    : null;
  return built.map((e) => {
    if (e.type !== "TEXT") return e;
    const out: typeof e = { ...e };
    if (rec.textPos) out.position = { x: rec.textPos.x, y: rec.textPos.y };
    if (rec.textAngle != null) out.rotation = rec.textAngle;
    if (rec.textAlign) out.align = rec.textAlign;
    if (placed) out.position = placed.position;
    return out;
  });
}

/**
 * Where a dimension's text goes once DIMTEDIT or DIMEDIT R has had its say.
 *
 * DIMTEDIT Left/Centre/Right in AutoCAD puts the text at the left end, the
 * middle and the right end of the dimension line, moving it there rather than
 * only re-justifying it where it already sat. "Left" is the left end of the
 * text's own reading direction, so a vertical or flipped dimension keeps
 * reading the way it did.
 *
 * DIMEDIT R rotates the text about its anchor, and a rotated text is wider
 * across the line than an upright one: the line then runs through the glyphs.
 * The clearance below is the half-extent of the rotated text box measured
 * across the line, so the whole box stays on one side of it. The box's width is
 * estimated from the text's own length and height (0.62 of the height per
 * character, the stroke font's advance), because the record carries no
 * measured width and a wrong guess here only changes how far the text sits off
 * the line, never whether it is drawn.
 */
export function dimTextPlacement(args: {
  lineA: Pt;
  lineB: Pt;
  natural: Pt;
  textHeight: number;
  value: string;
  /** The line's own direction in degrees, as the natural text was rotated. */
  lineAngleDeg: number;
  angleDeg?: number;
  picked?: Pt;
  align?: "left" | "center" | "right";
}): { position: Pt } | null {
  const { lineA, lineB, natural, textHeight, lineAngleDeg } = args;
  const dx = lineB.x - lineA.x, dy = lineB.y - lineA.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return null;
  const ux = dx / len, uy = dy / len;
  // The text's own reading direction: the natural rotation, or the override.
  const rot = ((args.angleDeg ?? lineAngleDeg) * Math.PI) / 180;
  const tx = Math.cos(rot), ty = Math.sin(rot);
  // Which end of the line is "left" in the text's reading direction.
  const projA = lineA.x * tx + lineA.y * ty;
  const projB = lineB.x * tx + lineB.y * ty;
  const left = projA <= projB ? lineA : lineB;
  const right = projA <= projB ? lineB : lineA;
  const mid = { x: (lineA.x + lineB.x) / 2, y: (lineA.y + lineB.y) / 2 };
  // The perpendicular offset the builder already used, so the override keeps
  // the text on the side it naturally sat on and at the same distance.
  const off = { x: natural.x - mid.x, y: natural.y - mid.y };
  const offLen = Math.hypot(off.x, off.y);
  const nx = offLen > 1e-12 ? off.x / offLen : -uy;
  const ny = offLen > 1e-12 ? off.y / offLen : ux;
  // Rotation relative to the line: this is what makes the box reach across it.
  const lineRot = (lineAngleDeg * Math.PI) / 180;
  const delta = rot - lineRot;
  const width = Math.max(0, args.value.length) * textHeight * 0.62;
  const clearance = (width / 2) * Math.abs(Math.sin(delta)) + (textHeight / 2) * Math.abs(Math.cos(delta));
  const gap = Math.max(offLen, clearance + textHeight * 0.15);

  let anchor: Pt;
  if (args.picked) anchor = args.picked;
  else if (args.align === "left") anchor = left;
  else if (args.align === "right") anchor = right;
  else if (args.align === "center") anchor = mid;
  else return null;
  // A picked point is where the user put it, and the clearance is not added
  // there: DIMTEDIT's pick is a deliberate placement.
  if (args.picked) return { position: { x: anchor.x, y: anchor.y } };
  return { position: { x: anchor.x + nx * gap, y: anchor.y + ny * gap } };
}

/**
 * 2D-22: rebuilds the live record a DIMENSION entity stands for — the
 * exact inverse of dimensionEntitiesForSave's field mapping (cad-viewer.ts).
 * Linear/aligned read their endpoints from the extension origins and the
 * dim-line location from the definition point; radial/diameter read the
 * centre from the definition point and the curve point; ordinate reads the
 * feature point from the definition point and the leader end, with the
 * datum axis recovered by the same dominant-delta rule the DIMORDINATE
 * tool uses (ordinateAxis in cad-annotation.ts: dx >= dy → "x"). Returns
 * null for a type this model has no record for (angular / arc-length /
 * centre-mark have no DIMENSION entity) or for a DIMENSION missing its
 * required definition points.
 */
export function dimRecordOfDimension(e: Extract<DxfEntity, { type: "DIMENSION" }>): DimRecord | null {
  const base = { id: e.dimId ?? "dim-block", styleName: e.styleName ?? "ISO-25", layer: e.layer };
  switch (e.dimType) {
    case 0:
    case 1: {
      if (!e.extOrigin1 || !e.extOrigin2 || !e.defPoint) return null;
      return {
        ...base,
        mode: e.dimType === 0 ? "linear" : "aligned",
        p1: { ...e.extOrigin1 },
        p2: { ...e.extOrigin2 },
        placement: { ...e.defPoint },
        // Reopened linear dimensions recover their direction from the saved
        // dimension-line location, so the reading survives the round trip.
        ...(e.dimType === 0 ? { axis: linearAxis(e.extOrigin1, e.extOrigin2, e.defPoint) } : {}),
      };
    }
    case 3:
    case 4: {
      if (!e.defPoint || !e.curvePoint) return null;
      return {
        ...base,
        mode: e.dimType === 3 ? "diameter" : "radial",
        p1: { ...e.defPoint },
        p2: { ...e.curvePoint },
        placement: { ...e.curvePoint },
      };
    }
    case 6: {
      if (!e.defPoint || !e.leaderEnd) return null;
      const dx = Math.abs(e.leaderEnd.x - e.defPoint.x);
      const dy = Math.abs(e.leaderEnd.y - e.defPoint.y);
      return {
        ...base,
        mode: "ordinate",
        p1: { ...e.defPoint },
        p2: { ...e.leaderEnd },
        placement: { ...e.leaderEnd },
        axis: dx >= dy ? "x" : "y",
      };
    }
    default:
      return null;
  }
}

/** Collects the entities that belong to one dimension. */
export function entitiesOfDim(all: DxfEntity[], dimId: string): DxfEntity[] {
  return all.filter((e) => e.meta?.dimId === dimId);
}

/**
 * Associativity core: slide each record's definition points along with the
 * geometry they coincide with.
 *
 * `before[i]`/`after[i]` are the same logical entity before/after the commit
 * (the pairs the editor's modify/replace commits already have). A definition
 * point follows an endpoint when it coincided with the *before* position
 * within `tol` and that endpoint actually moved. Returns the changed records
 * (new objects — the caller replaces the map entries and rebuilds entities).
 */
export function trackDimensionDefpoints(
  records: DimRecord[],
  before: DxfEntity[],
  after: DxfEntity[],
  tol = 1e-6,
): DimRecord[] {
  if (!records.length || before.length !== after.length || !before.length) return [];

  // Endpoint correspondence table for every transformed entity pair.
  const movers: Array<{ from: Pt; to: Pt }> = [];
  for (let i = 0; i < before.length; i++) {
    const a = endpointsOf(before[i]);
    const b = endpointsOf(after[i]);
    if (a.length !== b.length) continue; // exploded/rejoined — skip the pair
    for (let j = 0; j < a.length; j++) {
      if (dist(a[j], b[j]) > 1e-12) movers.push({ from: a[j], to: b[j] });
    }
  }
  if (!movers.length) return [];

  const changed: DimRecord[] = [];
  for (const rec of records) {
    // Centre-anchored kinds ride rigidly with their circle/arc: the measured
    // edge point is not an entity endpoint, so when the centre moved it must
    // translate along (AutoCAD's defpoint model cannot see radius changes —
    // documented limitation: scaling a circle does not update radial dims).
    // Ordinate is the same shape: the feature point (p1) is a geometry
    // endpoint, but the leader end (p2) and placement are free points that
    // must ride along with it.
    const centerAnchored = rec.mode === "radial" || rec.mode === "diameter" || rec.mode === "arclen" || rec.mode === "center" || rec.mode === "ordinate";
    const isAngular = rec.mode === "angular";
    const moves: Array<{ key: "p1" | "p2" | "placement"; delta: Pt }> = [];
    const match = (p: Pt): Pt | null => {
      let best: Pt | null = null;
      let bestD = tol;
      for (const m of movers) {
        const d = dist(m.from, p);
        if (d <= bestD) {
          bestD = d;
          best = m.to;
        }
      }
      return best;
    };
    const p1 = match(rec.p1);
    const p2 = match(rec.p2);
    if (p1) moves.push({ key: "p1", delta: { x: p1.x - rec.p1.x, y: p1.y - rec.p1.y } });
    if (p2) moves.push({ key: "p2", delta: { x: p2.x - rec.p2.x, y: p2.y - rec.p2.y } });
    // Angular: the second ray point is a geometry defpoint — it rides too.
    if (isAngular) {
      const p3 = match(rec.placement);
      if (p3) moves.push({ key: "placement", delta: { x: p3.x - rec.placement.x, y: p3.y - rec.placement.y } });
    }
    if (!moves.length) continue;

    const next: DimRecord = { ...rec, p1: { ...rec.p1 }, p2: { ...rec.p2 }, placement: { ...rec.placement } };
    for (const m of moves) next[m.key] = { x: next[m.key].x + m.delta.x, y: next[m.key].y + m.delta.y };
    // Rigid follow for centre-anchored dimensions: translate the edge and
    // placement by the centre's delta when they did not match movers of their own.
    if (centerAnchored && p1) {
      const d = { x: p1.x - rec.p1.x, y: p1.y - rec.p1.y };
      if (!p2) next.p2 = { x: next.p2.x + d.x, y: next.p2.y + d.y };
      if (!isAngular && !p2) next.placement = { x: next.placement.x + d.x, y: next.placement.y + d.y };
    }
    // Both endpoints moved rigidly → carry the dimension line along by the
    // mean delta so the offset/leader relationship is preserved.
    if (!centerAnchored && !isAngular && p1 && p2) {
      const mx = (p1.x - rec.p1.x + p2.x - rec.p2.x) / 2;
      const my = (p1.y - rec.p1.y + p2.y - rec.p2.y) / 2;
      next.placement = { x: next.placement.x + mx, y: next.placement.y + my };
    }
    changed.push(next);
  }
  return changed;
}

/**
 * Rebuild helper for a batch restyle (DIMSTYLE › Apply). Dimensions are N→M
 * rebuilds (tick/ext counts change with shape), so the caller receives flat
 * old/new entity arrays and replaces them through the editor's N→M commit
 * (commitReplace) to keep undo coherent.
 */
export function restyleBatch(
  records: DimRecord[],
  styles: Map<string, DimStyle>,
  all: DxfEntity[],
  textFor: (rec: DimRecord, style: DimStyle) => DimLabel,
): { before: DxfEntity[]; after: DxfEntity[] } {
  const before: DxfEntity[] = [];
  const after: DxfEntity[] = [];
  for (const rec of records) {
    const style = styles.get(rec.styleName);
    if (!style) continue;
    const old = entitiesOfDim(all, rec.id);
    if (!old.length) continue;
    const fresh = buildDimEntities(rec, style, textFor(rec, style));
    before.push(...old);
    after.push(...fresh);
  }
  return { before, after };
}

/**
 * DIMCONTINUE — next dimension in a chain: it measures from the previous
 * dimension's second endpoint to a new point, keeping the same style, mode
 * and dimension-line offset (translated along the chain, AutoCAD-style).
 * Only meaningful for linear/aligned records.
 */
export function continuedDimRecord(
  prev: DimRecord,
  id: string,
  newPoint: Pt,
  styleName: string,
  layer: string,
): DimRecord {
  const dx = prev.p2.x - prev.p1.x, dy = prev.p2.y - prev.p1.y;
  return {
    id, styleName, mode: prev.mode, layer,
    p1: { ...prev.p2 },
    p2: { ...newPoint },
    placement: { x: prev.placement.x + dx, y: prev.placement.y + dy },
  };
}

/**
 * DIMBASELINE — dimension measured from the first dimension's origin to a
 * new point, staggered outward by `spacing` drawing units along the same
 * side of the dimension line as the previous baseline placement.
 * Only meaningful for linear/aligned records.
 */
export function baselineDimRecord(
  root: DimRecord,
  prev: DimRecord,
  id: string,
  newPoint: Pt,
  styleName: string,
  layer: string,
  spacing: number,
): DimRecord {
  const dx = prev.p2.x - prev.p1.x, dy = prev.p2.y - prev.p1.y;
  const len = Math.hypot(dx, dy) || 1;
  // Which side of the dimension line the previous placement sat on decides
  // the stagger direction, so successive baselines keep stacking outward.
  const cross = dx * (prev.placement.y - prev.p1.y) - dy * (prev.placement.x - prev.p1.x);
  const sgn = cross >= 0 ? 1 : -1;
  const nx = (-dy / len) * sgn, ny = (dx / len) * sgn;
  return {
    id, styleName, mode: root.mode, layer,
    p1: { ...root.p1 },
    p2: { ...newPoint },
    placement: { x: prev.placement.x + nx * spacing, y: prev.placement.y + ny * spacing },
  };
}
