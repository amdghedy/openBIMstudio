/**
 * Print Setup dialog (Batch 8 Wave 1, audit 70/72) — the Sheets
 * panel's "Print Setup" entry point, and the shared output controls
 * the batch plotter dialog reuses so both pipelines offer the same
 * setup: combined vs separate PDFs, range, fit-to-paper / zoom,
 * colour / greyscale / black-and-white, file-name tokens with a live
 * preview, and named print sets persisted in the project document.
 */
import {
  createPrintSet, deletePrintSet, getPrintSettings, getSheet,
  listPrintSets, listSheets, setPrintSettings, updatePrintSetChecked,
} from "../modules/sheets/sheets";
import {
  FILE_NAME_TOKENS, normalizePrintSettings, pdfFileName,
  resolvePrintRange, unknownFileNameTokens,
  type FileNameContext, type PrintSettingsDef,
} from "../modules/sheets/print-setup";
import { PAPER_SIZES } from "../core/paper-sizes";
import { publishSheetsPdf, sheetFileNameContext } from "../modules/export/sheet-pdf";
import { registerCommand } from "./command-palette";
import { confirmDialog, promptLine } from "./form-modal";
import { uiAlert } from "../core/notify";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);

const LABEL = "font-size:12px;color:#94a3b8;display:block;margin-bottom:4px;";
const FIELD = "width:100%;box-sizing:border-box;background:#1e293b;border:1px solid #475569;color:#f8fafc;padding:6px 10px;border-radius:6px;font-size:13px;";
const BTN = "background:#334155;color:#f8fafc;border:1px solid #475569;padding:6px 12px;border-radius:6px;font-size:12px;cursor:pointer;";

export interface PrintSetupControls {
  el: HTMLDivElement;
  read(): PrintSettingsDef;
  write(settings: PrintSettingsDef): void;
  /** Refresh the file-name preview for this sheet context. */
  preview(ctx: FileNameContext | null): void;
}

/**
 * The shared output controls (everything except range/selection,
 * which each dialog owns). IDs are prefixed so two dialogs can never
 * collide; read() returns a normalised settings record.
 */
export function buildPrintSetupControls(
  initial: PrintSettingsDef, idPrefix: string,
): PrintSetupControls {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;gap:12px;";
  const paperOptions = PAPER_SIZES.map((p) =>
    `<option value="${p.id}">${esc(p.label)}</option>`).join("");
  el.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
      <div>
        <label style="${LABEL}" for="${idPrefix}-output">Output</label>
        <select id="${idPrefix}-output" style="${FIELD}">
          <option value="combined">Combined PDF (bookmarked)</option>
          <option value="separate">Separate PDF per sheet (one ZIP)</option>
        </select>
      </div>
      <div>
        <label style="${LABEL}" for="${idPrefix}-colour">Colour</label>
        <select id="${idPrefix}-colour" style="${FIELD}">
          <option value="colour">Colour</option>
          <option value="greyscale">Greyscale</option>
          <option value="black-and-white">Black &amp; white</option>
        </select>
      </div>
      <div>
        <label style="${LABEL}" for="${idPrefix}-fit">Paper / scale</label>
        <select id="${idPrefix}-fit" style="${FIELD}">
          <option value="sheet">Sheet paper, true size (100%)</option>
          <option value="fit">Fit to paper</option>
          <option value="zoom">Zoom % on sheet paper</option>
        </select>
      </div>
      <div id="${idPrefix}-zoom-wrap">
        <label style="${LABEL}" for="${idPrefix}-zoom">Zoom %</label>
        <input type="number" id="${idPrefix}-zoom" min="10" max="400" step="5" style="${FIELD}" />
      </div>
      <div id="${idPrefix}-paper-wrap">
        <label style="${LABEL}" for="${idPrefix}-paper">Fit to paper</label>
        <select id="${idPrefix}-paper" style="${FIELD}">${paperOptions}</select>
      </div>
      <div id="${idPrefix}-orient-wrap">
        <label style="${LABEL}" for="${idPrefix}-orient">Orientation</label>
        <select id="${idPrefix}-orient" style="${FIELD}">
          <option value="auto">Auto (follow sheet)</option>
          <option value="landscape">Landscape</option>
          <option value="portrait">Portrait</option>
        </select>
      </div>
    </div>
    <div>
      <label style="${LABEL}" for="${idPrefix}-pattern">File name pattern
        <span style="color:#64748b;">tokens: ${FILE_NAME_TOKENS.map((t) => `{${t}}`).join(" ")}</span>
      </label>
      <input type="text" id="${idPrefix}-pattern" style="${FIELD}" />
      <div id="${idPrefix}-preview" style="font-size:12px;color:#7dd3fc;margin-top:4px;"></div>
    </div>
    <div style="font-size:11px;color:#64748b;">
      Greyscale / black &amp; white convert the vector ink; embedded
      raster images (logos, photos) keep their colours.
    </div>`;

  const q = <T extends HTMLElement>(suffix: string) =>
    el.querySelector<T>(`#${idPrefix}-${suffix}`)!;
  const output = q<HTMLSelectElement>("output");
  const colour = q<HTMLSelectElement>("colour");
  const fit = q<HTMLSelectElement>("fit");
  const zoom = q<HTMLInputElement>("zoom");
  const paper = q<HTMLSelectElement>("paper");
  const orient = q<HTMLSelectElement>("orient");
  const pattern = q<HTMLInputElement>("pattern");
  const previewEl = q<HTMLDivElement>("preview");
  let previewCtx: FileNameContext | null = null;

  const syncVisibility = () => {
    q<HTMLDivElement>("zoom-wrap").style.display =
      fit.value === "zoom" ? "" : "none";
    const showPaper = fit.value === "fit";
    q<HTMLDivElement>("paper-wrap").style.display = showPaper ? "" : "none";
    q<HTMLDivElement>("orient-wrap").style.display = showPaper ? "" : "none";
  };
  const renderPreview = () => {
    const unknown = unknownFileNameTokens(pattern.value);
    const name = previewCtx
      ? pdfFileName(pattern.value, previewCtx)
      : pdfFileName(pattern.value, {
          sheetNumber: "A-101", sheetName: "Floor Plan", index: 1,
        });
    previewEl.textContent = `Preview (${output.value === "combined" ? "combined file: {sheetNumber} becomes Sheets" : "per sheet"}): ${name}`
      + (unknown.length
        ? `  (unknown token${unknown.length > 1 ? "s" : ""} ${unknown.map((t) => `{${t}}`).join(", ")} expand to nothing)`
        : "");
    previewEl.style.color = unknown.length ? "#fbbf24" : "#7dd3fc";
  };
  fit.addEventListener("change", syncVisibility);
  pattern.addEventListener("input", renderPreview);
  output.addEventListener("change", renderPreview);

  const write = (settings: PrintSettingsDef) => {
    const s = normalizePrintSettings(settings);
    output.value = s.outputMode;
    colour.value = s.colourMode;
    fit.value = s.fitMode;
    zoom.value = String(s.zoomPercent);
    paper.value = s.paperSize;
    orient.value = s.paperOrientation;
    pattern.value = s.fileNamePattern;
    syncVisibility();
    renderPreview();
  };
  write(initial);

  return {
    el,
    read: () => normalizePrintSettings({
      ...getPrintSettings(),
      outputMode: output.value,
      colourMode: colour.value,
      fitMode: fit.value,
      zoomPercent: Number(zoom.value),
      paperSize: paper.value,
      paperOrientation: orient.value,
      fileNamePattern: pattern.value,
    }),
    write,
    preview: (ctx) => { previewCtx = ctx; renderPreview(); },
  };
}

/**
 * Open the Print Setup dialog for the Sheets panel. `currentSheetId`
 * is the panel's active sheet (the "Current sheet" range).
 */
export function openPrintSetupPanel(currentSheetId: string | null): void {
  document.getElementById("obs-print-setup-modal")?.remove();
  const sheets = listSheets();
  const current = currentSheetId ? getSheet(currentSheetId) : undefined;
  const settings = getPrintSettings();

  const overlay = document.createElement("div");
  overlay.id = "obs-print-setup-modal";
  overlay.style.cssText = `
    position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.65);
    backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;`;
  const card = document.createElement("div");
  card.style.cssText = `
    background:#1e293b;color:#f8fafc;border-radius:12px;width:720px;
    max-width:95vw;max-height:88vh;display:flex;flex-direction:column;
    overflow:hidden;border:1px solid #334155;font-family:system-ui,sans-serif;`;
  card.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid #334155;display:flex;align-items:center;justify-content:space-between;">
      <div>
        <h2 style="margin:0;font-size:18px;font-weight:600;color:#38bdf8;">Print Setup</h2>
        <div style="font-size:13px;color:#94a3b8;margin-top:4px;">
          Publish sheets as PDF &bull; saved print sets live in the project
        </div>
      </div>
      <button id="obs-ps-close" style="background:transparent;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">&times;</button>
    </div>
    <div style="padding:20px;overflow-y:auto;display:flex;flex-direction:column;gap:16px;">
      <div style="background:#0f172a;padding:14px;border-radius:8px;border:1px solid #334155;">
        <label style="${LABEL}" for="obs-ps-set">Saved print set</label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <select id="obs-ps-set" style="${FIELD}flex:1;min-width:180px;"></select>
          <button id="obs-ps-set-apply" style="${BTN}">Apply</button>
          <button id="obs-ps-set-save" style="${BTN}">Save as new…</button>
          <button id="obs-ps-set-update" style="${BTN}">Update</button>
          <button id="obs-ps-set-rename" style="${BTN}">Rename…</button>
          <button id="obs-ps-set-delete" style="${BTN}">Delete</button>
        </div>
        <div id="obs-ps-set-status" style="font-size:12px;color:#94a3b8;margin-top:6px;"></div>
      </div>
      <div style="background:#0f172a;padding:14px;border-radius:8px;border:1px solid #334155;">
        <span style="${LABEL}">Print range</span>
        <div style="display:flex;gap:16px;flex-wrap:wrap;font-size:13px;">
          <label style="cursor:pointer;"><input type="radio" name="obs-ps-range" value="all" /> All sheets</label>
          <label style="cursor:pointer;"><input type="radio" name="obs-ps-range" value="selected" /> Selected sheets</label>
          <label style="cursor:pointer;"><input type="radio" name="obs-ps-range" value="current" ${current ? "" : "disabled"} />
            Current sheet${current ? ` (${esc(current.number)} - ${esc(current.name)})` : " (none active)"}</label>
        </div>
        <div id="obs-ps-sheets" style="margin-top:10px;max-height:180px;overflow-y:auto;">
          ${sheets.length === 0
            ? '<div style="color:#94a3b8;font-size:13px;">No sheets in this project yet — create one in the Sheets panel first.</div>'
            : sheets.map((s) => `
            <label style="display:flex;align-items:center;gap:8px;padding:5px 0;font-size:13px;cursor:pointer;">
              <input type="checkbox" class="obs-ps-sheet-cb" data-id="${s.id}"${s.placeholder ? "" : " checked"} />
              <strong>${esc(s.number)}</strong> &mdash; ${esc(s.name)}
              ${s.placeholder ? '<span style="color:#fbbf24">[Placeholder — prints marked]</span>' : ""}
              <span style="margin-inline-start:auto;color:#94a3b8;font-size:12px;">${s.size} ${s.orientation}</span>
            </label>`).join("")}
        </div>
      </div>
      <div id="obs-ps-controls" style="background:#0f172a;padding:14px;border-radius:8px;border:1px solid #334155;"></div>
    </div>
    <div style="padding:14px 20px;background:#0f172a;border-top:1px solid #334155;display:flex;justify-content:space-between;align-items:center;">
      <div id="obs-ps-status" style="font-size:13px;color:#94a3b8;">Ready</div>
      <button id="obs-ps-publish" style="background:#2563eb;color:#fff;border:none;padding:8px 18px;border-radius:6px;font-size:13px;font-weight:600;cursor:pointer;">
        Publish PDF
      </button>
    </div>`;
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const controls = buildPrintSetupControls(settings, "obs-ps");
  card.querySelector("#obs-ps-controls")!.appendChild(controls.el);

  const rangeRadios = [...card.querySelectorAll<HTMLInputElement>(
    'input[name="obs-ps-range"]',
  )];
  const setRange = (range: PrintSettingsDef["range"]) => {
    for (const r of rangeRadios) r.checked = r.value === range;
    syncSheetList();
  };
  const readRange = (): PrintSettingsDef["range"] =>
    (rangeRadios.find((r) => r.checked)?.value as PrintSettingsDef["range"])
    ?? "selected";
  const sheetBoxes = () => [...card.querySelectorAll<HTMLInputElement>(".obs-ps-sheet-cb")];
  const selectedIds = () => sheetBoxes()
    .filter((cb) => cb.checked)
    .map((cb) => cb.getAttribute("data-id") || "")
    .filter(Boolean);
  function syncSheetList() {
    const enabled = readRange() === "selected";
    for (const cb of sheetBoxes()) cb.disabled = !enabled;
    const first = sheets.find((s) => selectedIds().includes(s.id))
      ?? current ?? sheets[0];
    controls.preview(first ? sheetFileNameContext(first, 1) : null);
  }
  for (const r of rangeRadios) r.addEventListener("change", syncSheetList);
  for (const cb of sheetBoxes()) cb.addEventListener("change", syncSheetList);
  setRange(settings.range === "current" && !current ? "selected" : settings.range);

  // ── Saved print sets ──────────────────────────────────────────────
  const setSelect = card.querySelector<HTMLSelectElement>("#obs-ps-set")!;
  const setStatus = card.querySelector<HTMLDivElement>("#obs-ps-set-status")!;
  const refreshSets = (keepId?: string) => {
    const sets = listPrintSets();
    setSelect.innerHTML = sets.length
      ? sets.map((s) =>
          `<option value="${s.id}">${esc(s.name)} (${s.sheetIds.length} sheet${s.sheetIds.length === 1 ? "" : "s"})</option>`,
        ).join("")
      : '<option value="">No saved print sets yet</option>';
    if (keepId) setSelect.value = keepId;
    const has = sets.length > 0;
    for (const id of ["apply", "update", "rename", "delete"]) {
      card.querySelector<HTMLButtonElement>(`#obs-ps-set-${id}`)!.disabled = !has;
    }
  };
  refreshSets();

  const currentSetup = (): PrintSettingsDef =>
    normalizePrintSettings({ ...controls.read(), range: readRange() });

  card.querySelector("#obs-ps-set-apply")!.addEventListener("click", () => {
    const set = listPrintSets().find((s) => s.id === setSelect.value);
    if (!set) return;
    const wanted = new Set(set.sheetIds);
    for (const cb of sheetBoxes()) {
      cb.checked = wanted.has(cb.getAttribute("data-id") || "");
    }
    controls.write(set.settings);
    setRange(set.settings.range === "current" && !current
      ? "selected" : set.settings.range);
    const missing = set.sheetIds.filter((id) => !sheets.some((s) => s.id === id));
    setStatus.textContent = `Applied "${set.name}".`
      + (missing.length
        ? ` ${missing.length} saved sheet(s) no longer exist and were left unselected.`
        : "");
  });
  card.querySelector("#obs-ps-set-save")!.addEventListener("click", async () => {
    const name = await promptLine("Save print set", "Print set name:");
    if (!name?.trim()) return;
    const result = createPrintSet(name, selectedIds(), currentSetup());
    if (!result.ok) { uiAlert(result.error ?? "Could not save the print set."); return; }
    refreshSets(result.def!.id);
    setStatus.textContent = `Saved print set "${result.def!.name}" in the project.`;
  });
  card.querySelector("#obs-ps-set-update")!.addEventListener("click", () => {
    const set = listPrintSets().find((s) => s.id === setSelect.value);
    if (!set) return;
    const result = updatePrintSetChecked(set.id, {
      sheetIds: selectedIds(), settings: currentSetup(),
    });
    if (!result.ok) { uiAlert(result.error ?? "Could not update the print set."); return; }
    refreshSets(set.id);
    setStatus.textContent = `Updated "${set.name}" with the current selection and setup.`;
  });
  card.querySelector("#obs-ps-set-rename")!.addEventListener("click", async () => {
    const set = listPrintSets().find((s) => s.id === setSelect.value);
    if (!set) return;
    const name = await promptLine("Rename print set", "New name:", set.name);
    if (!name?.trim() || name.trim() === set.name) return;
    const result = updatePrintSetChecked(set.id, { name });
    if (!result.ok) { uiAlert(result.error ?? "Could not rename the print set."); return; }
    refreshSets(set.id);
    setStatus.textContent = `Renamed to "${result.def!.name}".`;
  });
  card.querySelector("#obs-ps-set-delete")!.addEventListener("click", async () => {
    const set = listPrintSets().find((s) => s.id === setSelect.value);
    if (!set) return;
    if (!(await confirmDialog(
      "Delete print set", `Delete the saved print set "${set.name}"?`,
    ))) return;
    const result = deletePrintSet(set.id);
    if (!result.ok) { uiAlert(result.error ?? "Could not delete the print set."); return; }
    refreshSets();
    setStatus.textContent = `Deleted "${set.name}".`;
  });

  card.querySelector("#obs-ps-close")!.addEventListener("click", () => overlay.remove());
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) overlay.remove();
  });

  card.querySelector("#obs-ps-publish")!.addEventListener("click", async () => {
    const status = card.querySelector<HTMLDivElement>("#obs-ps-status")!;
    const setup = currentSetup();
    const resolved = resolvePrintRange(
      setup.range, sheets, selectedIds(), currentSheetId,
    );
    if (!resolved.sheets.length) {
      uiAlert(setup.range === "selected"
        ? "No sheets selected — tick at least one sheet, or choose All sheets."
        : "Nothing to publish in that range.");
      return;
    }
    const placeholders = resolved.sheets.filter((s) => s.placeholder);
    if (placeholders.length && !(await confirmDialog(
      "Placeholder sheet",
      `${placeholders.map((s) => `${s.number} ${s.name}`).join(", ")} `
        + `${placeholders.length === 1 ? "is a placeholder" : "are placeholders"}. `
        + "Publish anyway, marked PLACEHOLDER?",
    ))) return;
    const publishBtn = card.querySelector<HTMLButtonElement>("#obs-ps-publish")!;
    publishBtn.disabled = true;
    status.textContent = "Publishing PDF…";
    try {
      // The setup that produced this output becomes the project's
      // last-used print setup (Publish PDF / Publish All honour it).
      setPrintSettings(setup);
      const result = await publishSheetsPdf(resolved.sheets, setup);
      const skipped = resolved.skippedPlaceholders.length
        ? ` Skipped placeholder(s): ${resolved.skippedPlaceholders.map((s) => s.number).join(", ")}.`
        : "";
      status.textContent = result.mode === "separate"
        ? `Published ${result.files.length} separate PDF(s) in one ZIP.${skipped}`
        : `Published ${result.files[0]} (${resolved.sheets.length} sheet(s), bookmarked).${skipped}`;
      setTimeout(() => overlay.remove(), 1600);
    } catch (err) {
      status.textContent = `Publish failed: ${err instanceof Error ? err.message : err}`;
    } finally {
      publishBtn.disabled = false;
    }
  });
}

registerCommand({
  id: "export.print_setup",
  label: "Export: Print Setup (PDF)",
  category: "Export",
  hint: "Saved print sets, range, fit/zoom, colour modes, separate/combined PDF with naming tokens",
  run: () => openPrintSetupPanel(null),
});
