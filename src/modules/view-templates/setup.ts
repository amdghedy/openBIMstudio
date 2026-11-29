/**
 * View Templates module entry – call setupViewTemplates() from critical-gaps-boot.
 */

import { viewTemplatesStore } from "./view-templates-store";
import { setupVgDialog, openVgDialog } from "./vg-dialog";
import { ready } from "../../core/services";

// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsViewTemplateActions: any;

type Any = Record<string, any>;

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
        run: () => {
          const t = viewTemplatesStore
            .listTemplates()
            .find((x) => /architectural/i.test(x.name));
          if (!t) return;
          const viewId = "default";
          viewTemplatesStore.applyTemplateToViews(t.id, [viewId], true);
          viewTemplatesStore.syncToVisibilityFilter(viewId);
          window.dispatchEvent(
            new CustomEvent("obs:vg-changed", { detail: { viewId, templateId: t.id } })
          );
        },
      },
      {
        id: "view.applyStructuralTemplate",
        label: "Apply Template: Structural Plan",
        category: "View",
        run: () => {
          const t = viewTemplatesStore
            .listTemplates()
            .find((x) => /structural/i.test(x.name));
          if (!t) return;
          const viewId = "default";
          viewTemplatesStore.applyTemplateToViews(t.id, [viewId], true);
          viewTemplatesStore.syncToVisibilityFilter(viewId);
          window.dispatchEvent(
            new CustomEvent("obs:vg-changed", { detail: { viewId, templateId: t.id } })
          );
        },
      },
      {
        id: "view.applyCoordinationTemplate",
        label: "Apply Template: Coordination",
        category: "View",
        run: () => {
          const t = viewTemplatesStore
            .listTemplates()
            .find((x) => /coordination/i.test(x.name));
          if (!t) return;
          const viewId = "default";
          viewTemplatesStore.applyTemplateToViews(t.id, [viewId], true);
          viewTemplatesStore.syncToVisibilityFilter(viewId);
        },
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
      openTemplates: () => openVgDialog(),
      applyArchitectural: () => {
        const t = viewTemplatesStore.listTemplates().find((x) => /architectural/i.test(x.name));
        if (t) {
          viewTemplatesStore.applyTemplateToViews(t.id, ["default"], true);
          viewTemplatesStore.syncToVisibilityFilter("default");
        }
      },
    };
  } catch { /* */ }
}

export function setupViewTemplates(): void {
  setupVgDialog();
  registerPaletteCommands();
  patchCommandCenter();

  // Sync default view once visibility filter is available
  setTimeout(() => {
    try {
      viewTemplatesStore.syncToVisibilityFilter("default");
    } catch { /* */ }
  }, 800);

  console.log(
    `[view-templates] ready — ${viewTemplatesStore.listTemplates().length} template(s), Ctrl+Shift+V`
  );
}

export { openVgDialog, viewTemplatesStore };
