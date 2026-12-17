/**
 * Keynotes panel — load a keynote file, find a keynote, place its tag.
 *
 * Non-modal on purpose: tagging is repetitive, one element after another, so the
 * panel stays open while the user clicks elements in the plan. A modal would
 * have to be reopened for every tag.
 *
 * The panel is a face over modules/keynotes: it loads the tab-delimited file the
 * module already parses, searches it, lists the legend rows the sheet legend
 * will print, and arms the plan's keynote tool with the selected keynote.
 */

import {
  assignKeynote,
  getAssignments,
  listKeynotes,
  loadKeynoteFile,
  legendToCSV,
  removeAssignment,
  searchKeynotes,
  type Keynote,
} from "../modules/keynotes/types";
import { keynoteLegendRows } from "../modules/keynotes/render";
import { setToolKeynote } from "../modules/keynotes/tool-state";
import { MODULE_STATE_CHANGED_EVENT } from "../modules/projects/module-state";
import { ctx } from "../core/context";
import { uiAlert } from "../core/notify";

let panel: HTMLElement | null = null;
let visible = false;
let query = "";
let selectedCode: string | null = null;

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

/** Keynotes matching the search box; every keynote when the box is empty. */
export function filteredKeynotes(q: string): Keynote[] {
  const trimmed = String(q ?? "").trim();
  return trimmed ? searchKeynotes(trimmed) : listKeynotes();
}

/** The keynote the panel will tag with: the selection, or the first match. */
export function selectedKeynote(q: string, selected: string | null): Keynote | null {
  const list = filteredKeynotes(q);
  if (!list.length) return null;
  return list.find((k) => k.code === selected) ?? list[0];
}

/** The panel's legend rows, which are the rows the sheet legend prints. */
export function panelLegendRows() {
  const titles = new Map(listKeynotes().map((k) => [k.code, k.title]));
  return keynoteLegendRows(getAssignments(null), titles);
}

function render(): void {
  if (!panel) return;
  const list = filteredKeynotes(query);
  const chosen = selectedKeynote(query, selectedCode);
  const rows = panelLegendRows();
  const assignments = getAssignments(null);

  const listHtml = list.length
    ? list.map((k) => {
        const on = chosen && chosen.code === k.code;
        return `<button type="button" class="obs-kn-row${on ? " is-on" : ""}" data-code="${esc(k.code)}"` +
          ` style="display:block;width:100%;text-align:start;padding:5px 8px;margin:0 0 3px;border-radius:5px;` +
          `border:1px solid ${on ? "#38bdf8" : "#334155"};background:${on ? "#0b3a52" : "#0f172a"};color:#e2e8f0;` +
          `cursor:pointer;font:12px/1.3 system-ui,sans-serif;">` +
          `<span style="color:#7dd3fc">${esc(k.code)}</span> ${esc(k.title)}</button>`;
      }).join("")
    : `<div style="color:#94a3b8;font-size:12px;padding:6px 0">${listKeynotes().length ? "No keynote matches that search" : "No keynote file loaded yet"}</div>`;

  const legendHtml = rows.length
    ? rows.map((r) =>
        `<div style="display:flex;gap:8px;font-size:12px;padding:2px 0;border-bottom:1px solid #263041">` +
        `<span style="color:#7dd3fc;min-width:18px">${r.number}</span>` +
        `<span style="flex:1">${esc(r.title || r.code)}</span>` +
        `<span style="color:#94a3b8">${r.count}</span></div>`).join("")
    : `<div style="color:#94a3b8;font-size:12px">No tags in this project yet</div>`;

  const placeHint = !listKeynotes().length
    ? "Step 1: load a keynote file (tab-separated code and description). Step 2: pick a code. Step 3: Place tag, then click an element in the plan."
    : !chosen
      ? "Pick a keynote code in the list above, then press Place tag and click an element in the plan."
      : `Ready: Place tag arms the plan with ${esc(chosen.code)}. If the plan is not open yet, open it and the tag stays armed; the tag draws as a numbered bubble and the legend above is what the sheet legend prints.`;

  panel.innerHTML = `
    <div class="obs-panel-header" style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #334155;font-weight:600">
      <span>Keynotes</span>
      <button type="button" class="obs-icon-btn" data-act="close" style="background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer">&times;</button>
    </div>
    <div class="obs-panel-body" style="padding:12px">
      <div style="display:flex;gap:6px;margin-bottom:10px;align-items:center">
        <label style="flex:1;display:inline-block;padding:5px 8px;border:1px dashed #475569;border-radius:6px;font-size:12px;color:#cbd5e1;cursor:pointer;text-align:center">
          Load keynote file
          <input id="obs-kn-file" type="file" accept=".txt,.csv,text/plain,text/csv" style="display:none">
        </label>
      </div>
      <input id="obs-kn-search" type="search" placeholder="Search code or description" value="${esc(query)}"
        style="width:100%;box-sizing:border-box;padding:6px 8px;margin-bottom:8px;border-radius:6px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;font-size:12px">
      <div id="obs-kn-list" style="max-height:190px;overflow:auto;margin-bottom:10px">${listHtml}</div>
      <div style="font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px">
        Keynote legend &middot; ${assignments.length} tag(s)
      </div>
      <div id="obs-kn-legend" style="max-height:150px;overflow:auto;margin-bottom:10px">${legendHtml}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <button type="button" data-act="place"
          style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #0ea5e9;background:${chosen ? "#0369a1" : "#1e293b"};color:#e2e8f0;cursor:pointer;font-size:12px">
          Place tag${chosen ? ` &middot; ${esc(chosen.code)}` : ""}
        </button>
        <button type="button" data-act="csv" style="padding:6px 8px;border-radius:6px;border:1px solid #475569;background:#334155;color:#e2e8f0;cursor:pointer;font-size:12px">Export CSV</button>
      </div>
      <div style="font-size:11px;color:#94a3b8;margin-top:8px">
        ${placeHint}
      </div>
    </div>`;

  const fileInput = panel.querySelector<HTMLInputElement>("#obs-kn-file");
  fileInput?.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const n = loadKeynoteFile(String(reader.result ?? ""));
      uiAlert(n ? `Loaded ${n} keynote(s)` : "That file had no keynotes — expected tab-separated code and description");
      selectedCode = null;
      render();
    };
    reader.readAsText(file);
  });
  const search = panel.querySelector<HTMLInputElement>("#obs-kn-search");
  search?.addEventListener("input", () => {
    query = search.value;
    render();
    const again = panel?.querySelector<HTMLInputElement>("#obs-kn-search");
    if (again) { again.focus(); again.setSelectionRange(query.length, query.length); }
  });
  panel.querySelectorAll<HTMLElement>(".obs-kn-row").forEach((row) => {
    row.addEventListener("click", () => { selectedCode = row.dataset.code ?? null; render(); });
  });
  panel.querySelectorAll<HTMLElement>("[data-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = btn.dataset.act;
      if (act === "close") setKeynotesPanelVisible(false);
      if (act === "csv") {
        const csv = legendToCSV();
        try {
          const blob = new Blob([csv], { type: "text/csv" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url; a.download = "keynote-legend.csv"; a.click();
          URL.revokeObjectURL(url);
        } catch { uiAlert("Could not export the legend CSV"); }
      }
      if (act === "place") {
        // The button answers every click: a precondition the user cannot see is
        // a silent no-op, which reads as a broken button.
        if (!listKeynotes().length) {
          uiAlert("Load a keynote file first — Place tag arms the plan with the keynote you pick.");
          return;
        }
        if (!chosen) {
          uiAlert("Pick a keynote code in the list above, then press Place tag.");
          return;
        }
        setToolKeynote(chosen.code);
        const planView = (ctx.features as unknown as Record<string, { setTool?: (t: string) => void }>).planView;
        planView?.setTool?.("keynote");
        uiAlert(`Click an element to attach keynote ${chosen.code}`);
      }
    });
  });
}

function ensurePanel(): HTMLElement {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "obs-keynotes-panel";
  panel.className = "obs-side-panel";
  panel.style.cssText =
    "position:fixed;top:48px;right:12px;width:340px;max-height:calc(100vh - 80px);" +
    "background:#1e2430;color:#e2e8f0;border:1px solid #334155;border-radius:10px;" +
    "box-shadow:0 12px 40px rgba(0,0,0,.45);z-index:8000;display:none;overflow:auto;" +
    "font:13px/1.4 system-ui,sans-serif;";
  document.body.appendChild(panel);
  return panel;
}

export function setKeynotesPanelVisible(on: boolean): void {
  visible = on;
  ensurePanel().style.display = on ? "block" : "none";
  if (on) render();
}
export function toggleKeynotesPanel(): void { setKeynotesPanelVisible(!visible); }
export function isKeynotesPanelVisible(): boolean { return visible; }

export function setupKeynotesPanel(): void {
  ensurePanel();
  // A tag placed from the plan (or an assignment removed anywhere) changes the
  // legend rows. Repaint while the panel is open so the list it shows is the
  // list the sheet will print, without the user reopening it.
  try {
    window.addEventListener(MODULE_STATE_CHANGED_EVENT, () => { if (visible) render(); });
  } catch { /* non-browser */ }
  (ctx.features as unknown as Record<string, unknown>).keynotesPanel = {
    open: () => setKeynotesPanelVisible(true),
    close: () => setKeynotesPanelVisible(false),
    toggle: toggleKeynotesPanel,
    isVisible: isKeynotesPanelVisible,
    refresh: () => { if (visible) render(); },
  };
}
