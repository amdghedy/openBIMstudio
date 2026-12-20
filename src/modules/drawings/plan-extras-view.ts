/**
 * R2 (Revit floor-plan parity) — merge the M3 plan symbols into a PlanView.
 *
 * The base plan generator draws stairs, railings, ramps, curtain walls,
 * roofs and ceilings as thin boxes / plain outlines. `planExtras`
 * (modules/bim-gaps/m3-plan.ts) produces the proper Revit-style symbols
 * for those categories — stair treads + UP arrow, railing double-lines,
 * room tags, door/window marks — as SceneEntity lists, plus a
 * `suppressIds` set naming the elements whose base geometry the symbols
 * replace.
 *
 * This module is the PlanView-side half of that wiring (the Scene2D half
 * is the M3 view-extension hook installed in modules/bim-gaps/m3-register.ts,
 * called from modules/views/generators/plan.ts). It is pure TypeScript: no DOM,
 * no authoring singletons — the caller supplies the PlanView and the
 * already-computed PlanExtras.
 *
 * Deliberate scope:
 * - The `under` bucket (wall/column poché) is NOT merged, except for
 *   colour-fill room fills (fill opacity < 1). The base generator already
 *   emits per-material wall poché into `plan.fills`; merging the M3 solid
 *   poche on top would hide it. Colour fill has no base equivalent, so
 *   it is merged.
 * - SceneEntity text size is paper millimetres; PlanText size is world
 *   metres, so texts are converted with paperToWorld() at the view scale.
 * - PlanView has no circle kind: door-mark circles are tessellated into
 *   12 straight segments (a 2.6 mm paper-radius circle reads as a circle
 *   at plan scale).
 * - Thin symbol strokes (widthPt <= 0.2 — arrows, riser lines, tag
 *   circles) map to the "fine" line kind so they do not render at the
 *   heavy cut weight.
 */
import type { PlanExtras } from "../bim-gaps/m3-plan";
import { paperToWorld } from "../views/scene";
import type {
  PlanArc,
  PlanFill,
  PlanLineKind,
  PlanSegment,
  PlanText,
  PlanView,
} from "./plan-types";

/** Segments per door-mark circle (PlanView has no circle kind). */
export const EXTRAS_CIRCLE_SEGMENTS = 12;

/** Stroke at or below this paper width is a fine symbol line, not a cut line. */
const FINE_WIDTH_PT = 0.2;

function lineKind(bucket: "cut" | "overhead" | "symbols", stroke: { widthPt: number; dash: number[] | null }): PlanLineKind {
  if (bucket === "overhead" || (stroke.dash && stroke.dash.length > 0)) return "overhead";
  if (stroke.widthPt <= FINE_WIDTH_PT) return "fine";
  return "cut";
}

function circleSegments(cx: number, cz: number, r: number, kind: PlanLineKind): PlanSegment[] {
  const segs: PlanSegment[] = [];
  const n = EXTRAS_CIRCLE_SEGMENTS;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    segs.push({
      x1: cx + Math.cos(a0) * r, z1: cz + Math.sin(a0) * r,
      x2: cx + Math.cos(a1) * r, z2: cz + Math.sin(a1) * r,
      kind,
    });
  }
  return segs;
}

/**
 * Merge M3 plan extras into a base PlanView. Returns a new PlanView; the
 * input is not mutated. Base segments/arcs/fills whose `source` is in
 * `extras.suppressIds` are removed (their symbols replace them); the
 * extras' cut/overhead/symbol entities are converted into plan segments,
 * arcs, texts and fills.
 */
export function mergePlanExtras(plan: PlanView, extras: PlanExtras, scale: number): PlanView {
  const suppressed = extras.suppressIds;
  const segments: PlanSegment[] = plan.segments.filter((s) => !s.source || !suppressed.has(s.source));
  const arcs: PlanArc[] = plan.arcs.filter((a) => !a.source || !suppressed.has(a.source));
  const fills: PlanFill[] = plan.fills.filter((f) => !f.source || !suppressed.has(f.source));
  const texts: PlanText[] = [...plan.texts];

  const bounds = { ...plan.bounds };
  const consider = (x: number, z: number) => {
    if (x < bounds.minX) bounds.minX = x;
    if (x > bounds.maxX) bounds.maxX = x;
    if (z < bounds.minZ) bounds.minZ = z;
    if (z > bounds.maxZ) bounds.maxZ = z;
  };
  for (const s of segments) { consider(s.x1, s.z1); consider(s.x2, s.z2); }
  for (const a of arcs) { consider(a.cx - a.r, a.cz - a.r); consider(a.cx + a.r, a.cz + a.r); }
  for (const f of fills) for (const [x, z] of f.points) consider(x, z);

  const pushSegments = (list: PlanSegment[]) => {
    for (const s of list) {
      if (Math.hypot(s.x2 - s.x1, s.z2 - s.z1) < 1e-9) continue;
      segments.push(s);
      consider(s.x1, s.z1); consider(s.x2, s.z2);
    }
  };

  const convertBucket = (entities: PlanExtras["cut"], bucket: "cut" | "overhead" | "symbols") => {
    for (const e of entities) {
      if (e.kind === "line") {
        pushSegments([{ x1: e.x1, z1: e.z1, x2: e.x2, z2: e.z2, kind: lineKind(bucket, e.stroke), lineColor: e.stroke.color }]);
      } else if (e.kind === "polyline") {
        if (e.fill) {
          // A filled polyline in a symbol bucket is a fill, not an outline.
          fills.push({ points: [...e.points], color: e.fill.color, pattern: null, opacity: e.fill.opacity });
          for (const [x, z] of e.points) consider(x, z);
        } else {
          const kind = lineKind(bucket, e.stroke);
          const edges: PlanSegment[] = [];
          for (let i = 0; i + 1 < e.points.length; i++) {
            edges.push({ x1: e.points[i][0], z1: e.points[i][1], x2: e.points[i + 1][0], z2: e.points[i + 1][1], kind, lineColor: e.stroke.color });
          }
          if (e.closed && e.points.length > 2) {
            const first = e.points[0], last = e.points[e.points.length - 1];
            edges.push({ x1: last[0], z1: last[1], x2: first[0], z2: first[1], kind, lineColor: e.stroke.color });
          }
          pushSegments(edges);
        }
      } else if (e.kind === "circle") {
        pushSegments(circleSegments(e.cx, e.cz, e.r, "fine"));
      } else if (e.kind === "arc") {
        arcs.push({ cx: e.cx, cz: e.cz, r: e.r, start: e.a0, end: e.a1, kind: "fitting" });
        consider(e.cx - e.r, e.cz - e.r); consider(e.cx + e.r, e.cz + e.r);
      } else if (e.kind === "hatch") {
        fills.push({
          points: [...e.polygon], color: e.backgroundColor ?? e.color,
          pattern: e.pattern === "none" ? null : e.pattern,
          patternColor: e.color,
          ...(e.backgroundPattern !== undefined
            ? { backgroundPattern: e.backgroundPattern } : {}),
          ...(e.backgroundColor !== undefined
            ? { backgroundColor: e.backgroundColor } : {}),
          ...(e.fromMaterial ? { fromMaterial: true } : {}),
        });
        for (const [x, z] of e.polygon) consider(x, z);
      } else if (e.kind === "text") {
        texts.push({
          x: e.x, z: e.z, text: e.text, kind: "title",
          anchor: e.anchor, size: paperToWorld(e.sizePt, scale), color: e.color,
        });
        consider(e.x, e.z);
      }
      // "symbol" entities are never emitted by planExtras; anything else is ignored.
    }
  };

  // Under bucket: only colour-fill room fills (opacity < 1) have no base
  // equivalent. Solid poche / hatch duplicate the base generator's fills.
  for (const e of extras.under) {
    if (e.kind === "polyline" && e.fill && e.fill.opacity < 1) {
      // Opacity rides along: without it the workspace painted the
      // colour fill solid while the sheet showed it translucent.
      fills.push({ points: [...e.points], color: e.fill.color, pattern: null, opacity: e.fill.opacity });
      for (const [x, z] of e.points) consider(x, z);
    }
  }

  convertBucket(extras.cut, "cut");
  convertBucket(extras.overhead, "overhead");
  convertBucket(extras.symbols, "symbols");

  return {
    ...plan,
    segments,
    arcs,
    texts,
    fills,
    bounds,
    stats: { ...plan.stats, segments: segments.length },
  };
}
