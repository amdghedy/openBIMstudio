/**
 * Quantities for one MEP linear run (pipe, duct, conduit, cable tray).
 *
 * The take-off engine had no branch for these four types, so every run row
 * booked count 1 and left length / area / volume at zero: a cost item billed
 * per metre had nothing to multiply and the take-off could not be reconciled
 * against the geometry it was drawn from. The Properties panel already showed
 * those numbers, so the two surfaces disagreed about the same element.
 *
 * Both now read one measurement. The length comes from the same helper the
 * Properties rows use, so a run drawn at -2% books its real axis length and not
 * the shadow it casts in plan.
 */
import { runLength, runDiameter } from "../../features/property-schema";

export interface MepRunQuantity {
  /** Real axis length (plan run plus rise), in metres. */
  length: number;
  /** Outer surface area of the run, in square metres. */
  area: number;
  /** Section area times length, in cubic metres. */
  volume: number;
  /** Rectangular runs carry the two section dimensions. */
  width?: number;
  height?: number;
  /** Round runs carry the diameter. */
  diameter?: number;
  /** What the take-off row's detail column says about the section. */
  detail: string;
}

export const MEP_RUN_TYPES = new Set(["pipe", "conduit", "duct", "cable-tray"]);

function r3(n: number) { return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0; }

/**
 * Quantities for one run, or null when the element is not an MEP run or has no
 * run to measure. A run with only one end is not a run: booking a zero-length
 * row would put a line item on the estimate that no geometry stands behind.
 */
export function mepRunQuantity(el: any): MepRunQuantity | null {
  if (!el || !MEP_RUN_TYPES.has(String(el.type))) return null;
  const p = el.params ?? {};
  if (!p.start || !p.end) return null;
  const L = runLength(el);
  if (!Number.isFinite(L) || L <= 0) return null;

  if (el.type === "pipe" || el.type === "conduit") {
    const dia = runDiameter(el);
    if (!(dia > 0)) return null;
    return {
      length: L,
      area: Math.PI * dia * L,
      volume: (Math.PI / 4) * dia * dia * L,
      diameter: r3(dia),
      detail: `circular run, Ø ${(dia * 1000).toFixed(0)} mm`,
    };
  }

  const w = Number(p.thickness ?? 0);
  const h = Number(p.height ?? 0);
  if (!(w > 0) || !(h > 0)) return null;
  // A cable tray is an open channel: its surface is the two sides and the
  // bottom, which is the same rule the Properties rows use (2h + w). A duct is
  // closed on all four sides.
  const area = (el.type === "cable-tray" ? 2 * h + w : 2 * (w + h)) * L;
  return {
    length: L,
    area,
    volume: w * h * L,
    width: r3(w),
    height: r3(h),
    detail: `rectangular run, ${(w * 1000).toFixed(0)} × ${(h * 1000).toFixed(0)} mm`,
  };
}
