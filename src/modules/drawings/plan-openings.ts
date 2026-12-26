/**
 * Plan opening symbols (R7 — Revit floor plan parity).
 *
 * Pure geometry for door/window plan symbols, used by the shared plan
 * generator (src/modules/drawings/plan-generator.ts) so both plan
 * surfaces — the Views-panel plan (canonical, R1) and the main canvas —
 * draw the same symbols. No imports from authoring/context: the generator
 * passes plain numbers and the element's panel params.
 *
 * Conventions (same as the generator): plan XZ metres, screenX = worldX,
 * screenY = -worldZ. The frame's (ux, uz) is the wall direction from the
 * hinge jamb toward the far jamb; (nx, nz) is the wall normal the leaves
 * swing toward. All leaves swing toward +n: the generator has no
 * swing-side param, so swing side is a later item, not this one.
 *
 * Panel types mirror the 3D builders (features/authoring.ts buildDoor /
 * buildWindow) so the plan symbol and the 3D model agree: double = two
 * half panels, sliding = two half panels offset in depth, folding = four
 * quarter panels zigzag, pocket = one panel slid a quarter-width into the
 * pocket at the hinge jamb.
 */
import type { PlanArc, PlanSegment } from "./plan-types";

export type OpeningLineKind = "cut" | "overhead" | "below";

export interface OpeningSink {
  push(seg: PlanSegment): void;
  arcs: PlanArc[];
}

export interface OpeningFrame {
  /** Hinge jamb point (opening start, on the wall centreline). */
  hingeX: number; hingeZ: number;
  /** Wall direction unit vector (hinge jamb → far jamb). */
  ux: number; uz: number;
  /** Wall normal unit vector (leaves swing toward +n). */
  nx: number; nz: number;
  /** Wall half-thickness (m). */
  t2: number;
}

export type DoorPanel = "swing" | "double" | "sliding" | "folding" | "pocket";
export type WindowPanel = "fixed" | "casement" | "sliding" | "awning" | "double";

function asDoorPanel(panel: unknown): DoorPanel {
  return panel === "double" || panel === "sliding" || panel === "folding" || panel === "pocket"
    ? panel
    : "swing";
}

function asWindowPanel(panel: unknown): WindowPanel {
  return panel === "double" || panel === "sliding" || panel === "awning" || panel === "casement"
    ? panel
    : "fixed";
}

/** One swing leaf: quarter-circle arc + leaf line from the hinge.
 *  The arc is the Swing subcategory, the leaf line the Panel (door)
 *  or Sash (casement window) subcategory — Batch 4 Wave 2 tags. */
function emitSwingLeaf(
  sink: OpeningSink,
  hingeX: number, hingeZ: number,
  ux: number, uz: number, nx: number, nz: number,
  radius: number,
  /** Arc end angle: atan2(uz, ux) swings toward the far jamb, atan2(-uz, -ux) toward the hinge jamb. */
  endAngle: number,
  kind: OpeningLineKind,
  source: string | undefined,
  leafSubcategory: "Panel" | "Sash" = "Panel",
): void {
  // Normalise the sweep to the short ±90° one: atan2 wraps at ±π, so for
  // some wall directions the raw end angle is 270° away from the start
  // and every renderer (SVG large-arc flag, canvas sampling, DXF) would
  // draw a three-quarter circle instead of the quarter swing. This also
  // fixes the same latent branch-cut bug in the old single-leaf code,
  // which computed start/end inline with no normalisation.
  const start = Math.atan2(nz, nx);
  let end = endAngle;
  while (end - start > Math.PI) end -= 2 * Math.PI;
  while (end - start < -Math.PI) end += 2 * Math.PI;
  sink.arcs.push({
    cx: hingeX, cz: hingeZ, r: radius,
    start, end,
    kind: "door-swing", lineKind: kind, source, subcategory: "Swing",
  });
  sink.push({
    x1: hingeX, z1: hingeZ,
    x2: hingeX + nx * radius, z2: hingeZ + nz * radius,
    kind, source, subcategory: leafSubcategory,
  });
}

/**
 * Door plan symbol for one opening of `width` metres, hinged at the
 * frame's hinge point. Single-leaf swing is the default (and the old
 * behaviour); the other panel types branch below.
 */
export function emitDoorSymbol(
  frame: OpeningFrame,
  width: number,
  panel: unknown,
  kind: OpeningLineKind,
  source: string | undefined,
  sink: OpeningSink,
): void {
  const { hingeX, hingeZ, ux, uz, nx, nz, t2 } = frame;
  const w = width;
  if (!(w >= 0.02) || !Number.isFinite(w)) return;
  const panelType = asDoorPanel(panel);

  if (panelType === "double") {
    const half = w / 2;
    emitSwingLeaf(sink, hingeX, hingeZ, ux, uz, nx, nz, half, Math.atan2(uz, ux), kind, source);
    const ex = hingeX + ux * w, ez = hingeZ + uz * w;
    emitSwingLeaf(sink, ex, ez, ux, uz, nx, nz, half, Math.atan2(-uz, -ux), kind, source);
    return;
  }

  if (panelType === "sliding") {
    // Two half-panels in offset tracks (matches the 3D sliding build:
    // panels offset ± in depth, each half the opening wide).
    const off = Math.max(0.02, t2 / 2);
    const midX = hingeX + ux * (w / 2), midZ = hingeZ + uz * (w / 2);
    const endX = hingeX + ux * w, endZ = hingeZ + uz * w;
    sink.push({ x1: hingeX + nx * off, z1: hingeZ + nz * off, x2: midX + nx * off, z2: midZ + nz * off, kind, source, subcategory: "Panel" });
    sink.push({ x1: midX - nx * off, z1: midZ - nz * off, x2: endX - nx * off, z2: endZ - nz * off, kind, source, subcategory: "Panel" });
    // Frame ticks at the jambs — the opening reads as a frame, not a gap.
    sink.push({ x1: hingeX - nx * t2, z1: hingeZ - nz * t2, x2: hingeX + nx * t2, z2: hingeZ + nz * t2, kind, source, subcategory: "Frame" });
    sink.push({ x1: endX - nx * t2, z1: endZ - nz * t2, x2: endX + nx * t2, z2: endZ + nz * t2, kind, source, subcategory: "Frame" });
    return;
  }

  if (panelType === "folding") {
    // Four quarter panels zigzag across the wall thickness (matches the
    // 3D folding build: panels alternate ± in depth).
    const zig = Math.max(0.02, t2 * 0.6);
    let px = hingeX + nx * zig, pz = hingeZ + nz * zig;
    for (let i = 1; i <= 4; i++) {
      const off = i % 2 === 0 ? zig : -zig;
      const qx = hingeX + ux * ((i * w) / 4) + nx * off;
      const qz = hingeZ + uz * ((i * w) / 4) + nz * off;
      sink.push({ x1: px, z1: pz, x2: qx, z2: qz, kind, source, subcategory: "Panel" });
      px = qx; pz = qz;
    }
    return;
  }

  if (panelType === "pocket") {
    // Panel slid a quarter-width into the pocket at the hinge jamb
    // (matches the 3D pocket build: panel centred at −w/4).
    sink.push({
      x1: hingeX - ux * (w / 4), z1: hingeZ - uz * (w / 4),
      x2: hingeX + ux * ((3 * w) / 4), z2: hingeZ + uz * ((3 * w) / 4),
      kind, source, subcategory: "Panel",
    });
    // Pocket slot: two short lines inside the wall at the hinge jamb.
    const slotOff = Math.max(0.02, t2 * 0.4);
    for (const s of [slotOff, -slotOff]) {
      sink.push({
        x1: hingeX + nx * s, z1: hingeZ + nz * s,
        x2: hingeX - ux * (w / 2) + nx * s, z2: hingeZ - uz * (w / 2) + nz * s,
        kind, source, subcategory: "Frame",
      });
    }
    return;
  }

  emitSwingLeaf(sink, hingeX, hingeZ, ux, uz, nx, nz, w, Math.atan2(uz, ux), kind, source);
}

/**
 * Window plan symbol for one opening of `width` metres: jamb lines across
 * the wall thickness, a glass centre line down the middle, and the
 * panel-driven extras — centre division tick for a vertical mullion
 * ("double") or a horizontal transom (mullion=true), offset glass lines
 * for sliding, leaf + swing arc for a casement sash.
 */
export function emitWindowSymbol(
  frame: OpeningFrame,
  width: number,
  panel: unknown,
  mullion: boolean,
  kind: OpeningLineKind,
  source: string | undefined,
  sink: OpeningSink,
): void {
  const { hingeX, hingeZ, ux, uz, nx, nz, t2 } = frame;
  const w = width;
  if (!(w >= 0.02) || !Number.isFinite(w)) return;
  const panelType = asWindowPanel(panel);
  const endX = hingeX + ux * w, endZ = hingeZ + uz * w;
  const midX = hingeX + ux * (w / 2), midZ = hingeZ + uz * (w / 2);

  // Jamb lines across the wall thickness (as before).
  sink.push({ x1: hingeX + nx * t2, z1: hingeZ + nz * t2, x2: hingeX - nx * t2, z2: hingeZ - nz * t2, kind, source, subcategory: "Frame" });
  sink.push({ x1: endX + nx * t2, z1: endZ + nz * t2, x2: endX - nx * t2, z2: endZ - nz * t2, kind, source, subcategory: "Frame" });

  if (panelType === "sliding") {
    // Two half glass lines in offset tracks (3D sliding build).
    const off = Math.max(0.02, t2 / 2);
    sink.push({ x1: hingeX + nx * off, z1: hingeZ + nz * off, x2: midX + nx * off, z2: midZ + nz * off, kind, source, subcategory: "Glass" });
    sink.push({ x1: midX - nx * off, z1: midZ - nz * off, x2: endX - nx * off, z2: endZ - nz * off, kind, source, subcategory: "Glass" });
  } else {
    // Glass centre line down the middle of the wall thickness.
    sink.push({ x1: hingeX, z1: hingeZ, x2: endX, z2: endZ, kind, source, subcategory: "Glass" });
  }

  // Centre division tick: vertical mullion ("double") or horizontal
  // transom (mullion=true). A transom projects onto the glass line in
  // plan, so the tick is the conventional drafting mark for the division,
  // not a vertical member — drawn once when either is set.
  if (panelType === "double" || mullion) {
    sink.push({ x1: midX + nx * t2, z1: midZ + nz * t2, x2: midX - nx * t2, z2: midZ - nz * t2, kind, source, subcategory: "Frame" });
  }

  if (panelType === "casement") {
    // Operable sash: leaf + quarter swing arc from the hinge jamb, as
    // Revit draws a casement in plan.
    emitSwingLeaf(sink, hingeX, hingeZ, ux, uz, nx, nz, w, Math.atan2(uz, ux), kind, source, "Sash");
  }
}

/**
 * Line kind for a window in a host wall at `hostElevation`: a window whose
 * sill sits above the cut plane is not cut by it — it draws overhead
 * (dashed), not as a full cut opening. A window entirely below the band
 * draws below. Otherwise the host wall's kind applies.
 */
export function windowLineKind(
  hostElevation: number,
  sillHeight: number | undefined,
  height: number | undefined,
  cutElevation: number,
  bandLow: number,
  hostKind: OpeningLineKind,
): OpeningLineKind {
  const sillAbs = hostElevation + (sillHeight ?? 0);
  if (sillAbs > cutElevation + 0.05) return "overhead";
  if (sillAbs + (height ?? 1.4) < bandLow) return "below";
  return hostKind;
}

export interface StandaloneAnchor {
  /** Opening centre in plan XZ. */
  cx: number; cz: number;
  /** Wall direction, radians (0 = along +X). */
  angle: number;
}

/**
 * Anchor for an unhosted door/window: where to draw its standalone symbol.
 * Prefers `point` (IFC reconstruction stores the footprint centre), then a
 * linear start/end, then legacy synced x/z keys. `rotation` is documented
 * in degrees on the params type; hosted elements never reach this branch
 * (their host drives placement), so the radians syncHostedPositions writes
 * into hosted rotations cannot leak in here. Returns null when the element
 * carries no position at all — there is nothing to draw, and the 3D
 * builder returns null for these too (the model checker flags them
 * UNHOSTED).
 */
export function standaloneOpeningAnchor(params: {
  point?: [number, number];
  start?: [number, number];
  end?: [number, number];
  x?: number;
  z?: number;
  hostAngle?: number;
  rotation?: number;
}): StandaloneAnchor | null {
  if (params.point) {
    const rotDeg = typeof params.rotation === "number" ? params.rotation : 0;
    return { cx: params.point[0], cz: params.point[1], angle: (rotDeg * Math.PI) / 180 };
  }
  if (params.start && params.end) {
    return {
      cx: (params.start[0] + params.end[0]) / 2,
      cz: (params.start[1] + params.end[1]) / 2,
      angle: Math.atan2(params.end[1] - params.start[1], params.end[0] - params.start[0]),
    };
  }
  if (typeof params.x === "number" && typeof params.z === "number") {
    // Legacy synced keys: hostAngle is the wall direction in radians.
    const angle = typeof params.hostAngle === "number"
      ? params.hostAngle
      : typeof params.rotation === "number" ? (params.rotation * Math.PI) / 180 : 0;
    return { cx: params.x, cz: params.z, angle };
  }
  return null;
}
