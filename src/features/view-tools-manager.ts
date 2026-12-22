/**
 * View Tools Manager — unified panel listing all scope boxes + view filters
 * + crop regions with edit / delete / apply-to-view buttons.
 *
 * Replaces the previous "List Boxes" button that just dumped to console.
 * Single panel, three tabs, live refresh after every action.
 */

import { ctx } from "../core/context";
import {
  listScopeBoxes, getScopeBox, createScopeBox, deleteScopeBox, updateScopeBox, applyToView, removeFromView,
} from "../modules/scope-box/scope-box";
import { refPlanesStore, type RefPlane } from "../modules/ref-planes/ref-planes";
import {
  listViewFilters, getViewFilter, deleteViewFilter,
} from "../modules/view-filters/view-filters";
import {
  listCropRegions, setCropRegion, deleteCropRegion,
} from "./crop-region";
import { openFormModal, confirmDialog } from "./form-modal";
import { bootViewsStore, listViews } from "../modules/views/store";

let panelEl: HTMLDivElement | null = null;
let overlayEl: HTMLDivElement | null = null;
let activeTab: "scope" | "refplanes" | "filters" | "crop" = "scope";

function ensureOverlay(): HTMLDivElement {
  if (overlayEl && overlayEl.isConnected) return overlayEl;
  overlayEl = document.createElement("div");
  overlayEl.className = "obs-view-tools-overlay";
  overlayEl.style.cssText = `
    position: fixed; inset: 0; z-index: 99999;
    background: rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(2px);
    display: none;
    align-items: center; justify-content: center;
    font: 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  `;
  overlayEl.addEventListener("pointerdown", (e) => {
    if (e.target === overlayEl) close();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlayEl && overlayEl.style.display !== "none") close();
  });
  document.body.appendChild(overlayEl);
  return overlayEl;
}

function close(): void {
  if (overlayEl) overlayEl.style.display = "none";
}

/** Open the View Tools Manager panel, optionally on a named tab. */
export async function openViewToolsManager(
  tab?: "scope" | "refplanes" | "filters" | "crop",
): Promise<void> {
  if (tab) activeTab = tab;
  const ov = ensureOverlay();
  ov.innerHTML = "";
  ov.style.display = "flex";

  const card = document.createElement("div");
  card.className = "obs-view-tools-panel";
  card.style.cssText = `
    width: min(720px, 94vw); max-height: 86vh;
    background: #1c1e28; color: #e8eaf0;
    border: 1px solid #2a2e3a; border-radius: 10px;
    box-shadow: 0 24px 60px rgba(0,0,0,.65);
    display: flex; flex-direction: column; overflow: hidden;
  `;

  // ── Header ──────────────────────────────────────────────────────────
  const header = document.createElement("div");
  header.style.cssText = `
    display: flex; align-items: center; gap: 12px; padding: 14px 18px;
    border-bottom: 1px solid #2a2e3a; background: #181a23;
  `;
  const titleWrap = document.createElement("div");
  titleWrap.style.flex = "1";
  titleWrap.innerHTML = `
    <div style="font-weight:700;font-size:15px">View Tools Manager</div>
    <div style="font-size:11px;color:#94a3b8;margin-top:2px">Scope boxes · Reference planes · View filters · Crop regions</div>
  `;
  header.appendChild(titleWrap);
  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✕";
  closeBtn.style.cssText = `
    width:28px;height:28px;border-radius:4px;background:transparent;
    color:#94a3b8;border:1px solid #2a2e3a;cursor:pointer;font-size:13px;
  `;
  closeBtn.onclick = close;
  header.appendChild(closeBtn);
  card.appendChild(header);

  // ── Tabs ─────────────────────────────────────────────────────────────
  const tabs = document.createElement("div");
  tabs.style.cssText = "display:flex;padding:8px 12px 0;gap:4px;border-bottom:1px solid #2a2e3a;background:#181a23";
  const tabDefs: Array<{ id: typeof activeTab; label: string; count: () => number }> = [
    { id: "scope", label: "Scope Boxes", count: () => listScopeBoxes().length },
    { id: "refplanes", label: "Reference Planes", count: () => refPlanesStore.listPlanes().filter((pl) => !pl.pinned).length },
    { id: "filters", label: "View Filters", count: () => listViewFilters().length },
    { id: "crop", label: "Crop Regions", count: () => listCropRegions().length },
  ];
  for (const td of tabDefs) {
    const tab = document.createElement("button");
    tab.textContent = `${td.label} (${td.count()})`;
    tab.dataset.tab = td.id;
    tab.style.cssText = `
      padding:6px 12px;border-radius:5px 5px 0 0;cursor:pointer;font-size:12px;font-weight:600;
      background:${td.id === activeTab ? "#0e7490" : "transparent"};
      color:${td.id === activeTab ? "#fff" : "#94a3b8"};
      border:1px solid ${td.id === activeTab ? "#0e7490" : "transparent"};
      border-bottom:none;
    `;
    tab.onclick = () => {
      activeTab = td.id;
      openViewToolsManager();
    };
    tabs.appendChild(tab);
  }
  card.appendChild(tabs);

  // ── Content ───────────────────────────────────────────────────────────
  const content = document.createElement("div");
  content.style.cssText = "flex:1;overflow-y:auto;padding:12px 18px";
  if (activeTab === "scope") renderScopeBoxes(content);
  else if (activeTab === "refplanes") renderReferencePlanes(content);
  else if (activeTab === "filters") renderFilters(content);
  else renderCropRegions(content);
  card.appendChild(content);

  ov.appendChild(card);
  ov.style.display = "flex";
}

function scopeBoxFields(sb?: { name: string; min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) {
  return [
    { kind: "text" as const, key: "name", label: "Name", default: sb?.name ?? `Scope Box ${listScopeBoxes().length + 1}` },
    { kind: "number" as const, key: "minX", label: "Min X (east)", default: sb?.min.x ?? 0, unit: "m", step: 0.1 },
    { kind: "number" as const, key: "minY", label: "Min elevation", default: sb?.min.y ?? 0, unit: "m", step: 0.1 },
    { kind: "number" as const, key: "minZ", label: "Min Z (north)", default: sb?.min.z ?? 0, unit: "m", step: 0.1 },
    { kind: "number" as const, key: "maxX", label: "Max X (east)", default: sb?.max.x ?? 10, unit: "m", step: 0.1 },
    { kind: "number" as const, key: "maxY", label: "Max elevation", default: sb?.max.y ?? 4, unit: "m", step: 0.1 },
    { kind: "number" as const, key: "maxZ", label: "Max Z (north)", default: sb?.max.z ?? 10, unit: "m", step: 0.1 },
  ];
}

function readScopeBoxForm(r: Record<string, any>): {
  name: string; min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number };
} | null {
  const name = String(r.name ?? "").trim();
  const min = { x: Number(r.minX), y: Number(r.minY), z: Number(r.minZ) };
  const max = { x: Number(r.maxX), y: Number(r.maxY), z: Number(r.maxZ) };
  if (!name) return null;
  if (![min.x, min.y, min.z, max.x, max.y, max.z].every(Number.isFinite)) return null;
  if (!(max.x > min.x && max.y > min.y && max.z > min.z)) return null;
  return { name, min, max };
}

function renderScopeBoxes(host: HTMLElement): void {
  const list = listScopeBoxes();
  host.innerHTML = "";
  const intro = document.createElement("div");
  intro.style.cssText = "display:flex;align-items:center;gap:10px;padding:4px 0 10px;flex-wrap:wrap";
  intro.innerHTML = `<div style="flex:1;font-size:11px;color:#94a3b8;min-width:240px">
    A scope box outlines in plan/RCP and crops every view it is applied to
    (plan, ceiling plan, section, elevation). Drag its handles in 3D
    (Show Boxes) or edit extents numerically here.
  </div>`;
  const addBtn = document.createElement("button");
  addBtn.textContent = "+ New Scope Box";
  addBtn.style.cssText = btnStyle(true);
  addBtn.onclick = async () => {
    const r = await openFormModal({
      title: "New Scope Box",
      subtitle: "Extents in metres (X east, Z north, elevation up)",
      fields: scopeBoxFields(),
    });
    if (!r) return;
    const parsed = readScopeBoxForm(r);
    if (!parsed) {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "Scope box not created: name is required and every Max must exceed its Min.", kind: "warn" },
      }));
      return;
    }
    createScopeBox(parsed);
    (ctx.features as any).scopeBoxViz?.refresh?.();
    openViewToolsManager("scope");
  };
  intro.appendChild(addBtn);
  host.appendChild(intro);
  if (!list.length) {
    const empty = document.createElement("div");
    empty.style.cssText = "color:#64748b;text-align:center;padding:30px";
    empty.textContent = "No scope boxes yet — create one with its extents above.";
    host.appendChild(empty);
    return;
  }
  // The plan generator crops a plan/ceiling-plan view by every scope box
  // applied to it (scopeBoxesForView) — but until now no UI called
  // applyToView, so a box could never take effect. Picker below wires it.
  if (!listViews().length) bootViewsStore();
  const planViews = listViews().filter((v) =>
    v.kind === "plan" || v.kind === "rcp" || v.kind === "section" || v.kind === "elevation");
  for (const sb of list) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid #242734;flex-wrap:wrap";
    const info = document.createElement("div");
    info.style.flex = "1";
    info.innerHTML = `
      <div style="font-weight:600;color:#e8eaf0">${escapeHtml(sb.name)}</div>
      <div style="font-size:11px;color:#94a3b8;margin-top:2px">
        ${sb.id} ·
        ${(sb.max.x - sb.min.x).toFixed(1)}×${(sb.max.y - sb.min.y).toFixed(1)}×${(sb.max.z - sb.min.z).toFixed(1)} m ·
        applied to ${sb.appliedToViews.length} view(s)
      </div>
    `;
    row.appendChild(info);
    // Edit button
    const edit = document.createElement("button");
    edit.textContent = "Edit";
    edit.style.cssText = btnStyle(false);
    edit.onclick = async () => {
      const r = await openFormModal({
        title: "Edit Scope Box",
        subtitle: sb.id,
        fields: scopeBoxFields(sb),
      });
      if (!r) return;
      const parsed = readScopeBoxForm(r);
      if (!parsed) {
        window.dispatchEvent(new CustomEvent("obs-toast", {
          detail: { message: "Scope box unchanged: name is required and every Max must exceed its Min.", kind: "warn" },
        }));
        return;
      }
      updateScopeBox(sb.id, parsed);
      (ctx.features as any).scopeBoxViz?.refresh?.();
      openViewToolsManager();
    };
    row.appendChild(edit);
    // Delete button
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.style.cssText = btnStyle(true, true);
    del.onclick = async () => {
      if (await confirmDialog("Delete scope box", `Delete "${sb.name}"? This cannot be undone.`)) {
        deleteScopeBox(sb.id);
        (ctx.features as any).scopeBoxViz?.refresh?.();
        openViewToolsManager();
      }
    };
    row.appendChild(del);
    // Apply-to-view: picker of plan / ceiling-plan views not yet applied,
    // plus a removable chip per applied view (stale ids included, so an
    // application to a deleted view can still be removed).
    const applyWrap = document.createElement("div");
    applyWrap.style.cssText = "flex-basis:100%;display:flex;align-items:center;gap:6px;flex-wrap:wrap";
    const applyLabel = document.createElement("span");
    applyLabel.textContent = "Apply to view:";
    applyLabel.style.cssText = "font-size:11px;color:#94a3b8";
    applyWrap.appendChild(applyLabel);
    const unapplied = planViews.filter((v) => !sb.appliedToViews.includes(v.id));
    if (unapplied.length) {
      const picker = document.createElement("select");
      picker.style.cssText =
        "background:#0e1017;border:1px solid #2a2e3a;border-radius:4px;color:#e8eaf0;" +
        "font-size:12px;padding:4px 6px;cursor:pointer;max-width:240px";
      picker.title = "View this scope box will crop (plan, ceiling plan, section or elevation)";
      for (const v of unapplied) {
        const opt = document.createElement("option");
        opt.value = v.id;
        opt.textContent = `${v.name} (${v.kind === "rcp" ? "ceiling plan" : v.kind})`;
        picker.appendChild(opt);
      }
      const applyBtn = document.createElement("button");
      applyBtn.textContent = "Apply";
      applyBtn.style.cssText = btnStyle(true);
      applyBtn.onclick = () => {
        if (picker.value && applyToView(sb.id, picker.value)) {
          (ctx.features as any).scopeBoxViz?.refresh?.();
          openViewToolsManager();
        }
      };
      applyWrap.append(picker, applyBtn);
    } else {
      const none = document.createElement("span");
      none.textContent = planViews.length
        ? "applied to every plan / section / elevation view"
        : "no plan / section / elevation views exist yet";
      none.style.cssText = "font-size:11px;color:#64748b";
      applyWrap.appendChild(none);
    }
    for (const viewId of sb.appliedToViews) {
      const view = planViews.find((v) => v.id === viewId);
      const chip = document.createElement("span");
      chip.style.cssText =
        "display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#7dd3fc;" +
        "border:1px solid #155e75;border-radius:10px;padding:2px 4px 2px 8px";
      chip.textContent = view ? view.name : viewId;
      const remove = document.createElement("button");
      remove.textContent = "✕";
      remove.title = `Remove this scope box from ${view ? view.name : viewId}`;
      remove.style.cssText =
        "background:transparent;border:none;color:#94a3b8;cursor:pointer;font-size:11px;padding:0 2px";
      remove.onclick = () => {
        if (removeFromView(sb.id, viewId)) {
          (ctx.features as any).scopeBoxViz?.refresh?.();
          openViewToolsManager();
        }
      };
      chip.appendChild(remove);
      applyWrap.appendChild(chip);
    }
    row.appendChild(applyWrap);
    host.appendChild(row);
  }
}

/**
 * Reference planes tab (Batch 8 Wave 3, audit 75): create (numeric
 * orientation + offset, or two clicks in the Plan Workspace), rename,
 * offset/extent edit, delete, set active work plane. Planes draw as
 * datum in plan/RCP/section/elevation under the ReferencePlanes VG
 * category. The three pinned seed work planes list read-only with
 * the reason — they are modelling infrastructure, not datum.
 */
function planeOrientationLabel(pl: RefPlane): string {
  const n = pl.normal;
  if (Math.abs(n.y) > 0.9) return `Horizontal at elevation ${pl.origin.y.toFixed(2)} m`;
  if (Math.abs(n.x) > 0.9) return `Vertical, runs north–south at X ${pl.origin.x.toFixed(2)} m`;
  if (Math.abs(n.z) > 0.9) return `Vertical, runs east–west at Z ${pl.origin.z.toFixed(2)} m`;
  return `Angled (normal ${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`;
}

function renderReferencePlanes(host: HTMLElement): void {
  host.innerHTML = "";
  const intro = document.createElement("div");
  intro.style.cssText = "display:flex;align-items:center;gap:10px;padding:4px 0 10px;flex-wrap:wrap";
  intro.innerHTML = `<div style="flex:1;font-size:11px;color:#94a3b8;min-width:240px">
    Reference planes draw as labelled datum lines in plan, ceiling plan,
    section and elevation (Reference Planes VG category). Create one
    numerically here, or with two clicks in the Floor Plan.
  </div>`;
  const addBtn = document.createElement("button");
  addBtn.textContent = "+ New Reference Plane";
  addBtn.style.cssText = btnStyle(true);
  addBtn.onclick = async () => {
    const r = await openFormModal({
      title: "New Reference Plane",
      fields: [
        { kind: "text", key: "name", label: "Name", default: `Reference Plane ${refPlanesStore.listPlanes().filter((pl) => !pl.pinned).length + 1}` },
        {
          kind: "select", key: "orientation", label: "Orientation", default: "ns",
          options: [
            ["ns", "Vertical — runs north–south (offset = X)"],
            ["ew", "Vertical — runs east–west (offset = Z)"],
            ["h", "Horizontal (offset = elevation)"],
          ],
        },
        { kind: "number", key: "offset", label: "Offset", default: 0, unit: "m", step: 0.1 },
        { kind: "number", key: "extent", label: "Extent (half-length)", default: 10, unit: "m", step: 0.5 },
      ],
    });
    if (!r) return;
    const name = String(r.name ?? "").trim();
    const offset = Number(r.offset);
    const extent = Number(r.extent);
    if (!name || !Number.isFinite(offset) || !Number.isFinite(extent) || extent <= 0) {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "Reference plane not created: a name, a numeric offset and a positive extent are required.", kind: "warn" },
      }));
      return;
    }
    const origin = r.orientation === "ns"
      ? { x: offset, y: 0, z: 0 }
      : r.orientation === "ew"
        ? { x: 0, y: 0, z: offset }
        : { x: 0, y: offset, z: 0 };
    const normal = r.orientation === "ns"
      ? { x: 1, y: 0, z: 0 }
      : r.orientation === "ew"
        ? { x: 0, y: 0, z: 1 }
        : { x: 0, y: 1, z: 0 };
    refPlanesStore.createPlane({ name, origin, normal, extent });
    openViewToolsManager("refplanes");
  };
  const drawBtn = document.createElement("button");
  drawBtn.textContent = "Draw in Floor Plan (2 clicks)";
  drawBtn.style.cssText = btnStyle(false);
  drawBtn.onclick = () => {
    const start = (ctx.features as any).planView?.startReferencePlane;
    if (typeof start !== "function") {
      window.dispatchEvent(new CustomEvent("obs-toast", {
        detail: { message: "The Floor Plan is not available — reference plane not started.", kind: "warn" },
      }));
      return;
    }
    close();
    start();
  };
  intro.append(addBtn, drawBtn);
  host.appendChild(intro);

  const activeId = refPlanesStore.getActiveWorkPlane()?.id;
  for (const pl of refPlanesStore.listPlanes()) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid #242734;flex-wrap:wrap";
    const info = document.createElement("div");
    info.style.flex = "1";
    info.innerHTML = `
      <div style="font-weight:600;color:#e8eaf0">${escapeHtml(pl.name)}${pl.id === activeId ? ` <span style="color:#7dd3fc;font-size:11px">● active work plane</span>` : ""}</div>
      <div style="font-size:11px;color:#94a3b8;margin-top:2px">
        ${escapeHtml(planeOrientationLabel(pl))} · extent ±${pl.extent.toFixed(1)} m${pl.pinned ? " · pinned seed work plane (read-only)" : ""}
      </div>`;
    row.appendChild(info);

    const workBtn = document.createElement("button");
    workBtn.textContent = "Set Work Plane";
    workBtn.style.cssText = btnStyle(false);
    workBtn.disabled = pl.id === activeId;
    if (workBtn.disabled) workBtn.style.opacity = ".45";
    workBtn.onclick = () => {
      refPlanesStore.setActiveWorkPlane(pl.id);
      openViewToolsManager("refplanes");
    };
    row.appendChild(workBtn);

    if (!pl.pinned) {
      const edit = document.createElement("button");
      edit.textContent = "Edit";
      edit.style.cssText = btnStyle(false);
      edit.onclick = async () => {
        const horizontal = Math.abs(pl.normal.y) > 0.9;
        const alongX = Math.abs(pl.normal.x) >= Math.abs(pl.normal.z);
        const r = await openFormModal({
          title: "Edit Reference Plane",
          subtitle: pl.id,
          fields: [
            { kind: "text", key: "name", label: "Name", default: pl.name },
            {
              kind: "number", key: "offset",
              label: horizontal ? "Elevation" : alongX ? "Offset X (east)" : "Offset Z (north)",
              default: horizontal ? pl.origin.y : alongX ? pl.origin.x : pl.origin.z,
              unit: "m", step: 0.1,
              hint: "Moves the plane along its normal; orientation is kept.",
            },
            { kind: "number", key: "extent", label: "Extent (half-length)", default: pl.extent, unit: "m", step: 0.5 },
          ],
        });
        if (!r) return;
        const name = String(r.name ?? "").trim();
        const offset = Number(r.offset);
        const extent = Number(r.extent);
        if (!name || !Number.isFinite(offset) || !Number.isFinite(extent) || extent <= 0) {
          window.dispatchEvent(new CustomEvent("obs-toast", {
            detail: { message: "Reference plane unchanged: a name, a numeric offset and a positive extent are required.", kind: "warn" },
          }));
          return;
        }
        // Move along the normal so the offset field means the same
        // thing for angled planes as for axis-aligned ones.
        const delta = offset - (horizontal ? pl.origin.y : alongX ? pl.origin.x : pl.origin.z);
        const origin = {
          x: pl.origin.x + pl.normal.x * delta,
          y: pl.origin.y + pl.normal.y * delta,
          z: pl.origin.z + pl.normal.z * delta,
        };
        if (refPlanesStore.updatePlane(pl.id, { name, origin, extent })) {
          openViewToolsManager("refplanes");
        } else {
          window.dispatchEvent(new CustomEvent("obs-toast", {
            detail: { message: "Reference plane could not be updated.", kind: "warn" },
          }));
        }
      };
      row.appendChild(edit);

      const del = document.createElement("button");
      del.textContent = "Delete";
      del.style.cssText = btnStyle(true, true);
      del.onclick = async () => {
        if (await confirmDialog("Delete reference plane", `Delete "${pl.name}"?`)) {
          if (refPlanesStore.removePlane(pl.id)) openViewToolsManager("refplanes");
        }
      };
      row.appendChild(del);
    }
    host.appendChild(row);
  }
}


function renderFilters(host: HTMLElement): void {
  const list = listViewFilters();
  if (!list.length) {
    host.innerHTML = `<div style="color:#64748b;text-align:center;padding:30px">No view filters yet. Use "Create Filter" in the View tab to add one.</div>`;
    const add = document.createElement("button");
    add.textContent = "+ New Filter";
    add.style.cssText = btnStyle(true);
    add.onclick = async () => {
      const m = await import("../modules/view-filters/dialog");
      m.openFilterEditor(null, { onSaved: () => openViewToolsManager() });
    };
    host.appendChild(add);
    return;
  }
  host.innerHTML = "";
  for (const vf of list) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid #242734";
    const info = document.createElement("div");
    info.style.flex = "1";
    const colorChip = `<span style="display:inline-block;width:12px;height:12px;border-radius:2px;background:${vf.override.lineColor ?? "#64748b"};vertical-align:middle;margin-inline-end:4px"></span>`;
    info.innerHTML = `
      <div style="font-weight:600;color:#e8eaf0">${colorChip}${escapeHtml(vf.name)}</div>
      <div style="font-size:11px;color:#94a3b8;margin-top:2px">
        ${vf.id} · categories: ${vf.categories.join(", ") || "(any)"} ·
        ${vf.rules.length} rule(s) (${vf.ruleLogic.toUpperCase()})
      </div>
    `;
    row.appendChild(info);
    const edit = document.createElement("button");
    edit.textContent = "Edit";
    edit.style.cssText = btnStyle(false);
    edit.onclick = async () => {
      const m = await import("../modules/view-filters/dialog");
      m.openFilterEditor(vf.id, { onSaved: () => openViewToolsManager() });
    };
    row.appendChild(edit);
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.style.cssText = btnStyle(true, true);
    del.onclick = async () => {
      if (await confirmDialog("Delete filter", `Delete "${vf.name}"?`)) {
        deleteViewFilter(vf.id);
        openViewToolsManager();
      }
    };
    row.appendChild(del);
    host.appendChild(row);
  }
}

function renderCropRegions(host: HTMLElement): void {
  const list = listCropRegions();
  if (!list.length) {
    host.innerHTML = `<div style="color:#64748b;text-align:center;padding:30px">No crop regions yet. Use "Toggle" in the View tab → Crop View group to create one.</div>`;
    return;
  }
  host.innerHTML = "";
  for (const cr of list) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:10px;padding:10px;border-bottom:1px solid #242734";
    const info = document.createElement("div");
    info.style.flex = "1";
    const sizeX = (cr.maxX - cr.minX).toFixed(1);
    const sizeY = (cr.maxY - cr.minY).toFixed(1);
    info.innerHTML = `
      <div style="font-weight:600;color:#e8eaf0">${escapeHtml(cr.viewId)}
        <span style="font-size:11px;color:${cr.enabled ? "#22c55e" : "#94a3b8"};font-weight:normal;margin-inline-start:8px">${cr.enabled ? "● enabled" : "○ disabled"}</span>
      </div>
      <div style="font-size:11px;color:#94a3b8;margin-top:2px">
        ${sizeX}×${sizeY} m · center (${(cr.minX + cr.maxX) / 2}, ${(cr.minY + cr.maxY) / 2})
      </div>
    `;
    row.appendChild(info);
    const edit = document.createElement("button");
    edit.textContent = "Edit";
    edit.style.cssText = btnStyle(false);
    edit.onclick = async () => {
      const r = await openFormModal({
        title: "Edit Crop Region",
        subtitle: cr.viewId,
        fields: [
          { kind: "number", key: "minX", label: "Min X", default: cr.minX, unit: "m", step: 0.1 },
          { kind: "number", key: "maxX", label: "Max X", default: cr.maxX, unit: "m", step: 0.1 },
          { kind: "number", key: "minY", label: "Min Y", default: cr.minY, unit: "m", step: 0.1 },
          { kind: "number", key: "maxY", label: "Max Y", default: cr.maxY, unit: "m", step: 0.1 },
          { kind: "checkbox", key: "enabled", label: "Enabled", default: cr.enabled },
        ],
      });
      if (!r) return;
      setCropRegion(cr.viewId, { minX: r.minX, maxX: r.maxX, minY: r.minY, maxY: r.maxY, enabled: r.enabled });
      openViewToolsManager();
    };
    row.appendChild(edit);
    const del = document.createElement("button");
    del.textContent = "Delete";
    del.style.cssText = btnStyle(true, true);
    del.onclick = async () => {
      if (await confirmDialog("Delete crop region", `Delete crop region for "${cr.viewId}"?`)) {
        deleteCropRegion(cr.viewId);
        openViewToolsManager();
      }
    };
    row.appendChild(del);
    host.appendChild(row);
  }
}

function btnStyle(primary: boolean, danger = false): string {
  if (danger) {
    return `
      padding:5px 12px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:600;
      background:transparent;color:#f87171;border:1px solid #7f1d1d;
    `;
  }
  return `
    padding:5px 12px;border-radius:5px;cursor:pointer;font-size:12px;font-weight:600;
    background:${primary ? "#0e7490" : "transparent"};
    color:${primary ? "#fff" : "#94a3b8"};
    border:1px solid ${primary ? "#0e7490" : "#2a2e3a"};
  `;
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

export function setupViewToolsManager() {
  console.log("[view-tools-manager] ready.");
  return openViewToolsManager;
}
