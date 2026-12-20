/**
 * Sheets panel — production documentation UI.
 * Create sheets, place viewports, export SVG for print/PDF workflows.
 */
import { promptLine, confirmDialog } from "./form-modal";
import {
  listSheets,
  getSheet,
  createSheet,
  updateSheet,
  deleteSheet,
  addViewport,
  removeViewport,
  createDefaultSheetSet,
  ensureDefaultTitleblock,
  getTitleblock,
  listTitleblocks,
  updateTitleblock,
  cloneTitleblock,
  bootSheetsStore,
  insertSheet,
  onSheetsChange,
  getSheetSizeMm,
  setSheetPaper,
} from "../modules/sheets/sheets";
import { PAPER_SIZES } from "../core/paper-sizes";
import { exportSheetSvg } from "../modules/sheets/sheet-composer";
import { exportAllSheetsToPdf, downloadSingleSheetPdf } from "../modules/export/sheet-pdf";
import { getCurrentCadDoc } from "../modules/cad-viewer/cad-current-doc";
import { cadLayoutPaperLabel } from "../modules/export/cad-layout-plot";
import { createView, getView, listViewsByKind } from "../modules/views/store";
import type { ViewDef } from "../modules/views/types";
import { ctx } from "../core/context";
import type { SheetDef } from "../modules/projects/types";
import { pushSheetChange } from "../modules/sheets/sheet-undo";
import { cloneSheet } from "../modules/sheets/sheets";
import { history } from "./history";
import { uiAlert } from "../core/notify";

let panel: HTMLElement | null = null;
let visible = false;
let activeId: string | null = null;

/**
 * The plan view the plan workspace is annotating, when it is a plan.
 *
 * The workspace binds annotation (matchlines, dimensions, tags) to the view id
 * it is drawing, so a sheet that names any other plan view loses all of it.
 * Returns null when the workspace is not open on a plan, so the caller can
 * fall back to the first plan view.
 */
function currentPlanView(): ViewDef | null {
  try {
    const planView = (ctx.features as unknown as {
      planView?: { currentViewId?: () => string };
    })?.planView;
    const viewId = planView?.currentViewId?.();
    const view = viewId ? getView(viewId) : null;
    return view && (view.kind === "plan" || view.kind === "rcp") ? view : null;
  } catch {
    return null;
  }
}
// Title-block editor disclosure state, kept across re-renders so editing a
// field does not collapse the section under the cursor.
let tbOpen = false;

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
}

function render() {
  if (!panel) return;
  const sheets = listSheets();
  const active = sheets.find((s) => s.id === activeId) ?? sheets[0] ?? null;
  if (active) activeId = active.id;
  // A20: CAD layouts of the current drawing, read live when the panel
  // renders. Read-only bridge — the rows display each layout as a sheet
  // (number/name from the layout name, paper from its page setup) and
  // nothing here edits, renames or deletes a CAD layout; no data moves
  // between the two sheet stores. 2D-27: clicking a row opens the
  // Drawing Editor on that layout (openCadLayout) — the tab is usually
  // gone by the time this panel is used, so the registry doc is
  // re-mounted from its serialised DXF and the layout applied on load.
  const cadDoc = getCurrentCadDoc();
  const cadLayouts = cadDoc?.doc.layouts ?? [];

  panel.innerHTML = `
    <div class="obs-panel-header">
      <span>Sheets · Production</span>
      <button type="button" class="obs-icon-btn" data-act="close">×</button>
    </div>
    <div class="obs-panel-body obs-sheets">
      <div class="obs-sheets__hint">
        Professional drawing sheets with titleblocks. Place plans, export SVG for print or PDF.
        Competes with BIM / Bentley sheet production.
      </div>
      <div class="obs-sheets__toolbar">
        <button type="button" data-act="new">+ Sheet</button>
        <button type="button" data-act="defaults">Default set</button>
        <button type="button" data-act="export" ${active ? "" : "disabled"}>Export SVG</button>
        <button type="button" data-act="publish-pdf" style="background:#16a34a;color:#fff;border-color:#16a34a">📄 Publish PDF</button>
      </div>
      <div class="obs-sheets__list">
        ${sheets.length === 0
          ? `<div class="obs-sheets__empty">No sheets. Create one or load the default set.</div>`
          : sheets.map((s) => `
            <div class="obs-sheets__row ${s.id === activeId ? "is-active" : ""}" data-id="${esc(s.id)}" data-act="select">
              <span class="obs-sheets__no">${esc(s.number)}</span>
              <span class="obs-sheets__name">${esc(s.name)}</span>
              <span class="obs-sheets__meta">${s.size} · ${s.viewports.length} vp</span>
              <button type="button" data-act="del" data-id="${esc(s.id)}" title="Delete">×</button>
            </div>`).join("")}
      </div>
      <div class="obs-sheets__cad">
        <div class="obs-sheets__cad-head">CAD layouts${cadDoc ? ` · ${esc(cadDoc.name || "untitled drawing")}` : ""} — read-only</div>
        ${!cadDoc
          ? `<div class="obs-sheets__empty">No CAD drawing open — open a drawing in the Drawing Editor.</div>`
          : cadLayouts.length === 0
            ? `<div class="obs-sheets__empty">The current drawing has no layouts yet.</div>`
            : cadLayouts.map((l, i) => `
            <div class="obs-sheets__row obs-sheets__row--cad" data-act="open-cad" data-li="${i}" data-name="${esc(l.name)}" title="Open this layout in the Drawing Editor">
              <span class="obs-sheets__name">${esc(l.name)}</span>
              <span class="obs-sheets__meta">${esc(cadLayoutPaperLabel(l, cadDoc.doc.pageSetups))} · ${l.viewports?.length ?? 0} vp</span>
              <span class="obs-sheets__meta" style="color:#fbbf24">CAD</span>
            </div>`).join("")}
      </div>
      ${active ? renderActive(active) : ""}
    </div>
  `;

  const paperChanged = () => {
    const cur = activeId ? getSheet(activeId) : undefined;
    if (!cur) return;
    const sz = panel!.querySelector<HTMLSelectElement>("[data-sheet-size]");
    const or = panel!.querySelector<HTMLSelectElement>("[data-sheet-orient]");
    if (!sz || !or) return;
    const before = cloneSheet(cur);
    setSheetPaper(cur.id, sz.value as SheetDef["size"], or.value as SheetDef["orientation"]);
    const after = getSheet(cur.id);
    if (after) pushSheetChange("Change sheet paper", before, after);
    render();
  };
  panel.querySelector("[data-sheet-size]")?.addEventListener("change", paperChanged);
  panel.querySelector("[data-sheet-orient]")?.addEventListener("change", paperChanged);

  panel.querySelector(".obs-sheets__tb")?.addEventListener("toggle", (e) => {
    tbOpen = (e.target as HTMLDetailsElement).open;
  });

  // Title-block field edits: one undo step per committed change (change fires
  // on blur/Enter, so a re-render never lands mid-word). The store persists on
  // notify(), and updateTitleblock() bumps the sheets that use the block so
  // previews and the exported SVG/PDF pick the new values up.
  panel.querySelectorAll("[data-tbf]").forEach((el) => {
    el.addEventListener("change", () => {
      const cur = activeId ? getSheet(activeId) : undefined;
      const tb = cur ? getTitleblock(cur.titleblockId) : undefined;
      if (!tb) return;
      const idx = Number((el as HTMLElement).dataset.tbf);
      const part = (el as HTMLElement).dataset.tbfPart as "label" | "value" | undefined;
      if (!part || !Number.isFinite(idx) || !tb.fields[idx]) return;
      const next = (el as HTMLInputElement).value;
      if (tb.fields[idx][part] === next) return;
      const before = cloneTitleblock(tb).fields.map((f) => ({ ...f }));
      const fields = tb.fields.map((f, i) => (i === idx ? { ...f, [part]: next } : { ...f }));
      updateTitleblock(tb.id, { fields });
      const after = getTitleblock(tb.id);
      if (after) {
        const afterFields = after.fields.map((f) => ({ ...f }));
        history.push({
          label: `Edit title block ${part}`,
          apply: () => { updateTitleblock(tb.id, { fields: afterFields.map((f) => ({ ...f })) }); render(); },
          revert: () => { updateTitleblock(tb.id, { fields: before.map((f) => ({ ...f })) }); render(); },
        });
      }
      render();
    });
  });

  panel.querySelectorAll("[data-act]").forEach((el) => {
    const act = (el as HTMLElement).dataset.act!;
    const id = (el as HTMLElement).dataset.id;
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (act === "close") { setVisible(false); return; }
      if (act === "new") {
        const s = createSheet();
        pushSheetChange("Create sheet", null, s);
        activeId = s.id;
        render();
        return;
      }
      if (act === "defaults") {
        const beforeCount = listSheets().length;
        createDefaultSheetSet();
        if (listSheets().length > beforeCount) {
          // One undo step for the whole default set.
          const created = listSheets().slice(beforeCount);
          history.push({
            label: "Create default sheet set",
            apply: () => { for (const s of created) insertSheet(s); },
            revert: () => { for (const s of created) deleteSheet(s.id); },
          });
        }
        render();
        return;
      }
      if (act === "export" && activeId) { exportSheetSvg(activeId); return; }
      if (act === "select" && id) { activeId = id; render(); return; }
      if (act === "open-cad") {
        // 2D-27: click through to the viewer on that CAD layout. Resolve
        // against the live document at click time (the viewer may have
        // added, renamed or deleted layouts since this panel rendered),
        // then open the viewer on it. The viewer is imported lazily so
        // this panel never creates a static cycle with it.
        const nm = (el as HTMLElement).dataset.name ?? "";
        const li = Number((el as HTMLElement).dataset.li);
        const live = getCurrentCadDoc();
        const byName = live?.doc.layouts?.findIndex((l) => l.name === nm) ?? -1;
        const target = byName >= 0 ? byName : (Number.isFinite(li) ? li : -1);
        if (target < 0) { uiAlert("That layout no longer exists — reopen the Sheets panel."); return; }
        void import("./cad-viewer").then((m) => {
          const r = m.openCadLayout(target);
          if (r.ok) setVisible(false);
          else uiAlert(r.error ?? "Could not open that layout.");
        });
        return;
      }
      if (act === "del" && id) {
        void confirmDialog("Delete sheet", "Delete this sheet?").then((yes) => {
          if (!yes) return;
          const before = getSheet(id);
          deleteSheet(id);
          if (before) pushSheetChange("Delete sheet", before, null);
          if (activeId === id) activeId = null;
          render();
        });
        return;
      }
      if (act === "tb-attach" && activeId) {
        const tb = listTitleblocks()[0] ?? ensureDefaultTitleblock();
        const before = cloneSheet(active!);
        updateSheet(activeId, { titleblockId: tb.id });
        const after = getSheet(activeId);
        pushSheetChange("Attach title block", before, after ? cloneSheet(after) : null);
        tbOpen = true;
        render();
        return;
      }
      if (act === "add-vp" && activeId) {
        const size = getSheetSizeMm(active!.size, active!.orientation);
        const before = cloneSheet(active!);
        // The viewport must reference a view that actually exists. The
        // seeded store always has plan-level-0/1, but a fresh/empty store
        // would leave a dangling "plan-current" id (which renders as the
        // red dashed missing-view box) — so create a plan view if none
        // exists. Found by hardening-plan item 13 while generating the
        // leg-6 sheet PDF: every placed viewport was dangling.
        //
        // Place the plan the user is annotating, not whichever plan view
        // sorts first. A project carries the legacy seeded "plan-level-0"
        // beside the level's own canonical plan-<levelId> (see
        // ensurePlanViewForLevel), and anything bound to a view id — a
        // matchline, a dimension, a tag — draws only on the view it was
        // placed in. Taking views[0] put the legacy view on the sheet, so
        // the composed sheet showed walls, grids and bubbles and lost the
        // matchline entirely (tests/e2e/sheet-annotation.spec.ts).
        const plan = currentPlanView() ?? listViewsByKind("plan")[0] ?? createView("plan", "Level 0 Plan");
        addViewport(activeId, {
          viewId: plan.id,
          viewType: "plan",
          x: 20,
          y: 20,
          width: Math.min(400, size.w - 40),
          height: Math.min(280, size.h - 80),
          scale: "1:100",
          title: "Plan View",
        });
        const after = getSheet(activeId);
        pushSheetChange("Add viewport", before, after ? cloneSheet(after) : null);
        render();
        return;
      }
      if (act === "publish-pdf") {
        const sheets = listSheets();
        if (!sheets.length) { uiAlert("No sheets to publish."); return; }
        void (async () => {
          try {
            if (activeId) {
              await downloadSingleSheetPdf(activeId);
            } else {
              await exportAllSheetsToPdf(sheets);
            }
            window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message: "PDF published successfully", kind: "success" } }));
          } catch (e) {
            console.error("[sheets] PDF publish failed", e);
            uiAlert("PDF export failed. See console.");
          }
        })();
        return;
      }
      if (act === "rename" && activeId) {
        const sid = activeId, cur = active!.name;
        void promptLine("Rename sheet", "Sheet name", cur).then((name) => {
          if (name != null && name.trim() && name.trim() !== cur) {
            const before = cloneSheet(active!);
            updateSheet(sid, { name: name.trim() });
            const after = getSheet(sid);
            pushSheetChange("Rename sheet", before, after ? cloneSheet(after) : null);
          }
          render();
        });
        return;
      }
      if (act === "renumber" && activeId) {
        const sid = activeId, cur = active!.number;
        void promptLine("Renumber sheet", "Sheet number", cur).then((number) => {
          if (number != null && number.trim() && number.trim() !== cur) {
            const before = cloneSheet(active!);
            updateSheet(sid, { number: number.trim() });
            const after = getSheet(sid);
            pushSheetChange("Renumber sheet", before, after ? cloneSheet(after) : null);
          }
          render();
        });
        return;
      }
    });
  });
}

function renderActive(s: SheetDef) {
  return `
    <div class="obs-sheets__detail">
      <div class="obs-sheets__detail-head">
        <strong>${esc(s.number)}</strong>
        <button type="button" data-act="renumber">No.</button>
        <button type="button" data-act="rename">Name</button>
      </div>
      <div class="obs-sheets__detail-name">${esc(s.name)}</div>
      <div class="obs-sheets__detail-meta">${s.size} · ${s.orientation} · ${s.viewports.length} viewports</div>
      <div class="obs-sheets__paper" style="display:flex;gap:6px;margin:6px 0">
        <select data-sheet-size aria-label="Sheet paper size" style="flex:1;background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:3px">
          ${(["iso", "ansi", "arch"] as const).map((fam) => `<optgroup label="${fam === "iso" ? "ISO (A series)" : fam === "ansi" ? "US — ANSI" : "US — Architectural"}">${PAPER_SIZES.filter((p) => p.family === fam).map((p) => `<option value="${p.id}"${p.id === s.size ? " selected" : ""}>${esc(p.label)}</option>`).join("")}</optgroup>`).join("")}
        </select>
        <select data-sheet-orient aria-label="Sheet orientation" style="background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:4px;padding:3px">
          <option value="landscape"${s.orientation === "landscape" ? " selected" : ""}>Landscape</option>
          <option value="portrait"${s.orientation === "portrait" ? " selected" : ""}>Portrait</option>
        </select>
      </div>
      <button type="button" data-act="add-vp" class="obs-sheets__add-vp">+ Place plan viewport</button>
      <ul class="obs-sheets__vps">
        ${s.viewports.map((v) => `
          <li>${esc(v.title ?? v.viewType)} · ${esc(v.scale)}
            <button type="button" data-act="rm-vp" data-vpid="${esc(v.id)}">×</button>
          </li>`).join("")}
      </ul>
      ${titleblockEditor(s)}
    </div>
  `;
}

/**
 * Editable title-block fields for the active sheet. The sheet's own
 * TitleblockDef is what titleblockRows() prints (SVG and PDF), so editing a
 * label or value here changes the printed sheet; the store persists it in the
 * session mirror and in the project file. Rows whose printed value is not the
 * stored one say so: Scale comes from the placed viewports, a blank Date prints
 * today, and the sheet number/name rows are printed as the sheet identity line.
 */
function titleblockEditor(s: SheetDef): string {
  const tb = getTitleblock(s.titleblockId);
  if (!tb) {
    return `
      <div class="obs-sheets__tb">
        <div class="obs-sheets__tb-head">Title block</div>
        <div class="obs-sheets__hint">This sheet has no title block record, so it prints the built-in default fields and they cannot be edited.</div>
        <button type="button" data-act="tb-attach">Use the standard title block</button>
      </div>`;
  }
  const rows = tb.fields.map((f, i) => {
    const key = (f.label || "").trim().toLowerCase();
    const note =
      key === "scale"
        ? "value printed from the placed viewports"
        : key === "date"
          ? "leave blank to print today's date"
          : key === "sheet no." || key === "sheet no" || key === "sheet name"
            ? "printed as the sheet number/name line"
            : "";
    return `
      <div class="obs-sheets__tb-row">
        <input class="obs-sheets__tb-label" data-tbf="${i}" data-tbf-part="label" value="${esc(f.label)}" aria-label="Title block field label" title="Field label">
        <input class="obs-sheets__tb-value" data-tbf="${i}" data-tbf-part="value" value="${esc(f.value)}" aria-label="${esc(f.label || "Field")} value" placeholder="—"${key === "scale" ? " disabled" : ""}>
        ${note ? `<span class="obs-sheets__tb-note">${esc(note)}</span>` : ""}
      </div>`;
  }).join("");
  return `
    <details class="obs-sheets__tb" data-tb-id="${esc(tb.id)}"${tbOpen ? " open" : ""}>
      <summary class="obs-sheets__tb-head">Title block fields <span class="obs-sheets__meta">${esc(tb.name)}</span></summary>
      <div class="obs-sheets__tb-rows">${rows}</div>
      <div class="obs-sheets__hint">These values print in the sheet title block, in the SVG and the PDF export.</div>
    </details>`;
}

function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.className = "obs-side-panel obs-sheets-panel";
  panel.style.cssText =
    "position:fixed;top:48px;right:12px;width:360px;max-height:calc(100vh - 80px);" +
    "background:#1e2430;color:#e2e8f0;border:1px solid #334155;border-radius:10px;" +
    "box-shadow:0 12px 40px rgba(0,0,0,.45);z-index:8000;display:none;overflow:auto;" +
    "font:13px/1.4 system-ui,sans-serif;";
  document.body.appendChild(panel);

  const style = document.createElement("style");
  style.textContent = `
    .obs-sheets__hint { font-size:11px; color:#94a3b8; margin-bottom:10px; }
    .obs-sheets__tb { margin-top:10px; border:1px solid #334155; border-radius:8px; padding:6px 8px; background:#182031; }
    .obs-sheets__tb-head { font-size:12px; font-weight:600; color:#e2e8f0; cursor:pointer; }
    .obs-sheets__tb-head .obs-sheets__meta { font-weight:400; color:#94a3b8; }
    .obs-sheets__tb-rows { display:flex; flex-direction:column; gap:4px; margin:8px 0 6px; }
    .obs-sheets__tb-row { display:grid; grid-template-columns:96px 1fr; gap:4px; align-items:center; }
    .obs-sheets__tb-row input { background:#0f172a; color:#e2e8f0; border:1px solid #334155; border-radius:4px; padding:3px 5px; font-size:11px; min-width:0; }
    .obs-sheets__tb-row input:focus { outline:1px solid #38bdf8; border-color:#38bdf8; }
    .obs-sheets__tb-row input:disabled { color:#94a3b8; background:#111827; }
    .obs-sheets__tb-note { grid-column:1 / -1; font-size:10px; color:#94a3b8; }
    .obs-sheets__tb button { background:#334155; border:1px solid #475569; color:#e2e8f0; border-radius:6px; padding:4px 8px; cursor:pointer; font-size:12px; }
    .obs-sheets__toolbar { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:10px; }
    .obs-sheets__toolbar button {
      background:#334155; border:1px solid #475569; color:#e2e8f0; border-radius:6px;
      padding:5px 10px; cursor:pointer; font-size:12px;
    }
    .obs-sheets__toolbar button:hover { background:#475569; }
    .obs-sheets__toolbar button:disabled { opacity:.4; cursor:default; }
    .obs-sheets__row {
      display:flex; align-items:center; gap:8px; padding:8px 10px; border-radius:6px;
      cursor:pointer; border:1px solid transparent;
    }
    .obs-sheets__row:hover { background:#0f172a; }
    .obs-sheets__row.is-active { background:#0f172a; border-color:#3b82f6; }
    .obs-sheets__no { font-weight:600; min-width:52px; color:#93c5fd; }
    .obs-sheets__name { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .obs-sheets__meta { font-size:11px; color:#64748b; }
    .obs-sheets__empty { color:#64748b; text-align:center; padding:16px 0; font-size:12px; }
    .obs-sheets__cad { margin-top:12px; }
    .obs-sheets__cad-head { font-size:11px; color:#94a3b8; text-transform:uppercase; letter-spacing:.04em; margin-bottom:4px; }
    /* 2D-27: CAD rows click through to the viewer on that layout
       (openCadLayout) — pointer + hover like the BIM rows. The rows
       stay read-only: nothing here edits, renames or deletes a CAD
       layout. */
    .obs-sheets__row--cad { cursor:pointer; }
    .obs-sheets__row--cad:hover { background:#0f172a; }
    .obs-sheets__row--cad .obs-sheets__name { color:#fde68a; }
    .obs-sheets__detail {
      margin-top:12px; padding:12px; background:#0f172a; border-radius:8px; border:1px solid #334155;
    }
    .obs-sheets__detail-head { display:flex; gap:6px; align-items:center; margin-bottom:4px; }
    .obs-sheets__detail-head button {
      background:#1e293b; border:1px solid #334155; color:#94a3b8; border-radius:4px;
      padding:2px 6px; font-size:11px; cursor:pointer;
    }
    .obs-sheets__detail-name { font-size:14px; margin-bottom:2px; }
    .obs-sheets__detail-meta { font-size:11px; color:#64748b; margin-bottom:10px; }
    .obs-sheets__add-vp {
      width:100%; background:#1d4ed8; border:none; color:#fff; border-radius:6px;
      padding:7px; cursor:pointer; font-size:12px; margin-bottom:8px;
    }
    .obs-sheets__add-vp:hover { background:#2563eb; }
    .obs-sheets__vps { list-style:none; margin:0; padding:0; font-size:12px; }
    .obs-sheets__vps li { display:flex; justify-content:space-between; padding:4px 0; color:#cbd5e1; }
    .obs-panel-header {
      display:flex; justify-content:space-between; align-items:center;
      padding:10px 12px; border-bottom:1px solid #334155; font-weight:600;
    }
    .obs-panel-body { padding:12px; }
    .obs-icon-btn { background:none; border:none; color:#94a3b8; font-size:18px; cursor:pointer; }
  `;
  document.head.appendChild(style);
  onSheetsChange(render);
  ensureDefaultTitleblock();
  return panel;
}

export function setVisible(on: boolean) {
  visible = on;
  const el = ensurePanel();
  el.style.display = on ? "block" : "none";
  if (on) render();
}

export function toggleSheetsPanel() {
  setVisible(!visible);
}

export function isSheetsPanelVisible() {
  return visible;
}

export function setupSheetsPanel() {
  bootSheetsStore(); // hydrate the session mirror before any panel renders
  ensurePanel();
}
