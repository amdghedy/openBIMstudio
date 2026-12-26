/**
 * Per-view annotation visibility (Batch 5 Wave 4).
 *
 * Two independent, view-local hide lists live on the ViewDef
 * (types.ts): `hiddenMarkers` for section / elevation / callout
 * markers, `hiddenAnnotationIds` for annotation records. Hiding is
 * a property of the view being looked at, never of the record: the
 * record (often shared with a primary view, on a dependent) is
 * untouched and draws everywhere else. Every surface that draws
 * annotation for a view consults these helpers with THAT view's id
 * — the annotation layer (Views panel / sheets / SVG / PDF /
 * batch) and the Plan Workspace canvas alike — so a hidden marker
 * cannot reappear on the sheet.
 *
 * Marker keys are stable identities, not positions:
 *  - section marker linked to its section view (canonical or plan
 *    workspace record): `section-view:<linkedViewId>` — one key
 *    covers whichever store holds the marker for that cut;
 *  - unlinked legacy section marker: `section:<recordId>` when the
 *    record has an id, else a content key from label + endpoints
 *    (moving such a marker unhides it — there is no identity to
 *    hold onto, and pretending otherwise would hide the wrong
 *    marker after an edit);
 *  - elevation marker (derived from the elevation ViewDef):
 *    `elevation:<viewId>`;
 *  - detail callout: `callout:<recordId>`.
 *
 * Pure over ViewDef-shaped inputs; the store wrappers at the bottom
 * are the only impure part.
 */
import type { ViewDef } from "./types";
import { getView, updateView } from "./store";
import { sectionMarkerKey } from "./plan-annotation-geometry";

export { sectionMarkerKey };

export interface SectionMarkerLike {
  id?: string;
  linkedViewId?: string;
  label?: string;
  start: [number, number];
  end: [number, number];
}

export function elevationMarkerKey(viewId: string): string {
  return `elevation:${viewId}`;
}

export function calloutMarkerKey(calloutId: string): string {
  return `callout:${calloutId}`;
}

type HideLists = Pick<ViewDef, "hiddenMarkers" | "hiddenAnnotationIds">;

export function hiddenMarkerKeys(view: HideLists | null | undefined): ReadonlySet<string> {
  return new Set(view?.hiddenMarkers ?? []);
}

export function hiddenAnnotationIdSet(
  view: HideLists | null | undefined,
): ReadonlySet<string> {
  return new Set(view?.hiddenAnnotationIds ?? []);
}

/** Combined set for the plan-annotation projection, which filters
 *  records by id and section markers by marker key in one pass. */
export function hiddenKeySet(view: HideLists | null | undefined): ReadonlySet<string> {
  return new Set([
    ...(view?.hiddenMarkers ?? []),
    ...(view?.hiddenAnnotationIds ?? []),
  ]);
}

export function isMarkerHidden(
  view: HideLists | null | undefined, key: string,
): boolean {
  return (view?.hiddenMarkers ?? []).includes(key);
}

export function isAnnotationHidden(
  view: HideLists | null | undefined, recordId: string | undefined,
): boolean {
  return !!recordId && (view?.hiddenAnnotationIds ?? []).includes(recordId);
}

export function hiddenCount(view: HideLists | null | undefined): number {
  return (view?.hiddenMarkers?.length ?? 0)
    + (view?.hiddenAnnotationIds?.length ?? 0);
}

// ── Store wrappers (the UI's write path) ────────────────────────────
// Each returns false when the view is gone or the change is a
// no-op, so callers can toast honestly instead of claiming a hide
// that never happened. updateView persists + notifies + dirties.

export function hideMarkerInView(viewId: string, key: string): boolean {
  const view = getView(viewId);
  if (!view || isMarkerHidden(view, key)) return false;
  updateView(viewId, { hiddenMarkers: [...(view.hiddenMarkers ?? []), key] });
  return true;
}

export function hideAnnotationInView(viewId: string, recordId: string): boolean {
  const view = getView(viewId);
  if (!view || !recordId || isAnnotationHidden(view, recordId)) return false;
  updateView(viewId, {
    hiddenAnnotationIds: [...(view.hiddenAnnotationIds ?? []), recordId],
  });
  return true;
}

/** Clear both hide lists for one view; returns how many came back. */
export function unhideAllInView(viewId: string): number {
  const view = getView(viewId);
  if (!view) return 0;
  const n = hiddenCount(view);
  if (!n) return 0;
  updateView(viewId, { hiddenMarkers: [], hiddenAnnotationIds: [] });
  return n;
}
