/**
 * OSMODE, the running object-snap bitmask.
 *
 * AutoCAD stores the running snaps as the sum of bit flags, so a script can
 * set them with one number ("OSMODE 4135") instead of walking the dialog. The
 * bit values below are AutoCAD's published table; the engine's snap kinds are
 * the same set under different names, so this module is the one place that
 * translates between the two.
 *
 * `geometric-center` has no bit in that table. It is a snap the engine
 * supports, so it is left out of the mask rather than given an invented value:
 * `maskFromSnaps` drops it, `snapsFromMask` never turns it on, and SETVAR says
 * so when it reports the mask.
 */
import type { SnapKind } from "./viewer-math";

/** AutoCAD's OSMODE bits, by snap kind. */
export const SNAP_BITS: Readonly<Partial<Record<SnapKind, number>>> = {
  endpoint: 1,
  midpoint: 2,
  center: 4,
  node: 8,
  quadrant: 16,
  intersection: 32,
  insertion: 64,
  perpendicular: 128,
  tangent: 256,
  nearest: 512,
  apparent: 2048,
  extension: 4096,
  parallel: 8192,
};

/** Snap kinds OSMODE can carry, in bit order. */
export const OSMODE_KINDS: SnapKind[] = (Object.keys(SNAP_BITS) as SnapKind[]).sort(
  (a, b) => (SNAP_BITS[a] ?? 0) - (SNAP_BITS[b] ?? 0),
);

/** Snap kinds the engine has that OSMODE cannot express. */
export const NON_OSMODE_KINDS: SnapKind[] = ["geometric-center"];

/** The bitmask for a set of snap kinds. Kinds with no bit are ignored. */
export function maskFromSnaps(kinds: Iterable<SnapKind>): number {
  let mask = 0;
  for (const k of kinds) mask |= SNAP_BITS[k] ?? 0;
  return mask;
}

/** The snap kinds a bitmask turns on. Bits the table does not know are ignored. */
export function snapsFromMask(mask: number): SnapKind[] {
  const out: SnapKind[] = [];
  for (const k of OSMODE_KINDS) {
    const bit = SNAP_BITS[k] ?? 0;
    if (bit && (mask & bit) !== 0) out.push(k);
  }
  return out;
}

/** Bits set in the mask that mean nothing to this engine. */
export function unknownMaskBits(mask: number): number {
  let known = 0;
  for (const k of OSMODE_KINDS) known |= SNAP_BITS[k] ?? 0;
  return mask & ~known;
}
