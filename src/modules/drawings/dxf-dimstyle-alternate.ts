import type { DxfDimStyle } from "./dxf-types";

/**
 * DIMALT — the alternate measurement drawn next to the primary one.
 *
 * Autodesk's DIMALTU picks the alternate *format* (scientific, decimal,
 * engineering, architectural, fractional, or the Windows desktop form); this
 * editor draws the first five, so a style asking for the desktop form is read
 * without turning the alternate reading on rather than shown as plain decimal.
 */
export interface DimAlternate {
  /** DIMALT (group 170) — display the alternate reading. */
  enabled: boolean;
  /** DIMALTF (group 143) — multiplier from the primary measurement to the alternate value. */
  factor: number;
  /** DIMALTD (group 171) — decimal places of the alternate value. */
  precision: number;
  /** DIMAPOST suffix (group 4), drawn inside the brackets, e.g. " in". */
  suffix: string;
  /** DIMALTU (group 273) — the alternate number format; unset reads as decimal. */
  format?: "scientific" | "decimal" | "engineering" | "architectural" | "fractional";
  /** DIMALTZ (group 285) — 4 both, 8 leading, 12 trailing zero suppression. */
  zeroSuppress?: number;
  /** DIMALTRND (group 148) — round the alternate value to this multiple. */
  rounding?: number;
}

/** Native DXF metadata stays outside the serialized project object. */
const alternates = new WeakMap<DxfDimStyle, DimAlternate>();

export function readDxfDimAlternate(style: DxfDimStyle): DimAlternate | undefined {
  const settings = alternates.get(style);
  return settings ? { ...settings } : undefined;
}

export function writeDxfDimAlternate(style: DxfDimStyle, settings: DimAlternate): void {
  alternates.set(style, { ...settings });
}

/** DIMALTU's initial value: plain decimal. */
export const DIMALTU_DEFAULT = 2;

/** The DIMALTU codes this editor draws. 8 (Windows desktop) is not carried. */
export const DIMALTU_CODES: Record<NonNullable<DimAlternate["format"]>, number> = {
  scientific: 1, decimal: 2, engineering: 3, architectural: 4, fractional: 5,
};

/** A DIMALTU code → the format to draw; undefined when it is not one we carry. */
export function dimAltFormatFromCode(code: number): DimAlternate["format"] | undefined {
  // 6 and 7 are the unstacked architectural / fractional forms; this editor
  // draws the stacked fraction, so both map onto it.
  const table: Record<number, NonNullable<DimAlternate["format"]>> = {
    1: "scientific", 2: "decimal", 3: "engineering", 4: "architectural", 5: "fractional",
    6: "architectural", 7: "fractional",
  };
  return table[Math.round(code)];
}

/**
 * DIMAPOST reads "prefix[]suffix" — the text before the brackets is a prefix
 * and the text after them a suffix. This editor draws the suffix inside the
 * brackets and carries no alternate prefix, so a prefix-only string yields "".
 */
export function alternateSuffixFromPost(apost: string | undefined): string {
  if (!apost) return "";
  const text = apost.trim();
  if (!text || text === ".") return "";
  const open = text.indexOf("[");
  const close = open < 0 ? -1 : text.indexOf("]", open + 1);
  if (open < 0 || close < 0) return "";
  return text.slice(close + 1);
}

/** The DIMAPOST string for a suffix this editor writes. */
export function alternatePostFor(suffix: string): string {
  return `[]${suffix}`;
}
