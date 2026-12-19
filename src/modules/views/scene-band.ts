/**
 * Clip a Scene2D to a horizontal band (a section view's Top and Bottom).
 *
 * A section's Top and Bottom were stored on the view and never read by the
 * canonical generator, so a section cut through a three-storey wall drew the
 * whole wall however the view was set. The band is the vertical slice a section
 * actually shows: everything above Top and below Bottom is outside the view.
 *
 * Lines are clipped exactly (Liang-Barsky on the vertical axis). Polygon fills
 * have their vertices clamped to the band, which keeps the visible part of a
 * wall cut in place. An arc or circle that straddles a band edge is dropped
 * rather than truncated: truncating an arc would invent a straight edge that is
 * not in the model. Text and symbols are dropped when their anchor is outside.
 */
import type { Scene2D, SceneEntity, SceneLayer } from "./scene";

/** Liang-Barsky clip of one segment to bottom <= z <= top. */
function clipSegment(
  x1: number, z1: number, x2: number, z2: number, bottom: number, top: number,
): [number, number, number, number] | null {
  const dz = z2 - z1;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dz, z1 - bottom],
    [dz, top - z1],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null; // parallel and outside
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [x1 + t0 * (x2 - x1), z1 + t0 * dz, x1 + t1 * (x2 - x1), z1 + t1 * dz];
}

const clamp = (z: number, bottom: number, top: number): number => Math.min(top, Math.max(bottom, z));

export function clipEntityToBand(e: SceneEntity, bottom: number, top: number): SceneEntity | null {
  if (!(top > bottom)) return null;
  switch (e.kind) {
    case "line": {
      const seg = clipSegment(e.x1, e.z1, e.x2, e.z2, bottom, top);
      if (!seg) return null;
      if (Math.hypot(seg[2] - seg[0], seg[3] - seg[1]) < 1e-9) return null;
      return { ...e, x1: seg[0], z1: seg[1], x2: seg[2], z2: seg[3] };
    }
    case "polyline": {
      if (!e.points.some(([, z]) => z >= bottom && z <= top)) return null;
      return { ...e, points: e.points.map(([x, z]) => [x, clamp(z, bottom, top)] as [number, number]) };
    }
    case "hatch": {
      if (!e.polygon.some(([, z]) => z >= bottom && z <= top)) return null;
      return { ...e, polygon: e.polygon.map(([x, z]) => [x, clamp(z, bottom, top)] as [number, number]) };
    }
    case "arc":
    case "circle":
      // Only a whole arc/circle is kept: see the module comment.
      if (e.cz - e.r < bottom || e.cz + e.r > top) return null;
      return e;
    case "text":
    case "symbol":
      return e.z >= bottom && e.z <= top ? e : null;
    default:
      return e;
  }
}

function clipLayer(layer: SceneLayer, bottom: number, top: number): SceneLayer {
  const clip = (list: SceneEntity[]) =>
    list.map((e) => clipEntityToBand(e, bottom, top)).filter((e): e is SceneEntity => e !== null);
  return {
    cut: clip(layer.cut),
    project: clip(layer.project),
    overhead: clip(layer.overhead),
    below: clip(layer.below),
    grid: clip(layer.grid),
    detail: clip(layer.detail ?? []),
    annotation: clip(layer.annotation),
    symbols: clip(layer.symbols),
  };
}

/** Clip every layer and recompute the bounds from what survived. */
export function clipSceneToBand(scene: Scene2D, bottom: number, top: number): Scene2D {
  if (!(top > bottom)) return scene;
  const layers = clipLayer(scene.layers, bottom, top);
  const xs: number[] = [];
  const zs: number[] = [];
  for (const list of Object.values(layers)) {
    for (const e of list) {
      if (e.kind === "line") { xs.push(e.x1, e.x2); zs.push(e.z1, e.z2); }
      else if (e.kind === "polyline") { for (const [x, z] of e.points) { xs.push(x); zs.push(z); } }
      else if (e.kind === "arc" || e.kind === "circle") { xs.push(e.cx - e.r, e.cx + e.r); zs.push(e.cz - e.r, e.cz + e.r); }
      else if (e.kind === "hatch") { for (const [x, z] of e.polygon) { xs.push(x); zs.push(z); } }
      else if (e.kind === "text" || e.kind === "symbol") { xs.push(e.x); zs.push(e.z); }
    }
  }
  const bounds = xs.length
    ? { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) }
    : scene.bounds;
  return { bounds, layers, generatedAt: scene.generatedAt };
}
