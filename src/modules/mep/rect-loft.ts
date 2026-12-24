/**
 * Rectangular MEP elbow loft: turns a sequence of four-corner rings into a closed,
 * consistently-wound triangle mesh (side walls + two end caps).
 *
 * Ring corner order is (−h,+w) → (+h,+w) → (+h,−w) → (−h,−w) in (up, right)
 * terms with right = up × tangent, which makes the side quads face outward.
 * Each cap must traverse its ring edges in the OPPOSITE direction to the side
 * quad that shares them, otherwise the solid validator reports an
 * `invalid-shell` (inconsistent winding) on every ring edge — 8 edges per elbow.
 *
 * Pure module (no three.js) so the winding can be unit-tested against the real gate.
 */
export type Corner = readonly [number, number, number];

export function loftRingsToMesh(
  rings: ReadonlyArray<ReadonlyArray<Corner>>,
  opts: { capStart?: boolean; capEnd?: boolean } = {},
): { positions: number[]; indices: number[]; capRanges: { start?: [number, number]; end?: [number, number] } } {
  const positions: number[] = [];
  const indices: number[] = [];
  const push = (p: Corner): void => { positions.push(p[0], p[1], p[2]); };

  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i];
    const b = rings[i + 1];
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      const base = positions.length / 3;
      push(a[k]); push(a[k2]); push(b[k2]); push(b[k]);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  // Start cap faces backwards (against the travel direction), end cap forwards.
  // Every cap is built: the shell stays closed for the validity gate and for volume, and a
  // caller that wants a face hidden at a joined end hides it in the drawing only.
  const capStart = opts.capStart !== false;
  const capEnd = opts.capEnd !== false;
  const capRanges: { start?: [number, number]; end?: [number, number] } = {};
  for (const [ring, atStart] of [[rings[0], true], [rings[rings.length - 1], false]] as const) {
    if (atStart ? !capStart : !capEnd) continue;
    const from = indices.length;
    const base = positions.length / 3;
    push(ring[0]); push(ring[1]); push(ring[2]); push(ring[3]);
    if (atStart) indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    if (atStart) capRanges.start = [from, indices.length - from];
    else capRanges.end = [from, indices.length - from];
  }
  return { positions, indices, capRanges };
}

/**
 * Two rings for a rectangular reducer (transition) running along the horizontal
 * direction `angle`, from the larger section at the start to the smaller one at the end.
 * Same corner order and `right = up × tangent` convention as the elbow rings, so
 * `loftRingsToMesh` yields an outward-facing, consistently wound frustum.
 * `cy` is the vertical centre of the section.
 */
export function transitionRings(
  cx: number, cy: number, cz: number, angle: number, length: number,
  halfW0: number, halfH0: number, halfW1: number, halfH1: number,
): Corner[][] {
  const tx = Math.cos(angle), tz = Math.sin(angle);
  const rx = tz, rz = -tx; // up × tangent with up = (0,1,0)
  const ring = (t: number, hw: number, hh: number): Corner[] => {
    const px = cx + tx * t, pz = cz + tz * t;
    const pt = (sr: number, su: number): Corner => [px + sr * hw * rx, cy + su * hh, pz + sr * hw * rz];
    return [pt(1, -1), pt(1, 1), pt(-1, 1), pt(-1, -1)];
  };
  return [ring(-length / 2, halfW0, halfH0), ring(length / 2, halfW1, halfH1)];
}
