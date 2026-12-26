/**
 * CAD Revision Cloud Arc Renderer.
 *
 * Converts a polygon vertex list into authentic drafting revision clouds
 * composed of scalloped bezier or circular arcs along each boundary segment.
 */

import type { DeltaCorner, RevisionCloudDef } from "./model";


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
 * outside one corner of the cloud's bounding box (Batch 5 Wave 4 —
 * the corner is editable per cloud; "ne", top-right, is the
 * conventional default every older cloud drew at), sized `size`
 * drawing units wide. Callers convert their paper size to drawing
 * units, so the tag is the same size on paper at any view scale.
 *
 * `yDown` states the frame's axis convention: view-frame clouds
 * are z-up (north = max y); sheet-bound clouds are sheet
 * millimetres, y down from the top edge (north = min y), and the
 * triangle apex points up the sheet. `offset` nudges the tag in
 * drawing units. Returns null for a degenerate polygon.
 */
export function revisionDeltaTag(
  points: [number, number][],
  size: number,
  corner: DeltaCorner = "ne",
  offset?: [number, number] | null,
  yDown = false,
): RevisionDeltaTag | null {
  if (!points || points.length < 3 || !(size > 0)) return null;
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  const east = corner === "ne" || corner === "se";
  const north = corner === "ne" || corner === "nw";
  // North edge in frame coordinates, and the outward sign from it.
  const northY = yDown ? minY : maxY;
  const southY = yDown ? maxY : minY;
  const outY = yDown ? -1 : 1; // toward north, in frame units
  const cx = (east ? maxX : minX) + (east ? 1 : -1) * size * 0.75
    + (offset?.[0] ?? 0);
  const cy = (north ? northY : southY)
    + (north ? outY : -outY) * size * 0.75
    + (offset?.[1] ?? 0);
  const center: [number, number] = [cx, cy];
  return {
    center,
    triangle: [
      // Apex toward north in the frame's own axis convention.
      [center[0], center[1] + outY * size * 0.5],
      [center[0] - size * 0.5, center[1] - outY * size * 0.5],
      [center[0] + size * 0.5, center[1] - outY * size * 0.5],
    ],
  };
}

/** One sheet-bound cloud resolved to sheet-millimetre ink. */
export interface SheetCloudInk {
  id: string;
  /** Scalloped outline, sheet mm (x right, y down). */
  polyline: Array<[number, number]>;
  /** Delta triangle vertices, sheet mm. */
  triangle: Array<[number, number]>;
  center: [number, number];
  sequence: number;
  /**
   * Short delta label (Batch 6 Wave 3): "A" for Rev A, "P01" for a
   * custom-prefix label — what the triangle actually prints. The
   * sequence number alone named the wrong revision under any scheme
   * but numeric-from-1.
   */
  label: string;
}

/** What a caller knows about a cloud's revision: order + delta label. */
export type RevisionDeltaInfo =
  | number
  | string
  | { sequence?: number; label?: string };

/**
 * Sheet-bound clouds (Batch 5 Wave 4) as one draw list, so the
 * live sheet panel, the SVG composer and the sheet PDF paint the
 * same cloud in the same place: scallops at 2.5 mm paper radius,
 * delta tag 7 mm at the cloud's corner (sheet axis: y down).
 * Clouds whose revision is unknown are skipped — a delta with no
 * revision to name would be wrong data on an issued sheet.
 */
export function sheetCloudDrawList(
  clouds: readonly RevisionCloudDef[],
  revisionById: ReadonlyMap<string, RevisionDeltaInfo>,
): SheetCloudInk[] {
  const out: SheetCloudInk[] = [];
  for (const cloud of clouds) {
    const info = revisionById.get(cloud.revisionId);
    if (info === undefined || info === null) continue;
    const sequence = typeof info === "number"
      ? info
      : typeof info === "object" && typeof info.sequence === "number"
        ? info.sequence : 0;
    const label = typeof info === "string"
      ? info
      : typeof info === "object" && info.label
        ? info.label : String(sequence);
    if (!label) continue;
    const polyline = cloudPolygonToPolyline(cloud.points, 2.5);
    if (polyline.length < 3) continue;
    const tag = revisionDeltaTag(
      cloud.points, 7, cloud.deltaCorner ?? "ne", cloud.deltaOffset ?? null, true,
    );
    if (!tag) continue;
    out.push({
      id: cloud.id,
      polyline,
      triangle: tag.triangle,
      center: tag.center,
      sequence,
      label,
    });
  }
  return out;
}
