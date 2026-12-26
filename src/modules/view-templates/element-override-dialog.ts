/**
 * Per-element graphic override in a view (Batch 4 Wave 4) — Revit's
 * Override Graphics in View ▸ By Element.
 *
 * The override lives in the view's local VG (elementOverrides),
 * keyed by element id: it persists in the project document, travels
 * with the view, is copied by Duplicate, and a dependent view
 * inherits its primary's (the write targets the VG source view, so
 * editing from a dependent edits the primary's overrides — the
 * subtitle says so). It is the top of the precedence cascade:
 * object style < material < phase < VG category < subcategory <
 * linked < filter < element.
 */

import { viewTemplatesStore } from "./view-templates-store";
import { openGraphicOverrideDialog } from "./override-fields";
import { graphicOverrideIsEmpty, type GraphicOverride } from "./types";
import { getView, vgSourceViewId } from "../views/store";
import { notify as coreNotify } from "../../core/notify";

function broadcast(viewId: string, sourceId: string): void {
  try {
    window.dispatchEvent(new CustomEvent("obs:vg-changed", {
      detail: { viewId: sourceId, viewIds: [...new Set([viewId, sourceId])] },
    }));
  } catch { /* non-browser runtime */ }
}

/**
 * Write (or, with an empty override, clear) element overrides in a
 * view. The effective VG is materialised and written back through
 * the store's commit-strip: template-included groups are stripped
 * as usual, element overrides are view-local and always survive.
 */
export function setElementOverridesInView(
  viewId: string,
  elementIds: string[],
  override: GraphicOverride,
): boolean {
  if (!elementIds.length) return false;
  const sourceId = vgSourceViewId(viewId);
  const vg = viewTemplatesStore.getEffectiveVg(
    sourceId, getView(sourceId)?.templateId ?? null,
  );
  vg.elementOverrides = { ...(vg.elementOverrides ?? {}) };
  for (const id of elementIds) {
    if (graphicOverrideIsEmpty(override)) delete vg.elementOverrides[id];
    else vg.elementOverrides[id] = { ...override };
  }
  viewTemplatesStore.setViewLocalVg(
    sourceId, vg, getView(sourceId)?.templateId ?? null,
  );
  viewTemplatesStore.syncToVisibilityFilter(sourceId);
  broadcast(viewId, sourceId);
  return true;
}

/** The override one element carries in a view, if any. */
export function elementOverrideInView(
  viewId: string, elementId: string,
): GraphicOverride | undefined {
  const sourceId = vgSourceViewId(viewId);
  const vg = viewTemplatesStore.getEffectiveVg(
    sourceId, getView(sourceId)?.templateId ?? null,
  );
  return vg.elementOverrides?.[elementId];
}

/**
 * Open the By Element override editor for the selected elements in
 * a view. With several elements the editor starts from the first
 * one's override and applies the result to all of them.
 */
export function openElementOverrideDialog(opts: {
  viewId: string;
  elementIds: string[];
  elementLabel?: string;
  onSaved?: () => void;
}): void {
  const { viewId, elementIds } = opts;
  if (!elementIds.length) {
    coreNotify("warn", "Select an element in the view first", { timeout: 3000 });
    return;
  }
  const sourceId = vgSourceViewId(viewId);
  const view = getView(viewId);
  const initial = elementOverrideInView(viewId, elementIds[0]) ?? {};
  const who = opts.elementLabel
    ?? (elementIds.length === 1 ? elementIds[0] : `${elementIds.length} elements`);
  const dependentNote = sourceId !== viewId
    ? ` This is a dependent view: the override is stored on its primary (“${getView(sourceId)?.name ?? sourceId}”) and inherited here.`
    : "";
  openGraphicOverrideDialog({
    title: "Override Graphics in View — By Element",
    subtitle: `${who} in “${view?.name ?? viewId}”. Applies to this view only, above filters and category overrides.${dependentNote}`,
    initial,
    saveLabel: "Apply Override",
    onSave: (ov) => {
      setElementOverridesInView(viewId, elementIds, ov);
      coreNotify("success",
        graphicOverrideIsEmpty(ov)
          ? "Element override cleared"
          : `Graphics overridden for ${who} in this view`,
        { timeout: 3000 });
      opts.onSaved?.();
    },
    onReset: () => {
      setElementOverridesInView(viewId, elementIds, {});
      coreNotify("info", "Element override reset", { timeout: 3000 });
      opts.onSaved?.();
    },
  });
}
