/**
 * One wall's takeoff quantities, in the wall's own geometry.
 *
 * A curved wall is an arc, not its chord: an 8 m chord with a 1.2 m sagitta is a
 * 7.2667 m radius and a 1.1658 rad sweep, so the wall is 8.472 m long, 50.830 m2 of
 * face and 6.481 m3 of concrete. The takeoff booked the chord instead - 8.000,
 * 48.000 and 6.120, the numbers for a straight wall - which is 5.9% low on both, and
 * the openings were then deducted from that chord gross, so the error rode into every
 * total the schedule printed.
 *
 * Openings are deducted by their union from the same (along-wall, height) grid the
 * cut uses, so the schedule and the mesh cannot disagree about how much was removed.
 */

import { openingUnionArea, type HostedOpeningRect } from "../wall-openings/straight-wall-pieces";

const EPS = 1e-6;

export interface WallQuantityInput {
  /** Chord length, metres: the distance between the wall's two points. */
  length: number;
  height: number;
  thickness: number;
  elevation?: number;
  /** Signed sagitta of the arc, metres. Absent or ~0 for a straight wall. */
  arcHeight?: number;
  openings?: HostedOpeningRect[];
}

export interface WallQuantity {
  /** True when the wall was measured along its arc rather than its chord. */
  curved: boolean;
  /** Length the takeoff books: the arc length for a curved wall. */
  length: number;
  /** One face, gross of openings, m2. */
  grossFaceArea: number;
  /** Both faces, net of the openings' union, m2. */
  faceArea: number;
  /** Net of the openings' union, m3. */
  volume: number;
  /** Area one face loses to the openings, m2 (their union). */
  removedArea: number;
}

/** Arc metrics for a wall stored as a chord plus a sagitta, or null when it is straight. */
export function wallArc(
  chord: number,
  arcHeight: number | undefined,
): { radius: number; sweep: number; arcLen: number } | null {
  const h = Math.abs(Number(arcHeight ?? 0));
  if (!(h > 0.05) || !(chord > 0.5) || !Number.isFinite(h)) return null;
  const radius = (h * h + (chord / 2) * (chord / 2)) / (2 * h);
  if (!(radius > EPS)) return null;
  const sweep = 2 * Math.asin(Math.min(1, (chord / 2) / radius));
  return { radius, sweep, arcLen: radius * sweep };
}

export function wallQuantity(input: WallQuantityInput): WallQuantity {
  const chord = Number(input.length);
  const H = Number(input.height);
  const T = Number(input.thickness);
  const arc = wallArc(chord, input.arcHeight);
  const length = arc ? arc.arcLen : chord;
  const grossFaceArea = Math.max(0, length * H);
  const removedArea = openingUnionArea(
    { length, height: H, elevation: Number(input.elevation ?? 0) },
    input.openings ?? [],
  );
  const netFace = Math.max(0, grossFaceArea - removedArea);
  return {
    curved: !!arc,
    length,
    grossFaceArea,
    faceArea: netFace * 2,
    volume: netFace * T,
    removedArea,
  };
}
