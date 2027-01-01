/**
 * Insulation take-off for one MEP run.
 *
 * `runTakeoff` in src/modules/mep/insulation.ts has been able to size a wrap
 * since it was written, but nothing fed it a run: the take-off billed the duct
 * and the pipe and stopped there, so insulation and lagging - a real cost line
 * on any HVAC or plumbing job - were outside the estimate. The calculators
 * asked the user to type a length instead, which is a different number from the
 * run they drew.
 *
 * This is the bridge: the same length the take-off books for the run, the
 * run's own section, and one wrap thickness. Pure, so it is unit-tested
 * directly.
 */
import { runTakeoff } from "../mep/insulation";

/** 25 mm is the common default wrap for a supply duct in a conditioned space. */
export const DEFAULT_INSULATION_THICKNESS_M = 0.025;
/** Above 200 mm the "wrap" is a different product; refuse rather than pretend. */
export const MAX_INSULATION_THICKNESS_M = 0.2;

export interface InsulationRun {
  /** Run length in metres - the number the take-off already books. */
  lengthM: number;
  /** Rectangular runs: section width (m). */
  widthM?: number;
  /** Rectangular runs: section height (m). */
  heightM?: number;
  /** Round runs: outer diameter (m). */
  outerDiameterM?: number;
}

export interface InsulationQuantity {
  /** Wrap thickness used, in metres. */
  thicknessM: number;
  /** Outer perimeter of the insulated section (m). */
  perimeterM: number;
  /** Insulated surface area (m^2) - what a per-m2 item multiplies. */
  areaM2: number;
  /** Wrap volume (m^3) - what a per-m3 item multiplies. */
  volumeM3: number;
}

/**
 * The wrap for one run, or null when there is nothing to wrap: no run length,
 * no thickness, or no section to measure around. Null is deliberate - a row of
 * zeroes would sit on the estimate looking like free insulation.
 */
export function insulationQuantityForRun(run: InsulationRun, thicknessM: number): InsulationQuantity | null {
  const t = Math.min(MAX_INSULATION_THICKNESS_M, Math.max(0, Number(thicknessM) || 0));
  const length = Number(run.lengthM);
  if (!(t > 0) || !Number.isFinite(length) || length <= 0) return null;
  const round = Number(run.outerDiameterM);
  if (Number.isFinite(round) && round > 0) {
    const q = runTakeoff(length, { outerDiameterM: round }, t);
    if (!(q.areaM2 > 0)) return null;
    return { thicknessM: t, perimeterM: q.perimeterM, areaM2: q.areaM2, volumeM3: q.volumeM3 };
  }
  const w = Number(run.widthM);
  const h = Number(run.heightM);
  if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(h) || h <= 0) return null;
  const q = runTakeoff(length, { widthM: w, heightM: h }, t);
  if (!(q.areaM2 > 0)) return null;
  return { thicknessM: t, perimeterM: q.perimeterM, areaM2: q.areaM2, volumeM3: q.volumeM3 };
}
