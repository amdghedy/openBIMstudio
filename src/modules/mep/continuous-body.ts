/**
 * Continuous MEP body: one swept solid along a whole chain of runs and elbows.
 *
 * The point of this module is the ring at a joint. A chain's legs and its elbows are sampled into a
 * single list of cross-section rings, and the ring at each tangent point is emitted ONCE, shared by
 * the leg on one side and the arc on the other. Two things follow, and both are the fix:
 *
 *  - There is no interior cap. The body has a cap only at the chain's two ends, so there is no pair
 *    of coincident faces on a joint plane to shade edge-on and read as a line.
 *  - `computeVertexNormals` averages across the shared ring, so the shading runs through the joint
 *    the way it does on a real swept duct. A doubled ring would put a crease there instead, which is
 *    the failure mode this design exists to avoid.
 *
 * The path is built as SPANS, not samples: each member contributes the spans it owns (a leg is one
 * span, a bend is `ARC_SEGMENTS` spans), and a span's end is the next span's start because the
 * healer trimmed the run to the elbow's tangent point. Rings are then just the spans' joints, which
 * is why the joint ring cannot be duplicated or dropped.
 *
 * Pure: no three.js, no scene. The caller hands the arrays to a BufferGeometry. Winding follows the
 * same convention as `rect-loft.ts` (side quads outward, caps against the side quad that shares
 * their edges), and the node test checks both shapes against the real solid gate.
 */
import { arcPoints, type P } from "./elbow-geometry";
import type { Chain } from "./chain-topology";

/** Spans across a bend: enough that a 90 degree elbow reads as an arc, not a mitre. */
export const ARC_SEGMENTS = 18;
/** Sides on a round run's cross-section. */
export const ROUND_SEGMENTS = 16;

export interface ChainGroup {
  elementId: string;
  /** First index and index count in `indices`, covering that element's own faces. */
  start: number;
  count: number;
}

export interface ChainBody {
  positions: number[];
  indices: number[];
  /** One entry per member, in chain order, contiguous and covering every index. */
  groups: ChainGroup[];
  /** Rings emitted: the joint rings, one per span boundary, so a joint is one ring. */
  ringCount: number;
  caps: { start?: [number, number]; end?: [number, number] };
}

interface Point {
  p: P;
  y: number;
  tan: P;
}

interface Span {
  from: Point;
  to: Point;
  owner: string;
}

function isRound(chain: Chain): boolean {
  return chain.type === "pipe" || chain.type === "conduit";
}

/** The spans of a chain's centreline, in traversal order, each owned by the member that made it. */
export function chainSpans(chain: Chain): Span[] {
  const round = isRound(chain);
  const out: Span[] = [];
  for (const m of chain.members) {
    const y = m.elevation + (round ? 0 : m.height / 2);
    if (m.kind === "run") {
      const dx = m.to[0] - m.from[0];
      const dz = m.to[1] - m.from[1];
      const l = Math.hypot(dx, dz) || 1;
      const tan: P = [dx / l, dz / l];
      out.push({ from: { p: m.from, y, tan }, to: { p: m.to, y, tan }, owner: m.id });
      continue;
    }
    const arc = arcPoints(m.geom, ARC_SEGMENTS);
    for (let i = 0; i < arc.length - 1; i++) {
      const dx = arc[i + 1][0] - arc[i][0];
      const dz = arc[i + 1][1] - arc[i][1];
      const l = Math.hypot(dx, dz) || 1;
      const tan: P = [dx / l, dz / l];
      out.push({
        from: { p: arc[i], y, tan },
        to: { p: arc[i + 1], y, tan },
        owner: m.id,
      });
    }
  }
  return out;
}

/** Rotate `v` about unit axis `k` by `angle` (Rodrigues). */
function rotate(v: [number, number, number], k: [number, number, number], angle: number): [number, number, number] {
  const c = Math.cos(angle), s = Math.sin(angle);
  const dot = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
  const cross: [number, number, number] = [
    k[1] * v[2] - k[2] * v[1],
    k[2] * v[0] - k[0] * v[2],
    k[0] * v[1] - k[1] * v[0],
  ];
  return [
    v[0] * c + cross[0] * s + k[0] * dot * (1 - c),
    v[1] * c + cross[1] * s + k[1] * dot * (1 - c),
    v[2] * c + cross[2] * s + k[2] * dot * (1 - c),
  ];
}

/** Frames along the ring tangents, parallel-transported so a bend does not twist the section. */
function frames(tangents: P[]): Array<{ right: [number, number, number]; up: [number, number, number] }> {
  const up0: [number, number, number] = [0, 1, 0];
  const out: Array<{ right: [number, number, number]; up: [number, number, number] }> = [];
  let prevTan: [number, number, number] | null = null;
  let right: [number, number, number] = [1, 0, 0];
  let up: [number, number, number] = up0;
  for (const t of tangents) {
    const tan: [number, number, number] = [t[0], 0, t[1]];
    if (!prevTan) {
      // right = up x tan, the convention rect-loft.ts documents.
      right = [up0[1] * tan[2] - up0[2] * tan[1], up0[2] * tan[0] - up0[0] * tan[2], up0[0] * tan[1] - up0[1] * tan[0]];
      const l = Math.hypot(right[0], right[1], right[2]) || 1;
      right = [right[0] / l, right[1] / l, right[2] / l];
    } else {
      const axis: [number, number, number] = [
        prevTan[1] * tan[2] - prevTan[2] * tan[1],
        prevTan[2] * tan[0] - prevTan[0] * tan[2],
        prevTan[0] * tan[1] - prevTan[1] * tan[0],
      ];
      const sin = Math.hypot(axis[0], axis[1], axis[2]);
      const cos = prevTan[0] * tan[0] + prevTan[1] * tan[1] + prevTan[2] * tan[2];
      if (sin > 1e-9) {
        const k: [number, number, number] = [axis[0] / sin, axis[1] / sin, axis[2] / sin];
        const angle = Math.atan2(sin, cos);
        right = rotate(right, k, angle);
        up = rotate(up, k, angle);
      }
    }
    prevTan = tan;
    out.push({ right, up });
  }
  return out;
}

function ringPoints(point: Point, frame: { right: [number, number, number]; up: [number, number, number] }, chain: Chain): number[][] {
  const round = isRound(chain);
  const hw = Math.max(chain.width, 1e-3) / 2;
  const hh = Math.max(chain.height, 1e-3) / 2;
  const at = (sr: number, su: number): number[] => [
    point.p[0] + frame.right[0] * sr + frame.up[0] * su,
    point.y + frame.right[1] * sr + frame.up[1] * su,
    point.p[1] + frame.right[2] * sr + frame.up[2] * su,
  ];
  if (round) {
    const pts: number[][] = [];
    for (let j = 0; j < ROUND_SEGMENTS; j++) {
      const t = (2 * Math.PI * j) / ROUND_SEGMENTS;
      pts.push(at(Math.cos(t) * hw, Math.sin(t) * hw));
    }
    return pts;
  }
  // Same corner order as the rectangular elbow and the rectangular run.
  return [at(hw, -hh), at(hw, hh), at(-hw, hh), at(-hw, -hh)];
}

/**
 * One closed swept solid for the chain, with a cap at each free end and per-element index ranges so
 * a hit, a colour and a clash source can still be attributed to the element that made it.
 *
 * Index layout is [start cap][side quads, span by span][end cap], so every member's range is
 * contiguous and the two caps fold into the members at the chain's ends.
 */
export function buildChainBody(chain: Chain): ChainBody | null {
  const spans = chainSpans(chain);
  if (!spans.length) return null;
  // Rings: the first span's start, then every span's end. A closed loop's last end IS the first
  // ring, so it is not emitted twice.
  const points: Point[] = [spans[0].from];
  for (let i = 0; i < spans.length; i++) {
    if (chain.closed && i === spans.length - 1) break;
    points.push(spans[i].to);
  }
  if (points.length < 2) return null;
  const fr = frames(points.map((p) => p.tan));
  const rings = points.map((p, i) => ringPoints(p, fr[i], chain));

  const positions: number[] = [];
  const indices: number[] = [];
  const push = (v: number[]): void => { positions.push(v[0], v[1], v[2]); };
  const cap = (ring: number[][], atStart: boolean): [number, number] => {
    const n = ring.length;
    let cx = 0, cy = 0, cz = 0;
    for (const v of ring) { cx += v[0]; cy += v[1]; cz += v[2]; }
    const centre = positions.length / 3;
    push([cx / n, cy / n, cz / n]);
    const base = positions.length / 3;
    for (const v of ring) push(v);
    const start = indices.length;
    for (let k = 0; k < n; k++) {
      const a = base + k;
      const b = base + ((k + 1) % n);
      // The side quad that shares this edge runs k -> k+1, so the cap runs against it: k+1 -> k at
      // the start, k -> k+1 at the end. Same as rect-loft.ts, generalised past four corners.
      if (atStart) indices.push(centre, b, a);
      else indices.push(centre, a, b);
    }
    return [start, indices.length - start];
  };

  const caps: { start?: [number, number]; end?: [number, number] } = {};
  if (!chain.closed) caps.start = cap(rings[0], true);

  const groupStart = new Map<string, number>();
  for (let i = 0; i < spans.length; i++) {
    const a = rings[i];
    const b = rings[(i + 1) % rings.length];
    const owner = spans[i].owner;
    if (!groupStart.has(owner)) groupStart.set(owner, indices.length);
    const n = a.length;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const base = positions.length / 3;
      push(a[k]); push(a[k2]); push(b[k2]); push(b[k]);
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  if (!chain.closed) caps.end = cap(rings[rings.length - 1], false);

  const groups: ChainGroup[] = [];
  for (const m of chain.members) {
    const start = groupStart.get(m.id);
    if (start === undefined) continue;
    groups.push({ elementId: m.id, start, count: 0 });
  }
  groups.sort((a, b) => a.start - b.start);
  // The start cap precedes every member's faces, so the first member owns it.
  if (groups.length) groups[0].start = 0;
  for (let i = 0; i < groups.length; i++) {
    const next = i + 1 < groups.length ? groups[i + 1].start : indices.length;
    groups[i].count = next - groups[i].start;
  }

  return { positions, indices, groups, ringCount: rings.length, caps };
}
