/**
 * Regions as Scene2D entities — the sheet half of filled / masking /
 * plan regions.
 *
 * The plan canvas draws regions from `regionsToEntities` in its own SVG;
 * the Views panel, sheet SVG and sheet PDF draw Scene2D layers. This is
 * the one conversion between the two, so a masking region that covers
 * the model on the canvas covers it on the sheet, in the same place,
 * with the same hatch. Entities belong on the scene's `detail` layer:
 * above model linework and symbols, below annotation — a mask hides
 * geometry, never a dimension.
 *
 * Pure: reads the region store, no DOM.
 */
import type { SceneEntity } from "../views/scene";
import { regionsToEntities, type RegionEntity } from "./types";

/** Parse a CSS colour into the scene's {color, opacity} fill form. */
export function parseFillColor(css: string): { color: string; opacity: number } {
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(css.trim());
  if (m) {
    const hex = [m[1], m[2], m[3]]
      .map((v) => Math.max(0, Math.min(255, Number(v))).toString(16).padStart(2, "0"))
      .join("");
    const opacity = m[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(m[4])));
    return { color: `#${hex}`, opacity };
  }
  return { color: css, opacity: 1 };
}

function entityToScene(ent: RegionEntity): SceneEntity[] {
  const reg = ent.region;
  const out: SceneEntity[] = [];
  const boundary: Array<[number, number]> = ent.points.map(([x, z]) => [x, z]);
  // lineWeightMm is paper millimetres; scene stroke widths are the same
  // paper unit the renderers convert with paperToWorld.
  const stroke = { color: ent.lineColor, widthPt: ent.lineWeightMm, dash: null };

  if (reg.type === "masking") {
    out.push({
      kind: "polyline", points: boundary, closed: true, stroke,
      fill: { color: "#ffffff", opacity: ent.maskOpacity ?? 1 },
      source: reg.id,
    });
    return out;
  }
  if (reg.type === "plan-region") {
    // A cut-plane override, not a drawing: boundary only, exactly as the
    // plan canvas draws it. The cut itself is the generator's job.
    out.push({ kind: "polyline", points: boundary, closed: true, stroke, source: reg.id });
    return out;
  }
  // Filled: solid tint under the hatch, hatch lines clipped to the
  // boundary (regionsToEntities already clipped them), boundary on top.
  if (ent.fillColor) {
    out.push({
      kind: "polyline", points: boundary, closed: true,
      stroke: { color: ent.fillColor, widthPt: 0, dash: null },
      fill: parseFillColor(ent.fillColor),
      source: reg.id,
    });
  }
  const ink = reg.color ?? "#1f2937";
  for (const l of ent.patternLines ?? []) {
    out.push({
      kind: "line", x1: l.x1, z1: l.y1, x2: l.x2, z2: l.y2,
      stroke: { color: ink, widthPt: 0.13, dash: null },
      source: reg.id,
    });
  }
  out.push({ kind: "polyline", points: boundary, closed: true, stroke, source: reg.id });
  return out;
}

/**
 * Every region bound to `viewId` as scene entities, in creation order
 * (later regions paint over earlier ones, as on the canvas).
 * `viewScale` is the view's scale denominator, for paper-true hatch.
 */
export function regionSceneEntities(viewId: string, viewScale: number): SceneEntity[] {
  const unitPerMm = Math.max(1, viewScale) / 1000;
  const out: SceneEntity[] = [];
  for (const ent of regionsToEntities(viewId, unitPerMm)) {
    out.push(...entityToScene(ent));
  }
  return out;
}
