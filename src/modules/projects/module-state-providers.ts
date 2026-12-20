/**
 * Registers the in-memory module stores that travel with the project file.
 * Loaded lazily by projects.ts on save and on open.
 */
import { registerModuleState } from "./module-state";
import { exportGroupsState, importGroupsState } from "../model-groups/types";
import { exportScopeBoxState, importScopeBoxState } from "../scope-box/scope-box";
import { exportViewFiltersState, importViewFiltersState } from "../view-filters/view-filters";
import { exportKeynotesState, importKeynotesState } from "../keynotes/types";
import { exportMatchlinesState, importMatchlinesState, resetMatchlinesState } from "../matchline/matchline-store";
import { designOptionsStore } from "../design-options/design-options";
import { phasesStore } from "../phases/phases";
import { exportWorksetsState, importWorksetsState } from "../worksets/worksets";
import { exportCropState, importCropState } from "../../features/crop-region";
import { refPlanesStore } from "../ref-planes/ref-planes";
import { objectStylesStore } from "../object-styles/store";
import { fillPatternsStore } from "../fill-patterns/store";
import {
  getMaterialsForSave, loadMaterialsFromProject,
} from "../materials/materials";

const nonEmpty = (v: unknown): unknown => (Array.isArray(v) ? (v.length ? v : undefined) : v);

let registered = false;
export function registerProjectModuleStates(): void {
  if (registered) return;
  registered = true;
  registerModuleState("modelGroups", { serialize: () => nonEmpty(exportGroupsState()), restore: importGroupsState, reset: () => importGroupsState([]) });
  registerModuleState("scopeBoxes", { serialize: () => nonEmpty(exportScopeBoxState()), restore: importScopeBoxState, reset: () => importScopeBoxState([]) });
  registerModuleState("viewFilters", {
    serialize: () => { const s = exportViewFiltersState(); return s.filters.length || s.bindings.length ? s : undefined; },
    restore: importViewFiltersState,
    reset: () => importViewFiltersState(null),
  });
  registerModuleState("keynotes", {
    serialize: () => { const s = exportKeynotesState(); return s.keynotes.length || s.assignments.length || s.tagMode !== "number" ? s : undefined; },
    restore: importKeynotesState,
    reset: () => importKeynotesState(null),
  });
  registerModuleState("designOptions", {
    serialize: () => nonEmpty(designOptionsStore.exportState()),
    restore: (d) => designOptionsStore.importState(d),
    reset: () => designOptionsStore.importState([]),
  });
  registerModuleState("phases", {
    serialize: () => phasesStore.exportState(),
    restore: (d) => phasesStore.importState(d),
    reset: () => phasesStore.importState(null),
  });
  registerModuleState("refPlanes", {
    serialize: () => refPlanesStore.exportState(),
    restore: (d) => refPlanesStore.importState(d),
    reset: () => refPlanesStore.importState(null),
  });
  registerModuleState("matchlines", {
    serialize: () => nonEmpty(exportMatchlinesState()),
    restore: importMatchlinesState,
    reset: resetMatchlinesState,
  });
  registerModuleState("objectStyles", {
    serialize: () => objectStylesStore.serialize(),
    restore: (d) => objectStylesStore.restore(d),
    reset: () => objectStylesStore.reset(),
  });
  registerModuleState("fillPatterns", {
    serialize: () => fillPatternsStore.serialize(),
    restore: (d) => fillPatternsStore.restore(d),
    reset: () => fillPatternsStore.reset(),
  });
  // Material library incl. graphics (Wave 3). Serialize always:
  // the seeded defaults carry ids elements may reference, and a
  // document without the key reseeds instead of leaking.
  registerModuleState("materials", {
    serialize: () => getMaterialsForSave(),
    restore: (d) => loadMaterialsFromProject(d),
    reset: () => loadMaterialsFromProject(undefined),
  });
  registerModuleState("cropRegions", { serialize: exportCropState, restore: importCropState, reset: () => importCropState(null) });
  registerModuleState("worksets", { serialize: exportWorksetsState, restore: importWorksetsState, reset: () => importWorksetsState(null) });
}
