/**
 * Annotation store - persistence, selection, and change events.
 */

import type { Dimension, Tag, TextNote, SectionCallout, DetailCallout } from "./annotations";
import {
  getNotes,
  setDimensions, setTags, setNotes, setCallouts,
  removeDimension, removeTag,
  allDetailCallouts, setDetailCallouts,
  allDimensions, allTags, allNotes, allCallouts,
  clearAllCanonicalAnnotations,
} from "./annotations";
import {
  collectAnnotationRegistry, migrateAnnotationCollections,
  type AnnotationMigrationReport, type AnnotationRegistry,
} from "./annotation-registry";
import { planAnnotationSet } from "./plan-annotation-source";
import { listViews } from "./store";
import {
  allDetailItems, clearAllDetailItems, removeDetailItem, setDetailItems,
  type DetailItem,
} from "./detail-items";
import { notifyModuleStateChanged } from "../projects/module-state";

const STORAGE_KEY = "obs.views.annotations.v1";

export type AnnotationKind =
  | "dimension" | "tag" | "note" | "detail-item"
  // Batch 5 Wave 4 pseudo-records: a section/elevation/callout
  // marker (id = marker key, viewId = the view it is shown in, for
  // per-view hiding) and a revision cloud (id = cloud id). They are
  // selectable for their context menus; Delete never removes them
  // through deleteAnnotation (hiding is the marker operation, and
  // clouds delete from Revision Settings).
  | "marker" | "cloud";

export interface AnnotationRef {
  kind: AnnotationKind;
  id: string;
  viewId: string;
}

export interface SerializedAnnotations {
  dimensions: Dimension[];
  tags: Tag[];
  notes: TextNote[];
  /** Section markers. Absent in payloads saved before markers were persisted. */
  callouts?: SectionCallout[];
  /** Detail callouts (Batch 3). Absent in older payloads. */
  detailCallouts?: DetailCallout[];
  /** Drafting/detail linework (Batch 3). Absent in older payloads. */
  detailItems?: DetailItem[];
  updatedAt: number;
}

let selection: AnnotationRef | null = null;
const listeners = new Set<() => void>();
let booted = false;

function emit(): void {
  for (const cb of listeners) {
    try { cb(); } catch { /* */ }
  }
}

/**
 * Mark the project dirty after an annotation mutation. Annotations are
 * project data (serialized into the document on save), so a mutation
 * that does not dirty the project can be lost to autosave never running.
 * Selection changes deliberately do NOT call this. The dimension/tag/
 * note/callout mutators live in ./annotations and emit nothing; their
 * callers should call this hook after mutating (deleteAnnotation does).
 */
export function markAnnotationsChanged(): void {
  notifyModuleStateChanged();
}

export function onAnnotationChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Tell every listener the annotation display changed. Commands that change
 *  what the annotation layer draws (grid bubbles, matchlines) call this so the
 *  Views panel and the sheets redraw with the drawing. */
export function notifyAnnotationChange(): void { emit(); }

export function getSelection(): AnnotationRef | null { return selection; }

export function setSelection(ref: AnnotationRef | null): void {
  const wasSame =
    (ref === null && selection === null) ||
    (ref !== null && selection !== null &&
      ref.kind === selection.kind && ref.id === selection.id);
  if (wasSame) return;
  selection = ref;
  emit();
}

export function clearSelection(): void {
  if (selection) { selection = null; emit(); }
}

export function serializeAll(): SerializedAnnotations {
  // Sweep EVERY record, not only those bound to a listed view
  // (Batch 2b item 8): a dimension/tag/note/callout whose view was
  // deleted (or is mid-restore) is still project data — iterating
  // listViews() here silently dropped it on save, while detail
  // callouts/items already swept all. No silent drops.
  const out: SerializedAnnotations = {
    dimensions: allDimensions(),
    tags: allTags(),
    notes: allNotes(),
    callouts: allCallouts(),
    detailCallouts: allDetailCallouts(),
    detailItems: allDetailItems(),
    updatedAt: Date.now(),
  };
  warnOnDivergence(out);
  return out;
}

/**
 * Divergence guard (Batch 2b item 8): the canonical registry over
 * both populations (this store + the Plan Workspace provider), with
 * counts and issues. After migration the only expected issues are
 * unknown-view orphans (kept deliberately) and a section cut recorded
 * in both stores (draws twice — reported, never auto-deleted: which
 * copy the user meant is not ours to guess).
 */
export function annotationDivergenceReport(): AnnotationRegistry {
  const plan = planAnnotationSet();
  return collectAnnotationRegistry(
    {
      canonical: {
        dimensions: allDimensions(), tags: allTags(), notes: allNotes(),
        callouts: allCallouts(), detailCallouts: allDetailCallouts(),
        detailItems: allDetailItems(),
      },
      plan: plan
        ? { dims: plan.dims, tags: plan.tags, notes: plan.notes, callouts: plan.callouts }
        : null,
    },
    { knownViewIds: new Set(listViews().map((v) => v.id)) },
  );
}

let lastDivergenceSignature = "";
function warnOnDivergence(canonical: SerializedAnnotations): void {
  try {
    const plan = planAnnotationSet();
    if (!plan) return; // panel never loaded: nothing to diverge from
    const { issues, counts } = collectAnnotationRegistry({
      canonical,
      plan: { dims: plan.dims, tags: plan.tags, notes: plan.notes, callouts: plan.callouts },
    });
    // unknown-view is not checked here (no view list cost on save)
    // and duplicate-section-marker is a user-visible double draw:
    // both belong in the report, neither blocks the save.
    const signature = issues.map((i) => `${i.kind}:${i.detail}`).join("|");
    if (signature && signature !== lastDivergenceSignature) {
      console.warn(
        `[annotation-registry] ${issues.length} divergence issue(s) across `
        + `${counts.total} annotation record(s) `
        + `(canonical ${counts.canonical}, plan-workspace ${counts.planWorkspace}):`,
        issues.map((i) => i.detail),
      );
    }
    lastDivergenceSignature = signature;
  } catch { /* guard must never break a save */ }
}

/** Identity repairs from the last deserializeAll migration, if any. */
let lastMigration: AnnotationMigrationReport | null = null;
export function lastAnnotationMigrationReport(): AnnotationMigrationReport | null {
  return lastMigration;
}

export function deserializeAll(data: SerializedAnnotations | null | undefined): void {
  // Clear EVERY record incl. orphan-view ones: clearing only listed
  // views leaked the previous project's orphans into this one.
  clearAllCanonicalAnnotations();
  clearAllDetailItems();
  lastMigration = null;
  if (!data) { emit(); return; }

  // Lossless identity migration (Batch 2b item 8): legacy records
  // without ids are adopted with deterministic stamps, duplicate ids
  // rekeyed, counts in = counts out, every repair reported. The plan
  // side migrates in projects.ts where its snapshot is loaded.
  const migrated = migrateAnnotationCollections({ canonical: data });
  lastMigration = migrated.report;
  if (migrated.report.stamped || migrated.report.rekeyed
    || migrated.report.issues.length) {
    console.warn(
      `[annotation-registry] canonical migration: `
      + `${migrated.report.input.canonical} record(s) in, `
      + `${migrated.report.output.canonical} out, `
      + `${migrated.report.stamped} stamped, `
      + `${migrated.report.rekeyed} rekeyed`,
      migrated.report.issues,
    );
  }
  data = {
    dimensions: migrated.canonical.dimensions as Dimension[],
    tags: migrated.canonical.tags as Tag[],
    notes: migrated.canonical.notes as TextNote[],
    callouts: migrated.canonical.callouts as SectionCallout[],
    detailCallouts: migrated.canonical.detailCallouts as DetailCallout[],
    detailItems: migrated.canonical.detailItems as DetailItem[],
    updatedAt: data.updatedAt,
  };

  const dims = new Map<string, Dimension[]>();
  const tags = new Map<string, Tag[]>();
  const notes = new Map<string, TextNote[]>();
  const callouts = new Map<string, SectionCallout[]>();

  for (const d of data.dimensions ?? []) {
    const arr = dims.get(d.viewId) ?? [];
    arr.push(d);
    dims.set(d.viewId, arr);
  }
  for (const t of data.tags ?? []) {
    const arr = tags.get(t.viewId) ?? [];
    arr.push(t);
    tags.set(t.viewId, arr);
  }
  for (const n of data.notes ?? []) {
    const arr = notes.get(n.viewId) ?? [];
    arr.push(n);
    notes.set(n.viewId, arr);
  }

  for (const c of data.callouts ?? []) {
    const arr = callouts.get(c.viewId) ?? [];
    arr.push(c);
    callouts.set(c.viewId, arr);
  }

  for (const [viewId, arr] of dims) setDimensions(viewId, arr);
  for (const [viewId, arr] of tags) setTags(viewId, arr);
  for (const [viewId, arr] of notes) setNotes(viewId, arr);
  for (const [viewId, arr] of callouts) setCallouts(viewId, arr);

  const detailCallouts = new Map<string, DetailCallout[]>();
  for (const c of data.detailCallouts ?? []) {
    const arr = detailCallouts.get(c.viewId) ?? [];
    arr.push(c);
    detailCallouts.set(c.viewId, arr);
  }
  for (const [viewId, arr] of detailCallouts) setDetailCallouts(viewId, arr);

  const detailItems = new Map<string, DetailItem[]>();
  for (const item of data.detailItems ?? []) {
    const arr = detailItems.get(item.viewId) ?? [];
    arr.push(item);
    detailItems.set(item.viewId, arr);
  }
  for (const [viewId, arr] of detailItems) setDetailItems(viewId, arr);

  emit();
}

export function saveToLocalStorage(): void {
  try {
    const data = serializeAll();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    console.warn("[annotation-store] save failed", err);
  }
}

export function loadFromLocalStorage(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as SerializedAnnotations;
    deserializeAll(parsed);
  } catch (err) {
    console.warn("[annotation-store] load failed", err);
  }
}

export function deleteAnnotation(ref: AnnotationRef): boolean {
  switch (ref.kind) {
    case "dimension":
      removeDimension(ref.viewId, ref.id);
      break;
    case "tag":
      removeTag(ref.viewId, ref.id);
      break;
    case "note":
      removeNoteById(ref.viewId, ref.id);
      break;
    case "detail-item":
      removeDetailItem(ref.viewId, ref.id);
      break;
    case "marker":
    case "cloud":
      return false;
  }
  if (selection && selection.kind === ref.kind && selection.id === ref.id) {
    selection = null;
  }
  // No localStorage write here: the snapshot under STORAGE_KEY is global
  // (not per-project) and nothing reads it back — project persistence
  // (serializeAll/deserializeAll via projects.ts) is the record. The old
  // saveToLocalStorage() call only maintained an orphan snapshot that a
  // future boot could have resurrected into the wrong project.
  emit();
  markAnnotationsChanged();
  return true;
}

function removeNoteById(viewId: string, id: string): void {
  const arr = getNotes(viewId).filter((n) => n.id !== id);
  setNotes(viewId, arr);
}

/**
 * Deliberately NOT wired (Batch 0b fix 5): annotations already persist
 * inside the project file, while this localStorage snapshot is global
 * across projects and emit coverage is incomplete (the annotation
 * mutators are silent), so booting it would resurrect another project's
 * annotations into the open one. Do not call without making the
 * snapshot per-project first.
 */
export function bootAnnotationStore(): void {
  if (booted) return;
  booted = true;
  loadFromLocalStorage();
  onAnnotationChange(() => saveToLocalStorage());
  console.log("[annotation-store] ready");
}