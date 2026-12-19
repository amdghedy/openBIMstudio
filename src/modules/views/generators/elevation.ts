/**
 * Elevation view generator.
 *
 * Projects authored elements onto a horizontal viewing axis. Produces a
 * silhouette line drawing: each linear element becomes a rectangle outline,
 * each point element becomes a small box.
 *
 * Documentation truth (Revit parity): hosted doors and windows are drawn on
 * the projected wall face — until now an elevation showed no openings at
 * all, which made it a box diagram rather than a facade drawing.
 *
 * Direction is the direction the view looks (north +z, south -z,
 * east +x, west -x); east/west screen axes were mirrored before
 * Batch 3 Wave 2. Origin + farClip bound the depth that draws.
 */

import { getElements } from "../../../features/authoring";
import type { AuthoredElement } from "../../projects/types";
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { emptyScene } from "../scene";
import { applyDetailLevelToScene, applyGraphicOverride, buildVisibilityResolver, clipSceneToCrop, halftoneEntities, resolveViewVg } from "./vg-resolve";
import {
  hostedOpeningsForWall, elevationOpeningShapes,
} from "../../drawings/section-elevation-doc";
import {
  elevationAxis, elevationForward, resolvedElevationOrigin,
} from "../elevation-marker";

const OUTLINE: StrokeStyle = { color: "#111827", widthPt: 0.25, dash: null };
const OPENING: StrokeStyle = { color: "#374151", widthPt: 0.18, dash: null };

export async function generateElevationScene(def: ViewDef): Promise<Scene2D> {
  const scene = emptyScene();
  if (!def.elevation) return scene;

  // Direction = the direction the view looks; the axis, forward
  // vector and origin (with its legacy shim) come from
  // elevation-marker.ts so the marker, the generator and the editor
  // all read the same semantics. Origin Y is ignored — the
  // projection is orthographic, the origin only sets where depth
  // starts measuring from.
  const axis = elevationAxis(def.elevation.direction);
  const fwd = elevationForward(def.elevation.direction);
  const origin = resolvedElevationOrigin(def.elevation);
  const farClip = def.elevation.farClip;
  // Per-view Visibility/Graphics — see vg-resolve.ts. Default VG = everything visible, nothing halftone.
  const vg = resolveViewVg(def);
  const resolve = buildVisibilityResolver(def, vg);
  const elements = getElements().filter((el) => resolve(el).visible);
  const xs: number[] = [];
  const zs: number[] = [];

  // Hosted doors/windows grouped by host wall — same source of truth the
  // plan and section generators use.
  const hostedByWall = new Map<string, AuthoredElement[]>();
  for (const el of elements) {
    if (typeof el.hostId !== "string" || !el.hostId) continue;
    if (el.type !== "door" && el.type !== "window") continue;
    if (!hostedByWall.has(el.hostId)) hostedByWall.set(el.hostId, []);
    hostedByWall.get(el.hostId)!.push(el);
  }

  for (const el of elements) {
    const raw = projectElement(el, axis, fwd, origin, farClip, hostedByWall);
    if (!raw) continue;
    const elVg = resolve(el);
    const shapes = elVg.halftone ? halftoneEntities(applyGraphicOverride(raw, elVg)) : applyGraphicOverride(raw, elVg);
    for (const s of shapes) {
      scene.layers.project.push(s);
      if (s.kind === "line") { xs.push(s.x1, s.x2); zs.push(s.z1, s.z2); }
      else if (s.kind === "polyline") { for (const [x, z] of s.points) { xs.push(x); zs.push(z); } }
      else if (s.kind === "hatch") { for (const [x, z] of s.polygon) { xs.push(x); zs.push(z); } }
    }
  }

  if (xs.length) {
    scene.bounds = {
      minX: Math.min(...xs), minZ: Math.min(...zs),
      maxX: Math.max(...xs), maxZ: Math.max(...zs),
    };
  }
  scene.generatedAt = Date.now();
  // Batch 1: the stored crop clips the elevation in scene space (x along
  // the facade axis, y = elevation) — it was ignored here before — and
  // the view's VG detail level scales stroke weights (Coarse 0.8 / Fine 1.15).
  return applyDetailLevelToScene(clipSceneToCrop(scene, def.crop), vg.detailLevel);
}

function projectElement(
  el: AuthoredElement,
  axis: [number, number],
  fwd: [number, number],
  origin: [number, number, number],
  farClip: number,
  hostedByWall: Map<string, AuthoredElement[]>,
): SceneEntity[] | null {
  const p = el.params;
  const out: SceneEntity[] = [];

  // Depth cull (Batch 3 Wave 2): origin and farClip were stored and
  // never read, so every elevation drew the whole model however far
  // behind the viewer it sat. Keep an element when its footprint's
  // depth interval — measured from the origin along the look
  // direction — intersects [0, farClip]. No occlusion ordering: a
  // nearer silhouette does not hide a farther one (deferred).
  const depthOf = (x: number, z: number): number =>
    (x - origin[0]) * fwd[0] + (z - origin[2]) * fwd[1];
  const footprint: Array<[number, number]> = p.start && p.end
    ? [p.start, p.end]
    : p.point
      ? [p.point]
      : p.polygon && p.polygon.length >= 3
        ? p.polygon
        : [];
  if (!footprint.length) return null;
  const depths = footprint.map(([x, z]) => depthOf(x, z));
  const widen = p.point && !p.start ? (p.thickness ?? 0.3) / 2 : 0;
  if (Math.max(...depths) + widen < 0 || Math.min(...depths) - widen > farClip) {
    return null;
  }

  if (p.start && p.end) {
    const uA = p.start[0] * axis[0] + p.start[1] * axis[1];
    const uB = p.end[0] * axis[0] + p.end[1] * axis[1];
    const y0 = p.elevation;
    const y1 = p.elevation + p.height;
    out.push({
      kind: "polyline", closed: true,
      points: [[uA, y0], [uB, y0], [uB, y1], [uA, y1]],
      stroke: OUTLINE,
    });
    // Hosted openings read on the face: door rects, window rects + sill.
    const L = Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1]);
    const openings = hostedOpeningsForWall(hostedByWall.get(el.id) ?? [], L, p.height);
    for (const s of elevationOpeningShapes({
      openings, L, wallX0: uA, wallX1: uB, wallY0: y0,
      outline: OPENING, sillStroke: OPENING,
    })) {
      out.push(s);
    }
  } else if (p.point) {
    const uC = p.point[0] * axis[0] + p.point[1] * axis[1];
    const w = (p.thickness ?? 0.3) / 2;
    const y0 = p.elevation;
    const y1 = p.elevation + p.height;
    out.push({
      kind: "polyline", closed: true,
      points: [[uC - w, y0], [uC + w, y0], [uC + w, y1], [uC - w, y1]],
      stroke: OUTLINE,
    });
  } else if (p.polygon && p.polygon.length >= 3) {
    const us = p.polygon.map(([x, z]) => x * axis[0] + z * axis[1]);
    const u0 = Math.min(...us);
    const u1 = Math.max(...us);
    const y0 = p.elevation;
    const y1 = p.elevation + p.height;
    out.push({
      kind: "polyline", closed: true,
      points: [[u0, y0], [u1, y0], [u1, y1], [u0, y1]],
      stroke: OUTLINE,
    });
  }

  return out.length ? out : null;
}
