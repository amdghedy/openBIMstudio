/**
 * View Templates module entry – call setupViewTemplates() from critical-gaps-boot.
 */

import { viewTemplatesStore } from "./view-templates-store";
import { assignTemplateToViews, resolveActiveViewId } from "./assign";
import { setupVgDialog, openVgDialog } from "./vg-dialog";
import { ready } from "../../core/services";
import { notify } from "../../core/notify";

// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsViewTemplateActions: any;

type Any = Record<string, any>;

/**
 * Palette apply: assign a named template to the active view (Views-panel
 * selection or Floor Plan workspace view) through the one assign helper,
 * clearing local VG as these commands always did. With no active view —
 * or a template that does not apply to that view's kind — warn honestly
 * instead of writing to a placeholder "default" view.
 */
function applyNamedTemplate(pattern: RegExp, label: string): void {
  const t = viewTemplatesStore.listTemplates().find((x) => pattern.test(x.name));
  if (!t) {
    notify("warn", `No ${label} view template exists — nothing was changed`);
    return;
  }
  const viewId = resolveActiveViewId();
  if (!viewId) {
    notify("warn", `Open a view (Views panel or Floor Plan) before applying “${t.name}” — nothing was changed`);
    return;
  }
  const result = assignTemplateToViews(t.id, [viewId], { local: "clear" });
  if (result.applied.length) viewTemplatesStore.syncToVisibilityFilter(viewId);
  notify(result.applied.length ? "success" : "warn", result.message);
}

function registerPaletteCommands(): void {
  try {
    // Register through the typed palette service once it is up, whatever the
    // boot order: the old window-global chain (the legacy palette globals)
    // had no producer anywhere, so these commands never reached the palette.
    // The legacy commands-map stash had no reader and is gone. Command shape
    // mapped to the palette's own contract: title → label, keywords → hint.
    const cmds = [
      {
        id: "view.visibilityGraphics",
        label: "Visibility/Graphics…",
        category: "View",
        hint: "vg, visibility, graphics, categories, halftone",
        run: () => openVgDialog(),
      },
      {
        id: "view.viewTemplates",
        label: "View Templates…",
        category: "View",
        hint: "template, view template",
        run: () => openVgDialog({ templateId: viewTemplatesStore.listTemplates()[0]?.id }),
      },
      {
        id: "view.applyArchitecturalTemplate",
        label: "Apply Template: Architectural Plan",
        category: "View",
        run: () => applyNamedTemplate(/architectural/i, "Architectural Plan"),
      },
      {
        id: "view.applyStructuralTemplate",
        label: "Apply Template: Structural Plan",
        category: "View",
        run: () => applyNamedTemplate(/structural/i, "Structural Plan"),
      },
      {
        id: "view.applyCoordinationTemplate",
        label: "Apply Template: Coordination",
        category: "View",
        run: () => applyNamedTemplate(/coordination/i, "Coordination"),
      },
    ];

    void ready("commandPalette").then((palette) => {
      const register = palette?.register ?? null;
      if (typeof register === "function") {
        for (const c of cmds) {
          try { register(c); } catch { /* */ }
        }
      }
    });
  } catch (e) {
    console.warn("[view-templates] palette registration skipped", e);
  }
}

function patchCommandCenter(): void {
  try {
    // Soft integration: when Command Center rebuilds, it may read the view-template actions object
    obsViewTemplateActions = {
      openVg: () => openVgDialog(),
      openTemplates: () =>
        openVgDialog({ templateId: viewTemplatesStore.listTemplates()[0]?.id }),
      applyArchitectural: () => applyNamedTemplate(/architectural/i, "Architectural Plan"),
    };
  } catch { /* */ }
}

export function setupViewTemplates(): void {
  setupVgDialog();
  registerPaletteCommands();
  patchCommandCenter();

  // Sync the active view (if one is open) once the visibility filter is
  // available. There is no placeholder "default" view to sync any more.
  setTimeout(() => {
    try {
      const viewId = resolveActiveViewId();
      if (viewId) viewTemplatesStore.syncToVisibilityFilter(viewId);
    } catch { /* */ }
  }, 800);

  console.log(
    `[view-templates] ready — ${viewTemplatesStore.listTemplates().length} template(s), Ctrl+Shift+V`
  );
}

export { openVgDialog, viewTemplatesStore };
