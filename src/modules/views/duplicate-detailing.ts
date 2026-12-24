/**
 * Duplicate with Detailing (Batch 2 Wave 3).
 *
 * Plain duplicateView copies the ViewDef, its VG binding (filters
 * included) and its scope-box application, but no annotation. This is
 * the Revit "Duplicate with Detailing" sibling: the same independent
 * copy, plus a deep clone of every view-bound annotation record, rebound
 * to the copy with fresh ids — editing the copy's detailing never moves
 * the original's.
 *
 * What is cloned, per store:
 *  - canonical dims/tags/notes/callouts/detail callouts
 *    (annotations.ts): fresh record and Reference ids, elementId and
 *    callout linkedViewId unchanged (the copy's detail callout still
 *    references the original detail view — only the parent was
 *    duplicated);
 *  - detail items (drafting/detail linework): fresh ids, rebound;
 *  - plan-workspace dims/tags/notes/callouts: deep clone, viewId
 *    rebound, fresh record ids (Batch 2b item 8 — clones previously
 *    shared the source id, so per-view hiding hit both), chainIds
 *    remapped fresh (a cloned chain is its own chain,
 *    not half of the original's). Legacy unbound records are skipped —
 *    they already draw in every plan, so cloning them would double-draw;
 *  - filled/masking/plan regions: new ids via the region store;
 *  - revision clouds bound to the source view (sheet-bound clouds are
 *    never cloned — they belong to their sheet);
 *  - keynote assignments bound to the source view, numbers preserved
 *    exactly (no renumbering; null-view assignments already draw in
 *    every view and are skipped for the same double-draw reason);
 *  - matchlines bound to the source view (null legacy skipped likewise).
 *
 * Duplicating a dependent view clones the detailing it draws — its
 * primary's — into the new independent view.
 *
 * Plan workspace (Batch 2b): a duplicated plan opens bound in the
 * workspace (Project Browser → Open in Plan Workspace), where its
 * cloned annotation is edited as its own record set.
 */
import type { ViewDef } from "./types";
import { annotationSourceViewId, duplicateView, getView } from "./store";
import { cloneCanonicalAnnotationForView } from "./annotations";
import { markAnnotationsChanged, notifyAnnotationChange } from "./annotation-store";
import { planAnnotationSet } from "./plan-annotation-source";
import { freshAnnotationCloneId, type RegistryAnnotationKind } from "./annotation-registry";
import { getRegions, addRegion } from "../filled-regions/types";
import { migrateLegacyRegionsNow } from "./region-migration";
import { listAllClouds, addRevisionCloudDef } from "../revisions/model";
import { getAssignments, assignKeynote } from "../keynotes/types";
import { listMatchlines, addMatchline } from "../matchline/matchline-store";
import { scopeBoxesForView } from "../scope-box/scope-box";
import {
  addDetailItem, getDetailItems, newDetailItemId,
} from "./detail-items";
import { viewTemplatesStore } from "../view-templates/view-templates-store";

export interface DetailingCounts {
  dimensions: number;
  tags: number;
  notes: number;
  callouts: number;
  detailCallouts: number;
  detailItems: number;
  planDimensions: number;
  planTags: number;
  planNotes: number;
  planCallouts: number;
  regions: number;
  clouds: number;
  keynotes: number;
  matchlines: number;
  scopeBoxes: number;
  /** View filters carried by the copied VG binding (localVg.filters). */
  filters: number;
  /** False when no plan-workspace provider is registered (records unreachable). */
  planWorkspaceAvailable: boolean;
}

export interface DuplicateWithDetailingResult {
  view: ViewDef;
  counts: DetailingCounts;
  total: number;
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

let chainSeq = 0;
function freshChainId(): string {
  chainSeq += 1;
  return `c${Date.now().toString(36)}${chainSeq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Clone the plan workspace's own records bound to `srcViewId` onto
 * `dstViewId`, pushing into the live arrays the provider exposes (the
 * same arrays the canvas and the project snapshot read). Returns counts,
 * or null when no provider is registered.
 */
export function clonePlanAnnotationForView(
  srcViewId: string,
  dstViewId: string,
): { dimensions: number; tags: number; notes: number; callouts: number } | null {
  const set = planAnnotationSet();
  if (!set) return null;
  const counts = { dimensions: 0, tags: 0, notes: 0, callouts: 0 };
  if (srcViewId === dstViewId) return counts;
  const chainRemap = new Map<string, string>();
  const dims = set.dims as unknown as Record<string, unknown>[];
  for (const dim of set.dims.slice()) {
    // Legacy unbound records draw in every plan already; cloning one
    // would draw it twice in the copy.
    if (!dim.viewId || dim.viewId !== srcViewId) continue;
    const copy = deepClone(dim) as typeof dim & { chainId?: string };
    copy.viewId = dstViewId;
    // Fresh record id (Batch 2b item 8): clones used to keep the
    // source id, so hiding the copy hid the original (per-view
    // hiding keys on id) and the registry saw duplicate ids.
    copy.id = freshAnnotationCloneId("plan-workspace", "dimension");
    if (copy.chainId) {
      let remapped = chainRemap.get(copy.chainId);
      if (!remapped) {
        remapped = freshChainId();
        chainRemap.set(copy.chainId, remapped);
      }
      copy.chainId = remapped;
    }
    dims.push(copy as unknown as Record<string, unknown>);
    counts.dimensions++;
  }
  const cloneBound = <T extends { viewId?: string; id?: string }>(
    records: readonly T[], kind: "tags" | "notes" | "callouts",
    registryKind: RegistryAnnotationKind,
  ): void => {
    const live = records as unknown as T[];
    for (const rec of records.slice()) {
      if (!rec.viewId || rec.viewId !== srcViewId) continue;
      const copy = deepClone(rec);
      copy.viewId = dstViewId;
      copy.id = freshAnnotationCloneId("plan-workspace", registryKind);
      live.push(copy);
      counts[kind]++;
    }
  };
  cloneBound(set.tags, "tags", "tag");
  cloneBound(set.notes, "notes", "note");
  cloneBound(set.callouts, "callouts", "section-callout");
  return counts;
}

/** Duplicate a view and clone its detailing onto the copy. Null if no such view. */
export function duplicateViewWithDetailing(id: string): DuplicateWithDetailingResult | null {
  const src = getView(id);
  if (!src) return null;
  const srcAnnoId = annotationSourceViewId(id);
  const view = duplicateView(id);
  if (!view) return null;
  const dstId = view.id;

  const canonical = cloneCanonicalAnnotationForView(srcAnnoId, dstId);
  const plan = clonePlanAnnotationForView(srcAnnoId, dstId);

  migrateLegacyRegionsNow();
  let regions = 0;
  for (const region of getRegions(srcAnnoId).slice()) {
    const { id: _id, createdAt: _createdAt, legacyUnresolved: _legacy, ...draft } = deepClone(region);
    addRegion({ ...draft, viewId: dstId });
    regions++;
  }

  let clouds = 0;
  for (const cloud of listAllClouds()) {
    if (cloud.viewId !== srcAnnoId || cloud.sheetId !== null) continue;
    addRevisionCloudDef({
      revisionId: cloud.revisionId,
      points: deepClone(cloud.points),
      viewId: dstId,
      sheetId: null,
      note: cloud.note,
    });
    clouds++;
  }

  let keynotes = 0;
  for (const assignment of getAssignments(null).slice()) {
    // Null-view assignments draw in every view; only view-bound ones clone.
    if (assignment.viewId !== srcAnnoId) continue;
    assignKeynote({
      ...deepClone(assignment),
      viewId: dstId,
      // number preserved exactly: assignKeynote only assigns when falsy.
    });
    keynotes++;
  }

  let matchlines = 0;
  for (const record of listMatchlines(srcAnnoId).slice()) {
    addMatchline({
      points: deepClone(record.points),
      elevation: record.elevation,
      leftLabel: record.leftLabel,
      rightLabel: record.rightLabel,
      viewId: dstId,
      visible: record.visible,
    });
    matchlines++;
  }

  // Detail items (drafting/detail linework) clone like regions do:
  // fresh ids, rebound to the copy, deep-copied geometry.
  let detailItems = 0;
  for (const item of getDetailItems(srcAnnoId).slice()) {
    const copy = deepClone(item);
    copy.id = newDetailItemId();
    copy.viewId = dstId;
    addDetailItem(copy);
    detailItems++;
  }

  const counts: DetailingCounts = {
    dimensions: canonical.dimensions,
    tags: canonical.tags,
    notes: canonical.notes,
    callouts: canonical.callouts,
    detailCallouts: canonical.detailCallouts,
    detailItems,
    planDimensions: plan?.dimensions ?? 0,
    planTags: plan?.tags ?? 0,
    planNotes: plan?.notes ?? 0,
    planCallouts: plan?.callouts ?? 0,
    regions,
    clouds,
    keynotes,
    matchlines,
    // duplicateView already applied the source's scope boxes to the copy.
    scopeBoxes: scopeBoxesForView(dstId).length,
    filters: viewTemplatesStore.getViewBinding(dstId).localVg?.filters?.length ?? 0,
    planWorkspaceAvailable: plan !== null,
  };
  const total = counts.dimensions + counts.tags + counts.notes + counts.callouts
    + counts.detailCallouts + counts.detailItems
    + counts.planDimensions + counts.planTags + counts.planNotes + counts.planCallouts
    + counts.regions + counts.clouds + counts.keynotes + counts.matchlines;

  // The clones are project data: dirty the project and tell annotation
  // listeners (Views panel / sheets) to redraw.
  markAnnotationsChanged();
  notifyAnnotationChange();
  return { view, counts, total };
}

/**
 * Human summary of what was copied, for the toast: only the kinds that
 * actually cloned, with counts. Empty detailing says so plainly.
 */
export function detailingSummary(counts: DetailingCounts): string {
  const parts: string[] = [];
  const add = (n: number, singular: string, plural: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? singular : plural}`);
  };
  add(counts.dimensions + counts.planDimensions, "dimension", "dimensions");
  add(counts.tags + counts.planTags, "tag", "tags");
  add(counts.notes + counts.planNotes, "note", "notes");
  add(counts.callouts + counts.planCallouts, "section marker", "section markers");
  add(counts.detailCallouts, "detail callout", "detail callouts");
  add(counts.detailItems, "detail item", "detail items");
  add(counts.regions, "region", "regions");
  add(counts.clouds, "revision cloud", "revision clouds");
  add(counts.keynotes, "keynote", "keynotes");
  add(counts.matchlines, "matchline", "matchlines");
  add(counts.scopeBoxes, "scope box application", "scope box applications");
  add(counts.filters, "view filter", "view filters");
  if (!parts.length) return "no view-bound detailing to copy";
  return `copied ${parts.join(", ")}`;
}
