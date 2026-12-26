/**
 * Annotation types — dimensions and tags that live in a VIEW, not in the
 * element model. Every annotation references the element(s) it describes
 * through the Reference system so it follows element motion.
 *
 * Batch 1: add/update/remove mutators mark the project dirty
 * (markAnnotationsChanged) — annotations are project data, and a
 * mutation that never dirtied the project could be lost because
 * autosave never ran. The set* bulk loaders deliberately do not: they
 * are the restore path, and hydration must not dirty the project it
 * just opened.
 */

import type { Reference } from "./references";
import { markAnnotationsChanged } from "./annotation-store";
import { SEED_DIMENSION_TYPES } from "./dimension-types";

export type DimensionKind =
  | "aligned" | "linear" | "angular" | "radial" | "diameter" | "arc"
  | "chain" | "ordinate"
  | "spot-elevation" | "spot-coordinate" | "spot-slope";

export interface DimensionStyle {
  id: string;
  name: string;
  /** Metric paper units (mm/cm/m) or imperial (ft/in) — decimal formatting. */
  unit: "mm" | "cm" | "m" | "ft" | "in";
  precision: number;
  textSizePt: number;
  color: string;
  tick: "diagonal" | "dot" | "arrow";
}

/**
 * The pre-type presets, now seed dimension types (Batch 5 Wave 1):
 * same ids and values, resolved through the dimension-types registry
 * so editing a type restyles only its dimensions. Kept as an export
 * for the creation default; new code reads the registry.
 */
export const DEFAULT_DIM_STYLES: DimensionStyle[] = SEED_DIMENSION_TYPES
  .filter((t) => ["aligned-mm", "eng-mm", "dot-mm", "decimal-m", "imperial-ft"].includes(t.id))
  .map((t) => ({
    id: t.id, name: t.name,
    unit: t.unit as DimensionStyle["unit"],
    precision: t.precision, textSizePt: t.textSizePt,
    color: t.color, tick: t.tick,
  }));

export interface Dimension {
  id: string;
  viewId: string;
  kind: DimensionKind;
  styleId: string;
  ref1: Reference;
  ref2?: Reference;
  vertexRef?: Reference;
  offsetMm: number;
  /** Text override; rendered with the " *" marker (dimension-types). */
  override?: string;
  label?: string;
  createdAt: number;
  /** Moved text: paper-mm offset from the default label position. */
  textOffsetMm?: [number, number];
  /** Locked: references cannot be moved, removed or deleted. */
  locked?: boolean;
  /** Chain (kind "chain"): every reference of the one record, in
   *  drawing order. ref1 mirrors refs[0] for older readers. */
  refs?: Reference[];
  chainKind?: "continuous" | "baseline";
  /** EQ display for a chain: segments read "EQ" while equal, real
   *  numbers when they diverge. Display only — it never constrains
   *  the geometry (that needs dimension-span solver constraints). */
  eq?: boolean;
  /** Per-segment text overrides for a chain, by segment index. */
  segmentOverrides?: Array<string | null>;
  /** Ordinate (kind "ordinate"): axis measured from ref1 (origin)
   *  to ref2 (target). */
  ordinateAxis?: "x" | "z";
  /** Arc (kind "arc"): vertexRef is the centre; true = reflex arc. */
  arcMajor?: boolean;
}

export type TagKind = "category" | "material" | "room" | "custom";

export interface Tag {
  id: string;
  viewId: string;
  ref: Reference;
  kind: TagKind;
  field?: string;
  offsetMm: [number, number];
  leader: boolean;
  leaderShape: "straight" | "curved" | "none";
  rotation: 0 | 90 | 180 | 270;
  override?: string;
  createdAt: number;
  /** Tag type id (tag-types registry, Batch 5 Wave 3). Absent on
   *  pre-type records, which keep their box bubble and kind label
   *  until a type is assigned. */
  typeId?: string;
  /** Per-tag orientation override (else the type's). */
  orientation?: "horizontal" | "vertical";
}

export interface TextNote {
  id: string;
  viewId: string;
  x: number;
  z: number;
  text: string;
  /** Legacy frozen style (pre-type records). When `typeId` is set the
   *  text type governs size/colour/alignment and these are the
   *  placement-time snapshot only (Batch 5 Wave 2). */
  sizePt: number;
  color: string;
  rotation: number;
  anchor: "start" | "middle" | "end";
  /** Text type id (text-types registry). Absent on pre-type records,
   *  which keep their frozen style until a type is assigned. */
  typeId?: string;
  /** Per-note alignment override (else the type's). */
  align?: "left" | "centre" | "right";
  /** Wrap width, paper mm. Absent = unwrapped. */
  widthMm?: number;
  /** Leader: arrow from the text to a target point. */
  leader?: boolean;
  /** Target point for the leader arrow (world x, z). */
  leaderTarget?: [number, number];
  /** Leader line shape. */
  leaderShape?: "straight" | "curved" | "elbow";
  /** Optional arrowhead at the target end (legacy boolean; the
   *  leaderArrow style below supersedes it when set). */
  arrowhead?: boolean;
  /** Leader arrow style override (else the text type's). */
  leaderArrow?: "arrow" | "dot" | "none";
}

/** Section callout mark — appears on a plan view indicating a section cut.
 *  Shows an arrow direction + section ID label (e.g. "Section A-A").
 */
export interface SectionCallout {
  id: string;
  viewId: string;
  /** Cut line start point (world x, z). */
  start: [number, number];
  /** Cut line end point (world x, z). */
  end: [number, number];
  /** Direction the section looks toward: "left" or "right" of the cut line. */
  direction: "left" | "right";
  /** Section label (e.g. "A", "B", "1", "2"). */
  label: string;
  /** Optional: linked section view ID (for clickable navigation). */
  linkedViewId?: string;
  /** Display color. */
  color: string;
  createdAt: number;
}

/**
 * Detail callout mark — appears on a parent plan / ceiling plan,
 * framing the region a detail view crops, with a bubble carrying the
 * cross-reference to where that detail sits on a sheet (Batch 3
 * Wave 1). Canonical only: the Plan Workspace draws these records, it
 * does not keep a second copy (unlike section markers, whose plan
 * record predates the canonical store).
 */
export interface DetailCallout {
  id: string;
  /** Parent view the callout is drawn on. */
  viewId: string;
  /** Framed region in the parent frame: x = minX, y = minZ (world m). */
  region: { x: number; y: number; w: number; h: number };
  /** The detail view this callout created / references. */
  linkedViewId: string;
  color: string;
  createdAt: number;
}

/**
 * The cross-reference a detail callout bubble carries, derived at
 * render time from sheet placement (never stored, so moving the
 * detail to another sheet renumbers the callout for free):
 *  - placed: "N / SHEETNO" (detail number on that sheet / sheet no.);
 *  - unplaced: the detail view's name;
 *  - linked view deleted: "detail deleted" (the callout stays, dashed,
 *    so the hole in the set is visible rather than silent).
 * Pure over its inputs so every surface derives the same label.
 */
export function detailCalloutLabel(
  callout: Pick<DetailCallout, "linkedViewId">,
  sheets: ReadonlyArray<{
    number: string;
    viewports?: ReadonlyArray<{ viewId: string; detailNumber?: number }>;
  }>,
  viewName: (viewId: string) => string | null,
): { text: string; placed: boolean; deleted: boolean } {
  const name = viewName(callout.linkedViewId);
  if (name === null) return { text: "detail deleted", placed: false, deleted: true };
  for (const sheet of sheets) {
    const vp = (sheet.viewports ?? []).find((v) => v.viewId === callout.linkedViewId);
    if (vp) {
      const n = typeof vp.detailNumber === "number" && vp.detailNumber > 0
        ? vp.detailNumber
        : 1;
      return { text: `${n} / ${sheet.number}`, placed: true, deleted: false };
    }
  }
  return { text: name, placed: false, deleted: false };
}

const dimensionsByView = new Map<string, Dimension[]>();
const tagsByView = new Map<string, Tag[]>();
const notesByView = new Map<string, TextNote[]>();
const calloutsByView = new Map<string, SectionCallout[]>();
const detailCalloutsByView = new Map<string, DetailCallout[]>();

export function getDimensions(viewId: string): Dimension[] { return dimensionsByView.get(viewId) ?? []; }

/** Every canonical record, whatever view it names — the persistence
 *  sweep (Batch 2b item 8). serializeAll used to iterate listViews()
 *  only, so a record bound to a deleted/unknown view was silently
 *  dropped on save; detail callouts/items already swept all. */
export function allDimensions(): Dimension[] {
  const out: Dimension[] = [];
  for (const arr of dimensionsByView.values()) out.push(...arr);
  return out;
}
export function allTags(): Tag[] {
  const out: Tag[] = [];
  for (const arr of tagsByView.values()) out.push(...arr);
  return out;
}
export function allNotes(): TextNote[] {
  const out: TextNote[] = [];
  for (const arr of notesByView.values()) out.push(...arr);
  return out;
}
export function allCallouts(): SectionCallout[] {
  const out: SectionCallout[] = [];
  for (const arr of calloutsByView.values()) out.push(...arr);
  return out;
}

/** Drop every canonical record incl. orphan-view ones (restore path:
 *  clearing only listed views leaked the previous project's orphan
 *  records into the next project). Detail items clear separately. */
export function clearAllCanonicalAnnotations(): void {
  dimensionsByView.clear();
  tagsByView.clear();
  notesByView.clear();
  calloutsByView.clear();
  detailCalloutsByView.clear();
}

/** Move every canonical record from one view id to another (seeded
 *  duplicate plan merged into the canonical plan). Counts preserved;
 *  records keep their ids, only viewId changes. Returns records moved. */
export function rekeyCanonicalAnnotationViewId(from: string, to: string): number {
  if (from === to) return 0;
  let moved = 0;
  for (const map of [dimensionsByView, tagsByView, notesByView, calloutsByView, detailCalloutsByView] as Map<string, { viewId: string }[]>[]) {
    const arr = map.get(from);
    if (!arr?.length) continue;
    for (const r of arr) r.viewId = to;
    map.set(to, [...(map.get(to) ?? []), ...arr]);
    map.delete(from);
    moved += arr.length;
  }
  return moved;
}

export function setDimensions(viewId: string, arr: Dimension[]): void {
  if (arr.length) dimensionsByView.set(viewId, arr.slice());
  else dimensionsByView.delete(viewId);
}

export function updateDimension(viewId: string, id: string, patch: Partial<Dimension>): boolean {
  const arr = dimensionsByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((d) => d.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch };
  markAnnotationsChanged();
  return true;
}
export function addDimension(d: Dimension): Dimension {
  const arr = dimensionsByView.get(d.viewId) ?? [];
  arr.push(d);
  dimensionsByView.set(d.viewId, arr);
  markAnnotationsChanged();
  return d;
}
export function removeDimension(viewId: string, id: string): void {
  const arr = dimensionsByView.get(viewId);
  if (!arr) return;
  dimensionsByView.set(viewId, arr.filter((d) => d.id !== id));
  markAnnotationsChanged();
}

export function getTags(viewId: string): Tag[] { return tagsByView.get(viewId) ?? []; }

export function setTags(viewId: string, arr: Tag[]): void {
  if (arr.length) tagsByView.set(viewId, arr.slice());
  else tagsByView.delete(viewId);
}

export function updateTag(viewId: string, id: string, patch: Partial<Tag>): boolean {
  const arr = tagsByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((t) => t.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch };
  markAnnotationsChanged();
  return true;
}
export function addTag(t: Tag): Tag {
  const arr = tagsByView.get(t.viewId) ?? [];
  arr.push(t);
  tagsByView.set(t.viewId, arr);
  markAnnotationsChanged();
  return t;
}
export function removeTag(viewId: string, id: string): void {
  const arr = tagsByView.get(viewId);
  if (!arr) return;
  tagsByView.set(viewId, arr.filter((t) => t.id !== id));
  markAnnotationsChanged();
}

export function getNotes(viewId: string): TextNote[] { return notesByView.get(viewId) ?? []; }

export function setNotes(viewId: string, arr: TextNote[]): void {
  if (arr.length) notesByView.set(viewId, arr.slice());
  else notesByView.delete(viewId);
}

export function updateNote(viewId: string, id: string, patch: Partial<TextNote>): boolean {
  const arr = notesByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((n) => n.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch };
  markAnnotationsChanged();
  return true;
}
export function addNote(n: TextNote): TextNote {
  const arr = notesByView.get(n.viewId) ?? [];
  arr.push(n);
  notesByView.set(n.viewId, arr);
  markAnnotationsChanged();
  return n;
}

// ─── Section callouts ──────────────────────────────────────────────────

export function getCallouts(viewId: string): SectionCallout[] {
  return calloutsByView.get(viewId) ?? [];
}

export function setCallouts(viewId: string, arr: SectionCallout[]): void {
  if (arr.length) calloutsByView.set(viewId, arr.slice());
  else calloutsByView.delete(viewId);
}

export function addCallout(c: SectionCallout): SectionCallout {
  const arr = calloutsByView.get(c.viewId) ?? [];
  arr.push(c);
  calloutsByView.set(c.viewId, arr);
  markAnnotationsChanged();
  return c;
}

export function removeCallout(viewId: string, id: string): void {
  const arr = calloutsByView.get(viewId);
  if (!arr) return;
  calloutsByView.set(viewId, arr.filter((c) => c.id !== id));
  markAnnotationsChanged();
}

export function updateCallout(viewId: string, id: string, patch: Partial<SectionCallout>): boolean {
  const arr = calloutsByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((c) => c.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch };
  markAnnotationsChanged();
  return true;
}

// ─── Detail callouts ───────────────────────────────────────────────────

export function getDetailCallouts(viewId: string): DetailCallout[] {
  return detailCalloutsByView.get(viewId) ?? [];
}

/** Every record, whatever view it names — the persistence sweep. */
export function allDetailCallouts(): DetailCallout[] {
  const out: DetailCallout[] = [];
  for (const arr of detailCalloutsByView.values()) out.push(...arr);
  return out;
}

export function setDetailCallouts(viewId: string, arr: DetailCallout[]): void {
  if (arr.length) detailCalloutsByView.set(viewId, arr.slice());
  else detailCalloutsByView.delete(viewId);
}

export function clearAllDetailCallouts(): void {
  detailCalloutsByView.clear();
}

export function addDetailCallout(c: DetailCallout): DetailCallout {
  const arr = detailCalloutsByView.get(c.viewId) ?? [];
  arr.push(c);
  detailCalloutsByView.set(c.viewId, arr);
  markAnnotationsChanged();
  return c;
}

export function removeDetailCallout(viewId: string, id: string): void {
  const arr = detailCalloutsByView.get(viewId);
  if (!arr) return;
  setDetailCallouts(viewId, arr.filter((c) => c.id !== id));
  markAnnotationsChanged();
}

export function updateDetailCallout(
  viewId: string, id: string, patch: Partial<DetailCallout>,
): boolean {
  const arr = detailCalloutsByView.get(viewId);
  if (!arr) return false;
  const i = arr.findIndex((c) => c.id === id);
  if (i < 0) return false;
  arr[i] = { ...arr[i], ...patch };
  markAnnotationsChanged();
  return true;
}

export interface CanonicalCloneCounts {
  dimensions: number;
  tags: number;
  notes: number;
  callouts: number;
  detailCallouts: number;
}

let cloneSeq = 0;
function cloneId(prefix: string): string {
  cloneSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${cloneSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Deep-copy a Reference with a fresh id; elementId (what it measures) is unchanged. */
function cloneReference(ref: Reference): Reference {
  const copy = JSON.parse(JSON.stringify(ref)) as Reference;
  copy.id = cloneId("ref");
  return copy;
}

/**
 * Duplicate with Detailing (Batch 2 Wave 3): deep-clone every canonical
 * record bound to `srcViewId` onto `dstViewId`. Each clone gets a fresh
 * record id and fresh Reference ids, so editing the copy's annotation
 * can never move the original's; element references and a callout's
 * linkedViewId still name the same elements/views. Returns per-kind
 * counts for the caller's honest toast.
 */
export function cloneCanonicalAnnotationForView(
  srcViewId: string,
  dstViewId: string,
): CanonicalCloneCounts {
  const counts: CanonicalCloneCounts = { dimensions: 0, tags: 0, notes: 0, callouts: 0, detailCallouts: 0 };
  if (srcViewId === dstViewId) return counts;
  for (const dim of getDimensions(srcViewId).slice()) {
    const copy = JSON.parse(JSON.stringify(dim)) as Dimension;
    copy.id = cloneId("dim");
    copy.viewId = dstViewId;
    copy.ref1 = cloneReference(dim.ref1);
    if (dim.ref2) copy.ref2 = cloneReference(dim.ref2);
    if (dim.vertexRef) copy.vertexRef = cloneReference(dim.vertexRef);
    if (dim.refs) copy.refs = dim.refs.map((r) => cloneReference(r));
    addDimension(copy);
    counts.dimensions++;
  }
  for (const tag of getTags(srcViewId).slice()) {
    const copy = JSON.parse(JSON.stringify(tag)) as Tag;
    copy.id = cloneId("tag");
    copy.viewId = dstViewId;
    copy.ref = cloneReference(tag.ref);
    addTag(copy);
    counts.tags++;
  }
  for (const note of getNotes(srcViewId).slice()) {
    const copy = JSON.parse(JSON.stringify(note)) as TextNote;
    copy.id = cloneId("note");
    copy.viewId = dstViewId;
    addNote(copy);
    counts.notes++;
  }
  for (const callout of getCallouts(srcViewId).slice()) {
    const copy = JSON.parse(JSON.stringify(callout)) as SectionCallout;
    copy.id = cloneId("callout");
    copy.viewId = dstViewId;
    // linkedViewId deliberately unchanged: the copy's marker still
    // points at the same section view.
    addCallout(copy);
    counts.callouts++;
  }
  for (const callout of getDetailCallouts(srcViewId).slice()) {
    const copy = JSON.parse(JSON.stringify(callout)) as DetailCallout;
    copy.id = cloneId("detail-callout");
    copy.viewId = dstViewId;
    // linkedViewId deliberately unchanged: Duplicate with Detailing
    // copies the parent view, not the detail it references, so the
    // copy's callout still points at the original detail view (and
    // its sheet cross-reference stays truthful). Remapping would
    // only be right if the detail were duplicated in the same
    // operation, which this command does not do.
    addDetailCallout(copy);
    counts.detailCallouts++;
  }
  return counts;
}

/** Generate the next section label letter: A, B, C, ..., Z, AA, AB, ... */
export function nextCalloutLabel(viewId: string, extraMarkers = 0): string {
  // extraMarkers: section markers recorded outside this store for the
  // same view (the plan workspace's own callouts) — they consume letters.
  const count = getCallouts(viewId).length + Math.max(0, extraMarkers);
  if (count < 26) return String.fromCharCode(65 + count); // A-Z
  return String.fromCharCode(65) + String.fromCharCode(65 + count - 26); // AA, AB, ...
}