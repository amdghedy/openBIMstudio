/**
 * Annotation store - persistence, selection, and change events.
 */

import type { Dimension, Tag, TextNote, SectionCallout, DetailCallout } from "./annotations";
import {
  getDimensions, getTags, getNotes, getCallouts,
  setDimensions, setTags, setNotes, setCallouts,
  removeDimension, removeTag,
  allDetailCallouts, setDetailCallouts, clearAllDetailCallouts,
} from "./annotations";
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
  const dimensions: Dimension[] = [];
  const tags: Tag[] = [];
  const notes: TextNote[] = [];
  const callouts: SectionCallout[] = [];
  for (const v of listViews()) {
    for (const d of getDimensions(v.id)) dimensions.push(d);
    for (const t of getTags(v.id)) tags.push(t);
    for (const n of getNotes(v.id)) notes.push(n);
    for (const c of getCallouts(v.id)) callouts.push(c);
  }
  // Detail callouts / items sweep every record, not only those bound
  // to a listed view: a callout whose parent was deleted (or an item
  // whose view is mid-restore) is still project data and must not be
  // dropped by a save.
  return {
    dimensions, tags, notes, callouts,
    detailCallouts: allDetailCallouts(),
    detailItems: allDetailItems(),
    updatedAt: Date.now(),
  };
}

export function deserializeAll(data: SerializedAnnotations | null | undefined): void {
  for (const v of listViews()) {
    setDimensions(v.id, []);
    setTags(v.id, []);
    setNotes(v.id, []);
    setCallouts(v.id, []);
  }
  clearAllDetailCallouts();
  clearAllDetailItems();
  if (!data) { emit(); return; }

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