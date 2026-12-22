/**
 * Datum geometry in 2D views — scope boxes and reference planes
 * (Batch 8 Wave 3, audit 75).
 *
 * Pure, DOM-free projection maths shared by every 2D surface: the
 * canonical plan generator (Views panel, sheets, PDF, CAD), the Plan
 * Workspace canvas, and the section/elevation generators all read the
 * same datum shapes, so a scope box or reference plane cannot draw in
 * one surface and vanish in another.
 *
 * Conventions (the authored model): x east, z north, y elevation.
 * A scope box is an axis-aligned volume {min,max}; a reference plane
 * is origin + unit normal + extent (display half-size, metres).
 *
 * What draws where:
 *  - Plan/RCP: every scope box whose elevation band intersects the
 *    view range draws its footprint rectangle + name label (applied
 *    boxes also crop, via plan-crop); every non-pinned reference
 *    plane that is not face-on (horizontal) draws the line where it
 *    crosses the cut elevation, labelled with its name. The three
 *    pinned seed work planes never draw as datum — they are the
 *    modelling work planes, not project datum.
 *  - Section: an applied scope box draws the rectangle where the cut
 *    plane intersects it and clips the scene to that rectangle; a
 *    reference plane draws its intersection line with the section
 *    plane, clipped to the Top/Bottom band.
 *  - Elevation: an applied scope box draws its projected rectangle
 *    (when its depth intersects the far clip) and clips to it; a
 *    reference plane draws its intersection line with the elevation
 *    plane. A plane parallel to the view plane is face-on and draws
 *    nothing, exactly as in plan.
 *
 * Named limits: a scope box applied to a section whose cut plane
 * misses the box does not blank the view (no clip, no outline) —
 * Revit would show an empty section; annotation extents do not
 * follow scope boxes (the annotation crop stays its own boundary);
 * reference-plane extent clips as a radius around the plane origin,
 * not the square the 3D overlay draws.
 */
import type { SceneEntity } from "../views/scene";

export interface DatumBoxInput {
  id: string;
  name: string;
  min: { x: number; y: number; z: number };
  max: { x: number; y: number; z: number };
}

export interface DatumPlaneInput {
  id: string;
  name: string;
  origin: { x: number; y: number; z: number };
  normal: { x: number; y: number; z: number };
  extent: number;
  pinned?: boolean;
}

export type DatumKind = "scope-box" | "reference-plane";

/** One datum shape in plan coordinates (x east, z north). */
export interface PlanDatum {
  id: string;
  kind: DatumKind;
  name: string;
  points: Array<{ x: number; z: number }>;
  closed: boolean;
  label: { x: number; z: number };
  /** Scope box applied to this view (it also crops the view). */
  applied?: boolean;
}

/** One datum shape in section/elevation scene coordinates. */
export interface SceneDatum {
  id: string;
  kind: DatumKind;
  name: string;
  points: Array<[number, number]>;
  closed: boolean;
  label: [number, number];
  applied?: boolean;
}

export const SCOPE_BOX_COLOR = "#2563eb";
export const REFERENCE_PLANE_COLOR = "#0d9488";

const EPS = 1e-9;

function finiteBox(b: DatumBoxInput): boolean {
  return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z]
    .every(Number.isFinite) && b.max.x > b.min.x && b.max.z > b.min.z;
}

/** Plan/RCP datum shapes for the view range [bandBottom, bandTop]. */
export function planDatums(
  boxes: readonly DatumBoxInput[],
  planes: readonly DatumPlaneInput[],
  opts: {
    bandBottom: number;
    bandTop: number;
    cutElevation: number;
    appliedBoxIds?: ReadonlySet<string> | readonly string[];
  },
): PlanDatum[] {
  const applied = new Set(opts.appliedBoxIds ?? []);
  const out: PlanDatum[] = [];
  for (const b of boxes) {
    if (!finiteBox(b)) continue;
    if (b.max.y < opts.bandBottom || b.min.y > opts.bandTop) continue;
    out.push({
      id: b.id,
      kind: "scope-box",
      name: b.name,
      points: [
        { x: b.min.x, z: b.min.z },
        { x: b.max.x, z: b.min.z },
        { x: b.max.x, z: b.max.z },
        { x: b.min.x, z: b.max.z },
      ],
      closed: true,
      label: { x: b.min.x, z: b.max.z },
      applied: applied.has(b.id),
    });
  }
  for (const p of planes) {
    if (p.pinned) continue;
    const seg = refPlanePlanSegment(p, opts.cutElevation);
    if (!seg) continue;
    out.push({
      id: p.id,
      kind: "reference-plane",
      name: p.name,
      points: seg,
      closed: false,
      label: seg[1],
    });
  }
  return out;
}

/**
 * The line where a reference plane crosses the horizontal cut plane
 * y = cutElevation, as a segment of half-length `extent` centred on
 * the plane origin's projection. Null when the plane is (near-)
 * horizontal — face-on in plan, so there is no line to draw.
 */
export function refPlanePlanSegment(
  p: DatumPlaneInput, cutElevation: number,
): [{ x: number; z: number }, { x: number; z: number }] | null {
  const n = p.normal;
  const horiz = Math.hypot(n.x, n.z);
  if (!Number.isFinite(horiz) || horiz < 0.05) return null;
  const o = p.origin;
  if (![o.x, o.y, o.z, p.extent].every(Number.isFinite) || p.extent <= 0) return null;
  // Line: n.x·x + n.z·z = n·o − n.y·cut. Direction ⟂ (n.x, n.z).
  const rhs = n.x * o.x + n.y * o.y + n.z * o.z - n.y * cutElevation;
  // Closest point on the line to the origin's XZ.
  const denom = n.x * n.x + n.z * n.z;
  const t = (rhs - (n.x * o.x + n.z * o.z)) / denom;
  const cx = o.x + n.x * t;
  const cz = o.z + n.z * t;
  const dx = -n.z / horiz;
  const dz = n.x / horiz;
  return [
    { x: cx - dx * p.extent, z: cz - dz * p.extent },
    { x: cx + dx * p.extent, z: cz + dz * p.extent },
  ];
}

type Vec3 = [number, number, number];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[1] * b[0] - a[0] * b[1],
];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Intersection segment of a reference plane with a vertical view
 * plane (normal + a point on it), projected to scene coordinates.
 * Null when the planes are parallel (face-on) or the segment
 * degenerates. `clipZ` clips the projected segment to a scene-Z band.
 */
function refPlaneViewSegment(
  p: DatumPlaneInput,
  viewNormal: Vec3,
  viewPoint: Vec3,
  project: (pt: Vec3) => [number, number],
  clipZ?: [number, number],
): Array<[number, number]> | null {
  if (p.pinned) return null;
  const n1: Vec3 = [p.normal.x, p.normal.y, p.normal.z];
  const o1: Vec3 = [p.origin.x, p.origin.y, p.origin.z];
  if (![...n1, ...o1, p.extent].every(Number.isFinite) || p.extent <= 0) return null;
  const dir = cross(n1, viewNormal);
  const dirLen = Math.hypot(dir[0], dir[1], dir[2]);
  if (dirLen < 0.05) return null; // parallel: face-on, no line
  const d: Vec3 = [dir[0] / dirLen, dir[1] / dirLen, dir[2] / dirLen];
  // A point on both planes: solve in the basis {n1, viewNormal, d}.
  // p0 = o1 + α·viewNormal + β·(d × viewNormal)… simpler: project o1
  // onto the view plane along n1 when possible, else along viewNormal.
  const d1 = dot(n1, o1);
  const d2 = dot(viewNormal, viewPoint);
  // Solve [n1; viewNormal] · x = [d1; d2] with x in span{n1, viewNormal}.
  const a = dot(n1, n1), b = dot(n1, viewNormal), c = dot(viewNormal, viewNormal);
  const det = a * c - b * b;
  if (Math.abs(det) < EPS) return null;
  const u = (d1 * c - d2 * b) / det;
  const v = (d2 * a - d1 * b) / det;
  const p0: Vec3 = [
    u * n1[0] + v * viewNormal[0],
    u * n1[1] + v * viewNormal[1],
    u * n1[2] + v * viewNormal[2],
  ];
  // Centre the segment on the origin's projection onto the line.
  const rel: Vec3 = [o1[0] - p0[0], o1[1] - p0[1], o1[2] - p0[2]];
  const along = dot(rel, d);
  const centre: Vec3 = [
    p0[0] + d[0] * along, p0[1] + d[1] * along, p0[2] + d[2] * along,
  ];
  let seg: Array<[number, number]> = [
    project([centre[0] - d[0] * p.extent, centre[1] - d[1] * p.extent, centre[2] - d[2] * p.extent]),
    project([centre[0] + d[0] * p.extent, centre[1] + d[1] * p.extent, centre[2] + d[2] * p.extent]),
  ];
  if (clipZ) {
    const clipped = clipSegmentZ(seg[0], seg[1], clipZ[0], clipZ[1]);
    if (!clipped) return null;
    seg = clipped;
  }
  if (Math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]) < 1e-6) return null;
  return seg;
}

function clipSegmentZ(
  a: [number, number], b: [number, number], zMin: number, zMax: number,
): Array<[number, number]> | null {
  let t0 = 0, t1 = 1;
  const dz = b[1] - a[1];
  if (Math.abs(dz) < EPS) {
    return a[1] >= zMin && a[1] <= zMax ? [a, b] : null;
  }
  const ta = (zMin - a[1]) / dz;
  const tb = (zMax - a[1]) / dz;
  t0 = Math.max(0, Math.min(ta, tb));
  t1 = Math.min(1, Math.max(ta, tb));
  if (t1 < t0) return null;
  const at = (t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + dz * t];
  return [at(t0), at(t1)];
}

export interface SectionDatumResult {
  datums: SceneDatum[];
  /** Scene-space crop rect from applied scope boxes, or null. */
  crop: { x: number; y: number; w: number; h: number } | null;
}

/**
 * Section datum: applied scope boxes (rectangle where the cut plane
 * intersects the box + scene crop) and reference-plane intersection
 * lines. Scene X follows the section generator: distance along the
 * cut, sign-flipped when looking left; scene Z is elevation.
 */
export function sectionDatums(
  appliedBoxes: readonly DatumBoxInput[],
  planes: readonly DatumPlaneInput[],
  section: {
    cutLine: { x1: number; z1: number; x2: number; z2: number };
    lookDir: "left" | "right";
    top: number;
    bottom: number;
  },
): SectionDatumResult {
  const { x1, z1, x2, z2 } = section.cutLine;
  const dx = x2 - x1, dz = z2 - z1;
  const L = Math.hypot(dx, dz) || 1;
  const dir: [number, number] = [dx / L, dz / L];
  const xSign = section.lookDir === "left" ? -1 : 1;
  const along = (px: number, pz: number): number =>
    xSign * ((px - x1) * dir[0] + (pz - z1) * dir[1]);
  const datums: SceneDatum[] = [];
  let crop: SectionDatumResult["crop"] = null;

  for (const b of appliedBoxes) {
    if (!finiteBox(b)) continue;
    // Clip the cut line (infinite, in XZ) to the box footprint.
    let t0 = -Infinity, t1 = Infinity;
    const clipAxis = (origin: number, d: number, lo: number, hi: number): boolean => {
      if (Math.abs(d) < EPS) return origin >= lo && origin <= hi;
      const ta = (lo - origin) / d, tb = (hi - origin) / d;
      t0 = Math.max(t0, Math.min(ta, tb));
      t1 = Math.min(t1, Math.max(ta, tb));
      return t1 >= t0;
    };
    if (!clipAxis(x1, dir[0], b.min.x, b.max.x)) continue;
    if (!clipAxis(z1, dir[1], b.min.z, b.max.z)) continue;
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 - t0 < EPS) continue;
    const xa = along(x1 + dir[0] * t0, z1 + dir[1] * t0);
    const xb = along(x1 + dir[0] * t1, z1 + dir[1] * t1);
    const minX = Math.min(xa, xb), maxX = Math.max(xa, xb);
    const minZ = Math.max(b.min.y, section.bottom);
    const maxZ = Math.min(b.max.y, section.top);
    if (!(maxZ > minZ)) continue;
    datums.push({
      id: b.id, kind: "scope-box", name: b.name, applied: true,
      points: [[minX, minZ], [maxX, minZ], [maxX, maxZ], [minX, maxZ]],
      closed: true,
      label: [minX, maxZ],
    });
    const rect = { x: minX, y: minZ, w: maxX - minX, h: maxZ - minZ };
    crop = crop ? intersectCrop(crop, rect) : rect;
  }

  // Section plane normal (horizontal, ⟂ cut direction).
  const viewNormal: Vec3 = [dir[1], 0, -dir[0]];
  const viewPoint: Vec3 = [x1, 0, z1];
  for (const p of planes) {
    const seg = refPlaneViewSegment(
      p, viewNormal, viewPoint,
      (pt) => [along(pt[0], pt[2]), pt[1]],
      [section.bottom, section.top],
    );
    if (!seg) continue;
    datums.push({
      id: p.id, kind: "reference-plane", name: p.name,
      points: seg, closed: false, label: seg[1],
    });
  }
  return { datums, crop };
}

export interface ElevationDatumResult {
  datums: SceneDatum[];
  crop: { x: number; y: number; w: number; h: number } | null;
}

/**
 * Elevation datum: applied scope boxes (projected rectangle + scene
 * crop, when the box depth intersects [0, farClip]) and reference
 * plane intersection lines. `axis`/`fwd` are the elevation-marker
 * vectors; scene X = dot(axis), scene Z = elevation.
 */
export function elevationDatums(
  appliedBoxes: readonly DatumBoxInput[],
  planes: readonly DatumPlaneInput[],
  elevation: {
    axis: [number, number];
    fwd: [number, number];
    origin: [number, number, number];
    farClip: number;
  },
): ElevationDatumResult {
  const { axis, fwd, origin, farClip } = elevation;
  const datums: SceneDatum[] = [];
  let crop: ElevationDatumResult["crop"] = null;
  for (const b of appliedBoxes) {
    if (!finiteBox(b)) continue;
    const corners: Array<[number, number]> = [
      [b.min.x, b.min.z], [b.max.x, b.min.z],
      [b.max.x, b.max.z], [b.min.x, b.max.z],
    ];
    const us = corners.map(([x, z]) => x * axis[0] + z * axis[1]);
    const depths = corners.map(([x, z]) =>
      (x - origin[0]) * fwd[0] + (z - origin[2]) * fwd[1]);
    if (Math.max(...depths) < 0 || Math.min(...depths) > farClip) continue;
    const minX = Math.min(...us), maxX = Math.max(...us);
    if (!(maxX > minX) || !(b.max.y > b.min.y)) continue;
    datums.push({
      id: b.id, kind: "scope-box", name: b.name, applied: true,
      points: [[minX, b.min.y], [maxX, b.min.y], [maxX, b.max.y], [minX, b.max.y]],
      closed: true,
      label: [minX, b.max.y],
    });
    const rect = { x: minX, y: b.min.y, w: maxX - minX, h: b.max.y - b.min.y };
    crop = crop ? intersectCrop(crop, rect) : rect;
  }
  const viewNormal: Vec3 = [fwd[0], 0, fwd[1]];
  const viewPoint: Vec3 = [origin[0], 0, origin[2]];
  for (const p of planes) {
    const seg = refPlaneViewSegment(
      p, viewNormal, viewPoint,
      (pt) => [pt[0] * axis[0] + pt[2] * axis[1], pt[1]],
    );
    if (!seg) continue;
    datums.push({
      id: p.id, kind: "reference-plane", name: p.name,
      points: seg, closed: false, label: seg[1],
    });
  }
  return { datums, crop };
}

/** Intersect two scene crop rects; null when they do not overlap. */
export function intersectCrop(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): { x: number; y: number; w: number; h: number } | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/**
 * Scene entities for datum shapes (annotation layer): dashed outline
 * or centreline + name label, tagged with the VG category and
 * Line/Label subcategories so VG and object styles address them.
 */
export function datumSceneEntities(datums: readonly SceneDatum[]): SceneEntity[] {
  const out: SceneEntity[] = [];
  for (const d of datums) {
    const isBox = d.kind === "scope-box";
    const category = isBox ? "ScopeBoxes" : "ReferencePlanes";
    const color = isBox ? SCOPE_BOX_COLOR : REFERENCE_PLANE_COLOR;
    out.push({
      kind: "polyline",
      points: d.points,
      closed: d.closed,
      stroke: {
        color,
        widthPt: isBox ? 0.35 : 0.25,
        dash: isBox ? [4, 2] : [6, 1.5, 1, 1.5],
      },
      source: `${d.kind}:${d.id}`,
      subcategory: "Line",
      category,
    });
    out.push({
      kind: "text",
      x: d.label[0], z: d.label[1],
      text: d.name,
      anchor: "start",
      sizePt: 3,
      rotation: 0,
      color,
      source: `${d.kind}:${d.id}`,
      subcategory: "Label",
      category,
    });
  }
  return out;
}

/** Plan datum shapes as scene datums (plan scene X/Z = world X/Z). */
export function planDatumsAsScene(datums: readonly PlanDatum[]): SceneDatum[] {
  return datums.map((d) => ({
    id: d.id,
    kind: d.kind,
    name: d.name,
    points: d.points.map((p) => [p.x, p.z] as [number, number]),
    closed: d.closed,
    label: [d.label.x, d.label.z],
    applied: d.applied,
  }));
}
