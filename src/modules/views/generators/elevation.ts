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
 */

import { getElements } from "../../../features/authoring";
import type { AuthoredElement } from "../../projects/types";
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { emptyScene } from "../scene";
import { applyGraphicOverride, buildVisibilityResolver, halftoneEntities } from "./vg-resolve";
import {
  hostedOpeningsForWall, elevationOpeningShapes,
} from "../../drawings/section-elevation-doc";

const OUTLINE: StrokeStyle = { color: "#111827", widthPt: 0.25, dash: null };
const OPENING: StrokeStyle = { color: "#374151", widthPt: 0.18, dash: null };

function axisForDir(dir: string): [number, number] {
  switch (dir) {
    case "north": return [1, 0];
    case "south": return [-1, 0];
    case "east":  return [0, 1];
    case "west":  return [0, -1];
    default:      return [1, 0];
  }
}

/** The direction the viewer looks, per elevation direction (the axis is the width). */
function lookDirFor(dir: string): [number, number] {
  switch (dir) {
    case "south": return [0, -1];  // stands to the south, looks north (-z)
    case "north": return [0, 1];
    case "east":  return [-1, 0];
    case "west":  return [1, 0];
    default:      return [0, -1];
  }
}

/**
 * Distance from the elevation's own origin along the direction it looks, in
 * metres. Negative means the element is behind the viewer.
 */
function depthFromOrigin(el: AuthoredElement, origin: [number, number, number], look: [number, number]): number {
  const p = el.params;
  let cx = 0;
  let cz = 0;
  if (p.start && p.end) {
    cx = (p.start[0] + p.end[0]) / 2;
    cz = (p.start[1] + p.end[1]) / 2;
  } else if (p.point) {
    cx = p.point[0];
    cz = p.point[1];
  } else if (p.polygon && p.polygon.length) {
    cx = p.polygon.reduce((a, q) => a + q[0], 0) / p.polygon.length;
    cz = p.polygon.reduce((a, q) => a + q[1], 0) / p.polygon.length;
  } else {
    return 0;
  }
  return (cx - origin[0]) * look[0] + (cz - origin[2]) * look[1];
}

export async function generateElevationScene(def: ViewDef): Promise<Scene2D> {
  const scene = emptyScene();
  if (!def.elevation) return scene;

  const axis = axisForDir(def.elevation.direction);
  // Per-view Visibility/Graphics — see vg-resolve.ts. Default VG = everything visible, nothing halftone.
  const resolve = buildVisibilityResolver(def);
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

  // The view's own origin and far clip decide what is in the elevation: an
  // element behind the viewer is not in the drawing, and one past the far clip
  // is out of the view. Both were stored on the view and never read here, so an
  // elevation drew every element in the model however it was set.
  const look = lookDirFor(def.elevation.direction);
  const origin = def.elevation.origin;
  const farClip = def.elevation.farClip;

  for (const el of elements) {
    const depth = depthFromOrigin(el, origin, look);
    if (depth < 0) continue;              // behind the viewer
    if (Number.isFinite(farClip) && depth > farClip) continue; // past the clip
    const raw = projectElement(el, axis, hostedByWall);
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
  return scene;
}

function projectElement(
  el: AuthoredElement,
  axis: [number, number],
  hostedByWall: Map<string, AuthoredElement[]>,
): SceneEntity[] | null {
  const p = el.params;
  const out: SceneEntity[] = [];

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
