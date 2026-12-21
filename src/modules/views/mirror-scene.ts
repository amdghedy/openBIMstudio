/**
 * Mirror a Scene2D about the view's vertical axis.
 *
 * A reflected ceiling plan looks up, not down. The same model therefore reads as
 * the mirror image of the floor plan: what sits on the right of a floor plan sits
 * on the left of the ceiling plan. This is the whole difference in direction —
 * text stays readable (Revit mirrors the position of a label, never its glyphs),
 * and a leader still points at the same thing because its target mirrors with it.
 *
 * Kept as a pure function over the scene so the sheet, the SVG, the PDF and the
 * Views panel all get the same geometry from one place, and so the mapping is
 * unit-testable without a browser.
 */
import type { Scene2D, SceneEntity, SceneLayer } from "./scene";

/** -0 is not 0 to a serialiser or a deep compare: keep the zero plain. */
const neg = (v: number): number => (v === 0 ? 0 : -v);

function mirrorEntity(e: SceneEntity): SceneEntity {
  switch (e.kind) {
    case "line":
      return { ...e, x1: neg(e.x1), x2: neg(e.x2) };
    case "polyline":
      // Reverse the point order as well: a mirrored ring has the opposite
      // winding, and a fill that relied on the original winding must still fill.
      return { ...e, points: e.points.map(([x, z]) => [neg(x), z] as [number, number]).reverse() };
    case "arc":
      // Mirroring sends angle a to PI - a, and swaps the two ends.
      return { ...e, cx: neg(e.cx), a0: Math.PI - e.a1, a1: Math.PI - e.a0 };
    case "circle":
      return { ...e, cx: neg(e.cx) };
    case "text":
      return {
        ...e,
        x: neg(e.x),
        // A start-anchored label now starts from the other side, or it would
        // print away from its own geometry.
        anchor: e.anchor === "start" ? "end" : e.anchor === "end" ? "start" : e.anchor,
        rotation: -e.rotation,
        leaderTarget: e.leaderTarget ? [neg(e.leaderTarget[0]), e.leaderTarget[1]] : undefined,
      };
    case "symbol":
      return { ...e, x: neg(e.x), rotation: neg(e.rotation) };
    case "image":
      // Top-left corner mirrors to the other side of the rect.
      return { ...e, x: neg(e.x + e.w) };
    case "hatch":
      return { ...e, polygon: e.polygon.map(([x, z]) => [neg(x), z] as [number, number]).reverse() };
    default:
      return e;
  }
}

/** Mirror a bare entity list (the annotation layer of an RCP view). */
export function mirrorEntities(entities: readonly SceneEntity[]): SceneEntity[] {
  return entities.map(mirrorEntity);
}

function mirrorLayer(layer: SceneLayer): SceneLayer {
  return {
    cut: layer.cut.map(mirrorEntity),
    project: layer.project.map(mirrorEntity),
    overhead: layer.overhead.map(mirrorEntity),
    below: layer.below.map(mirrorEntity),
    grid: layer.grid.map(mirrorEntity),
    detail: (layer.detail ?? []).map(mirrorEntity),
    annotation: layer.annotation.map(mirrorEntity),
    symbols: layer.symbols.map(mirrorEntity),
  };
}

export function mirrorScene(scene: Scene2D): Scene2D {
  const b = scene.bounds;
  return {
    bounds: { minX: neg(b.maxX), maxX: neg(b.minX), minZ: b.minZ, maxZ: b.maxZ },
    layers: mirrorLayer(scene.layers),
    generatedAt: scene.generatedAt,
  };
}
