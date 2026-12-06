/**
 * View-range semantics for the plan generator (R10 — Revit floor plan parity).
 *
 * Pure geometry: no DOM, no stores, no model access — so it is unit-testable
 * in node (see tests/plan-view-range-r10.test.cjs). The plan generator
 * (plan-generator.ts) is the only production consumer; it resolves the
 * absolute planes once per generation and classifies every authored element
 * through {@link classifyElevation}.
 *
 * Revit model (floor plan view range, all offsets relative to the
 * associated level):
 * - Top: elements above it do not display.
 * - Cut plane: elements the plane passes through are CUT (solid outline +
 *   poché); elements entirely above it are OVERHEAD (dashed); elements
 *   entirely below it but at/above Bottom are BELOW (projection, dashed
 *   lighter); elements below Bottom but at/above View Depth use the
 *   <Beyond> line style; elements below View Depth do not display.
 *
 * Two deliberate choices, both documented here so a later reader does not
 * "fix" them back:
 * 1. A 1 mm epsilon (EPS) on every plane comparison. Elevations in the
 *    model are floats; an element whose top face sits exactly on the Bottom
 *    plane (e.g. the floor slab of the level below, top == Bottom) is
 *    shown as BELOW rather than dropped, and an element whose top grazes
 *    the cut plane is CUT. The alternative — strict exclusion at the
 *    boundary — would hide floor slabs whose body sits just below the
 *    level line.
 * 2. `includeBelow: false` suppresses BOTH the below and the beyond band:
 *    both are below-cut projections, and the flag's name covers the whole
 *    region under the cut plane. `includeOverhead: false` suppresses the
 *    overhead band only.
 */
import type { PlanLineKind } from "./plan-types";

/** 1 mm — matches the generator's 1 mm edge dedup (EDGE_ROUND). */
export const VIEW_RANGE_EPS = 0.001;

/**
 * Revit's out-of-the-box floor-plan view-range defaults, in metres
 * relative to the associated level. Cut 1200 mm, Top 2300 mm, Bottom 0
 * (the level itself), View Depth 0 (same as Bottom).
 */
export const REVIT_VIEW_RANGE_DEFAULTS = {
  /** Cut plane height above the level. */
  cutHeight: 1.2,
  /** Top plane above the level. */
  top: 2.3,
  /** Bottom plane below the level (0 = the level itself). */
  bottom: 0,
  /** View Depth below the level (0 = same as Bottom). */
  viewDepth: 0,
} as const;

/** Absolute view-range planes for one plan generation. */
export interface ViewRangePlanes {
  /** Associated level elevation. */
  level: number;
  /** Cut plane elevation (level + cutHeight). */
  cut: number;
  /** Top plane elevation (level + Top offset). */
  top: number;
  /** Bottom plane elevation (level - Bottom depth). */
  bottom: number;
  /** View Depth plane elevation (level - View Depth). */
  depth: number;
}

/**
 * Resolve the absolute planes from a plan generation's options, preserving
 * the generator's legacy behaviour:
 * - Top is never below the cut plane (`max(cutHeight, viewRangeTop)`).
 * - The band reaches the deeper of Bottom and View Depth
 *   (`max(|bottom|, |viewDepth|)`); `cutDepth` is the legacy fallback for
 *   callers that only provide the original API.
 */
export function resolveViewRangePlanes(
  levelElevation: number,
  cutHeight: number,
  opts: {
    viewRangeTop?: number;
    viewRangeBottom?: number;
    viewDepth?: number;
    /** Legacy: depth below level when viewDepth is absent. */
    cutDepth?: number;
  },
): ViewRangePlanes {
  const topOffset = Math.max(cutHeight, Math.abs(opts.viewRangeTop ?? cutHeight));
  const bottomDepth = Math.abs(opts.viewRangeBottom ?? 0);
  const lowDepth = Math.max(bottomDepth, Math.abs(opts.viewDepth ?? opts.cutDepth ?? 0));
  return {
    level: levelElevation,
    cut: levelElevation + cutHeight,
    top: levelElevation + topOffset,
    bottom: levelElevation - bottomDepth,
    depth: levelElevation - lowDepth,
  };
}

/** An element's plan kind after view-range classification. Narrower than
 *  PlanLineKind on purpose: classification only ever yields the four
 *  elevation bands (or "hidden") — never "fine", "grid", "dimension" or
 *  "title". (R10; narrowed at the R7 rebase so the opening-symbol seam
 *  below typechecks without a cast: openings only know cut/overhead/below.) */
export type PlanElevationKind = "cut" | "overhead" | "below" | "beyond" | "hidden";

/**
 * Classify one authored element by actual cut-plane intersection.
 *
 * `elev`/`height` are the element's base elevation and vertical extent
 * (both in metres, same datum as the planes). Returns "hidden" when the
 * element lies entirely outside the view-range volume or when the
 * caller's include flags suppress its band.
 */
export function classifyElevation(
  elev: number,
  height: number,
  planes: ViewRangePlanes,
  flags: { includeOverhead?: boolean; includeBelow?: boolean } = {},
): PlanElevationKind {
  const top = elev + height;
  const includeOverhead = flags.includeOverhead ?? true;
  const includeBelow = flags.includeBelow ?? true;

  // Entirely outside the view-range volume: below View Depth, or above Top.
  if (top < planes.depth - VIEW_RANGE_EPS) return "hidden";
  if (elev > planes.top + VIEW_RANGE_EPS) return "hidden";

  // The cut plane passes through the element's span: CUT.
  if (elev <= planes.cut + VIEW_RANGE_EPS && top >= planes.cut - VIEW_RANGE_EPS) return "cut";

  // Entirely above the cut plane (and inside Top, per the check above).
  if (elev > planes.cut) return includeOverhead ? "overhead" : "hidden";

  // Entirely below the cut plane: at/above Bottom is BELOW, below Bottom
  // (but at/above View Depth, per the check above) is BEYOND.
  if (top >= planes.bottom - VIEW_RANGE_EPS) return includeBelow ? "below" : "hidden";
  return includeBelow ? "beyond" : "hidden";
}
