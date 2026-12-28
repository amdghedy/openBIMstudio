/**
 * Registers the in-memory module stores that travel with the project file.
 * Loaded lazily by projects.ts on save and on open.
 */
import { registerModuleState } from "./module-state";
import { exportCadSheetViewsState, importCadSheetViewsState } from "../sheets/cad-sheet-view";
import { exportGroupsState, importGroupsState } from "../model-groups/types";
import { exportScopeBoxState, importScopeBoxState } from "../scope-box/scope-box";
import { exportViewFiltersState, importViewFiltersState } from "../view-filters/view-filters";
import { exportKeynotesState, importKeynotesState } from "../keynotes/types";
import { exportMatchlinesState, importMatchlinesState, resetMatchlinesState } from "../matchline/matchline-store";
import { designOptionsStore } from "../design-options/design-options";
import { phasesStore } from "../phases/phases";
import { exportWorksetsState, importWorksetsState } from "../worksets/worksets";
import { exportCropState, importCropState } from "../../features/crop-region";
import { exportBrowserSchemesState, importBrowserSchemesState } from "../../features/project-browser-schemes";
import { refPlanesStore } from "../ref-planes/ref-planes";
import { objectStylesStore } from "../object-styles/store";
import { fillPatternsStore } from "../fill-patterns/store";
import {
  getMaterialsForSave, loadMaterialsFromProject,
} from "../materials/materials";
import {
  serializeDimensionTypes, restoreDimensionTypes, resetDimensionTypes,
} from "../views/dimension-types";
import {
  serializeTextTypes, restoreTextTypes, resetTextTypes,
} from "../views/text-types";
import {
  serializeTagTypes, restoreTagTypes, resetTagTypes,
} from "../views/tag-types";

const nonEmpty = (v: unknown): unknown => (Array.isArray(v) ? (v.length ? v : undefined) : v);

let registered = false;
export function registerProjectModuleStates(): void {
  if (registered) return;
  registered = true;
  registerModuleState("cadSheetViews", {
    serialize: () => exportCadSheetViewsState(),
    restore: (v: unknown) => importCadSheetViewsState(v),
    reset: () => importCadSheetViewsState(null),
  });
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
  // Dimension types (Batch 5 Wave 1): named types travel with the
  // project; an all-seed registry serializes to nothing and reseeds.
  registerModuleState("dimensionTypes", {
    serialize: () => serializeDimensionTypes(),
    restore: (d) => restoreDimensionTypes(d),
    reset: () => resetDimensionTypes(),
  });
  // Text types (Batch 5 Wave 2): named types travel with the
  // project; an all-seed registry serializes to nothing and reseeds.
  registerModuleState("textTypes", {
    serialize: () => serializeTextTypes(),
    restore: (d) => restoreTextTypes(d),
    reset: () => resetTextTypes(),
  });
  // Tag types (Batch 5 Wave 3): named types travel with the
  // project; an all-seed registry serializes to nothing and reseeds.
  registerModuleState("tagTypes", {
    serialize: () => serializeTagTypes(),
    restore: (d) => restoreTagTypes(d),
    reset: () => resetTagTypes(),
  });
  registerModuleState("cropRegions", { serialize: exportCropState, restore: importCropState, reset: () => importCropState(null) });
  registerModuleState("worksets", { serialize: exportWorksetsState, restore: importWorksetsState, reset: () => importWorksetsState(null) });
  // Browser organisation schemes (Batch 8 Wave 3, audit 73): custom
  // schemes + the active scheme travel with the project document.
  registerModuleState("browserSchemes", { serialize: exportBrowserSchemesState, restore: importBrowserSchemesState, reset: () => importBrowserSchemesState(null) });
}
