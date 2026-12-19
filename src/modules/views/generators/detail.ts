/**
 * Detail view generator (Batch 3 Wave 1).
 *
 * A detail view is a parent plan / ceiling plan seen through a small
 * crop at a larger scale: the same model, the same cut, framed to the
 * callout region. So generation is the plan generator run on a
 * synthetic def that borrows the parent's plan configuration and
 * kind, carries the detail's own id (annotation bound to the detail
 * resolves against it, VG resolves from the detail) and scale, and
 * crops to the callout region. Bounds are forced to the region: the
 * crop already clips the model, and the frame the sheet fits is the
 * region the callout drew, not whatever geometry survived inside it.
 *
 * A detail whose parent is missing or is not a plan-like view draws
 * an explanatory text scene — never a silent blank, which reads as
 * an empty detail rather than a broken reference.
 */

import type { ViewDef } from "../types";
import type { Scene2D } from "../scene";
import { emptyScene } from "../scene";
import { getView } from "../store";
import { generatePlanScene } from "./plan";

function explanatoryScene(def: ViewDef, message: string): Scene2D {
  const scene = emptyScene();
  const region = def.detail?.region ?? def.crop;
  if (region && region.w > 0 && region.h > 0) {
    scene.bounds = {
      minX: region.x,
      minZ: region.y,
      maxX: region.x + region.w,
      maxZ: region.y + region.h,
    };
  } else {
    scene.bounds = { minX: 0, minZ: 0, maxX: 2, maxZ: 1.4 };
  }
  const cx = (scene.bounds.minX + scene.bounds.maxX) / 2;
  const cz = (scene.bounds.minZ + scene.bounds.maxZ) / 2;
  scene.layers.annotation.push({
    kind: "polyline",
    points: [
      [scene.bounds.minX, scene.bounds.minZ],
      [scene.bounds.maxX, scene.bounds.minZ],
      [scene.bounds.maxX, scene.bounds.maxZ],
      [scene.bounds.minX, scene.bounds.maxZ],
    ],
    closed: true,
    stroke: { color: "#b45309", widthPt: 0.35, dash: [2, 1] },
  });
  scene.layers.annotation.push({
    kind: "text",
    x: cx,
    z: cz,
    text: message,
    anchor: "middle",
    sizePt: 3.5,
    rotation: 0,
    color: "#b45309",
  });
  return scene;
}

export async function generateDetailScene(def: ViewDef): Promise<Scene2D> {
  if (def.kind !== "detail" || !def.detail) {
    return explanatoryScene(
      def,
      "Detail view is not configured — draw a callout on a plan to create one",
    );
  }
  const parent = getView(def.detail.parentViewId);
  if (!parent) {
    return explanatoryScene(
      def,
      "Detail parent view is missing — this detail cannot draw its model",
    );
  }
  if ((parent.kind !== "plan" && parent.kind !== "rcp") || !parent.plan) {
    return explanatoryScene(
      def,
      `Detail parent "${parent.name}" is a ${parent.kind} view — details crop a plan or ceiling plan`,
    );
  }
  const region = def.detail.region;
  const synthetic: ViewDef = {
    ...parent,
    id: def.id,
    name: def.name,
    kind: parent.kind,
    scale: def.scale,
    templateId: def.templateId,
    crop: { ...region },
    annotationCrop: def.annotationCrop ?? null,
    createdAt: def.createdAt,
    updatedAt: def.updatedAt,
  };
  delete synthetic.primaryViewId;
  delete synthetic.detail;
  const scene = await generatePlanScene(synthetic);
  // The frame is the callout region, whatever the model inside did.
  // An RCP parent mirrors the model about x = 0 (generators/plan.ts),
  // so its region mirrors with it or the frame would sit over empty
  // paper while the geometry draws reflected.
  scene.bounds = parent.kind === "rcp"
    ? {
        minX: -(region.x + region.w),
        minZ: region.y,
        maxX: -region.x,
        maxZ: region.y + region.h,
      }
    : {
        minX: region.x,
        minZ: region.y,
        maxX: region.x + region.w,
        maxZ: region.y + region.h,
      };
  return scene;
}
