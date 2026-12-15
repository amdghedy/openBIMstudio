import type { DxfDimStyle } from "./dxf-types";

/**
 * DIMALT — the alternate measurement drawn next to the primary one.
 *
 * Autodesk's DIMALTU picks the alternate *format* (scientific, decimal,
 * engineering, architectural, fractional); this editor renders the decimal
 * form only, so a style carrying another format is read without turning the
 * alternate reading on rather than shown in the wrong notation.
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

/** The DIMALTU decimal format; the only alternate format this editor renders. */
export const DIMALTU_DECIMAL = 2;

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
