/**
 * Where the sheet finds the plan workspace's own annotations.
 *
 * The plan canvas keeps its dimensions, tags, notes and section callouts in its
 * own stores. The sheet, the single PDF and the batch plot render through
 * `buildAnnotationLayer`, which must draw those same records. Importing the plan
 * panel from here would invert the layering (a view module reaching into a UI
 * feature), so the panel registers a provider instead and this module holds it.
 *
 * The provider returns the live arrays, so a projection reads them at render
 * time: an edit on the canvas is on the sheet the next time it is drawn, with no
 * copy step that could go stale.
 */
import type { PlanAnnotationSet } from "./plan-annotation-geometry";

export type PlanAnnotationProvider = () => PlanAnnotationSet | null;

let provider: PlanAnnotationProvider | null = null;

export function setPlanAnnotationProvider(fn: PlanAnnotationProvider | null): void {
  provider = fn;
}

/** The plan workspace's annotation records, or null when no plan panel is loaded. */
export function planAnnotationSet(): PlanAnnotationSet | null {
  try {
    return provider ? provider() : null;
  } catch {
    return null;
  }
}
