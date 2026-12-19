/**
 * Assigning view templates to views — the one path every entry point uses
 * (Views-panel dropdown, VG dialog Apply, Apply-to-Views checklist,
 * command palette). Before Batch 1 each entry point wrote a different
 * subset of the two records (the store binding the renderers read, and
 * ViewDef.templateId), so assignments could disagree with themselves, and
 * the palette applied templates to a literal "default" view no renderer
 * draws.
 *
 * The helper writes both records, enforces the template's appliesTo kinds
 * (refusing incompatible views and changing nothing for them), and makes
 * the keep/clear-local choice explicit per entry point:
 *  - Views-panel dropdown: keep local VG (stripped of included groups)
 *  - VG dialog "Apply to View": clear local VG
 *  - Apply-to-Views checklist: keep local VG (Revit multi-apply)
 *  - Palette apply commands: clear local VG (their previous behaviour)
 * Unassigning (templateId null) materialises the effective VG into the
 * local record first, so the view keeps its current appearance and every
 * group becomes locally editable, as in Revit.
 */

import { ctx } from "../../core/context";
import { getView, listViews, updateView } from "../views/store";
import type { ViewDef } from "../views/types";
import type { ViewKind as TemplateViewKind, ViewTemplate } from "./types";
import {
  registerViewDefTemplateHooks,
  viewTemplatesStore,
} from "./view-templates-store";

/**
 * ViewDef kinds and template kinds name the ceiling plan differently
 * (ViewDef "rcp", template "ceiling"); every other kind shares its name.
 * A ViewDef kind with no template counterpart (legend) matches nothing.
 */
export function templateKindForViewKind(kind: string): TemplateViewKind | null {
  if (kind === "rcp") return "ceiling";
  const known: TemplateViewKind[] = [
    "plan", "ceiling", "elevation", "section", "3d", "detail",
    "drafting", "schedule", "sheet",
  ];
  return known.includes(kind as TemplateViewKind)
    ? (kind as TemplateViewKind)
    : null;
}

/** May this template be assigned to a view of the given ViewDef kind? */
export function templateAppliesToViewKind(
  tmpl: ViewTemplate,
  viewKind: string,
): boolean {
  const kind = templateKindForViewKind(viewKind);
  return kind !== null && tmpl.appliesTo.includes(kind);
}

/** Templates assignable to a view kind (for dropdown filtering). */
export function templatesForViewKind(viewKind: string): ViewTemplate[] {
  return viewTemplatesStore
    .listTemplates()
    .filter((t) => templateAppliesToViewKind(t, viewKind));
}

/** The template id a view is assigned, honouring explicit unassign. */
export function assignedTemplateIdForView(view: ViewDef): string | null {
  return viewTemplatesStore.getAssignedTemplateId(view.id, view.templateId ?? null);
}

export interface AssignRefusal {
  viewId: string;
  viewName: string;
  reason: string;
}

export interface AssignResult {
  ok: boolean;
  /** View ids whose assignment was written. */
  applied: string[];
  /** Views left completely unchanged, with the reason. */
  refused: AssignRefusal[];
  /** Human-readable summary for a toast/status line. */
  message: string;
}

function dispatchVgChanged(viewIds: string[], templateId: string | null): void {
  try {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("obs:vg-changed", {
        detail: { viewId: viewIds[0] ?? null, viewIds, templateId },
      }),
    );
  } catch { /* non-browser env */ }
}

/**
 * Assign (or, with templateId null, unassign) a template on views.
 * Incompatible or unknown views are refused individually and left
 * unchanged; compatible views in the same call still apply. One
 * obs:vg-changed event covers the whole batch.
 */
export function assignTemplateToViews(
  templateId: string | null,
  viewIds: string[],
  opts: { local: "keep" | "clear" },
): AssignResult {
  const tmpl = templateId ? viewTemplatesStore.getTemplate(templateId) : null;
  if (templateId && !tmpl) {
    return {
      ok: false,
      applied: [],
      refused: viewIds.map((viewId) => ({
        viewId,
        viewName: getView(viewId)?.name ?? viewId,
        reason: "template no longer exists",
      })),
      message: "That view template no longer exists — nothing was changed.",
    };
  }
  const applied: string[] = [];
  const refused: AssignRefusal[] = [];
  for (const viewId of viewIds) {
    const view = getView(viewId);
    if (!view) {
      refused.push({ viewId, viewName: viewId, reason: "view not found" });
      continue;
    }
    if (tmpl && !templateAppliesToViewKind(tmpl, view.kind)) {
      refused.push({
        viewId,
        viewName: view.name,
        reason: `“${tmpl.name}” applies to ${tmpl.appliesTo.join(", ")} views, not ${view.kind} views`,
      });
      continue;
    }
    const binding = viewTemplatesStore.getViewBinding(viewId);
    if (tmpl) {
      viewTemplatesStore.setViewBinding(
        viewId,
        tmpl.id,
        opts.local === "clear" ? null : binding.localVg,
      );
      updateView(viewId, { templateId: tmpl.id });
    } else {
      // Unassign: keep the current appearance as local VG when a template
      // was driving any of it; an already-unassigned view is untouched
      // apart from the explicit-null binding that stops resurrection.
      const wasAssigned = assignedTemplateIdForView(view) !== null;
      const localVg = wasAssigned
        ? viewTemplatesStore.getEffectiveVg(viewId, view.templateId ?? null)
        : binding.localVg;
      viewTemplatesStore.setViewBinding(viewId, null, localVg);
      updateView(viewId, { templateId: undefined });
    }
    applied.push(viewId);
  }
  if (applied.length) dispatchVgChanged(applied, templateId);
  const name = tmpl ? `“${tmpl.name}”` : "No template";
  let message: string;
  if (applied.length && !refused.length) {
    message = tmpl
      ? `${name} applied to ${applied.length} view${applied.length === 1 ? "" : "s"}.`
      : `Template removed from ${applied.length} view${applied.length === 1 ? "" : "s"}; current appearance kept as local settings.`;
  } else if (applied.length) {
    message = `${name} applied to ${applied.length} view${applied.length === 1 ? "" : "s"}; ${refused.length} refused (${refused[0].reason}).`;
  } else {
    message = refused.length
      ? `Nothing changed: ${refused[0].reason}.`
      : "Nothing changed: no views selected.";
  }
  return { ok: applied.length > 0 && refused.length === 0, applied, refused, message };
}

/**
 * Delete a template everywhere: views that only carry it on their ViewDef
 * (no binding yet) keep their current appearance as local VG, then the
 * store delete materialises binding views and clears every ViewDef.
 */
export function deleteTemplateEverywhere(templateId: string): boolean {
  const tmpl = viewTemplatesStore.getTemplate(templateId);
  if (!tmpl) return false;
  for (const view of listViews()) {
    if (view.templateId === templateId && !viewTemplatesStore.hasViewBinding(view.id)) {
      viewTemplatesStore.setViewBinding(
        view.id,
        null,
        viewTemplatesStore.getEffectiveVg(view.id, templateId),
      );
    }
  }
  const deleted = viewTemplatesStore.deleteTemplate(templateId);
  if (deleted) dispatchVgChanged([], null);
  return deleted;
}

/**
 * The view the user is looking at, for palette/dialog entry points that
 * act on "the active view": the Views panel's selected view while that
 * panel is open, else the Floor Plan workspace's view while it is open.
 * Null when neither is open — callers warn honestly instead of writing to
 * a placeholder view.
 */
export function resolveActiveViewId(): string | null {
  try {
    const features = ctx.features as Record<string, any>;
    const panel = features.viewsPanel;
    if (panel?.isVisible?.()) {
      const id = panel.currentViewId?.();
      if (typeof id === "string" && getView(id)) return id;
    }
    const plan = features.planView;
    if (plan?.isVisible?.()) {
      const id = plan.currentViewId?.();
      if (typeof id === "string" && getView(id)) return id;
    }
  } catch { /* features not booted yet */ }
  return null;
}

// Keep the store's ViewDef view of the world current without a module
// cycle (views/store imports the templates store for duplicateView).
registerViewDefTemplateHooks({
  templateIdForView: (viewId) => getView(viewId)?.templateId ?? null,
  primaryViewIdForView: (viewId) => getView(viewId)?.primaryViewId ?? null,
  clearTemplateId: (templateId) => {
    for (const view of listViews()) {
      if (view.templateId === templateId) {
        updateView(view.id, { templateId: undefined });
      }
    }
  },
});
