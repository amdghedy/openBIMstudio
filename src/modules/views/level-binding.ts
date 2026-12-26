/**
 * Level binding for level-scoped views (plan and ceiling/RCP).
 *
 * Dependency-free on purpose: `views/store.ts` and the tests both use it, and
 * the store pulls in the template store, so the decision itself has to be
 * separable to be testable.
 *
 * Why this exists: `createView("rcp", …)` bound every ceiling plan to the
 * literal `level-0` at elevation 0, which resolves to no level in a real
 * project (levels are seeded with generated ids), so every ceiling plan a user
 * created cut 1.2 m above elevation 0 whichever level they were working on.
 * Plan views already had a level-correct builder; ceiling plans now use the
 * same one.
 */
import type { ViewDef, PlanConfig } from "./types";

export interface LevelRef {
  id: string;
  name: string;
  elevation: number;
}

/** Floor plan height band: cut 1.2 m above the level, look up to 2.3 m. */
export const PLAN_CUT_HEIGHT = 1.2;
export const PLAN_TOP_HEIGHT = 2.3;
/** A ceiling plan looks up, so its range has to reach the ceiling. */
export const RCP_TOP_HEIGHT = 3.2;

export function planConfigForLevel(level: LevelRef, kind: "plan" | "rcp"): PlanConfig {
  return {
    levelId: level.id,
    levelElevation: level.elevation,
    cutHeight: PLAN_CUT_HEIGHT,
    topHeight: kind === "rcp" ? RCP_TOP_HEIGHT : PLAN_TOP_HEIGHT,
    bottomDepth: 0,
    viewDepth: 0,
  };
}

export function planViewIdForLevel(level: LevelRef): string {
  return `plan-${level.id}`;
}

export function ceilingViewIdForLevel(level: LevelRef): string {
  return `rcp-${level.id}`;
}

export function planViewNameForLevel(level: LevelRef): string {
  return `${level.name} Plan`;
}

export function ceilingViewNameForLevel(level: LevelRef): string {
  return `${level.name} Ceiling`;
}

/** The level a level-scoped view belongs to, by its name ("Level 1 Plan" / "Level 1 Ceiling"). */
export function matchLevelForViewName(
  viewName: string,
  levels: readonly LevelRef[],
): LevelRef | null {
  const base = viewName.replace(/\s+(Plan|Ceiling)$/i, "").trim().toLowerCase();
  if (!base) return null;
  return levels.find((l) => l.name.trim().toLowerCase() === base) ?? null;
}

/**
 * The ViewDef fields for a level-scoped view, without the store's bookkeeping
 * (timestamps, template assignment). `kind` is "plan" or "rcp".
 */
export function levelScopedViewFields(
  level: LevelRef,
  kind: "plan" | "rcp",
  now: number,
): Pick<ViewDef, "id" | "kind" | "name" | "scale" | "discipline" | "crop" | "plan" | "createdAt" | "updatedAt"> {
  const rcp = kind === "rcp";
  return {
    id: rcp ? ceilingViewIdForLevel(level) : planViewIdForLevel(level),
    kind,
    name: rcp ? ceilingViewNameForLevel(level) : planViewNameForLevel(level),
    scale: 100,
    discipline: "COORD",
    crop: null,
    plan: planConfigForLevel(level, kind),
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * The level a level-scoped view is actually bound to, or null when its stored
 * level id resolves to nothing. A view bound to nothing draws its band at the
 * stored elevation (0 for a view created before level binding existed), which
 * looks like a normal drawing and is why the panel has to say so.
 */
export function boundLevelForView(
  levelId: string | null | undefined,
  levels: readonly LevelRef[],
): LevelRef | null {
  if (!levelId) return null;
  return levels.find((l) => l.id === levelId) ?? null;
}

/** True when a level-scoped view's level id does not resolve. */
export function isUnboundLevelView(
  kind: string,
  levelId: string | null | undefined,
  levels: readonly LevelRef[],
): boolean {
  if (kind !== "plan" && kind !== "rcp") return false;
  return boundLevelForView(levelId, levels) === null;
}
