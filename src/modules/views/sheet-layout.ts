/**
 * Sheet layout — transforms between scene (world metre) coordinates and
 * sheet millimeter coordinates.
 *
 * Default: content-tight fit (scene bounds fill the viewport with padding).
 * When viewport.fitMode === "scale", hold the VIEW's paper scale
 * (ViewDef.scale): the viewport's own scale string is a placement-time
 * copy of it and goes stale the moment the view's scale changes, so it
 * is only a fallback for a view with no usable scale (Batch 1). There
 * is no UI to pin a viewport to a scale different from its view, and
 * the caption prints this transform's scaleDenom, so the sheet always
 * names the scale it actually drew.
 */

import type { SheetDef, SheetViewport } from "../projects/types";
import type { ViewDef } from "./types";
import type { Scene2D } from "./scene";
import { normalizeViewportRotation } from "../sheets/viewport-types";

export interface ViewportTransform {
  /**
   * Pre-rotation content box (sheet mm, top-down): the scene is drawn
   * into this box, then rotated `rotation` degrees clockwise about the
   * viewport centre (centerX/centerY). Unrotated, this is exactly the
   * viewport rect; at 90/270 the box swaps width/height so the rotated
   * content fills the rect instead of clipping to a strip.
   */
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
  scaleDenom: number;
  viewBox: { x: number; y: number; w: number; h: number };
  fitMode: "content" | "scale";
  /** Clockwise degrees on the sheet, normalised to (-180, 180]. */
  rotation: number;
  /** Viewport rect centre (sheet mm) — the rotation pivot. */
  centerX: number;
  centerY: number;
}

/**
 * The largest pre-rotation box (bw × bh, centred on the viewport) whose
 * rotation by `rotationDeg` still fits inside the W × H viewport rect:
 *   bw·|cosθ| + bh·|sinθ| = W
 *   bw·|sinθ| + bh·|cosθ| = H
 * Near 45° the solution goes non-positive (no axis-aligned box rotated
 * 45° fills a wide rect); fall back to the rect itself and let the clip
 * trim the corners — content-fit scale below still keeps the drawing
 * itself inside the rect.
 */
export function rotatedContentBox(
  widthMm: number, heightMm: number, rotationDeg: number,
): { widthMm: number; heightMm: number } {
  const rad = (normalizeViewportRotation(rotationDeg) * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  if (s < 1e-9) return { widthMm, heightMm };
  const det = c * c - s * s;
  if (Math.abs(det) < 1e-9) return { widthMm, heightMm };
  const bw = (widthMm * c - heightMm * s) / det;
  const bh = (heightMm * c - widthMm * s) / det;
  if (!(bw > 0) || !(bh > 0)) return { widthMm, heightMm };
  return { widthMm: bw, heightMm: bh };
}

export function parseScale(s: string | number | undefined, fallback = 100): number {
  if (typeof s === "number" && Number.isFinite(s) && s > 0) return s;
  if (typeof s === "string") {
    const m = s.match(/1\s*:\s*(\d+(?:\.\d+)?)/);
    if (m) return parseFloat(m[1]);
    const n = parseFloat(s);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return fallback;
}

function sceneExtents(scene: Scene2D): { cx: number; cz: number; w: number; h: number } | null {
  const b = scene?.bounds;
  if (!b) return null;
  const w = Number(b.maxX) - Number(b.minX);
  const h = Number(b.maxZ) - Number(b.minZ);
  if (!(w > 1e-9) || !(h > 1e-9) || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  return {
    cx: (Number(b.minX) + Number(b.maxX)) / 2,
    cz: (Number(b.minZ) + Number(b.maxZ)) / 2,
    w,
    h,
  };
}

export function computeViewportTransform(
  viewport: SheetViewport,
  sheet: SheetDef,
  view: ViewDef,
  scene: Scene2D,
): ViewportTransform {
  const rotation = normalizeViewportRotation(viewport.rotation);
  const centerX = viewport.x + viewport.width / 2;
  const centerY = viewport.y + viewport.height / 2;
  // Content is drawn into the pre-rotation box, then rotated about the
  // centre by every drawer (live SVG, composer SVG, PDF, batch plot).
  const box = rotatedContentBox(viewport.width, viewport.height, rotation);
  const widthMm = box.widthMm;
  const heightMm = box.heightMm;
  const declared = Number.isFinite(view.scale) && view.scale > 0
    ? view.scale
    : parseScale(viewport.scale, 100);
  const fitMode: "content" | "scale" =
    (viewport as any).fitMode === "scale" ? "scale" : "content";

  const ext = sceneExtents(scene);
  let scaleDenom = declared;
  let worldW = (widthMm * scaleDenom) / 1000;
  let worldH = (heightMm * scaleDenom) / 1000;
  let cx = 0;
  let cz = 0;

  if (ext) {
    cx = ext.cx;
    cz = ext.cz;
    if (fitMode === "content") {
      // 8% padding so edges are not clipped by the border/caption
      const pad = 1.08;
      const needW = ext.w * pad;
      const needH = ext.h * pad;
      // Fit against the pre-rotation box; at an angle where that box is
      // the rect itself (near 45°) the rotated drawing's bounding box is
      // what must fit the rect, so fit that instead.
      const rad = (rotation * Math.PI) / 180;
      const c = Math.abs(Math.cos(rad));
      const s = Math.abs(Math.sin(rad));
      const boxIsRect = Math.abs(widthMm - viewport.width) < 1e-9
        && Math.abs(heightMm - viewport.height) < 1e-9 && s > 1e-9;
      const scaleFromW = boxIsRect
        ? ((needW * c + needH * s) * 1000) / Math.max(viewport.width, 1e-6)
        : (needW * 1000) / Math.max(widthMm, 1e-6);
      const scaleFromH = boxIsRect
        ? ((needW * s + needH * c) * 1000) / Math.max(viewport.height, 1e-6)
        : (needH * 1000) / Math.max(heightMm, 1e-6);
      scaleDenom = Math.max(scaleFromW, scaleFromH, 1);
      // Round to a readable drawing scale - but only once it is one. A fitted
      // plot near 1:1 rounded up to 1:1.3 loses five points of the frame, which
      // on a sheet reads as an under-filled drawing; below 1:2 the exact fit is
      // the honest one, and 1:2 and coarser stay whole numbers.
      if (scaleDenom >= 2) {
        if (scaleDenom >= 10) scaleDenom = Math.ceil(scaleDenom);
        else scaleDenom = Math.ceil(scaleDenom * 10) / 10;
      }
      worldW = (widthMm * scaleDenom) / 1000;
      worldH = (heightMm * scaleDenom) / 1000;
    }
  }

  const vbX = cx - worldW / 2;
  const vbY = -cz - worldH / 2;

  void sheet;
  return {
    x: centerX - widthMm / 2,
    y: centerY - heightMm / 2,
    widthMm,
    heightMm,
    scaleDenom,
    viewBox: { x: vbX, y: vbY, w: worldW, h: worldH },
    fitMode,
    rotation,
    centerX,
    centerY,
  };
}

export function formatScale(denom: number): string {
  return `1:${Math.round(denom)}`;
}

/**
 * Effective paper scale of a viewport against a concrete scene.
 *
 * Single source of truth for "which scale do annotations belong to" — the
 * live panel, the SVG composer and the PDF composer must all build their
 * annotation layer and render it at THIS value, so a 2.5 mm dimension text
 * measures 2.5 mm on paper in every output path.
 */
export function effectiveViewportScale(
  viewport: SheetViewport,
  sheet: SheetDef,
  view: ViewDef,
  scene: Scene2D,
): number {
  return computeViewportTransform(viewport, sheet, view, scene).scaleDenom;
}

/**
 * Scale-consistency invariant: on-paper millimeters of a world-meters size
 * under a viewport transform. An annotation entity built with
 * `paperToWorld(p, effectiveViewportScale(...))` must satisfy
 * `onPaperMm(world, tf) === p` — that equality is what keeps dimension text
 * and witness offsets at their declared print size at every viewport scale.
 */
export function onPaperMm(worldM: number, tf: ViewportTransform): number {
  const worldPerPaperMm = tf.viewBox.w / Math.max(tf.widthMm, 1e-9);
  return worldM / worldPerPaperMm;
}
