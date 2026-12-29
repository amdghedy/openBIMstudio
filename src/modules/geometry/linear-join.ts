/**
 * Mitred end faces for thick linear elements (walls, beams, braces, strips).
 * Rule (orientation independent): looking from the joint along each body AWAY from it,
 *   self-left meets peer-right, self-right meets peer-left.
 *
 * Join-status semantics (all orientation independent, all deterministic):
 *   "allow"     — full miter: both faces cut to the shared miter line (classic corner).
 *   "disallow"  — square end, no join.
 *   "butt"      — square end, no join (alias kept for RVT imports).
 *   "extended"  — the whole square end plane slides OUT along the body axis until the
 *                 outer face corner reaches the peer's far-face plane (the wall "runs
 *                 long" into the corner; end stays square, flush with the peer's far side).
 *   "chamfer"   — ONE face is cut to the convex miter point, the other stays square at
 *                 the original end: a flat diagonal chamfer across the outside of the turn.
 * Degenerate inputs (no peer, parallel peers, cut/extend beyond maxMiterFactor × the
 * thicknesses) fall back to a plain square end — never an unbounded miter.
 */
export type V2 = [number, number];
export interface JoinPeer { id: string; start: V2; end: V2; thickness: number; joinStatus?: string }
export interface EndFaces { left: V2; right: V2; joined: boolean }

function hit(p: V2, d: V2, q: V2, e: V2): V2 | null {
  const det = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(det) < 1e-9) return null;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / det;
  return [p[0] + t * d[0], p[1] + t * d[1]];
}

/** null when no element ends at this point (caller handles T junctions / free ends). */
export function mitreEndFaces(
  end: V2, dir: V2, halfT: number, atStart: boolean, selfId: string, peers: JoinPeer[], maxMiterFactor = 6,
): EndFaces | null {
  const nx = -dir[1], nz = dir[0];
  const plainL: V2 = [end[0] + nx * halfT, end[1] + nz * halfT];
  const plainR: V2 = [end[0] - nx * halfT, end[1] - nz * halfT];
  const self = peers.find((p) => p.id === selfId);
  const selfStatus = String(self?.joinStatus ?? "allow");
  if (selfStatus === "disallow" || selfStatus === "butt") return { left: plainL, right: plainR, joined: false };

  const tol = Math.max(0.2, halfT * 3);
  let best: { peer: JoinPeer; at: V2; other: V2; d: number; cross: number } | null = null;
  const uA: V2 = atStart ? [dir[0], dir[1]] : [-dir[0], -dir[1]];
  for (const o of peers) {
    if (o.id === selfId) continue;
    const s = String(o.joinStatus ?? "allow");
    if (s === "disallow" || s === "butt") continue;
    for (const [at, other] of [[o.start, o.end], [o.end, o.start]] as [V2, V2][]) {
      const d = Math.hypot(at[0] - end[0], at[1] - end[1]);
      if (d > tol) continue;
      const len = Math.hypot(other[0] - at[0], other[1] - at[1]);
      if (len < 1e-6) continue;
      const uB: V2 = [(other[0] - at[0]) / len, (other[1] - at[1]) / len];
      const cross = Math.abs(uA[0] * uB[1] - uA[1] * uB[0]);
      if (!best || d < best.d - 1e-3 || (Math.abs(d - best.d) <= 1e-3 && cross > best.cross)) best = { peer: o, at, other, d, cross };
    }
  }
  if (!best) return null;

  const { peer, at, other } = best;
  const bl = Math.hypot(other[0] - at[0], other[1] - at[1]);
  const uB: V2 = [(other[0] - at[0]) / bl, (other[1] - at[1]) / bl];
  const crossS = uA[0] * uB[1] - uA[1] * uB[0];
  if (Math.abs(crossS) < 1e-3) {
    const cont = uA[0] * uB[0] + uA[1] * uB[1] < 0;
    return { left: plainL, right: plainR, joined: cont };
  }

  const hB = Math.max(0.005, (Number(peer.thickness) > 0 ? Number(peer.thickness) : 0.2) / 2);
  const nA: V2 = [-uA[1], uA[0]];
  const nB: V2 = [-uB[1], uB[0]];
  const aL: V2 = [end[0] + nA[0] * halfT, end[1] + nA[1] * halfT];
  const aR: V2 = [end[0] - nA[0] * halfT, end[1] - nA[1] * halfT];
  const bL: V2 = [at[0] + nB[0] * hB, at[1] + nB[1] * hB];
  const bR: V2 = [at[0] - nB[0] * hB, at[1] - nB[1] * hB];
  const limit = Math.max(halfT, hB) * maxMiterFactor;

  // "extended": slide the whole square end plane out along the body axis (−uA)
  // until the outer-face corner reaches the peer's far-face plane.
  if (selfStatus === "extended") {
    // Signed side of the turn decides which plain corner is the OUTER one:
    // crossS < 0 → outer corner is on the aL face line, crossS > 0 → aR.
    const away: V2 = [-uA[0], -uA[1]];
    const pFarL = hit(aL, away, bR, uB);
    const pFarR = hit(aR, away, bL, uB);
    const sL = pFarL ? (pFarL[0] - aL[0]) * away[0] + (pFarL[1] - aL[1]) * away[1] : -1;
    const sR = pFarR ? (pFarR[0] - aR[0]) * away[0] + (pFarR[1] - aR[1]) * away[1] : -1;
    // Both offsets are equal for a clean corner; accept the largest finite positive.
    const s = Math.max(sL, sR);
    if (Number.isFinite(s) && s > 1e-9 && s <= limit) {
      const eL: V2 = [aL[0] + away[0] * s, aL[1] + away[1] * s];
      const eR: V2 = [aR[0] + away[0] * s, aR[1] + away[1] * s];
      return atStart ? { left: eL, right: eR, joined: true } : { left: eR, right: eL, joined: true };
    }
    return { left: plainL, right: plainR, joined: false };
  }

  const cL = hit(aL, uA, bR, uB);
  const cR = hit(aR, uA, bL, uB);

  // "chamfer": cut ONE face to its miter point (the convex side of the turn),
  // keep the other face square at the original end.
  if (selfStatus === "chamfer") {
    const okL = !!cL && Math.hypot(cL[0] - end[0], cL[1] - end[1]) <= limit;
    const okR = !!cR && Math.hypot(cR[0] - end[0], cR[1] - end[1]) <= limit;
    let faceL: V2 = aL;
    let faceR: V2 = aR;
    if (crossS < 0 && okL) faceL = cL!;
    else if (crossS > 0 && okR) faceR = cR!;
    return atStart ? { left: faceL, right: faceR, joined: okL || okR } : { left: faceR, right: faceL, joined: okL || okR };
  }

  const okL = !!cL && Math.hypot(cL[0] - end[0], cL[1] - end[1]) <= limit;
  const okR = !!cR && Math.hypot(cR[0] - end[0], cR[1] - end[1]) <= limit;
  const faceL: V2 = okL ? cL! : aL;
  const faceR: V2 = okR ? cR! : aR;
  return atStart ? { left: faceL, right: faceR, joined: true } : { left: faceR, right: faceL, joined: true };
}


/**
 * The part of a host's face that a peer's body covers, in the host's own frame.
 *
 * A wall that ends on another wall's face leaves its square cap buried in the
 * host and the host's face runs across the junction, so the T reads as a wall
 * disappearing into a solid rather than two walls meeting. The host has to be
 * cut to receive it: for each face the peer crosses, the interval of that face
 * the peer's footprint covers, and how far the peer reaches in from that face
 * (to its own end, or right through when it passes the far face).
 *
 * Coordinates are the host's: u runs 0..length along the wall, v runs 0..thickness
 * across it. Faces are 0 (v = 0) and 1 (v = thickness).
 */
export interface HostNotch { face: 0 | 1; u1: number; u2: number; depth: number }

export function hostNotches(
  length: number,
  thickness: number,
  peers: { a: V2; b: V2; thickness: number }[],
  endMargin = 0.05,
): HostNotch[] {
  const out: HostNotch[] = [];
  if (!(length > 0) || !(thickness > 0)) return out;
  for (const p of peers) {
    const t = Math.max(0.005, Number(p.thickness) > 0 ? Number(p.thickness) : 0.2);
    const du = p.b[0] - p.a[0], dv = p.b[1] - p.a[1];
    const len = Math.hypot(du, dv);
    if (len < 1e-6) continue;
    const ux = du / len, uv = dv / len;
    const nx = -uv, nv = ux;
    const h = t / 2;
    const quad: V2[] = [
      [p.a[0] + nx * h, p.a[1] + nv * h],
      [p.b[0] + nx * h, p.b[1] + nv * h],
      [p.b[0] - nx * h, p.b[1] - nv * h],
      [p.a[0] - nx * h, p.a[1] - nv * h],
    ];
    const us = quad.map((q) => q[0]);
    const vs = quad.map((q) => q[1]);
    const minU = Math.min(...us), maxU = Math.max(...us);
    const minV = Math.min(...vs), maxV = Math.max(...vs);
    // The peer has to reach the host's body somewhere along its length, and not
    // only at an end: a corner is the mitre's business, not a notch.
    if (maxU < endMargin || minU > length - endMargin) continue;
    if (maxV <= 1e-6 || minV >= thickness - 1e-6) continue;
    for (const face of [0, 1] as const) {
      const lineV = face === 0 ? 0 : thickness;
      const crosses = face === 0
        ? minV < -1e-6 && maxV > 1e-6
        : minV < thickness - 1e-6 && maxV > thickness + 1e-6;
      if (!crosses) continue;
      const cross: number[] = [];
      for (let i = 0; i < 4; i++) {
        const q1 = quad[i], q2 = quad[(i + 1) % 4];
        const d1 = q1[1] - lineV, d2 = q2[1] - lineV;
        if (Math.abs(d1) < 1e-9) cross.push(q1[0]);
        if ((d1 < 0 && d2 > 0) || (d1 > 0 && d2 < 0)) {
          const k = d1 / (d1 - d2);
          cross.push(q1[0] + k * (q2[0] - q1[0]));
        }
      }
      if (cross.length < 2) continue;
      const u1 = Math.min(...cross), u2 = Math.max(...cross);
      if (u2 <= endMargin || u1 >= length - endMargin) continue;
      const depth = face === 0
        ? Math.min(thickness, Math.max(0, maxV))
        : Math.min(thickness, Math.max(0, thickness - minV));
      if (depth <= 1e-6) continue;
      out.push({ face, u1: Math.max(0, u1), u2: Math.min(length, u2), depth });
    }
  }
  return out;
}

/**
 * How far each end of a wall sits inside another wall's body.
 *
 * The other half of the T junction. `hostNotches` cuts the host where a branch
 * ends on its face; this says how far the branch reaches in, so its own end, its
 * plan outline and its booked length can stop at that face instead of running on
 * to the host's centreline. Snapping to a host wall produces exactly that
 * centreline end, and a length booked to the centreline counts the embedment
 * twice - once in the host, once in the branch.
 *
 * Measured along this wall's own axis: the distance from an end point back to
 * where the centreline crosses the peer's near face. An end that lies outside
 * every peer's body has no embedment, which is what keeps a branch that stops on
 * the face, and a branch that runs right through, exactly as they were. A peer
 * has to reach this body rather than merely touch an end, the same rule the host
 * notches use, so a corner stays the mitre's business.
 */
export interface EndEmbedment { start: number; end: number }

export function endEmbedment(
  a: V2, b: V2, thickness: number, peers: { a: V2; b: V2; thickness: number }[], endMargin = 0.05,
): EndEmbedment {
  const out: EndEmbedment = { start: 0, end: 0 };
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  if (!(length > 1e-6) || !(thickness > 0)) return out;
  const ux = dx / length, uz = dz / length;

  const inside = (p: V2, quad: V2[]) => {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const q1 = quad[i], q2 = quad[(i + 1) % 4];
      const cross = (q2[0] - q1[0]) * (p[1] - q1[1]) - (q2[1] - q1[1]) * (p[0] - q1[0]);
      if (Math.abs(cross) < 1e-9) continue;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
    return sign !== 0;
  };

  for (const peer of peers) {
    const t = Math.max(0.005, Number(peer.thickness) > 0 ? Number(peer.thickness) : 0.2);
    const du = peer.b[0] - peer.a[0], dv = peer.b[1] - peer.a[1];
    const plen = Math.hypot(du, dv);
    if (plen < 1e-6) continue;
    const pux = du / plen, puz = dv / plen;
    const h = t / 2;
    const quad: V2[] = [
      [peer.a[0] - puz * h, peer.a[1] + pux * h],
      [peer.b[0] - puz * h, peer.b[1] + pux * h],
      [peer.b[0] + puz * h, peer.b[1] - pux * h],
      [peer.a[0] + puz * h, peer.a[1] - pux * h],
    ];
    // Where this wall's centreline crosses the peer's outline, as a distance from
    // each of this wall's ends.
    const hits: number[] = [];
    for (let i = 0; i < 4; i++) {
      const q1 = quad[i], q2 = quad[(i + 1) % 4];
      const p = hit(a, [dx, dz], q1, [q2[0] - q1[0], q2[1] - q1[1]]);
      if (!p) continue;
      const s = (p[0] - a[0]) * ux + (p[1] - a[1]) * uz;
      if (s < -1e-6 || s > length + 1e-6) continue;
      hits.push(s);
    }
    if (!hits.length) continue;
    // The peer has to reach this body, not only touch an end: an end margin either
    // side of the crossing keeps a corner out of this.
    const reach = (s: number) => s > endMargin && s < length - endMargin;
    // The end has to sit inside the peer's body along its length as well as
    // across it: an end at the peer's own end point is a corner, and the mitre
    // owns that, so it is not an embedment.
    const along = (p: V2) => (p[0] - peer.a[0]) * pux + (p[1] - peer.a[1]) * puz;
    const deep = (p: V2) => { const s = along(p); return s > endMargin && s < plen - endMargin; };
    if (inside(a, quad) && deep(a)) {
      const near = hits.filter((s) => s > 0 && reach(s)).sort((x, y) => x - y)[0];
      if (near !== undefined && near > out.start) out.start = near;
    }
    if (inside(b, quad) && deep(b)) {
      const near = hits.filter((s) => s < length && reach(s)).sort((x, y) => y - x)[0];
      if (near !== undefined && length - near > out.end) out.end = length - near;
    }
  }
  return out;
}
