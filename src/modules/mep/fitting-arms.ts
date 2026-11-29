/**
 * Fitting arm audit (connector-aware validation for fittings).
 *
 * Runs have stored ports (stored-connectors.ts); fittings deliberately do
 * not: a run may end anywhere along a fitting arm (elbow trimming puts it
 * on the tangent point, not the arm tip), so strict port coincidence would
 * disconnect working joints. What a fitting CAN be checked for is its arms:
 * each arm is an axis (centre + angle, reach long) and a healthy joint has
 * exactly one run ending on it, running away from the fitting along that
 * axis, of the same duct/pipe domain.
 *
 * This module only REPORTS. It never changes connectivity: the system tree
 * and flow code still use the geometry pairs from connectivity.ts. It finds:
 *
 *   open-arm          an arm with nothing attached (dangling port)
 *   off-axis-contact  a run touches the fitting but ends on no arm axis, or
 *                     leaves the arm at the wrong angle (crossed joint)
 *   arm-overlap       two run ends on the same arm
 *   domain-mismatch   a run of a different domain than the fitting's parent
 *                     type (e.g. a duct on a pipe elbow)
 *
 * Pure: no DOM, no three.js, no ctx.
 */

import {
  connectedPairs,
  fittingPortAngles,
  fittingReach,
  linearEnds,
  LINEAR_MEP,
  pointTouches,
  CONNECT_TOL,
  type MepLike,
} from "./connectivity";

export type FittingArmIssueCode = "open-arm" | "off-axis-contact" | "arm-overlap" | "domain-mismatch";

export interface FittingArmIssue {
  code: FittingArmIssueCode;
  fittingId: string;
  /** Arm index into fittingPortAngles(), when the issue is about one arm. */
  arm?: number;
  /** Run involved, when there is one. */
  runId?: string;
  message: string;
}

/** An end counts as "on" an arm axis within this perpendicular distance (m). */
export const ARM_PERP_TOL = 0.08;
/** The run must leave the fitting within this angle (rad) of the arm axis. */
export const ARM_ANGLE_TOL = (20 * Math.PI) / 180;

interface ArmHit { arm: number; runId: string }

export function auditFittingArms(elements: MepLike[]): FittingArmIssue[] {
  const issues: FittingArmIssue[] = [];
  const mep = elements.filter((e) => LINEAR_MEP.has(e.type) || e.type === "fitting" || e.type === "equipment");
  const byId = new Map(mep.map((e) => [e.id, e] as const));
  const touching = new Map<string, MepLike[]>();
  for (const [a, b] of connectedPairs(mep)) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      if (x.type !== "fitting") continue;
      const list = touching.get(x.id) ?? [];
      list.push(y);
      touching.set(x.id, list);
    }
  }

  for (const f of mep) {
    if (f.type !== "fitting" || !f.params.point) continue;
    const [cx, cz] = f.params.point;
    const angles = fittingPortAngles(f.params);
    const reach = fittingReach(f.params);
    const neighbours = touching.get(f.id) ?? [];
    const hits: ArmHit[] = [];
    const matchedRuns = new Set<string>();

    for (const n of neighbours) {
      if (!LINEAR_MEP.has(n.type)) continue;
      const ends = linearEnds(n);
      if (!ends) continue;
      // Domain check: a fitting declares what it was cut from.
      const parent = f.params.parentType;
      if (parent && parent !== n.type) {
        issues.push({
          code: "domain-mismatch", fittingId: f.id, runId: n.id,
          message: `${n.type} '${n.id}' meets a ${parent} fitting '${f.id}'. A ${parent} fitting only joins ${parent} runs.`,
        });
      }
      // Try both ends: the end that sits on an arm axis, running outward.
      const candidates: Array<{ end: typeof ends[0]; other: typeof ends[0] }> = [
        { end: ends[0], other: ends[1] }, { end: ends[1], other: ends[0] },
      ];
      for (const { end, other } of candidates) {
        const dx = other.x - end.x, dz = other.z - end.z;
        const len = Math.hypot(dx, dz);
        if (len < 1e-6) continue;
        for (let i = 0; i < angles.length; i++) {
          const ux = Math.cos(angles[i]), uz = Math.sin(angles[i]);
          const s = (end.x - cx) * ux + (end.z - cz) * uz;
          const perp = Math.abs((end.x - cx) * uz - (end.z - cz) * ux);
          if (s < -CONNECT_TOL || s > reach + CONNECT_TOL || perp > ARM_PERP_TOL) continue;
          const cos = (dx * ux + dz * uz) / len;
          if (Math.acos(Math.max(-1, Math.min(1, cos))) > ARM_ANGLE_TOL) continue;
          hits.push({ arm: i, runId: n.id });
          matchedRuns.add(n.id);
        }
      }
    }

    for (const n of neighbours) {
      if (LINEAR_MEP.has(n.type) && !matchedRuns.has(n.id)) {
        issues.push({
          code: "off-axis-contact", fittingId: f.id, runId: n.id,
          message: `${n.type} '${n.id}' touches fitting '${f.id}' but ends on none of its ${angles.length} arm(s), or leaves an arm at the wrong angle.`,
        });
      }
    }

    for (let i = 0; i < angles.length; i++) {
      const onArm = hits.filter((h) => h.arm === i);
      const equipmentHere = neighbours.some((n) => n.type === "equipment" && pointTouches(
        { x: cx + Math.cos(angles[i]) * reach * 0.5, y: f.params.elevation, z: cz + Math.sin(angles[i]) * reach * 0.5 }, n));
      if (onArm.length === 0 && !equipmentHere) {
        issues.push({ code: "open-arm", fittingId: f.id, arm: i, message: `Fitting '${f.id}' arm ${i} has nothing attached (open port).` });
      } else if (onArm.length > 1) {
        issues.push({
          code: "arm-overlap", fittingId: f.id, arm: i,
          message: `Fitting '${f.id}' arm ${i} has ${onArm.length} runs ending on it (${onArm.map((h) => h.runId).join(", ")}).`,
        });
      }
    }
  }
  void byId;
  return issues;
}
