/**
 * CAD Revision Cloud Arc Renderer.
 *
 * Converts a polygon vertex list into authentic drafting revision clouds
 * composed of scalloped bezier or circular arcs along each boundary segment.
 */

import type { RevisionCloudDef } from "./model";


/**
 * Order vertices so the scallop normal (-dy, dx) points outward.
 * That normal is the left side of travel: outward for a clockwise
 * polygon in drawing coordinates, inward for counter-clockwise.
 * Normalising by signed area makes the cloud look the same whichever
 * way round the user clicked.
 */
function outwardWinding(points: [number, number][]): [number, number][] {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    area += x1 * y2 - x2 * y1;
  }
  return area > 0 ? [...points].reverse() : points;
}

export function polygonToCloudSvgPath(rawPoints: [number, number][], arcRadius: number = 8): string {
  if (!rawPoints || rawPoints.length < 3) return "";
  const points = outwardWinding(rawPoints);

  const pathParts: string[] = [];

  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];

    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const segLen = Math.sqrt(dx * dx + dy * dy);

    if (segLen <= 0.001) continue;

    const arcCount = Math.max(1, Math.round(segLen / (arcRadius * 1.5)));
    const arcStep = segLen / arcCount;

    // Normal pointing outward
    const nx = -dy / segLen;
    const ny = dx / segLen;

    for (let j = 0; j < arcCount; j++) {
      const tStart = (j * arcStep) / segLen;
      const tEnd = ((j + 1) * arcStep) / segLen;
      const tMid = ((j + 0.5) * arcStep) / segLen;

      const startPt: [number, number] = [p1[0] + dx * tStart, p1[1] + dy * tStart];
      const endPt: [number, number] = [p1[0] + dx * tEnd, p1[1] + dy * tEnd];

      // Scallop control point pushed outwards
      const bulge = arcRadius * 0.7;
      const ctrlPt: [number, number] = [
        p1[0] + dx * tMid + nx * bulge,
        p1[1] + dy * tMid + ny * bulge,
      ];

      if (pathParts.length === 0) {
        pathParts.push(`M ${startPt[0]} ${startPt[1]}`);
      }
      pathParts.push(`Q ${ctrlPt[0]} ${ctrlPt[1]} ${endPt[0]} ${endPt[1]}`);
    }
  }

  pathParts.push("Z");
  return pathParts.join(" ");
}

export function renderCloudsSvg(clouds: RevisionCloudDef[], strokeColor: string = "#ef4444"): string {
  return clouds
    .map((c) => {
      const d = polygonToCloudSvgPath(c.points);
      if (!d) return "";
      return `<path d="${d}" fill="none" stroke="${strokeColor}" stroke-width="1.8" stroke-linecap="round" />`;
    })
    .join("\n");
}

/**
 * Same scallop geometry as polygonToCloudSvgPath, sampled into a polyline
 * for renderers that have no quadratic-bezier primitive (Scene2D, PDF).
 * Returns the sampled points in order; the caller closes the loop
 * (SceneEntity polyline `closed: true`). Returns [] for < 3 points.
 */
export function cloudPolygonToPolyline(
  rawPoints: [number, number][],
  arcRadius: number = 8,
  stepsPerArc: number = 6,
): [number, number][] {
  if (!rawPoints || rawPoints.length < 3) return [];
  const points = outwardWinding(rawPoints);
  const out: [number, number][] = [];
  const steps = Math.max(1, Math.floor(stepsPerArc));
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const dx = p2[0] - p1[0];
    const dy = p2[1] - p1[1];
    const segLen = Math.sqrt(dx * dx + dy * dy);
    if (segLen <= 0.001) continue;
    const arcCount = Math.max(1, Math.round(segLen / (arcRadius * 1.5)));
    const arcStep = segLen / arcCount;
    const nx = -dy / segLen;
    const ny = dx / segLen;
    for (let j = 0; j < arcCount; j++) {
      const tStart = (j * arcStep) / segLen;
      const tEnd = ((j + 1) * arcStep) / segLen;
      const tMid = ((j + 0.5) * arcStep) / segLen;
      const startPt: [number, number] = [p1[0] + dx * tStart, p1[1] + dy * tStart];
      const endPt: [number, number] = [p1[0] + dx * tEnd, p1[1] + dy * tEnd];
      const bulge = arcRadius * 0.7;
      const ctrlPt: [number, number] = [
        p1[0] + dx * tMid + nx * bulge,
        p1[1] + dy * tMid + ny * bulge,
      ];
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const mt = 1 - t;
        out.push([
          mt * mt * startPt[0] + 2 * mt * t * ctrlPt[0] + t * t * endPt[0],
          mt * mt * startPt[1] + 2 * mt * t * ctrlPt[1] + t * t * endPt[1],
        ]);
      }
    }
  }
  return out;
}

export interface RevisionDeltaTag {
  /** Tag centre in drawing coordinates (x east, second axis north). */
  center: [number, number];
  /** Triangle vertices, apex pointing north. */
  triangle: Array<[number, number]>;
}

/**
 * Delta tag geometry for a cloud: the revision triangle sits just
 * outside the cloud's top-right (north-east) corner, the conventional
 * spot, sized `size` drawing units wide. Callers convert their paper
 * size to drawing units, so the tag is the same size on paper at any
 * view scale. Returns null for a degenerate polygon.
 */
export function revisionDeltaTag(
  points: [number, number][],
  size: number,
): RevisionDeltaTag | null {
  if (!points || points.length < 3 || !(size > 0)) return null;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(maxX) || !Number.isFinite(maxY)) return null;
  const center: [number, number] = [maxX + size * 0.75, maxY + size * 0.75];
  return {
    center,
    triangle: [
      [center[0], center[1] + size * 0.5],
      [center[0] - size * 0.5, center[1] - size * 0.5],
      [center[0] + size * 0.5, center[1] - size * 0.5],
    ],
  };
}
