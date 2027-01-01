/**
 * Code-referenced sprinkler checks — ONE jurisdiction at a time.
 *
 *   Jurisdiction: NFPA 13 (US) — light, ordinary and extra hazard design
 *   densities and maximum protection areas per sprinkler, and the maximum
 *   spacing those areas imply for a square grid.
 *
 * The hazard presets in fire.ts carry numbers (4.1 L/min·m², 20.9 m² and so
 * on) that were ours: nothing showed them against the published criteria they
 * claim to represent. Each check here converts the published imperial value to
 * the metric one the module uses and reports the deviation.
 *
 * This is a CHECK against published values, not a compliance claim. A layout
 * that passes is not a designed system: the AHJ, the listed criteria and the
 * hydraulic calculation govern.
 *
 * Pure module: no DOM, no three.js. Safe to unit-test in Node.
 */

import { HAZARD_PRESETS, headFlowLmin, hazardPreset, type HazardPreset } from "./fire";

export const FIRE_CODE_CHECK_JURISDICTION = "NFPA 13 (US)";

export const NFPA13_REFERENCE =
  "NFPA 13 — design density and maximum protection area per sprinkler for light, ordinary and extra hazard occupancies";

/** 1 gpm/ft² in L/min·m². */
export const LMIN_M2_PER_GPM_FT2 = 40.7458;
/** 1 ft² in m². */
export const M2_PER_FT2 = 0.09290304;
/** 1 ft in m. */
export const M_PER_FT = 0.3048;

export interface FireCodeCheck {
  id: string;
  jurisdiction: string;
  reference: string;
  description: string;
  /** The published value, in its own imperial unit. */
  publishedValue: number;
  publishedUnit: string;
  /** That value converted to the metric unit the module uses. */
  expectedMetric: number;
  /** What the module carries. */
  computedMetric: number;
  deviationPct: number;
  tolerancePct: number;
  passed: boolean;
}

const TOLERANCE_PCT = 1;

const dev = (computed: number, expected: number): number =>
  expected === 0 ? (computed === 0 ? 0 : 100) : ((computed - expected) / expected) * 100;

const mk = (
  id: string,
  description: string,
  publishedValue: number,
  publishedUnit: string,
  expectedMetric: number,
  computedMetric: number,
): FireCodeCheck => {
  const deviationPct = dev(computedMetric, expectedMetric);
  return {
    id,
    jurisdiction: FIRE_CODE_CHECK_JURISDICTION,
    reference: NFPA13_REFERENCE,
    description,
    publishedValue,
    publishedUnit,
    expectedMetric,
    computedMetric,
    deviationPct,
    tolerancePct: TOLERANCE_PCT,
    passed: Math.abs(deviationPct) <= TOLERANCE_PCT,
  };
};

/** Published density (gpm/ft²) and maximum area (ft²) per hazard, NFPA 13. */
export const NFPA13_PUBLISHED: Array<{ id: string; densityGpmFt2: number; maxAreaFt2: number }> = [
  { id: "light", densityGpmFt2: 0.1, maxAreaFt2: 225 },
  { id: "ordinary-1", densityGpmFt2: 0.15, maxAreaFt2: 130 },
  { id: "ordinary-2", densityGpmFt2: 0.2, maxAreaFt2: 130 },
  { id: "extra-1", densityGpmFt2: 0.3, maxAreaFt2: 100 },
  { id: "extra-2", densityGpmFt2: 0.4, maxAreaFt2: 100 },
];

export function fireCodeReferenceChecks(): FireCodeCheck[] {
  const out: FireCodeCheck[] = [];
  for (const pub of NFPA13_PUBLISHED) {
    const preset: HazardPreset | null = hazardPreset(pub.id);
    if (!preset) continue;
    out.push(
      mk(
        `nfpa13-density-${pub.id}`,
        `${pub.id}: ${pub.densityGpmFt2} gpm/ft² = ${(pub.densityGpmFt2 * LMIN_M2_PER_GPM_FT2).toFixed(2)} L/min·m²; the preset carries ${preset.densityLminM2}.`,
        pub.densityGpmFt2,
        "gpm/ft²",
        pub.densityGpmFt2 * LMIN_M2_PER_GPM_FT2,
        preset.densityLminM2,
      ),
    );
    out.push(
      mk(
        `nfpa13-area-${pub.id}`,
        `${pub.id}: ${pub.maxAreaFt2} ft² = ${(pub.maxAreaFt2 * M2_PER_FT2).toFixed(2)} m² per sprinkler; the preset carries ${preset.maxCoverageM2}.`,
        pub.maxAreaFt2,
        "ft²",
        pub.maxAreaFt2 * M2_PER_FT2,
        preset.maxCoverageM2,
      ),
    );
  }
  return out;
}

/**
 * The spacing a square grid can have before a head protects more than its
 * maximum area: s = √(max area). For light hazard that is √20.9 = 4.57 m,
 * which is the published 15 ft — the two limits are the same rule seen twice.
 */
export function maxSquareGridSpacingM(hazardId: string): number | null {
  const preset = hazardPreset(hazardId);
  if (!preset) return null;
  return Math.sqrt(preset.maxCoverageM2);
}

/** A head position in plan, metres. */
export interface HeadPoint { x: number; z: number }

export interface MeasuredHeadGrid {
  /** Heads the measurement used. */
  count: number;
  /** Median spacing between adjacent heads along x, null when every head shares one x. */
  spacingXM: number | null;
  /** Median spacing along z, null when every head shares one z. */
  spacingYM: number | null;
}

/** Median of the positive gaps between sorted, de-duplicated coordinates. */
function medianGap(values: number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1];
    if (d > 1e-6) gaps.push(d);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

/**
 * Measure the head grid a layout actually has, from where the heads are.
 *
 * The layout check used to be fed `sqrt(coverage per head)` from the
 * calculator's own input, which checks the number the user typed against the
 * code table and says nothing about the model: a layout with heads 6 m apart
 * passed as long as 12 m2 was typed. This reads the placed heads instead, and
 * returns null for an axis that has no spacing to measure (a single row of
 * heads has none along the other axis), so a caller can say what it measured
 * rather than invent a grid.
 */
export function measureHeadGrid(points: readonly HeadPoint[]): MeasuredHeadGrid | null {
  const heads = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.z));
  if (heads.length < 2) return null;
  return {
    count: heads.length,
    spacingXM: medianGap(heads.map((h) => h.x)),
    spacingYM: medianGap(heads.map((h) => h.z)),
  };
}

export interface LayoutCoverageResult {
  hazardId: string;
  spacingXM: number;
  spacingYM: number;
  coveragePerHeadM2: number;
  maxCoverageM2: number;
  /** Published maximum spacing (ft) converted to metres, for the same hazard. */
  publishedMaxSpacingM: number;
  withinCoverage: boolean;
  withinSpacing: boolean;
  messages: string[];
}

/**
 * Check a head grid against the hazard's coverage and spacing limits.
 *
 * Coverage per head is the grid cell (spacingX × spacingY); spacing is the
 * larger of the two axes. Both are checked because a layout can keep the area
 * while stretching one axis past the published spacing.
 */
export function layoutCoverageCheck(hazardId: string, spacingXM: number, spacingYM: number): LayoutCoverageResult {
  const preset = hazardPreset(hazardId);
  if (!preset) throw new Error(`Unknown hazard '${hazardId}'`);
  if (!(spacingXM > 0) || !(spacingYM > 0)) throw new Error("Spacing must be positive on both axes");
  const coveragePerHeadM2 = spacingXM * spacingYM;
  const publishedMaxSpacingM = Math.sqrt(preset.maxCoverageM2);
  const withinCoverage = coveragePerHeadM2 <= preset.maxCoverageM2 + 1e-9;
  const withinSpacing = Math.max(spacingXM, spacingYM) <= publishedMaxSpacingM + 1e-9;
  const messages: string[] = [];
  if (!withinCoverage) {
    messages.push(`Coverage ${coveragePerHeadM2.toFixed(2)} m² per head exceeds the ${preset.maxCoverageM2} m² maximum for ${preset.id}.`);
  }
  if (!withinSpacing) {
    messages.push(`Spacing ${Math.max(spacingXM, spacingYM).toFixed(2)} m exceeds the ${publishedMaxSpacingM.toFixed(2)} m maximum for ${preset.id}.`);
  }
  return {
    hazardId: preset.id,
    spacingXM,
    spacingYM,
    coveragePerHeadM2,
    maxCoverageM2: preset.maxCoverageM2,
    publishedMaxSpacingM,
    withinCoverage,
    withinSpacing,
    messages,
  };
}

/** Every hazard's preset, for a caller that wants to show the whole table. */
export function hazardPresetTable(): HazardPreset[] {
  return HAZARD_PRESETS.slice();
}

/** Head flow check: K80 at 0.5 bar discharges 56.57 L/min (Q = K√P). */
export function headFlowCheck(kFactor = 80, pressureBar = 0.5): FireCodeCheck {
  const expected = kFactor * Math.sqrt(pressureBar);
  return mk(
    "nfpa13-head-flow-k80",
    `K${kFactor} at ${pressureBar} bar: Q = K√P = ${kFactor} × ${Math.sqrt(pressureBar).toFixed(4)} = ${expected.toFixed(2)} L/min.`,
    0.5,
    "bar",
    expected,
    headFlowLmin(kFactor, pressureBar),
  );
}
