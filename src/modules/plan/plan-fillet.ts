/**
 * Fillet math for the 2D plan FILLET command: join two straight walls with
 * an arc wall of a typed radius, AutoCAD-style. Each wall keeps the part on
 * the picked side of the corner and is trimmed (or extended) to the tangent
 * point; the arc wall spans the two tangent points.
 *
 * The arc-wall parameter convention matches the wall geometry in
 * features/authoring.ts: a curved wall is stored as chord start/end plus a
 * signed arcHeight. The RENDERED centreline arc has its apex on the stored
 * chord and its endpoints shifted |arcHeight| toward -sign * local y (so the
 * visible arc bulges toward +sign * local y from its endpoint chord, where
 * local +y is the right-hand normal (dirZ, -dirX) of the directed chord).
 * Offsetting the stored chord by h along the desired bulge direction
 * therefore renders exactly the true fillet arc.
 *
 * Pure functions; no DOM, no viewer state — node-testable.
 */

export interface FilletLine {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** World point where the user picked the wall — selects the kept side. */
  pickX: number;
  pickZ: number;
}

export type PlanFilletResult =
  | {
      ok: true;
      /** Tangent point on wall A — its corner-side end moves here. */
      tanA: { x: number; z: number };
      tanB: { x: number; z: number };
      /** Which end of each wall moves. */
      moveA: "start" | "end";
      moveB: "start" | "end";
      /** Arc wall parameters (authoring convention, see header). */
      arc: { sx: number; sz: number; ex: number; ez: number; arcHeight: number; radius: number };
    }
  | { ok: false; reason: string };

const EPS = 1e-9;

export function planFilletTwoLines(a: FilletLine, b: FilletLine, r: number): PlanFilletResult {
  if (!(r > 0)) return { ok: false, reason: "Type a radius greater than 0 first" };
  const adx = a.bx - a.ax, adz = a.bz - a.az;
  const bdx = b.bx - b.ax, bdz = b.bz - b.az;
  const alen = Math.hypot(adx, adz);
  const blen = Math.hypot(bdx, bdz);
  if (alen < 0.05 || blen < 0.05) return { ok: false, reason: "A wall is too short to fillet" };
  const aux = adx / alen, auz = adz / alen;
  const bux = bdx / blen, buz = bdz / blen;
  const cross = aux * buz - auz * bux;
  if (Math.abs(cross) < 1e-6) return { ok: false, reason: "Parallel walls cannot be filleted" };

  // Corner C: intersection of the two infinite centre-lines.
  // C = A0 + s * uA = B0 + t * uB.
  const dax = b.ax - a.ax, daz = b.az - a.az;
  const sC = (dax * buz - daz * bux) / cross; // distance along A from (ax,az)
  const tC = (dax * auz - daz * aux) / cross; // distance along B from (bx,bz)
  const cx = a.ax + sC * aux;
  const cz = a.az + sC * auz;

  // Kept side of each wall: the side of C the user picked on.
  const sPickA = (a.pickX - a.ax) * aux + (a.pickZ - a.az) * auz;
  const sPickB = (b.pickX - b.ax) * bux + (b.pickZ - b.az) * buz;
  const kA = Math.sign(sPickA - sC);
  const kB = Math.sign(sPickB - tC);
  if (!kA || !kB) return { ok: false, reason: "Click away from the corner, on the part of each wall to keep" };

  // Wedge angle between the two kept directions.
  const dot = kA * aux * kB * bux + kA * auz * kB * buz;
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot)));
  if (!(alpha > 0.01)) return { ok: false, reason: "The picked wall directions are collinear" };

  const tan = r / Math.tan(alpha / 2); // tangent length from the corner along each line
  const sTanA = sC + kA * tan;
  const sTanB = tC + kB * tan;

  // The corner-side end of each wall moves to its tangent point. With kept
  // side k > 0 the corner is behind the pick (smaller s), so the START
  // moves; with k < 0 the END moves. Works for both trimming and extending.
  const newLenA = kA > 0 ? alen - sTanA : sTanA;
  const newLenB = kB > 0 ? blen - sTanB : sTanB;
  if (newLenA < 0.05 || newLenB < 0.05) return { ok: false, reason: "Radius too large: a wall would be consumed" };

  const tanA = { x: a.ax + sTanA * aux, z: a.az + sTanA * auz };
  const tanB = { x: b.ax + sTanB * bux, z: b.az + sTanB * buz };

  // True fillet arc: radius r, tangent to both lines at tanA / tanB, bulge
  // h = r(1 - sin(alpha/2)) away from the corner. The wall geometry only
  // engages for chord > 0.5 m and bulge > 0.05 m — below that the arc wall
  // would silently render straight, so reject instead of faking it.
  const chord = Math.hypot(tanB.x - tanA.x, tanB.z - tanA.z);
  const h = r * (1 - Math.sin(alpha / 2));
  if (chord <= 0.5 || h <= 0.05) {
    return { ok: false, reason: "Radius too small here: the arc wall would render straight (needs chord > 0.5 m and bulge > 0.05 m)" };
  }

  const mx = (tanA.x + tanB.x) / 2;
  const mz = (tanA.z + tanB.z) / 2;
  let ox = mx - cx, oz = mz - cz; // from the corner toward the chord midpoint = bulge direction
  const ol = Math.hypot(ox, oz);
  if (ol < EPS) return { ok: false, reason: "Degenerate fillet geometry" };
  ox /= ol;
  oz /= ol;

  // Stored chord = tangent points shifted h along the bulge direction (see
  // the header for why this renders the true fillet arc).
  const sx = tanA.x + h * ox, sz = tanA.z + h * oz;
  const ex = tanB.x + h * ox, ez = tanB.z + h * oz;
  const dx = ex - sx, dz = ez - sz;
  const dl = Math.hypot(dx, dz) || 1;
  const nx = dz / dl, nz = -dx / dl; // local +y of the wall geometry
  const arcHeight = nx * ox + nz * oz > 0 ? h : -h;

  return {
    ok: true,
    tanA,
    tanB,
    moveA: kA > 0 ? "start" : "end",
    moveB: kB > 0 ? "start" : "end",
    arc: { sx, sz, ex, ez, arcHeight, radius: r },
  };
}
