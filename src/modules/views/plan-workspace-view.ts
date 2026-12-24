/**
 * Plan Workspace view binding (Batch 2b) — pure resolution logic.
 *
 * The workspace used to edit only the level's canonical plan view, so a
 * duplicate or dependent plan could render on sheets but could never be
 * opened where annotation is authored. It can now be bound to one
 * specific plan / ceiling-plan (RCP) view:
 *
 *  - the bound view owns the workspace's view properties — crop,
 *    annotation crop, scale, view range, plan options, phase,
 *    orientation, VG, hidden markers/annotation and hidden grid
 *    bubbles all resolve from (and write to) that view;
 *  - annotation records resolve from the bound view's annotation
 *    source: a dependent shows its primary's annotation and edits
 *    write into the primary's record set, exactly as the annotation
 *    layer draws it on sheets. A duplicate is independent, so its
 *    source is itself.
 *
 * Switching the Level control by hand clears the binding and returns
 * to that level's canonical plan — the level control is the way back,
 * and the workspace header says so while a non-canonical view is open.
 *
 * Pure over ViewDef-shaped inputs so node tests can pin the rules
 * without a DOM; plan-view-panel.ts is the impure shell.
 */
import type { ViewDef } from "./types";

export type PlanWorkspaceViewLike = Pick<
  ViewDef, "id" | "kind" | "name" | "primaryViewId" | "plan"
>;

export interface PlanWorkspaceBinding {
  /** The view the workspace is bound to (view properties resolve here). */
  viewId: string;
  /** The view whose annotation records draw / receive edits. */
  annotationViewId: string;
  /** True when bound to a specific view, not the level's canonical plan. */
  isOverride: boolean;
  /** True when the bound view is a dependent of another view. */
  isDependent: boolean;
  view: PlanWorkspaceViewLike | null;
  /** The primary a dependent shares annotation with, else null. */
  primary: PlanWorkspaceViewLike | null;
}

/**
 * Why a view cannot open in the Plan Workspace, or null when it can.
 * Only plan / RCP views have a plan configuration to bind; every other
 * kind is refused honestly instead of opening as a floor plan.
 */
export function planWorkspaceRefusal(
  view: PlanWorkspaceViewLike | null | undefined,
): string | null {
  if (!view) return "That view no longer exists — it cannot open in the Plan Workspace.";
  if (view.kind !== "plan" && view.kind !== "rcp") {
    return `"${view.name}" is a ${view.kind} view — only floor plans and ceiling plans open in the Plan Workspace.`;
  }
  if (!view.plan) {
    return `"${view.name}" has no plan configuration (level / view range), so the Plan Workspace cannot bind to it.`;
  }
  return null;
}

/** Annotation source of a view within a view list (primary chain root). */
export function annotationSourceInList(
  views: readonly PlanWorkspaceViewLike[],
  viewId: string,
): string {
  const byId = new Map(views.map((v) => [v.id, v]));
  let cur = viewId;
  const seen = new Set<string>([cur]);
  for (;;) {
    const primary = byId.get(cur)?.primaryViewId;
    if (!primary || seen.has(primary)) return cur;
    seen.add(primary);
    cur = primary;
    if (!byId.has(cur)) return cur;
  }
}

/**
 * Resolve the workspace binding: a valid override view wins; a missing
 * or non-plan override falls back to the level's canonical plan (the
 * caller clears the stale override). The annotation source follows
 * the primary chain, so a dependent edits its primary's records.
 */
export function resolvePlanWorkspaceBinding(input: {
  overrideViewId: string | null | undefined;
  canonicalViewId: string;
  views: readonly PlanWorkspaceViewLike[];
}): PlanWorkspaceBinding {
  const byId = new Map(input.views.map((v) => [v.id, v]));
  const override = input.overrideViewId ? byId.get(input.overrideViewId) : undefined;
  const bound = override && !planWorkspaceRefusal(override) ? override : undefined;
  const viewId = bound ? bound.id : input.canonicalViewId;
  const view = byId.get(viewId) ?? null;
  const annotationViewId = annotationSourceInList(input.views, viewId);
  const isDependent = annotationViewId !== viewId;
  return {
    viewId,
    annotationViewId,
    isOverride: !!bound,
    isDependent,
    view,
    primary: isDependent ? byId.get(annotationViewId) ?? null : null,
  };
}

/** Index of a plan view's level in the level list, or -1 when unknown. */
export function levelIndexForPlanView(
  view: PlanWorkspaceViewLike | null | undefined,
  levels: readonly { id: string }[],
): number {
  if (!view?.plan) return -1;
  return levels.findIndex((l) => l.id === view.plan!.levelId);
}

/**
 * The override after a manual Level change: always cleared. Picking a
 * level by hand means "show me that level's canonical plan"; opening a
 * specific view again is the Project Browser's job. (Opening a view
 * sets the level control programmatically, which is not a manual
 * change and does not pass through here.)
 */
export function workspaceOverrideAfterLevelChange(
  _overrideViewId: string | null,
): null {
  return null;
}

/**
 * Header / toast label naming exactly which view is open. A dependent
 * states that annotation is shared with its primary; an RCP states
 * that the workspace shows it unreflected (sheets and the Views panel
 * mirror it), so nobody mistakes the canvas for the sheet.
 */
export function planWorkspaceTitle(
  view: PlanWorkspaceViewLike | null | undefined,
  primary?: PlanWorkspaceViewLike | null,
): string {
  if (!view) return "Floor Plan";
  const kind = view.kind === "rcp" ? "Ceiling Plan" : "Floor Plan";
  let title = `${kind} · "${view.name}"`;
  if (primary && primary.id !== view.id) {
    title += ` (dependent of "${primary.name}" — annotation shared with primary)`;
  }
  if (view.kind === "rcp") {
    title += " · workspace unreflected (sheets reflect it)";
  }
  return title;
}
