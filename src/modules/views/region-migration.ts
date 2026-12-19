/**
 * Legacy region-key migration, wired to the real level/view stores.
 *
 * Regions used to be keyed `plan:<levelName>` in the plan workspace,
 * while every sheet surface names a view by its ViewDef id — so regions
 * never reached the sheet, and a plan region's cut plane never reached
 * the plan generator. This maps a legacy level name to that level's
 * plan view (created on demand, exactly as opening the level in the
 * workspace creates it) and rekeys the records.
 *
 * Called from the annotation layer and the plan generator before they
 * read regions, so migration happens whichever surface draws first —
 * including a sheet opened before the plan workspace ever was. Cheap
 * when nothing is legacy: one key scan, no view creation.
 */
import { listAvailableLevels } from "../drawings/plan-generator";
import { hasLegacyRegionKeys, migrateLegacyRegionKeys } from "../filled-regions/types";
import { ensurePlanViewForLevel } from "./store";

export function migrateLegacyRegionsNow(): { migrated: number; unresolved: number } {
  if (!hasLegacyRegionKeys()) return { migrated: 0, unresolved: 0 };
  const levels = listAvailableLevels();
  return migrateLegacyRegionKeys((levelName) => {
    const level = levels.find((l) => l.name === levelName)
      ?? levels.find((l) => l.name.trim().toLowerCase() === levelName.trim().toLowerCase());
    return level ? ensurePlanViewForLevel(level).id : null;
  });
}
