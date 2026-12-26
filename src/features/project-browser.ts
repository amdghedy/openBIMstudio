/**
 * Project Browser — Industry-standard project organization panel.
 *
 * Hierarchy (Revit order, audit G11):
 *   Views (all)          → Floor Plans / Ceiling Plans / Elevations /
 *                           Sections / 3D Views / … / Saved Views
 *   Sheets (all)         → production sheets
 *   Schedules/Quantities → schedule templates (+ schedule-kind views)
 *   Families             → family types + Materials
 *   Groups               → selection sets
 *   Models & Links       → federated IFC / FRAG / aux
 *   4D Phases            → construction phases
 *
 * The tree itself lives in ./project-browser-tree (pure, DOM-free, node
 * tested); this file gathers the data and owns the panel DOM, including
 * the as-you-type filter textbox.
 *
 * Professional dark UI, expandable tree, double-click to open,
 * right-click actions. Competes with BIM Project Browser presentation.
 */
import { ctx } from "../core/context";
import {
  listSheets,
  findViewPlacement,
  createSheet,
  updateSheet,
  deleteSheet,
  duplicateSheet,
  createDefaultSheetSet,
} from "../modules/sheets/sheets";
import { listMaterials, ensureDefaultMaterials, addMaterial } from "../modules/materials/materials";
import { openMaterialsDialog } from "../modules/materials/dialog";
import {
  listPhases,
  addPhase,
  updatePhase,
  removePhase,
  assignSelectionToPhase,
  createDefaultPhases,
} from "../modules/timeline/timeline";
import {
  listSavedViews,
  restoreView,
  saveCurrentView,
  renameView as renameSavedView,
  duplicateView as duplicateSavedView,
  deleteView as deleteSavedView,
  migrateLegacySavedViews,
  openCameraView,
  savedViewsInProject,
  updateCameraView,
} from "./saved-views";
import {
  bootViewsStore,
  listViews,
  createView,
  updateView,
  deleteView as deleteStoredView,
  duplicateView as duplicateStoredView,
  createDependentView,
  dependentsOf,
  detailViewsOf,
  getView,
  uniqueViewName,
} from "../modules/views/store";
import {
  duplicateViewWithDetailing,
  detailingSummary,
} from "../modules/views/duplicate-detailing";
import type { ViewKind } from "../modules/views/types";
import {
  buildProjectBrowserTree,
  NON_CREATABLE_VIEW_KINDS,
  filterProjectBrowserTree,
  BROWSER_GROUP_FIELDS,
  type BrowserGroupField,
  type BrowserOrganisationScheme,
  type BrowserSheetFilter,
  type BrowserSortField,
  type ProjectBrowserNode,
  type ProjectBrowserTreeInput,
} from "./project-browser-tree";
import {
  activeBrowserScheme,
  createBrowserScheme,
  deleteBrowserScheme,
  duplicateBrowserScheme,
  listBrowserSchemes,
  setActiveBrowserScheme,
  updateBrowserScheme,
} from "./project-browser-schemes";
import { getLevels } from "./authoring";
import {
  menuItemsForNode,
  newViewLabel,
  type ProjectBrowserMenuActionId,
} from "./project-browser-menu";
import { promptLine, confirmDialog, openFormModal } from "./form-modal";
import { selection } from "./selection";
import { openPlanViewInWorkspace, togglePlanView } from "./plan-view-panel";
import { toggleSchedules } from "./schedules-panel";
import { toggleSheetsPanel } from "./sheets-panel";
import { toggleTimelinePanel } from "./timeline-panel";
import { togglePropertyPalette, isPropertyPaletteVisible } from "./property-palette";
import { toggleModelTreePanel } from "./model-tree-panel";
import { openViewInPanel } from "./views-panel";
import { fitAll, goHome } from "./camera-tools";
import { registerEscapeScope } from "../core/escape-all";

type BrowserNode = ProjectBrowserNode;

let panel: HTMLElement | null = null;
let visible = false;
let expanded = new Set<string>(["views", "views-plan", "views-3d", "sheets", "schedules"]);
/** Guard: the G11 escape scope is registered once, at setup. */
let escapeScopeRegistered = false;
let selectedNodeId: string | null = null;
/** As-you-type filter text; empty means no filtering. */
let filterQuery = "";
/** Sheet-placement filter (audit 73); composes with scheme + text. */
let sheetFilter: BrowserSheetFilter = "all";

function esc(s: string) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
}

function buildTree(): BrowserNode[] {
  // Models / links
  const links: { id: string; label: string }[] = [];
  try {
    if (ctx.fragments?.list) {
      for (const [id, model] of ctx.fragments.list) {
        const name = (model as any)?.object?.name || (model as any)?.name || id;
        links.push({ id, label: String(name).split("/").pop() || id });
      }
    }
  } catch { /* */ }

  // Stored views (views module) — subgrouped by kind in the tree model.
  // bootViewsStore() is idempotent: it seeds the default plan / elevation /
  // section views on first run and re-reads persistence afterwards.
  try { bootViewsStore(); } catch { /* */ }
  // Legacy saved views import once into kind-"3d" ViewDefs (Batch
  // 1b) before the view list is read, so they list under 3D Views
  // in this same render. No-op without a project / after import.
  try { migrateLegacySavedViews(); } catch { /* */ }
  let views: ProjectBrowserTreeInput["views"] = [];
  try {
    const levelNameById = new Map<string, string>();
    try {
      for (const l of getLevels()) levelNameById.set(l.id, l.name);
    } catch { /* levels not booted: level grouping reads "(No level)" */ }
    views = listViews().map((v) => {
      const placement = findViewPlacement(v.id);
      return {
        id: v.id, kind: v.kind, name: v.name,
        primaryViewId: v.primaryViewId ?? null,
        discipline: v.discipline ?? "",
        levelName: v.plan?.levelId
          ? levelNameById.get(v.plan.levelId) ?? v.plan.levelId
          : null,
        sheetLabel: placement
          ? `${placement.sheet.number} — ${placement.sheet.name}`
          : null,
      };
    });
  } catch { /* */ }

  // Family definitions + their types, via the family service installed at
  // boot (main.ts step "families"). If the service is not ready the
  // Families node still lists materials below.
  let families: ProjectBrowserTreeInput["families"] = [];
  try {
    const svc = (ctx.features as any)?.family;
    const defs = svc?.list?.() ?? [];
    families = defs.map((f: any) => ({
      id: String(f.id),
      name: String(f.name),
      // The right-click menu needs this: built-in families cannot be deleted.
      builtIn: f.builtIn === true,
      types: (f.types ?? []).map((t: any) => ({ id: String(t.id), name: String(t.name) })),
    }));
  } catch { /* */ }

  // Materials / families
  ensureDefaultMaterials();
  const mats = listMaterials().map((m) => ({ id: m.id, name: m.name }));

  // Selection sets as groups
  const groups: { id: string; name: string }[] = [];
  try {
    const sets = selection.listSets() ?? [];
    for (const s of sets) groups.push({ id: s.id, name: s.name });
  } catch { /* */ }

  // 4D phases
  const phases = listPhases().map((p) => ({
    id: p.id,
    name: p.name,
    elementCount: p.elementIds.length,
  }));

  return buildProjectBrowserTree({
    links,
    // With a project open, saved camera views ARE the kind-"3d"
    // ViewDefs above (3D Views subgroup) — listing them again under
    // Saved Views would show every camera twice. The Saved Views
    // subgroup is the no-project browser list only.
    savedViews: savedViewsInProject()
      ? []
      : listSavedViews().map((v) => ({ id: v.id, name: v.name })),
    sheets: listSheets().map((s) => ({
      id: s.id, number: s.number,
      name: s.placeholder ? `${s.name} [Placeholder]` : s.name,
    })),
    materials: mats,
    families,
    groups,
    phases,
    views,
  }, { scheme: activeBrowserScheme(), sheetFilter });
}

function onActivate(node: BrowserNode) {
  selectedNodeId = node.id;
  try {
    switch (node.kind) {
      case "view-3d":
        goHome();
        fitAll();
        break;
      case "view-plan":
        togglePlanView();
        break;
      case "view-def": {
        // Stored view (plan / section / elevation / …): open it in the
        // Views panel, selected and rendered. A 3D camera view opens
        // in the 3D viewport instead: its camera is restored (Batch
        // 1b) — the Views panel can only show its empty placeholder.
        const viewId = node.meta?.viewId ? String(node.meta.viewId) : "";
        if (viewId && getView(viewId)?.kind === "3d") {
          if (!openCameraView(viewId)) {
            notifyBrowser(
              `"${node.label}" has no saved camera to restore — use Update Camera from Current View to give it one.`,
              "warn",
            );
          }
        } else if (node.meta?.viewId) openViewInPanel(String(node.meta.viewId));
        break;
      }
      case "view-group":
        // Intermediate subgroup: single click expands / collapses.
        if (expanded.has(node.id)) expanded.delete(node.id);
        else expanded.add(node.id);
        break;
      case "view-saved":
        if (node.meta?.viewId) restoreView(String(node.meta.viewId));
        break;
      case "schedule":
        if (node.id === "sch-cost") {
          import("./cost-panel").then((m) => m.toggleCostPanel()).catch(() => {});
        } else {
          toggleSchedules();
        }
        break;
      case "schedules":
        toggleSchedules();
        break;
      case "sheets":
      case "sheet":
        if (node.id === "sheet-empty") {
          createDefaultSheetSet();
          render();
        }
        toggleSheetsPanel();
        break;
      case "families":
        ensureDefaultMaterials();
        if (!isPropertyPaletteVisible()) togglePropertyPalette();
        break;
      case "material":
        // Wave 3: a material row opens the material editor (graphics
        // layers included), not just the property palette.
        ensureDefaultMaterials();
        openMaterialsDialog(
          node.meta?.materialId ? String(node.meta.materialId) : undefined,
        );
        break;
      case "family":
        // A family with types expands / collapses; a typeless family
        // behaves like the old Families node and opens Properties.
        if (node.children?.length) {
          if (expanded.has(node.id)) expanded.delete(node.id);
          else expanded.add(node.id);
        } else {
          ensureDefaultMaterials();
          if (!isPropertyPaletteVisible()) togglePropertyPalette();
        }
        break;
      case "family-type":
        ensureDefaultMaterials();
        if (!isPropertyPaletteVisible()) togglePropertyPalette();
        break;
      case "materials":
        // Materials subgroup: single click expands / collapses.
        if (expanded.has(node.id)) expanded.delete(node.id);
        else expanded.add(node.id);
        break;
      case "links":
      case "link":
        toggleModelTreePanel();
        break;
      case "groups":
      case "group":
        if (node.meta?.setId) {
          void selection.loadSet(String(node.meta.setId));
        }
        break;
      case "phases":
      case "phase":
        if (node.id === "phase-empty") {
          createDefaultPhases();
          render();
        }
        toggleTimelinePanel();
        break;
      default:
        break;
    }
  } catch (e) {
    console.warn("[project-browser] activate", e);
  }
  render();
}

function findNode(nodes: BrowserNode[], id: string): BrowserNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.children) {
      const f = findNode(n.children, id);
      if (f) return f;
    }
  }
  return null;
}

function notifyBrowser(message: string, kind: "success" | "warn" | "error" | "info" = "success") {
  window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } }));
}

/* ── Right-click menu (G11) ──────────────────────────────────────────────
 * The items come from the pure model (./project-browser-menu); this layer
 * only renders them and executes them against the stores. The menu is a
 * separate body-level element (like the model-tree panel's), so re-rendering
 * the tree never destroys it mid-click. */

let menuEl: HTMLDivElement | null = null;

function closeBrowserMenu() {
  if (menuEl) menuEl.style.display = "none";
}

function ensureMenuEl(): HTMLDivElement {
  if (menuEl) return menuEl;
  menuEl = document.createElement("div");
  menuEl.id = "obs-project-browser-menu";
  menuEl.setAttribute("data-obs-ui", "1");
  menuEl.style.cssText =
    "position:fixed;z-index:10000;display:none;min-width:220px;max-width:300px;" +
    "background:var(--bg-floating,#1e1f26);border:1px solid var(--border-default,#3a3a4a);border-radius:8px;" +
    "box-shadow:0 10px 30px rgba(0,0,0,.55);font:12px system-ui,sans-serif;color:var(--text-primary,#e2e8f0);padding:4px 0";
  document.body.appendChild(menuEl);
  // Close on any click outside — same pattern as the model-tree panel's
  // menu. A click on an item is inside the menu, so it runs before this
  // handler can close it. Escape is NOT handled here: the global
  // escape-all orchestrator consumes bare Escape (stopImmediatePropagation)
  // whenever any scope cancels something, so a private window keydown
  // listener would never fire; the menu registers as an escape scope in
  // setupProjectBrowser instead.
  window.addEventListener("mousedown", (e) => {
    if (menuEl && !menuEl.contains(e.target as Node)) closeBrowserMenu();
  });
  return menuEl;
}

function openBrowserMenu(node: BrowserNode, x: number, y: number) {
  const items = menuItemsForNode(node, { hasSelection: !selection.isEmpty() });
  if (!items || !items.length) return;
  const el = ensureMenuEl();
  el.innerHTML = "";
  for (const it of items) {
    const row = document.createElement("div");
    row.className = "pb-menu-item";
    row.dataset.action = it.id;
    if (it.disabled) {
      row.dataset.disabled = "true";
      row.setAttribute("aria-disabled", "true");
      if (it.disabledReason) row.title = it.disabledReason;
    }
    row.style.cssText =
      "display:flex;align-items:center;gap:8px;padding:7px 12px;cursor:pointer;white-space:nowrap" +
      (it.disabled ? ";opacity:.45;cursor:default" : "") +
      (it.danger ? ";color:#f87171" : "");
    row.innerHTML =
      `<span style="width:18px;text-align:center;flex-shrink:0">${it.icon ?? ""}</span>` +
      `<span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(it.label)}</span>`;
    if (!it.disabled) {
      row.addEventListener("mouseenter", () => { row.style.background = "var(--bg-hover,#2c2d38)"; });
      row.addEventListener("mouseleave", () => { row.style.background = "transparent"; });
      row.addEventListener("click", () => {
        closeBrowserMenu();
        void runMenuAction(node, it.id);
      });
    }
    el.appendChild(row);
  }
  el.style.display = "block";
  // Keep the whole menu on screen (flip up / left when it would overflow).
  const mw = el.offsetWidth, mh = el.offsetHeight;
  let mx = x, my = y;
  if (x + mw > window.innerWidth - 4) mx = Math.max(0, x - mw);
  if (y + mh > window.innerHeight - 4) my = Math.max(0, y - mh);
  el.style.left = `${Math.max(0, mx)}px`;
  el.style.top = `${Math.max(0, my)}px`;
}

/** Ask for a new name through the app dialog; null when cancelled/empty. */
async function promptName(title: string, label: string, current: string): Promise<string | null> {
  const name = await promptLine(title, label, current);
  if (name == null) return null;
  const trimmed = name.trim();
  if (!trimmed) {
    notifyBrowser("Name cannot be empty.", "warn");
    return null;
  }
  return trimmed;
}

function familyService(): any {
  return (ctx.features as any)?.family;
}

/**
 * Execute one menu action for real. Rename prompts through the app
 * form-modal, delete confirms through the app dialog, and every mutation
 * goes through the store that owns the data; the tree re-renders after.
 */
async function runMenuAction(node: BrowserNode, action: ProjectBrowserMenuActionId): Promise<void> {
  try {
    switch (action) {
      case "open":
        onActivate(node);
        return;

      case "open-plan-workspace": {
        if (node.kind !== "view-def") return;
        // Bound to this specific view (duplicate/dependent included);
        // refusals toast their reason from the workspace itself.
        openPlanViewInWorkspace(String(node.meta?.viewId ?? ""));
        return;
      }

      case "expand-all": {
        const walk = (nodes: BrowserNode[]) => {
          for (const n of nodes) {
            expanded.add(n.id);
            if (n.children) walk(n.children);
          }
        };
        walk(buildTree());
        render();
        return;
      }

      case "open-sheets":
        toggleSheetsPanel();
        return;
      case "open-schedules":
        toggleSchedules();
        return;
      case "open-cost":
        import("./cost-panel").then((m) => m.toggleCostPanel()).catch(() => {});
        return;
      case "open-timeline":
        toggleTimelinePanel();
        return;
      case "open-model-tree":
        toggleModelTreePanel();
        return;
      case "open-properties":
        ensureDefaultMaterials();
        if (!isPropertyPaletteVisible()) togglePropertyPalette();
        return;

      case "new-view": {
        if (node.kind === "view-group") {
          // A kind subgroup creates a stored view of that kind.
          const kind = (typeof node.meta?.groupKey === "string"
            && node.meta.groupKey.startsWith("kind:")
            ? node.meta.groupKey.slice(5)
            : node.id.replace(/^views-/, "")) as ViewKind;
          // Defence in depth (the menu already omits this): detail
          // views are created by drawing a callout on a parent plan —
          // never create one bare and claim success.
          if (NON_CREATABLE_VIEW_KINDS.includes(kind)) {
            notifyBrowser(
              "Detail views are created with the Callout tool on a plan view — there is no bare detail view to create here.",
              "warn",
            );
            return;
          }
          const label = newViewLabel(node.label);
          const name = await promptName(label, "View name", `${label.replace(/^New /, "")} ${listViews().length + 1}`);
          if (name == null) return;
          if (kind === "3d") {
            // A 3D view is created from the current camera (Batch
            // 1b): the ViewDef carries it, opening the view restores
            // it, and it travels in the project document.
            const saved = saveCurrentView(name);
            if (!saved) {
              notifyBrowser(`3D view "${name}" could not be created.`, "warn");
              return;
            }
            notifyBrowser(`Created 3D view "${saved.name}" from the current camera.`);
            expanded.add("views");
            expanded.add(node.id);
            expanded.add("views-3d");
            render();
            return;
          }
          // Drafting (1:20) and legend (sheet scope, 1:1) defaults
          // live in createView; the name is uniquified so two
          // hand-created views never share one.
          createView(kind, uniqueViewName(name));
          notifyBrowser(`Created view "${name}".`);
          expanded.add("views");
          expanded.add(node.id);
        } else {
          const name = await promptName("Save view", "View name", `View ${listSavedViews().length + 1}`);
          if (name == null) return;
          saveCurrentView(name);
          notifyBrowser(`Saved view "${name}".`);
          expanded.add("views");
          expanded.add(savedViewsInProject() ? "views-3d" : "views-saved");
        }
        render();
        return;
      }

      case "save-view": {
        const name = await promptName("Save view", "View name", `View ${listSavedViews().length + 1}`);
        if (name == null) return;
        saveCurrentView(name);
        notifyBrowser(`Saved view "${name}".`);
        expanded.add("views");
        expanded.add(savedViewsInProject() ? "views-3d" : "views-saved");
        render();
        return;
      }

      case "new-sheet": {
        const sheet = createSheet();
        notifyBrowser(`Created sheet "${sheet.number} — ${sheet.name}".`);
        expanded.add("sheets");
        render();
        return;
      }

      case "new-phase": {
        const name = await promptName("New phase", "Phase name", `Phase ${listPhases().length + 1}`);
        if (name == null) return;
        addPhase(name);
        notifyBrowser(`Created phase "${name}".`);
        expanded.add("phases");
        render();
        return;
      }

      case "new-material": {
        const name = await promptName("New material", "Material name", "New Material");
        if (name == null) return;
        const created = addMaterial({ name });
        notifyBrowser(`Created material "${name}".`);
        expanded.add("families");
        expanded.add("families-materials");
        render();
        openMaterialsDialog(created.id);
        return;
      }

      case "edit-materials": {
        ensureDefaultMaterials();
        openMaterialsDialog();
        return;
      }

      case "new-set": {
        const name = await promptName("New selection set", "Set name", `Set ${selection.listSets().length + 1}`);
        if (name == null) return;
        selection.saveSet(name);
        notifyBrowser(`Saved selection set "${name}".`);
        expanded.add("groups");
        render();
        return;
      }

      case "create-default-sheets":
        createDefaultSheetSet();
        notifyBrowser("Created the default sheet set.");
        expanded.add("sheets");
        render();
        return;

      case "create-default-phases":
        createDefaultPhases();
        notifyBrowser("Created the default phases.");
        expanded.add("phases");
        render();
        return;

      case "rename": {
        const name = await promptName("Rename", "Name", node.label);
        if (name == null) return;
        switch (node.kind) {
          case "sheet": {
            updateSheet(String(node.meta?.sheetId ?? ""), { name });
            break;
          }
          case "view-def":
            updateView(String(node.meta?.viewId ?? ""), { name });
            break;
          case "view-saved":
            renameSavedView(String(node.meta?.viewId ?? ""), name);
            break;
          case "family":
            familyService()?.update?.(String(node.meta?.familyId ?? node.id.replace(/^fam-/, "")), { name });
            break;
          case "family-type":
            familyService()?.updateType?.(
              String(node.meta?.familyId ?? ""),
              String(node.meta?.typeId ?? ""),
              { name },
            );
            break;
          case "group":
            selection.renameSet(String(node.meta?.setId ?? ""), name);
            break;
          case "phase":
            updatePhase(String(node.meta?.phaseId ?? ""), { name });
            break;
          default:
            return;
        }
        notifyBrowser(`Renamed to "${name}".`);
        render();
        return;
      }

      case "duplicate": {
        switch (node.kind) {
          case "sheet": {
            const srcSheet = listSheets().find(
              (s) => s.id === String(node.meta?.sheetId ?? ""),
            );
            const dropped = (srcSheet?.viewports ?? [])
              .filter((v) => v.viewType !== "legend" && v.viewType !== "schedule").length;
            const copy = duplicateSheet(String(node.meta?.sheetId ?? ""));
            if (copy) {
              notifyBrowser(
                `Duplicated sheet as "${copy.number} — ${copy.name}".`
                + (dropped
                  ? ` ${dropped} view viewport(s) were not copied — a view sits on one sheet only; legends/schedules were kept.`
                  : ""),
              );
            }
            break;
          }
          case "view-def": {
            const copy = duplicateStoredView(String(node.meta?.viewId ?? ""));
            if (copy) notifyBrowser(`Duplicated view as "${copy.name}" — independent copy, annotations not copied (use Duplicate with Detailing for those).`);
            break;
          }
          case "view-saved": {
            const copy = duplicateSavedView(String(node.meta?.viewId ?? ""));
            if (copy) notifyBrowser(`Duplicated view as "${copy.name}".`);
            break;
          }
          case "family": {
            const id = String(node.meta?.familyId ?? node.id.replace(/^fam-/, ""));
            const copy = familyService()?.duplicate?.(id, `${node.label} (copy)`);
            if (copy) notifyBrowser(`Duplicated family as "${copy.name}".`);
            break;
          }
          case "family-type": {
            const fid = String(node.meta?.familyId ?? "");
            const tid = String(node.meta?.typeId ?? "");
            const fam = familyService()?.get?.(fid);
            const type = fam?.types?.find((t: any) => String(t.id) === tid);
            const copy = familyService()?.createType?.(fid, `${node.label} (copy)`, { ...(type?.values ?? {}) });
            if (copy) notifyBrowser(`Duplicated type as "${copy.name}".`);
            break;
          }
          case "group": {
            const copy = selection.duplicateSet(String(node.meta?.setId ?? ""));
            if (copy) notifyBrowser(`Duplicated set as "${copy.name}".`);
            break;
          }
          case "phase": {
            const src = listPhases().find((p) => p.id === String(node.meta?.phaseId ?? ""));
            const np = addPhase(`${src?.name ?? node.label} (copy)`);
            if (src) assignSelectionToPhase(np.id, [...src.elementIds]);
            notifyBrowser(`Duplicated phase as "${np.name}".`);
            break;
          }
          default:
            return;
        }
        render();
        return;
      }

      case "duplicate-detailing": {
        if (node.kind !== "view-def") return;
        const result = duplicateViewWithDetailing(String(node.meta?.viewId ?? ""));
        if (!result) {
          notifyBrowser("That view no longer exists — nothing was duplicated.", "warn");
          return;
        }
        const pwNote = result.view.kind === "plan" || result.view.kind === "rcp"
          ? " Right-click it and choose Open in Plan Workspace to edit this copy's own annotation there."
          : "";
        const pwMissing = result.counts.planWorkspaceAvailable
          ? ""
          : " Plan-workspace annotation could not be read, so only stored annotation was cloned.";
        notifyBrowser(
          `Duplicated with detailing as "${result.view.name}" — ${detailingSummary(result.counts)}.${pwNote}${pwMissing}`,
        );
        render();
        return;
      }

      case "duplicate-dependent": {
        if (node.kind !== "view-def") return;
        const dependent = createDependentView(String(node.meta?.viewId ?? ""));
        if (!dependent) {
          notifyBrowser("That view no longer exists — no dependent was created.", "warn");
          return;
        }
        const primary = dependent.primaryViewId ? getView(dependent.primaryViewId) : null;
        expanded.add(`viewdef-${dependent.primaryViewId}`);
        notifyBrowser(
          `Created dependent view "${dependent.name}" of "${primary?.name ?? node.label}" — it shares the primary's annotation and VG, with its own crop and scale. `
          + "Right-click it and choose Open in Plan Workspace to edit it there (annotation edits write to the primary's detailing).",
        );
        render();
        return;
      }

      case "update-camera": {
        if (node.kind !== "view-def") return;
        const viewId = String(node.meta?.viewId ?? "");
        if (updateCameraView(viewId)) {
          notifyBrowser(`Updated the saved camera of "${node.label}" from the current 3D view.`);
        } else {
          notifyBrowser(`"${node.label}" is not a 3D camera view — nothing was updated.`, "warn");
        }
        render();
        return;
      }

      case "set-discipline": {
        if (node.kind !== "view-def") return;
        const viewId = String(node.meta?.viewId ?? "");
        const view = getView(viewId);
        if (!view) {
          notifyBrowser("That view no longer exists — discipline not changed.", "warn");
          return;
        }
        const r = await openFormModal({
          title: "Set Discipline",
          subtitle: view.name,
          fields: [{
            kind: "select", key: "discipline", label: "Discipline",
            default: view.discipline ?? "",
            options: [
              ["", "Unassigned"],
              ["ARC", "Architecture (ARC)"],
              ["STR", "Structure (STR)"],
              ["MEP", "MEP"],
              ["COORD", "Coordination (COORD)"],
            ],
            hint: "Groups this view in the Project Browser under a discipline scheme. Structural-plan behaviour is not switched by this yet.",
          }],
        });
        if (!r) return;
        updateView(viewId, { discipline: r.discipline as typeof view.discipline });
        notifyBrowser(r.discipline
          ? `"${view.name}" discipline set to ${r.discipline}.`
          : `"${view.name}" discipline cleared (Unassigned).`);
        render();
        return;
      }

      case "delete": {
        const ok = await confirmDialog(`Delete ${node.label}?`, `Delete "${node.label}"?`);
        if (!ok) return;
        switch (node.kind) {
          case "sheet":
            deleteSheet(String(node.meta?.sheetId ?? ""));
            break;
          case "view-def": {
            const viewId = String(node.meta?.viewId ?? "");
            if (!deleteStoredView(viewId)) {
              const deps = dependentsOf(viewId);
              const details = detailViewsOf(viewId);
              notifyBrowser(
                deps.length
                  ? `"${node.label}" has ${deps.length} dependent view${deps.length === 1 ? "" : "s"} (${deps.map((d) => d.name).join(", ")}) sharing its annotation — delete those first.`
                  : details.length
                    ? `"${node.label}" is the parent of ${details.length} detail view${details.length === 1 ? "" : "s"} (${details.map((d) => d.name).join(", ")}) cropping it — delete those first.`
                    : `"${node.label}" could not be deleted.`,
                "warn",
              );
              return;
            }
            break;
          }
          case "view-saved":
            deleteSavedView(String(node.meta?.viewId ?? ""));
            break;
          case "family": {
            const id = String(node.meta?.familyId ?? node.id.replace(/^fam-/, ""));
            if (!familyService()?.remove?.(id)) {
              notifyBrowser("Built-in families cannot be deleted.", "warn");
              return;
            }
            break;
          }
          case "family-type":
            familyService()?.removeType?.(String(node.meta?.familyId ?? ""), String(node.meta?.typeId ?? ""));
            break;
          case "group":
            selection.deleteSet(String(node.meta?.setId ?? ""));
            break;
          case "phase":
            removePhase(String(node.meta?.phaseId ?? ""));
            break;
          default:
            return;
        }
        if (selectedNodeId === node.id) selectedNodeId = null;
        notifyBrowser(`Deleted "${node.label}".`);
        render();
        return;
      }

      default:
        return;
    }
  } catch (e) {
    console.warn("[project-browser] menu action", action, e);
    notifyBrowser(`Could not run "${action}": ${e instanceof Error ? e.message : String(e)}`, "error");
  }
}

function renderNode(node: BrowserNode, depth: number, forceExpand = false): string {
  const hasKids = !!(node.children && node.children.length);
  const isExp = forceExpand || expanded.has(node.id);
  const isSel = selectedNodeId === node.id;
  const pad = 8 + depth * 14;
  const chevron = hasKids ? (isExp ? "▼" : "▶") : "·";
  const count = node.count != null ? `<span class="pb-count">${node.count}</span>` : "";
  // Sheet-placement indicator (audit 73) on stored views only.
  const sheetBadge = node.kind === "view-def"
    ? node.meta?.onSheet
      ? `<span class="pb-sheet is-on" title="Placed on sheet ${esc(String(node.meta.sheetLabel ?? ""))}">▦ ${esc(String(node.meta.sheetLabel ?? "").split(" — ")[0])}</span>`
      : `<span class="pb-sheet" title="Not placed on any sheet">not on sheet</span>`
    : "";

  let html = `
    <div class="pb-row ${isSel ? "is-sel" : ""}" data-id="${esc(node.id)}" data-kind="${esc(node.kind)}"
         style="padding-inline-start:${pad}px" title="${esc(node.label)}">
      <span class="pb-chev" data-toggle="${esc(node.id)}">${chevron}</span>
      <span class="pb-icon">${node.icon}</span>
      <span class="pb-label">${esc(node.label)}</span>
      ${sheetBadge}
      ${count}
    </div>`;

  if (hasKids && isExp) {
    for (const c of node.children!) html += renderNode(c, depth + 1, forceExpand);
  }
  return html;
}

function refreshSchemeSelect() {
  if (!panel) return;
  const select = panel.querySelector(".pb-scheme-select") as HTMLSelectElement | null;
  if (!select) return;
  const active = activeBrowserScheme().id;
  select.innerHTML = listBrowserSchemes()
    .map((sc) => `<option value="${esc(sc.id)}"${sc.id === active ? " selected" : ""}>${esc(sc.name)}</option>`)
    .join("");
}

function render() {
  if (!panel) return;
  refreshSchemeSelect();
  // While a filter is active every matching branch is shown expanded, so a
  // match is never hidden inside a collapsed subgroup.
  const filtering = filterQuery.trim().length > 0 || sheetFilter !== "all";
  const tree = filtering ? filterProjectBrowserTree(buildTree(), filterQuery) : buildTree();
  const body = panel.querySelector(".pb-body");
  if (!body) return;
  body.innerHTML = tree.map((n) => renderNode(n, 0, filtering)).join("");

  body.querySelectorAll(".pb-row").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.id!;
      // Toggle expand on chevron
      const t = (e.target as HTMLElement).closest("[data-toggle]") as HTMLElement | null;
      if (t) {
        const tid = t.dataset.toggle!;
        if (expanded.has(tid)) expanded.delete(tid);
        else expanded.add(tid);
        render();
        return;
      }
      // Find node
      const node = findNode(tree, id);
      if (node) onActivate(node);
    });
    el.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.id!;
      const node = findNode(tree, id);
      if (node) onActivate(node);
    });
    // G11: right-click opens the node's context menu (Open / Rename /
    // Duplicate / Delete and the creation actions). stopPropagation keeps
    // the viewport context menu from opening over the browser panel.
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = (el as HTMLElement).dataset.id!;
      const node = findNode(tree, id);
      if (!node) return;
      selectedNodeId = node.id;
      render();
      openBrowserMenu(node, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
    });
  });
}

/* ── Organisation scheme editor (audit 73) ─────────────────────────────
 * List of schemes with Use / Duplicate / Edit / Delete; Edit and New
 * open the app form modal (name, up to three grouping fields in order,
 * sort field + direction). Built-ins refuse Edit/Delete with the
 * reason in the row — duplicate one to change it. Schemes persist in
 * the project document (project-browser-schemes registry). */

const GROUP_FIELD_OPTIONS: Array<[string, string]> = [
  ["", "(none)"],
  ...BROWSER_GROUP_FIELDS.map((f) => [f.id, f.label] as [string, string]),
];

function schemeSummary(sc: BrowserOrganisationScheme): string {
  const groups = sc.groupBy.length
    ? sc.groupBy.map((f) => BROWSER_GROUP_FIELDS.find((g) => g.id === f)?.label ?? f).join(" › ")
    : "flat list";
  const sort = sc.sortBy === "store" ? "creation order" : `sort by ${sc.sortBy}`;
  return `${groups} · ${sort}${sc.sortDir === "desc" ? " ↓" : ""}${sc.builtIn ? " · built-in" : ""}`;
}

async function editSchemeFields(
  title: string, initial: BrowserOrganisationScheme,
): Promise<Omit<BrowserOrganisationScheme, "id" | "builtIn"> | null> {
  const r = await openFormModal({
    title,
    fields: [
      { kind: "text", key: "name", label: "Scheme name", default: initial.name },
      { kind: "select", key: "group1", label: "Group by", default: initial.groupBy[0] ?? "", options: GROUP_FIELD_OPTIONS },
      { kind: "select", key: "group2", label: "Then by", default: initial.groupBy[1] ?? "", options: GROUP_FIELD_OPTIONS },
      { kind: "select", key: "group3", label: "Then by", default: initial.groupBy[2] ?? "", options: GROUP_FIELD_OPTIONS },
      {
        kind: "select", key: "sortBy", label: "Sort views by", default: initial.sortBy,
        options: [["store", "Creation order"], ["name", "Name"], ["sheet", "Sheet"], ["level", "Level"]],
      },
      {
        kind: "select", key: "sortDir", label: "Sort direction", default: initial.sortDir,
        options: [["asc", "Ascending"], ["desc", "Descending"]],
      },
    ],
  });
  if (!r) return null;
  const name = String(r.name ?? "").trim();
  if (!name) {
    notifyBrowser("Scheme name cannot be empty — nothing was saved.", "warn");
    return null;
  }
  const groupBy = [r.group1, r.group2, r.group3]
    .filter((f): f is BrowserGroupField => !!f)
    .filter((f, i, all) => all.indexOf(f) === i);
  return {
    name,
    groupBy,
    sortBy: r.sortBy as BrowserSortField,
    sortDir: r.sortDir === "desc" ? "desc" : "asc",
  };
}

async function openSchemeEditor(): Promise<void> {
  const overlay = document.createElement("div");
  overlay.className = "obs-browser-schemes-overlay";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.5);" +
    "display:flex;align-items:center;justify-content:center;" +
    "font:13px system-ui,sans-serif";
  const close = () => overlay.remove();
  overlay.addEventListener("pointerdown", (e) => { if (e.target === overlay) close(); });

  const draw = () => {
    const activeId = activeBrowserScheme().id;
    overlay.innerHTML = "";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(560px,94vw);max-height:86vh;overflow-y:auto;background:#1c1e28;color:#e8eaf0;" +
      "border:1px solid #2a2e3a;border-radius:10px;box-shadow:0 24px 60px rgba(0,0,0,.65);padding:16px 18px";
    const head = document.createElement("div");
    head.innerHTML =
      `<div style="font-weight:700;font-size:15px">Browser Organisation Schemes</div>` +
      `<div style="font-size:11px;color:#94a3b8;margin:2px 0 10px">Group and sort Project Browser views. Schemes are saved in the project. Built-in schemes cannot be edited — duplicate one to change it.</div>`;
    card.appendChild(head);

    const btn = (label: string, title: string, disabled = false) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.title = title;
      b.disabled = disabled;
      b.style.cssText =
        "background:#252836;border:1px solid #2a2e3a;color:#cbd5e1;border-radius:4px;" +
        "padding:4px 8px;font-size:11px;cursor:pointer" + (disabled ? ";opacity:.45;cursor:default" : "");
      return b;
    };

    for (const sc of listBrowserSchemes()) {
      const row = document.createElement("div");
      row.style.cssText =
        "display:flex;align-items:center;gap:6px;padding:8px 0;border-bottom:1px solid #242734;flex-wrap:wrap";
      const info = document.createElement("div");
      info.style.cssText = "flex:1;min-width:180px";
      info.innerHTML =
        `<div style="font-weight:600">${esc(sc.name)}${sc.id === activeId ? ` <span style="color:#7dd3fc;font-size:11px">● active</span>` : ""}</div>` +
        `<div style="font-size:11px;color:#94a3b8">${esc(schemeSummary(sc))}</div>`;
      row.appendChild(info);

      const use = btn("Use", `Organise the browser by "${sc.name}"`, sc.id === activeId);
      use.onclick = () => {
        if (setActiveBrowserScheme(sc.id)) { expanded.add("views"); render(); draw(); }
      };
      const dup = btn("Duplicate", "Copy this scheme so it can be edited");
      dup.onclick = () => {
        const copy = duplicateBrowserScheme(sc.id);
        if (copy) { notifyBrowser(`Duplicated scheme as "${copy.name}".`); render(); draw(); }
      };
      const edit = btn("Edit…", sc.builtIn ? "Built-in schemes cannot be edited — duplicate first" : "Edit grouping and sort", !!sc.builtIn);
      edit.onclick = async () => {
        const fields = await editSchemeFields("Edit Organisation Scheme", sc);
        if (!fields) return;
        if (updateBrowserScheme(sc.id, fields)) {
          notifyBrowser(`Scheme "${fields.name}" saved.`);
          render(); draw();
        } else {
          notifyBrowser("That scheme could not be saved.", "warn");
        }
      };
      const del = btn("Delete", sc.builtIn ? "Built-in schemes cannot be deleted" : "Delete this scheme", !!sc.builtIn);
      del.style.color = sc.builtIn ? "" : "#f87171";
      del.onclick = async () => {
        if (await confirmDialog("Delete scheme", `Delete organisation scheme "${sc.name}"?`)) {
          if (deleteBrowserScheme(sc.id)) {
            notifyBrowser(`Deleted scheme "${sc.name}".`);
            render(); draw();
          }
        }
      };
      row.append(use, dup, edit, del);
      card.appendChild(row);
    }

    const foot = document.createElement("div");
    foot.style.cssText = "display:flex;gap:6px;margin-top:12px";
    const add = btn("+ New Scheme", "Create a scheme from the active one's settings");
    add.onclick = async () => {
      const fields = await editSchemeFields("New Organisation Scheme", {
        ...activeBrowserScheme(), name: "New scheme",
      });
      if (!fields) return;
      const created = createBrowserScheme(fields);
      if (created) {
        setActiveBrowserScheme(created.id);
        expanded.add("views");
        notifyBrowser(`Created scheme "${created.name}" and made it active.`);
        render(); draw();
      } else {
        notifyBrowser("That scheme could not be created.", "warn");
      }
    };
    const done = btn("Close", "Close the scheme editor");
    done.onclick = close;
    foot.append(add, done);
    card.appendChild(foot);
    overlay.appendChild(card);
  };
  draw();
  document.body.appendChild(overlay);
}


function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.className = "obs-project-browser";
  panel.style.cssText =
    "position:fixed;left:12px;top:52px;width:280px;bottom:48px;z-index:8200;" +
    "display:none;flex-direction:column;background:#1a1d27;color:#e8eaf0;" +
    "border:1px solid #2a2e3a;border-radius:8px;box-shadow:0 12px 40px rgba(0,0,0,.5);" +
    "font:12px/1.35 system-ui,Segoe UI,sans-serif;overflow:hidden";

  panel.innerHTML = `
    <div class="pb-header">
      <span class="pb-title">Project Browser</span>
      <div class="pb-actions">
        <button type="button" data-act="refresh" title="Refresh">⟲</button>
        <button type="button" data-act="props" title="Properties">☰</button>
        <button type="button" data-act="close" title="Close">✕</button>
      </div>
    </div>
    <div class="pb-toolbar">
      <button type="button" data-act="new-view">+ View</button>
      <button type="button" data-act="new-sheet">+ Sheet</button>
      <button type="button" data-act="expand">Expand</button>
    </div>
    <div class="pb-org">
      <label class="pb-org-label" for="pb-scheme-select">Organisation</label>
      <select id="pb-scheme-select" class="pb-scheme-select" aria-label="Browser organisation scheme"></select>
      <button type="button" data-act="schemes" title="Edit organisation schemes">Schemes…</button>
    </div>
    <div class="pb-filter">
      <input type="text" class="pb-filter-input" placeholder="Filter…" aria-label="Filter browser" autocomplete="off" />
      <select class="pb-sheet-filter" aria-label="Sheet placement filter" title="Show views by sheet placement">
        <option value="all">All views</option>
        <option value="on-sheet">On sheet</option>
        <option value="not-on-sheet">Not on sheet</option>
      </select>
    </div>
    <div class="pb-body"></div>
    <div class="pb-footer">Open BIM Studio · Project</div>
  `;

  const style = document.createElement("style");
  style.textContent = `
    .obs-project-browser .pb-header {
      display:flex;align-items:center;justify-content:space-between;
      padding:8px 10px;background:#12141b;border-bottom:1px solid #2a2e3a;
      font-weight:600;font-size:12px;user-select:none;
    }
    .obs-project-browser .pb-actions button {
      background:transparent;border:none;color:#94a3b8;cursor:pointer;
      font-size:13px;padding:2px 6px;border-radius:4px;
    }
    .obs-project-browser .pb-actions button:hover { background:#2a2e3a;color:#e2e8f0; }
    .obs-project-browser .pb-toolbar {
      display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid #1e2029;
    }
    .obs-project-browser .pb-toolbar button {
      flex:1;background:#252836;border:1px solid #2a2e3a;color:#cbd5e1;
      border-radius:4px;padding:4px 6px;font-size:11px;cursor:pointer;
    }
    .obs-project-browser .pb-toolbar button:hover { background:#2f3344; }
    .obs-project-browser .pb-org {
      display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid #1e2029;
    }
    .obs-project-browser .pb-org-label { font-size:10px;color:#64748b;flex-shrink:0; }
    .obs-project-browser .pb-scheme-select {
      flex:1;min-width:0;background:#12141b;border:1px solid #2a2e3a;color:#e8eaf0;
      border-radius:4px;padding:4px;font-size:11px;cursor:pointer;
    }
    .obs-project-browser .pb-org button {
      background:#252836;border:1px solid #2a2e3a;color:#cbd5e1;border-radius:4px;
      padding:4px 6px;font-size:11px;cursor:pointer;flex-shrink:0;
    }
    .obs-project-browser .pb-filter {
      display:flex;gap:4px;padding:6px 8px;border-bottom:1px solid #1e2029;
    }
    .obs-project-browser .pb-sheet-filter {
      background:#12141b;border:1px solid #2a2e3a;color:#e8eaf0;border-radius:4px;
      padding:4px;font-size:11px;cursor:pointer;flex-shrink:0;max-width:104px;
    }
    .obs-project-browser .pb-sheet {
      font-size:9px;color:#64748b;flex-shrink:0;white-space:nowrap;
    }
    .obs-project-browser .pb-sheet.is-on { color:#7dd3fc; }
    .obs-project-browser .pb-filter-input {
      flex:1;min-width:0;box-sizing:border-box;background:#12141b;border:1px solid #2a2e3a;
      color:#e8eaf0;border-radius:4px;padding:5px 8px;font-size:12px;outline:none;
    }
    .obs-project-browser .pb-filter-input:focus { border-color:#38bdf8; }
    .obs-project-browser .pb-filter-input::placeholder { color:#64748b; }
    .obs-project-browser .pb-body {
      flex:1;overflow-y:auto;padding:4px 0;
    }
    .obs-project-browser .pb-row {
      display:flex;align-items:center;gap:6px;padding:4px 8px 4px 8px;
      cursor:pointer;border-inline-start:2px solid transparent;
    }
    .obs-project-browser .pb-row:hover { background:#222533; }
    .obs-project-browser .pb-row.is-sel {
      background:#1e3a5f;border-inline-start-color:#38bdf8;
    }
    .obs-project-browser .pb-chev {
      width:12px;font-size:9px;color:#64748b;text-align:center;flex-shrink:0;
    }
    /* RTL (#141): the expand chevron "▶" points the other way (scaleX of "▼" is still "▼"). */
    html[dir="rtl"] .obs-project-browser .pb-chev { display:inline-block;transform:scaleX(-1); }
    .obs-project-browser .pb-icon { flex-shrink:0;font-size:12px; }
    .obs-project-browser .pb-label {
      flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
    }
    .obs-project-browser .pb-count {
      font-size:10px;color:#64748b;background:#12141b;padding:1px 5px;border-radius:8px;
    }
    .obs-project-browser .pb-footer {
      padding:5px 10px;font-size:10px;color:#64748b;border-top:1px solid #1e2029;
      background:#12141b;
    }
  `;
  document.head.appendChild(style);
  document.body.appendChild(panel);

  panel.querySelectorAll("[data-act]").forEach((el) => {
    el.addEventListener("click", () => {
      const act = (el as HTMLElement).dataset.act;
      if (act === "close") setVisible(false);
      if (act === "refresh") render();
      if (act === "props") {
        if (!isPropertyPaletteVisible()) togglePropertyPalette();
      }
      if (act === "new-view") {
        saveCurrentView();
        render();
      }
      if (act === "new-sheet") {
        createSheet();
        toggleSheetsPanel();
        render();
      }
      if (act === "schemes") {
        void openSchemeEditor();
      }
      if (act === "expand") {
        // Expand every node in the tree, including view-kind subgroups.
        const walk = (nodes: BrowserNode[]) => {
          for (const n of nodes) {
            expanded.add(n.id);
            if (n.children) walk(n.children);
          }
        };
        walk(buildTree());
        render();
      }
    });
  });

  // As-you-type filter: narrows the tree by node name. The input lives
  // outside .pb-body, so re-rendering the tree never steals focus.
  const filterInput = panel.querySelector(".pb-filter-input") as HTMLInputElement | null;
  filterInput?.addEventListener("input", () => {
    filterQuery = filterInput.value;
    render();
  });
  const schemeSelect = panel.querySelector(".pb-scheme-select") as HTMLSelectElement | null;
  schemeSelect?.addEventListener("change", () => {
    if (setActiveBrowserScheme(schemeSelect.value)) {
      expanded.add("views");
      render();
    }
  });
  const sheetSelect = panel.querySelector(".pb-sheet-filter") as HTMLSelectElement | null;
  sheetSelect?.addEventListener("change", () => {
    sheetFilter = sheetSelect.value as BrowserSheetFilter;
    render();
  });

  return panel;
}

export function setVisible(on: boolean) {
  visible = on;
  const el = ensurePanel();
  el.style.display = on ? "flex" : "none";
  if (on) render();
}

export function toggleProjectBrowser() {
  setVisible(!visible);
}

export function isProjectBrowserVisible() {
  return visible;
}

export function setupProjectBrowser() {
  ensurePanel();
  // G11: the context menu is transient UI — Escape closes it through the
  // global escape-all orchestrator (priority 150: above the generic
  // ui-transients scope, below tool/mode scopes), because escape-all
  // consumes bare Escape before any private window keydown listener runs.
  if (!escapeScopeRegistered) {
    escapeScopeRegistered = true;
    registerEscapeScope({
      id: "project-browser-menu",
      priority: 150,
      cancel: () => {
        if (menuEl && menuEl.style.display !== "none") {
          closeBrowserMenu();
          return true;
        }
        return false;
      },
    });
  }
  // Refresh when models load
  try {
    window.addEventListener("obs-toast", () => {
      if (visible) setTimeout(render, 200);
    });
  } catch { /* */ }
  // openbim-fix:workspace-layout -- expose the panel via the feature
  // registry so workspace-layout can save/restore its open state.
  (ctx.features as any).projectBrowser = {
    open: () => setVisible(true),
    close: () => setVisible(false),
    toggle: toggleProjectBrowser,
    isVisible: isProjectBrowserVisible,
  };
  // openbim-fix:workspace-layout -- expose the panel via the feature
  // registry so workspace-layout can save/restore its open state.
  ctx.features.projectBrowser = {
    open: () => setVisible(true),
    close: () => setVisible(false),
    toggle: toggleProjectBrowser,
    isVisible: isProjectBrowserVisible,
  };
}
