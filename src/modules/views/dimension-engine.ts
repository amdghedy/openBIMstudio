/**
 * Dimension engine.
 *
 * A dimension in the model is a config object. This module turns it into a
 * concrete Scene2D: witness lines, dimension line, tick marks, and text.
 *
 * Every dimension references elements through the Reference system, so when
 * a wall moves the dimension re-resolves automatically. See references.ts.
 */

import type { AuthoredElement } from "../projects/types";
import { resolveReference, type ReferenceContext } from "./references";
import type { Dimension } from "./annotations";
import {
  getDimensionType, formatDimensionTypeValue, formatDimensionAngle,
  dimensionDisplayText, angularArcSpan, arcLengthMetres,
  chainSegmentPairs, chainSegmentsEqual, ordinateLabel,
  type DimensionType, type DimensionUnit,
} from "./dimension-types";
import {
  spotCoordinateLabel, spotElevationLabel, spotSlopeLabel,
  spotSlopeOfElement, spotSurveyAt, type SpotSurveyLookup,
} from "./spot-annotations";
import type { SceneEntity } from "./scene";
import { paperToWorld } from "./scene";

/**
 * The ink a dimension prints in.
 *
 * A dimension style carries a screen colour (blue) so it stands out while you
 * work. On a published sheet that colour is wrong: a dimension is
 * documentation, and a thin blue line reads faint next to the walls and the
 * grid at print size. Everything a dimension draws - extension lines, the
 * dimension line, ticks, arrowheads and the measurement text - prints in the
 * drawing's own annotation ink, the colour the plan's labels and notes already
 * use (#334155). An orphaned dimension keeps its warning colour.
 */
export const DIMENSION_INK = "#334155";

export interface ResolvedDimension {
  entities: SceneEntity[];
  text: string;
  value: number;
  valid: boolean;
}

/** The dimension's type, resolved per dimension (Batch 5 Wave 1):
 *  editing a type restyles only the dimensions that name it. */
export function getDimensionStyle(dim: Dimension): DimensionType {
  return getDimensionType(dim.styleId);
}

export function formatDimensionValue(
  meters: number, style: DimensionType, projectUnit?: DimensionUnit | null,
): string {
  return formatDimensionTypeValue(meters, style, projectUnit);
}

/** Moved-text offset in world metres (paper mm at the view scale). */
function textOffset(dim: Dimension, viewScale: number): [number, number] {
  if (!dim.textOffsetMm) return [0, 0];
  return [
    paperToWorld(dim.textOffsetMm[0], viewScale),
    paperToWorld(dim.textOffsetMm[1], viewScale),
  ];
}

export function resolveDimension(
  dim: Dimension,
  elements: readonly AuthoredElement[],
  viewScale: number,
  ctx: ReferenceContext = {},
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  const style = getDimensionStyle(dim);
  if (dim.kind === "chain") {
    return resolveChain(dim, elements, viewScale, ctx, style, projectUnit);
  }
  const p1 = resolveReference(dim.ref1, elements, ctx);

  if (!p1) {
    return { entities: [], text: "?", value: 0, valid: false };
  }

  // Single-point tools (Batch 5 Wave 2: live-bound — the reference
  // re-resolves every render, spot coordinate states its frame, and
  // spot slope recomputes from the element it names).
  if (dim.kind === "spot-elevation" || dim.kind === "spot-coordinate") {
    return resolveSpot(dim, p1, style, viewScale, projectUnit);
  }
  if (dim.kind === "spot-slope") {
    return resolveSpotSlope(dim, p1, style, viewScale, elements);
  }

  const p2 = dim.ref2 ? resolveReference(dim.ref2, elements, ctx) : null;
  if (!p2) {
    return { entities: [], text: "?", value: 0, valid: false };
  }

  if (dim.kind === "angular") {
    return resolveAngular(dim, p1, p2, style, viewScale, elements, ctx);
  }
  if (dim.kind === "radial" || dim.kind === "diameter") {
    return resolveRadial(dim, p1, p2, style, viewScale, projectUnit);
  }
  if (dim.kind === "arc") {
    return resolveArc(dim, p1, p2, style, viewScale, elements, ctx, projectUnit);
  }
  if (dim.kind === "ordinate") {
    return resolveOrdinate(dim, p1, p2, style, viewScale, projectUnit);
  }
  return resolveLinear(dim, p1, p2, style, viewScale, projectUnit);
}

function resolveSpot(
  dim: Dimension,
  p: [number, number, number],
  style: DimensionType,
  viewScale: number,
  projectUnit?: DimensionUnit | null,
  surveyLookup?: SpotSurveyLookup | null,
): ResolvedDimension {
  const size = paperToWorld(style.textSizePt, viewScale);
  const leaderLen = paperToWorld(12, viewScale);
  const tickR = paperToWorld(1.2, viewScale);
  const entities: SceneEntity[] = [];

  entities.push({
    kind: "circle", cx: p[0], cz: p[2], r: tickR,
    stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
    subcategory: "Line",
  });
  entities.push({
    kind: "line",
    x1: p[0], z1: p[2],
    x2: p[0], z2: p[2] + leaderLen,
    stroke: { color: DIMENSION_INK, widthPt: 0.18, dash: null },
    subcategory: "Line",
  });

  const fmt = (m: number) => formatDimensionValue(m, style, projectUnit);
  const text = dimensionDisplayText(dim.override,
    dim.kind === "spot-elevation"
      ? spotElevationLabel(p[1], fmt)
      : spotCoordinateLabel(p[0], p[1], p[2], fmt,
          spotSurveyAt(p[0], p[1], p[2], surveyLookup ?? undefined)));
  const [tox, toz] = textOffset(dim, viewScale);

  entities.push({
    kind: "text",
    x: p[0] + tox,
    z: p[2] + leaderLen + size + toz,
    text,
    anchor: "middle",
    sizePt: style.textSizePt,
    rotation: 0,
    color: DIMENSION_INK,
    subcategory: "Text",
  });

  return { entities, text, value: dim.kind === "spot-elevation" ? p[1] : 0, valid: true };
}

/**
 * Spot slope: the label recomputes from the named element's live
 * endpoints / slope property. An element that no longer carries
 * slope data reads "?" dashed — the hole stays visible instead of
 * the annotation quietly keeping its placement slope. (A deleted
 * element never reaches here: its reference fails first.)
 */
function resolveSpotSlope(
  dim: Dimension,
  p: [number, number, number],
  style: DimensionType,
  viewScale: number,
  elements: readonly AuthoredElement[],
): ResolvedDimension {
  const el = elements.find((e) => String(e.id) === String(dim.ref1.elementId));
  const slope = el ? spotSlopeOfElement(el) : null;
  const [tox, toz] = textOffset(dim, viewScale);
  if (!slope) {
    return {
      entities: [{
        kind: "text", x: p[0] + tox, z: p[2] + toz, text: "?",
        anchor: "middle", sizePt: style.textSizePt, rotation: 0,
        color: "#b45309", subcategory: "Text",
      }],
      text: "?", value: 0, valid: true,
    };
  }
  const text = dimensionDisplayText(dim.override, spotSlopeLabel(slope.percent));
  return {
    entities: [
      {
        kind: "line", x1: slope.x1, z1: slope.z1, x2: slope.x2, z2: slope.z2,
        stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
        subcategory: "Line",
      },
      {
        kind: "text",
        x: (slope.x1 + slope.x2) / 2 + tox,
        z: (slope.z1 + slope.z2) / 2 + paperToWorld(2, viewScale) + toz,
        text, anchor: "middle", sizePt: style.textSizePt, rotation: 0,
        color: DIMENSION_INK, subcategory: "Text",
      },
    ],
    text, value: slope.percent, valid: true,
  };
}

function resolveAngular(
  dim: Dimension,
  p1: [number, number, number],
  p2: [number, number, number],
  style: DimensionType,
  viewScale: number,
  elements: readonly AuthoredElement[],
  ctx: ReferenceContext = {},
): ResolvedDimension {
  // The vertex resolves against the real element list (and datum context),
  // not an empty one — resolving against [] always returned null and every
  // angular dimension silently fell back to the midpoint of p1/p2.
  const vertex = dim.vertexRef
    ? resolveReference(dim.vertexRef, elements, ctx)
    : null;
  const vx = vertex ? vertex[0] : (p1[0] + p2[0]) / 2;
  const vz = vertex ? vertex[2] : (p1[2] + p2[2]) / 2;

  // The arc spans the actual measured angle (Batch 5 Wave 1): the minor
  // arc between the two rays, labelled on that arc — not a raw a1→a2
  // sweep that drew the reflex arc half the time.
  const span = angularArcSpan(
    { x: vx, z: vz }, { x: p1[0], z: p1[2] }, { x: p2[0], z: p2[2] },
  );
  const r = paperToWorld(14, viewScale);
  const arcPath: SceneEntity = {
    kind: "arc",
    cx: vx, cz: vz, r,
    a0: span.a0, a1: span.a1,
    stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
    subcategory: "Line",
  };
  const text = dimensionDisplayText(dim.override, formatDimensionAngle(span.deg, style));
  const [tox, toz] = textOffset(dim, viewScale);
  const tx = vx + Math.cos(span.mid) * (r + paperToWorld(3, viewScale)) + tox;
  const tz = vz + Math.sin(span.mid) * (r + paperToWorld(3, viewScale)) + toz;
  const textEntity: SceneEntity = {
    kind: "text",
    x: tx, z: tz,
    text,
    anchor: "middle",
    sizePt: style.textSizePt,
    rotation: 0,
    color: DIMENSION_INK,
    subcategory: "Text",
  };

  return { entities: [arcPath, textEntity], text, value: span.deg, valid: true };
}

function resolveRadial(
  dim: Dimension,
  p1: [number, number, number],
  p2: [number, number, number],
  style: DimensionType,
  viewScale: number,
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  const dx = p2[0] - p1[0];
  const dz = p2[2] - p1[2];
  const r = Math.hypot(dx, dz);
  if (!(r > 0)) return { entities: [], text: "?", value: 0, valid: false };

  const entities: SceneEntity[] = [{
    kind: "line",
    x1: p1[0], z1: p1[2],
    x2: p2[0], z2: p2[2],
    stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
    subcategory: "Line",
  }];

  const text = dimensionDisplayText(dim.override, dim.kind === "radial"
    ? `R ${formatDimensionValue(r, style, projectUnit)}`
    : `\u00D8 ${formatDimensionValue(r * 2, style, projectUnit)}`);

  const [tox, toz] = textOffset(dim, viewScale);
  const mx = (p1[0] + p2[0]) / 2 + tox;
  const mz = (p1[2] + p2[2]) / 2 + paperToWorld(3, viewScale) + toz;
  entities.push({
    kind: "text",
    x: mx, z: mz,
    text,
    anchor: "middle",
    sizePt: style.textSizePt,
    rotation: 0,
    color: DIMENSION_INK,
    subcategory: "Text",
  });

  return { entities, text, value: dim.kind === "radial" ? r : r * 2, valid: true };
}

/**
 * Arc length (Batch 5 Wave 1): radius × swept angle about the centre
 * reference — never the chord. A record with no centre (placed before
 * arc dimensions carried one) cannot state an arc length, so it reads
 * "ARC ?" instead of printing its chord as an arc.
 */
function resolveArc(
  dim: Dimension,
  p1: [number, number, number],
  p2: [number, number, number],
  style: DimensionType,
  viewScale: number,
  elements: readonly AuthoredElement[],
  ctx: ReferenceContext,
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  const centre = dim.vertexRef
    ? resolveReference(dim.vertexRef, elements, ctx)
    : null;
  const entities: SceneEntity[] = [];
  const [tox, toz] = textOffset(dim, viewScale);
  if (!centre) {
    entities.push({
      kind: "line", x1: p1[0], z1: p1[2], x2: p2[0], z2: p2[2],
      stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: [2, 1] },
      subcategory: "Line",
    });
    const text = dimensionDisplayText(dim.override, "ARC ?");
    entities.push({
      kind: "text",
      x: (p1[0] + p2[0]) / 2 + tox,
      z: (p1[2] + p2[2]) / 2 + paperToWorld(3, viewScale) + toz,
      text, anchor: "middle", sizePt: style.textSizePt, rotation: 0,
      color: DIMENSION_INK, subcategory: "Text",
    });
    return { entities, text, value: 0, valid: true };
  }
  const c = { x: centre[0], z: centre[2] };
  const a = { x: p1[0], z: p1[2] };
  const b = { x: p2[0], z: p2[2] };
  const len = arcLengthMetres(c, a, b, !!dim.arcMajor);
  if (len == null) return { entities: [], text: "?", value: 0, valid: false };
  const r = Math.hypot(a.x - c.x, a.z - c.z);
  const span = angularArcSpan(c, a, b);
  // Draw the measured arc itself (reflex when arcMajor), offset outward
  // by the dimension offset so it clears the curve it measures.
  const drawR = r + paperToWorld(dim.offsetMm, viewScale);
  entities.push({
    kind: "arc", cx: c.x, cz: c.z, r: drawR,
    a0: dim.arcMajor ? span.a1 : span.a0,
    a1: dim.arcMajor ? span.a0 + Math.PI * 2 : span.a1,
    stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
    subcategory: "Line",
  });
  for (const p of [a, b]) {
    const ux = (p.x - c.x) / r, uz = (p.z - c.z) / r;
    entities.push({
      kind: "line", x1: p.x, z1: p.z,
      x2: c.x + ux * drawR, z2: c.z + uz * drawR,
      stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt * 0.7, dash: null },
      subcategory: "Line",
    });
  }
  const text = dimensionDisplayText(
    dim.override, `ARC ${formatDimensionValue(len, style, projectUnit)}`,
  );
  const mid = dim.arcMajor ? span.mid + Math.PI : span.mid;
  entities.push({
    kind: "text",
    x: c.x + Math.cos(mid) * (drawR + paperToWorld(3, viewScale)) + tox,
    z: c.z + Math.sin(mid) * (drawR + paperToWorld(3, viewScale)) + toz,
    text, anchor: "middle", sizePt: style.textSizePt, rotation: 0,
    color: DIMENSION_INK, subcategory: "Text",
  });
  return { entities, text, value: len, valid: true };
}

/**
 * Ordinate (Batch 5 Wave 1): the target's signed distance from the
 * origin along one axis, drawn as a leader from the target with the
 * X/Z label — the baseline dimension's single-ordinate form.
 */
function resolveOrdinate(
  dim: Dimension,
  origin: [number, number, number],
  target: [number, number, number],
  style: DimensionType,
  viewScale: number,
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  const axis = dim.ordinateAxis ?? "x";
  const o = { x: origin[0], z: origin[2] };
  const t = { x: target[0], z: target[2] };
  const off = paperToWorld(dim.offsetMm, viewScale);
  // Leader runs perpendicular to the measured axis, label at its end.
  const end = axis === "x" ? { x: t.x, z: t.z + off } : { x: t.x + off, z: t.z };
  const entities: SceneEntity[] = [
    {
      kind: "line", x1: t.x, z1: t.z, x2: end.x, z2: end.z,
      stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
      subcategory: "Line",
    },
    {
      kind: "circle", cx: o.x, cz: o.z, r: paperToWorld(1.2, viewScale),
      stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
      subcategory: "Line",
    },
  ];
  const text = dimensionDisplayText(
    dim.override, ordinateLabel(o, t, axis, style, projectUnit),
  );
  const [tox, toz] = textOffset(dim, viewScale);
  entities.push({
    kind: "text",
    x: end.x + tox,
    z: end.z + paperToWorld(2, viewScale) + toz,
    text, anchor: "middle", sizePt: style.textSizePt, rotation: 0,
    color: DIMENSION_INK, subcategory: "Text",
  });
  const value = axis === "x" ? t.x - o.x : t.z - o.z;
  return { entities, text, value, valid: true };
}

/**
 * Chain (Batch 5 Wave 1): ONE record, many references. Continuous
 * segments run reference-to-reference; baseline segments all measure
 * from the first reference. Every segment is drawn on the one
 * dimension line (offset from the first→last direction), labelled
 * with its live length, "EQ" while EQ display is on and the segments
 * match, or its per-segment override (marked). A reference that no
 * longer resolves invalidates the chain rather than printing a
 * segment to where an element used to be.
 */
function resolveChain(
  dim: Dimension,
  elements: readonly AuthoredElement[],
  viewScale: number,
  ctx: ReferenceContext,
  style: DimensionType,
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  const refs = dim.refs && dim.refs.length >= 2 ? dim.refs : [dim.ref1, ...(dim.ref2 ? [dim.ref2] : [])];
  if (refs.length < 2) return { entities: [], text: "?", value: 0, valid: false };
  const pts: Array<{ x: number; z: number }> = [];
  for (const ref of refs) {
    const p = resolveReference(ref, elements, ctx);
    if (!p) return { entities: [], text: "?", value: 0, valid: false };
    pts.push({ x: p[0], z: p[2] });
  }
  const first = pts[0], last = pts[pts.length - 1];
  const dx = last.x - first.x, dz = last.z - first.z;
  const L = Math.hypot(dx, dz);
  if (L < 1e-9) return { entities: [], text: "?", value: 0, valid: false };
  const ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
  const off = paperToWorld(dim.offsetMm, viewScale);
  const onLine = (p: { x: number; z: number }) => {
    const t = (p.x - first.x) * ux + (p.z - first.z) * uz;
    return { x: first.x + ux * t + nx * off, z: first.z + uz * t + nz * off, t };
  };
  const projected = pts.map(onLine);
  const pairs = chainSegmentPairs(pts.length, dim.chainKind ?? "continuous");
  const lengths = pairs.map(([i, j]) => Math.abs(projected[j].t - projected[i].t));
  const showEq = !!dim.eq && chainSegmentsEqual(lengths);
  const stroke = { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null };
  const entities: SceneEntity[] = [];
  // Witness lines + one dimension line across the whole chain.
  pts.forEach((p, i) => {
    entities.push({
      kind: "line", x1: p.x, z1: p.z,
      x2: projected[i].x, z2: projected[i].z,
      stroke: { ...stroke, widthPt: style.lineWeightPt * 0.7 },
      subcategory: "Line",
    });
  });
  const lineStart = projected.reduce((a, b) => (b.t < a.t ? b : a));
  const lineEnd = projected.reduce((a, b) => (b.t > a.t ? b : a));
  entities.push({
    kind: "line", x1: lineStart.x, z1: lineStart.z,
    x2: lineEnd.x, z2: lineEnd.z, stroke, subcategory: "Line",
  });
  // Tick at every reference.
  const tickLen = paperToWorld(2.5, viewScale);
  for (const q of projected) {
    if (style.tick === "dot") {
      entities.push({
        kind: "circle", cx: q.x, cz: q.z, r: paperToWorld(1.2, viewScale),
        stroke, fill: { color: DIMENSION_INK, opacity: 1 }, subcategory: "Line",
      });
    } else if (style.tick === "arrow") {
      entities.push({
        kind: "polyline",
        points: [
          [q.x, q.z],
          [q.x + ux * tickLen + nx * tickLen * 0.55, q.z + uz * tickLen + nz * tickLen * 0.55],
          [q.x + ux * tickLen - nx * tickLen * 0.55, q.z + uz * tickLen - nz * tickLen * 0.55],
        ],
        closed: true, stroke,
        fill: { color: DIMENSION_INK, opacity: 1 }, subcategory: "Line",
      });
    } else {
      entities.push({
        kind: "line",
        x1: q.x - ux * tickLen * 0.3 - nx * tickLen,
        z1: q.z - uz * tickLen * 0.3 - nz * tickLen,
        x2: q.x + ux * tickLen * 0.3 + nx * tickLen,
        z2: q.z + uz * tickLen * 0.3 + nz * tickLen,
        stroke: { ...stroke, widthPt: style.lineWeightPt * 1.25 },
        subcategory: "Line",
      });
    }
  }
  const [tox, toz] = textOffset(dim, viewScale);
  const labels: string[] = [];
  pairs.forEach(([i, j], seg) => {
    const measured = showEq
      ? "EQ"
      : formatDimensionValue(lengths[seg], style, projectUnit);
    const text = dimensionDisplayText(dim.segmentOverrides?.[seg], measured);
    labels.push(text);
    entities.push({
      kind: "text",
      x: (projected[i].x + projected[j].x) / 2 + nx * paperToWorld(2, viewScale) + tox,
      z: (projected[i].z + projected[j].z) / 2 + nz * paperToWorld(2, viewScale) + toz,
      text, anchor: "middle", sizePt: style.textSizePt, rotation: 0,
      color: DIMENSION_INK, subcategory: "Text",
    });
  });
  return {
    entities,
    text: labels.join(" · "),
    value: lengths.reduce((a, b) => a + b, 0),
    valid: true,
  };
}

function resolveLinear(
  dim: Dimension,
  p1: [number, number, number],
  p2: [number, number, number],
  style: DimensionType,
  viewScale: number,
  projectUnit?: DimensionUnit | null,
): ResolvedDimension {
  // In 2D views the cut plane is X–Z. For plan, use X and Z directly. For
  // section, the generators map (along, Y) → (x, z). The dimension engine is
  // view-agnostic — it works on the view's 2D coordinates, so the caller is
  // expected to have already swapped the reference to view coordinates when
  // it created the dimension.

  // Force horizontal or vertical for "linear"
  let x2 = p2[0];
  let z2 = p2[2];
  if (dim.kind === "linear") {
    if (Math.abs(x2 - p1[0]) >= Math.abs(z2 - p1[2])) z2 = p1[2];
    else x2 = p1[0];
  }

  const dx = x2 - p1[0];
  const dz = z2 - p1[2];
  const L = Math.hypot(dx, dz);
  if (L < 1e-9) {
    return { entities: [], text: "?", value: 0, valid: false };
  }

  const ux = dx / L;
  const uz = dz / L;
  const nx = -uz;
  const nz = ux;
  const off = paperToWorld(dim.offsetMm, viewScale);

  const a0x = p1[0] + nx * off;
  const a0z = p1[2] + nz * off;
  const a1x = x2 + nx * off;
  const a1z = z2 + nz * off;

  const stroke = { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null };
  const entities: SceneEntity[] = [];

  // Witness lines from each referenced point to the dim line
  entities.push({
    kind: "line",
    x1: p1[0], z1: p1[2],
    x2: a0x, z2: a0z,
    stroke,
  });
  entities.push({
    kind: "line",
    x1: x2, z1: z2,
    x2: a1x, z2: a1z,
    stroke,
  });

  // Dimension line
  entities.push({
    kind: "line",
    x1: a0x, z1: a0z,
    x2: a1x, z2: a1z,
    stroke,
  });

  // Tick marks at each end — honours the style's tick (diagonal | dot |
  // arrow). The plan canvas (plan-view-panel.ts) already draws all three;
  // this engine previously always drew diagonal ticks whatever the style
  // said. `inward` points toward the dimension-line centre at each end,
  // so arrow tips sit on the witness point with the body inside the line.
  const tickLen = paperToWorld(2.5, viewScale);
  const tickEnds: Array<{ px: number; pz: number; inwardX: number; inwardZ: number }> = [
    { px: a0x, pz: a0z, inwardX: ux, inwardZ: uz },
    { px: a1x, pz: a1z, inwardX: -ux, inwardZ: -uz },
  ];
  for (const end of tickEnds) {
    if (style.tick === "dot") {
      entities.push({
        kind: "circle",
        cx: end.px, cz: end.pz,
        r: paperToWorld(1.2, viewScale),
        stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
        fill: { color: DIMENSION_INK, opacity: 1 },
      });
    } else if (style.tick === "arrow") {
      const size = tickLen;
      const b1x = end.px + end.inwardX * size + nx * size * 0.55;
      const b1z = end.pz + end.inwardZ * size + nz * size * 0.55;
      const b2x = end.px + end.inwardX * size - nx * size * 0.55;
      const b2z = end.pz + end.inwardZ * size - nz * size * 0.55;
      entities.push({
        kind: "polyline",
        points: [[end.px, end.pz], [b1x, b1z], [b2x, b2z]],
        closed: true,
        stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt, dash: null },
        fill: { color: DIMENSION_INK, opacity: 1 },
      });
    } else {
      // diagonal (default)
      const t1x = end.px - ux * tickLen * 0.3 - nx * tickLen;
      const t1z = end.pz - uz * tickLen * 0.3 - nz * tickLen;
      const t2x = end.px + ux * tickLen * 0.3 + nx * tickLen;
      const t2z = end.pz + uz * tickLen * 0.3 + nz * tickLen;
      entities.push({
        kind: "line",
        x1: t1x, z1: t1z,
        x2: t2x, z2: t2z,
        stroke: { color: DIMENSION_INK, widthPt: style.lineWeightPt * 1.25, dash: null },
      });
    }
  }

  const text = dimensionDisplayText(
    dim.override, formatDimensionValue(L, style, projectUnit),
  );
  const [tox, toz] = textOffset(dim, viewScale);
  const mx = (a0x + a1x) / 2 + nx * paperToWorld(2, viewScale) + tox;
  const mz = (a0z + a1z) / 2 + nz * paperToWorld(2, viewScale) + toz;
  entities.push({
    kind: "text",
    x: mx, z: mz,
    text,
    anchor: "middle",
    sizePt: style.textSizePt,
    rotation: 0,
    color: DIMENSION_INK,
  });

  return { entities, text, value: L, valid: true };
}