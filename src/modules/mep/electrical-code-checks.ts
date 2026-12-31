/**
 * Code-referenced electrical calculation checks — ONE jurisdiction at a time.
 *
 * The demand factors in demand-factors.ts name their NEC sections, but every
 * number behind them was pinned by our own fixtures: nothing showed the
 * arithmetic coming out where the published table says it should. This module
 * is that check, stated as one jurisdiction:
 *
 *   Jurisdiction: NEC (US) — NFPA 70, 220.42 (general lighting demand
 *   factors by occupancy), 220.44 (receptacle outlets), 210.19(A)(1) and
 *   215.2(A)(1) (continuous loads at 125%), 430.24 (several motors).
 *
 * Each check runs the production function on a worked case whose arithmetic is
 * shown here in full, and reports the deviation from the published result.
 * This is a CHECK against published table values, not a compliance claim:
 * reproducing a table does not make a design comply with the adopted code, and
 * the governing installation code still wins.
 *
 * Why the band is exact (±0.01%) where the duct checks need ±10%: these are
 * table arithmetic, not chart reads. The factors are stated values applied to
 * stated VA, so anything but the published result is a defect, not reading
 * error. A check that needed slack here would be hiding a wrong rule.
 *
 * Pure module: no DOM, no three.js. Safe to unit-test in Node.
 */

import {
  generalLightingDemandFactor,
  receptacleDemandVA,
  continuousLoadFactorVA,
  motorDemandVA,
  panelDemandRollup,
  type DemandItem,
  type Occupancy,
} from "./demand-factors";

/** The single jurisdiction this module checks. */
export const ELECTRICAL_CODE_CHECK_JURISDICTION = "NEC (US)";

export const NEC_DEMAND_REFERENCE =
  "NFPA 70 (NEC) Article 220 — 220.42 general lighting, 220.44 receptacle outlets; Article 210.19(A)(1) / 215.2(A)(1) continuous loads; Article 430.24 several motors";

export interface ElectricalCodeCheck {
  /** Stable id, e.g. "nec-220-42-1". */
  id: string;
  jurisdiction: string;
  /** The published rule this check reproduces. */
  reference: string;
  /** The worked case, in words, with its arithmetic. */
  description: string;
  /** Connected VA fed to the production function. */
  connectedVA: number;
  /** What the production function returned. */
  computedVA: number;
  /** What the published table says it should return. */
  referenceVA: number;
  /** (computed − reference) / reference, in percent. */
  deviationPct: number;
  tolerancePct: number;
  passed: boolean;
}

const TOLERANCE_PCT = 0.01;

const pct = (computed: number, reference: number): number =>
  reference === 0 ? (computed === 0 ? 0 : 100) : ((computed - reference) / reference) * 100;

const check = (
  id: string,
  reference: string,
  description: string,
  connectedVA: number,
  computedVA: number,
  referenceVA: number,
): ElectricalCodeCheck => {
  const deviationPct = pct(computedVA, referenceVA);
  return {
    id,
    jurisdiction: ELECTRICAL_CODE_CHECK_JURISDICTION,
    reference,
    description,
    connectedVA,
    computedVA,
    referenceVA,
    deviationPct,
    tolerancePct: TOLERANCE_PCT,
    passed: Math.abs(deviationPct) <= TOLERANCE_PCT,
  };
};

/** 220.42 dwelling: first 3,000 VA at 100%, 3,001–120,000 at 35%, remainder at 25%. */
const dwellingLightingDemandVA = (connectedVA: number): number => {
  if (connectedVA <= 3_000) return connectedVA;
  if (connectedVA <= 120_000) return 3_000 + (connectedVA - 3_000) * 0.35;
  return 3_000 + 117_000 * 0.35 + (connectedVA - 120_000) * 0.25;
};

/** Every published check, run against the production functions. */
export function electricalCodeReferenceChecks(): ElectricalCodeCheck[] {
  const out: ElectricalCodeCheck[] = [];

  // 220.42 — 30,000 VA of dwelling lighting: 3,000 + 27,000 × 0.35 = 12,450 VA.
  for (const connected of [30_000, 150_000]) {
    const f = generalLightingDemandFactor("dwelling" as Occupancy, connected);
    out.push(
      check(
        `nec-220-42-${connected}`,
        "NEC 220.42 — dwelling general lighting: first 3,000 VA at 100%, 3,001–120,000 at 35%, remainder at 25%",
        connected <= 120_000
          ? `${connected.toLocaleString("en-US")} VA of dwelling lighting: 3,000 at 100% + ${(connected - 3_000).toLocaleString("en-US")} at 35% = ${dwellingLightingDemandVA(connected).toLocaleString("en-US")} VA.`
          : `${connected.toLocaleString("en-US")} VA of dwelling lighting: 3,000 at 100% + 117,000 at 35% (40,950) + ${(connected - 120_000).toLocaleString("en-US")} at 25% = ${dwellingLightingDemandVA(connected).toLocaleString("en-US")} VA.`,
        connected,
        connected * f.factor,
        dwellingLightingDemandVA(connected),
      ),
    );
  }

  // 220.44 — 18,000 VA of receptacles: 10,000 + 8,000 × 0.5 = 14,000 VA.
  out.push(
    check(
      "nec-220-44-18000",
      "NEC 220.44 — receptacle outlets: first 10 kVA at 100%, remainder at 50%",
      "18,000 VA of receptacle outlets: 10,000 at 100% + 8,000 at 50% = 14,000 VA.",
      18_000,
      receptacleDemandVA(18_000),
      14_000,
    ),
  );

  // 210.19(A)(1) / 215.2(A)(1) — 8,000 VA continuous: 8,000 × 1.25 = 10,000 VA.
  out.push(
    check(
      "nec-210-19-8000",
      "NEC 210.19(A)(1) / 215.2(A)(1) — continuous loads sized at 125%",
      "8,000 VA of continuous load: 8,000 × 1.25 = 10,000 VA.",
      8_000,
      continuousLoadFactorVA(8_000),
      10_000,
    ),
  );

  // 430.24 — motors 5,000 + 3,000 + 2,000: 10,000 + 25% of the largest (1,250) = 11,250 VA.
  const motors = motorDemandVA([5_000, 3_000, 2_000]);
  out.push(
    check(
      "nec-430-24-motors",
      "NEC 430.24 — several motors: 100% of all + 25% of the largest",
      "Motors of 5,000, 3,000 and 2,000 VA: 10,000 + 25% of 5,000 (1,250) = 11,250 VA.",
      10_000,
      motors.demandVA,
      11_250,
    ),
  );

  return out;
}

/**
 * The panel roll-up on a worked dwelling case, checked against the arithmetic
 * of the same four rules applied by hand. This is the case the served panel
 * schedule is built from, so the schedule's numbers and this check's numbers
 * are the same numbers.
 */
export interface PanelRollupCheck {
  id: string;
  jurisdiction: string;
  reference: string;
  description: string;
  connectedVA: number;
  computedVA: number;
  referenceVA: number;
  deviationPct: number;
  tolerancePct: number;
  passed: boolean;
  /** Per-category demand the check expects, by load type. */
  expectedByType: Record<string, number>;
  /** Per-category demand the production roll-up returned, by load type. */
  computedByType: Record<string, number>;
}

/**
 * The worked dwelling case: three circuits — lighting, receptacles, and a
 * continuous water heater. Each circuit lands in its own category, so the
 * panel schedule shows one line per rule rather than rules stacked on one line.
 */
export const WORKED_PANEL_LOADS: DemandItem[] = [
  { loadId: "L1", name: "Lighting — dwelling", connectedVA: 30_000 },
  { loadId: "R1", name: "General receptacles", connectedVA: 18_000 },
  { loadId: "H1", name: "Water heater 8 kW", connectedVA: 8_000, isContinuous: true },
];

/**
 * Hand arithmetic for WORKED_PANEL_LOADS under the same rules:
 *   lighting 30,000 → 3,000 + 27,000 × 0.35 = 12,450
 *   receptacles 18,000 → 10,000 + 8,000 × 0.5 = 14,000
 *   water heater 8,000 continuous × 1.25 = 10,000
 *   total = 36,450 VA
 */
export const WORKED_PANEL_EXPECTED_VA = 12_450 + 14_000 + 10_000;

export function panelRollupCheck(occupancy: Occupancy = "dwelling"): PanelRollupCheck {
  const roll = panelDemandRollup(WORKED_PANEL_LOADS, occupancy);
  const byType = (pick: (type: string) => boolean): number =>
    roll.categories.filter((c) => pick(c.type)).reduce((a, c) => a + c.demandVA, 0);
  const computedByType: Record<string, number> = {
    lighting: byType((t) => t === "general-lighting"),
    receptacles: byType((t) => t === "receptacle"),
    continuous: byType((t) => t === "water-heater"),
  };
  const deviationPct = pct(roll.demandTotalVA, WORKED_PANEL_EXPECTED_VA);
  return {
    id: "nec-220-panel-worked",
    jurisdiction: ELECTRICAL_CODE_CHECK_JURISDICTION,
    reference: NEC_DEMAND_REFERENCE,
    description:
      "Worked panel, three circuits: dwelling lighting 30,000 VA (12,450), receptacles 18,000 VA (14,000), continuous water heater 8,000 VA (10,000) — 36,450 VA total demand.",
    connectedVA: roll.connectedTotalVA,
    computedVA: roll.demandTotalVA,
    referenceVA: WORKED_PANEL_EXPECTED_VA,
    deviationPct,
    tolerancePct: TOLERANCE_PCT,
    passed: Math.abs(deviationPct) <= TOLERANCE_PCT,
    expectedByType: { lighting: 12_450, receptacles: 14_000, continuous: 10_000 },
    computedByType,
  };
}

export function allElectricalCodeChecks(): { checks: ElectricalCodeCheck[]; panel: PanelRollupCheck } {
  return { checks: electricalCodeReferenceChecks(), panel: panelRollupCheck() };
}
