/**
 * Live-store side of Transfer Project Standards / documentation
 * templates (Batch 8 Wave 4, audit 76).
 *
 * The pure merge (./transfer-standards) works on a snapshot; this
 * module builds that snapshot from the live stores exactly as a save
 * does, and pushes a merged snapshot back through each store's own
 * restore path — the same normalisers a project open uses, so a
 * transferred standard is validated the way a loaded one is. After
 * applying, the snapshot is re-extracted and counts compared: if a
 * store's normaliser dropped entries the merge expected to land,
 * that is reported as an issue instead of a clean success.
 */
import {
  notifyModuleStateChanged,
  restoreModuleStateKeys,
  serializeModuleState,
} from "../projects/module-state";
import { registerProjectModuleStates } from "../projects/module-state-providers";
import { serializeDocumentation } from "../documentation/documentation-persistence";
import { viewTemplatesStore } from "../view-templates/view-templates-store";
import { restoreSchedules } from "../schedules/schedule-store";
import { setRevisionSettings, type RevisionSettings } from "../revisions/model";
import { getSheetsForSave, loadSheetsFromProject } from "../sheets/sheets";
import type {
  CadLayerMappingDef, PrintSetDef, PrintSettingsDef, SheetDef,
  SheetListDef, TitleblockDef, ViewportTypeDef,
} from "../projects/types";
import { restoreViews } from "../views/store";
import {
  categoryById, categoryCount, extractStandards, mergeStandards,
  STANDARDS_CATEGORIES,
  type ConflictPolicy, type DocumentationTemplate, type MergeResult,
  type StandardsBag, type StandardsSnapshot,
} from "./transfer-standards";

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The current project's standards-relevant sections, flushed from the
 * live stores the way writeProject flushes them on save. Levels are
 * the caller's (they live in the authoring feature).
 */
export function currentStandardsSnapshot(levels?: unknown): StandardsSnapshot {
  registerProjectModuleStates();
  const sheets = getSheetsForSave();
  return {
    moduleState: serializeModuleState() ?? {},
    documentation: serializeDocumentation() as unknown as Rec,
    titleblocks: sheets.titleblocks,
    viewportTypes: sheets.viewportTypes,
    sheetLists: sheets.sheetLists,
    printSets: sheets.printSets,
    printSettings: sheets.printSettings,
    cadLayerMapping: sheets.cadLayerMapping,
    sheets: sheets.sheets,
    levels,
  };
}

/** Snapshot of another saved project document (transfer source). */
export function snapshotFromProjectDoc(doc: Rec): StandardsSnapshot {
  return {
    moduleState: isRecord(doc.moduleState) ? doc.moduleState : {},
    documentation: isRecord(doc.documentation) ? doc.documentation : undefined,
    titleblocks: doc.titleblocks,
    viewportTypes: doc.viewportTypes,
    sheetLists: doc.sheetLists,
    printSets: doc.printSets,
    printSettings: doc.printSettings,
    cadLayerMapping: doc.cadLayerMapping,
    sheets: doc.sheets,
    levels: doc.levels,
  };
}

export interface ApplyResult {
  issues: string[];
}

/**
 * Push the touched groups of a merged snapshot into the live stores.
 * `sheetsOverride` replaces the sheet list itself (template seeding);
 * a plain transfer keeps the current sheets and only restyles the
 * family around them.
 */
export function applyMergedStandards(
  merged: MergeResult,
  opts: { sheetsOverride?: unknown } = {},
): ApplyResult {
  const issues: string[] = [];
  const snap = merged.snapshot;
  const touched = merged.touched;

  if (touched.moduleStateKeys.length) {
    registerProjectModuleStates();
    const r = restoreModuleStateKeys(snap.moduleState ?? {}, touched.moduleStateKeys);
    issues.push(...r.issues);
  }
  if (touched.viewTemplates) {
    const doc = isRecord(snap.documentation) ? snap.documentation : {};
    const vt = isRecord(doc.viewTemplates) ? doc.viewTemplates : {};
    // Bindings are the target project's own views; only the template
    // definitions were merged, so the live bindings go back unchanged.
    const bindings = viewTemplatesStore.serialize().bindings;
    issues.push(...viewTemplatesStore.restoreSnapshot({
      templates: vt.templates, bindings,
    }));
  }
  if (touched.schedules) {
    const doc = isRecord(snap.documentation) ? snap.documentation : {};
    const sch = isRecord(doc.schedules) ? doc.schedules : {};
    const r = restoreSchedules(sch.definitions);
    issues.push(...r.issues);
    if (!r.applied) issues.push("schedule definitions were not applied");
  }
  if (touched.revisionScheme) {
    const doc = isRecord(snap.documentation) ? snap.documentation : {};
    const rev = isRecord(doc.revisions) ? doc.revisions : {};
    if (isRecord(rev.settings)) {
      // Scheme only: existing revision labels are history and are not
      // relabelled by a standards transfer.
      setRevisionSettings(rev.settings as unknown as RevisionSettings);
    }
  }
  if (touched.sheetsFamily || opts.sheetsOverride !== undefined) {
    const live = getSheetsForSave();
    loadSheetsFromProject(
      (opts.sheetsOverride !== undefined
        ? opts.sheetsOverride : live.sheets) as SheetDef[] | undefined,
      (snap.titleblocks ?? live.titleblocks) as TitleblockDef[],
      (snap.viewportTypes ?? live.viewportTypes) as ViewportTypeDef[],
      (snap.sheetLists ?? live.sheetLists) as SheetListDef[],
      (snap.printSets ?? live.printSets) as PrintSetDef[],
      (snap.printSettings ?? live.printSettings) as PrintSettingsDef,
      (snap.cadLayerMapping ?? live.cadLayerMapping) as CadLayerMappingDef,
    );
  }

  // Verify what landed: re-extract and compare counts per merged
  // category. A store normaliser dropping entries is named, not hidden.
  const landed = extractStandards(currentStandardsSnapshot());
  const expected = extractStandards(snap);
  for (const catReport of merged.report.categories) {
    const cat = categoryById(catReport.id);
    if (!cat) continue;
    const want = categoryCount(cat, expected[cat.id]);
    const got = categoryCount(cat, landed[cat.id]);
    // Seed-restoring stores may legitimately hold MORE than the merged
    // snapshot (seeds re-added); fewer means entries were dropped.
    if (got < want) {
      issues.push(
        `${cat.label}: ${want - got} of ${want} entr${want - got === 1 ? "y" : "ies"} did not survive the store's validation`);
    }
  }

  notifyModuleStateChanged(); // mark the project dirty for autosave
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:vg-changed", {
        detail: { viewId: null, viewIds: [], standardsTransferred: true },
      }));
    }
  } catch { /* repaint is best-effort; the data landed */ }
  return { issues };
}

/**
 * Transfer selected categories from a source bag into the current
 * project. Validation happens in mergeStandards before anything is
 * applied; an invalid bag throws and nothing changes.
 */
export function transferIntoCurrentProject(
  bag: StandardsBag,
  selected: readonly string[],
  policy: ConflictPolicy,
): { merged: MergeResult; issues: string[] } {
  const merged = mergeStandards(bag, currentStandardsSnapshot(), selected, policy);
  const { issues } = applyMergedStandards(merged);
  return { merged, issues };
}

export interface TemplateApplyResult {
  issues: string[];
  viewsApplied: number;
  sheetsApplied: number;
}

/**
 * Seed a just-created project from a documentation template. Runs
 * after createProject's resets, so the merge target is the seed
 * state and overwrite is the right policy: the template's standards
 * are the project's standards. Levels are applied by the caller
 * (authoring feature) from template.levels.
 */
export function applyDocumentationTemplate(
  template: DocumentationTemplate,
): TemplateApplyResult {
  const issues: string[] = [];
  const selected = STANDARDS_CATEGORIES.map((c) => c.id);
  const merged = mergeStandards(
    template.standards, currentStandardsSnapshot(), selected, "overwrite",
    { keepPrintSetSheets: !!template.sheets?.length },
  );
  let viewsApplied = 0;
  if (template.views?.length) {
    const r = restoreViews(JSON.parse(JSON.stringify(template.views)));
    viewsApplied = r.count;
    issues.push(...r.issues);
    if (!r.applied) issues.push("template views were not applied");
  }
  const { issues: applyIssues } = applyMergedStandards(merged, {
    sheetsOverride: template.sheets
      ? JSON.parse(JSON.stringify(template.sheets)) : undefined,
  });
  issues.push(...applyIssues);
  return {
    issues,
    viewsApplied,
    sheetsApplied: template.sheets?.length ?? 0,
  };
}
