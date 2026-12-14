/**
 * Mirror a PlanView about the view's vertical axis.
 *
 * A reflected ceiling plan looks up, not down, so the same model reads as the
 * mirror image of the floor plan: what sits on the right of a floor plan sits on
 * the left of the ceiling plan. This is the whole difference in direction —
 * text keeps its glyphs (Revit mirrors the position of a label, never its
 * lettering), and a label's anchor swaps so it still starts on its own side.
 *
 * The plan workspace draws a PlanView directly (the sheet draws a Scene2D, which
 * has its own mirror in mirror-scene.ts), so both surfaces need the same
 * mapping. Kept pure and browser-free so it is unit-testable.
 */
import type { PlanView, PlanSegment, PlanArc, PlanText, PlanFill } from "../drawings/plan-types";

/** -0 is not 0 to a serialiser or a deep compare: keep the zero plain. */
const neg = (v: number): number => (v === 0 ? 0 : -v);

function mirrorSegment(s: PlanSegment): PlanSegment {
  return { ...s, x1: neg(s.x1), x2: neg(s.x2) };
}

function mirrorArc(a: PlanArc): PlanArc {
  // Mirroring sends angle t to PI - t and swaps the two ends.
  return { ...a, cx: neg(a.cx), start: Math.PI - a.end, end: Math.PI - a.start };
}

function mirrorFill(f: PlanFill): PlanFill {
  // Reverse the point order as well: a mirrored ring has the opposite winding,
  // and a fill that relied on the original winding must still fill.
  return { ...f, points: f.points.map(([x, z]) => [neg(x), z] as [number, number]).reverse() };
}

function mirrorText(t: PlanText): PlanText {
  return {
    ...t,
    x: neg(t.x),
    anchor: t.anchor === "start" ? "end" : t.anchor === "end" ? "start" : t.anchor,
    rotation: t.rotation == null ? t.rotation : neg(t.rotation),
  };
}

export function mirrorPlanView(plan: PlanView): PlanView {
  const b = plan.bounds;
  return {
    ...plan,
    segments: plan.segments.map(mirrorSegment),
    arcs: plan.arcs.map(mirrorArc),
    texts: plan.texts.map(mirrorText),
    fills: plan.fills.map(mirrorFill),
    bounds: { minX: neg(b.maxX), minZ: b.minZ, maxX: neg(b.minX), maxZ: b.maxZ },
  };
}
