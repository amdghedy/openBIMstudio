/**
 * Drafting view generator (Batch 3 Wave 1).
 *
 * A drafting view is pure 2D: no model, no cut — the detail items
 * bound to it (lines and catalogue components, detail-items.ts) ARE
 * the drawing. Notes and filled regions bound to the view arrive
 * through the annotation layer, like every other view.
 *
 * Bounds come from the content with a minimum frame, so a fresh
 * drafting view still has a drawable extent; an empty one draws a
 * faint frame and a hint saying how to start, rather than a blank
 * scene that reads as a broken view.
 */

import type { ViewDef } from "../types";
import type { Scene2D } from "../scene";
import { emptyScene } from "../scene";
import { detailItemBounds, detailItemSceneEntities, getDetailItems } from "../detail-items";

/** Minimum drafting frame (metres): roughly A4 landscape at 1:20. */
export const DRAFTING_MIN_FRAME = { w: 0.5, h: 0.35 };

export async function generateDraftingScene(def: ViewDef): Promise<Scene2D> {
  const scene = emptyScene();
  const items = getDetailItems(def.id);
  const entities = detailItemSceneEntities(def.id, def.scale);
  for (const e of entities) scene.layers.detail.push(e);

  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const item of items) {
    const b = detailItemBounds(item);
    if (!b) continue;
    minX = Math.min(minX, b.minX); maxX = Math.max(maxX, b.maxX);
    minZ = Math.min(minZ, b.minZ); maxZ = Math.max(maxZ, b.maxZ);
  }

  if (!Number.isFinite(minX)) {
    // Empty drafting view: a faint frame + the way in.
    scene.bounds = { minX: 0, minZ: 0, maxX: DRAFTING_MIN_FRAME.w, maxZ: DRAFTING_MIN_FRAME.h };
    scene.layers.detail.push({
      kind: "polyline",
      points: [[0, 0], [DRAFTING_MIN_FRAME.w, 0], [DRAFTING_MIN_FRAME.w, DRAFTING_MIN_FRAME.h], [0, DRAFTING_MIN_FRAME.h]],
      closed: true,
      stroke: { color: "#cbd5e1", widthPt: 0.18, dash: [2, 1] },
    });
    scene.layers.annotation.push({
      kind: "text",
      x: DRAFTING_MIN_FRAME.w / 2,
      z: DRAFTING_MIN_FRAME.h / 2,
      text: "Empty drafting view — draw with Detail Line, Text, Detail Component or Filled Region",
      anchor: "middle",
      sizePt: 3,
      rotation: 0,
      color: "#64748b",
    });
    return scene;
  }

  // Pad the content a little and never shrink below the minimum frame,
  // centred on the content, so one small component does not fill the
  // sheet viewport edge to edge.
  const pad = 0.02;
  minX -= pad; minZ -= pad; maxX += pad; maxZ += pad;
  const w = maxX - minX, h = maxZ - minZ;
  if (w < DRAFTING_MIN_FRAME.w) {
    const grow = (DRAFTING_MIN_FRAME.w - w) / 2;
    minX -= grow; maxX += grow;
  }
  if (h < DRAFTING_MIN_FRAME.h) {
    const grow = (DRAFTING_MIN_FRAME.h - h) / 2;
    minZ -= grow; maxZ += grow;
  }
  scene.bounds = { minX, minZ, maxX, maxZ };
  return scene;
}
