/**
 * Sheet CAD export + layer mapping dialogs (Batch 8 Wave 2, audit 71).
 *
 * "Export CAD" in the Sheets panel exports BIM sheets — titleblock,
 * viewports, annotation, schedules, revision table, north arrow — to
 * DXF/DWG paper-space layouts at true paper size (mm), one layout per
 * sheet in one file or one file per sheet in a ZIP. "CAD Layer
 * Mapping" edits the project-persisted category → layer table under a
 * named standard (Default / AIA-style / custom), the same table view
 * export uses.
 *
 * The data gathering mirrors sheet-pdf's drawSheetPage exactly (same
 * scenes, annotation layer at effective scale, titleblock rows,
 * revision/sheet-list tables, clouds, notes) so the CAD sheet is the
 * sheet the PDF issues, in CAD form. Honest limits are stated in the
 * dialog: placed paper-space geometry (not live CAD viewports into
 * model space), no xrefs, DWG expands blocks and drops layout names,
 * raster logos/images print by name / are reported.
 */
import type { SheetDef } from "../modules/projects/types";
import {
  getCadLayerMapping, getSheet, getSheetList, getViewportType,
  listSheets, listTitleblocks, setCadLayerMapping,
} from "../modules/sheets/sheets";
import { getView } from "../modules/views/store";
import { generateSceneForView } from "../modules/views/generators/index";
import { buildAnnotationLayer } from "../modules/views/annotation-layer";
import { withAnnotationLayer } from "../modules/views/scene-annotation-merge";
import { emptyScene, type Scene2D, type SceneEntity } from "../modules/views/scene";
import { computeViewportTransform } from "../modules/views/sheet-layout";
import { resolveViewportStyle } from "../modules/sheets/viewport-types";
import {
  titleblockRows, viewTitleText,
} from "../modules/sheets/sheet-furniture";
import {
  emptyViewportText, missingViewportText, sheetRenderLayout,
} from "../modules/sheets/sheet-render-core";
import {
  getSheetRevisions, listAllRevisions, listCloudsForSheet,
  revisionShortLabel,
} from "../modules/revisions/model";
import {
  fitRevisionTableText, revisionTableLayout, revisionTableRows,
} from "../modules/revisions/titleblock";
import {
  buildSheetListRows, fitSheetListText, sheetListTableLayout,
} from "../modules/sheets/sheet-list";
import { sheetCloudDrawList } from "../modules/revisions/cloud-renderer";
import { getNorthState } from "../modules/north/north";
import { getProjectInfoContext } from "../modules/projects/project-info-context";
import { getElements } from "./authoring";
import { toVgCategory } from "../modules/view-templates/category-map";
import { fillPatternsStore } from "../modules/fill-patterns/store";
import {
  buildSheetsCadDocument, type SheetCadInput, type SheetCadStats,
  type SheetCadViewportInput,
} from "../modules/export/sheet-to-cad";
import {
  CAD_LAYER_STANDARDS, cadLayerNameError, cadLayerPreset,
  cadMappingKeys, cadMappingMatchesStandard, normalizeCadLayerMapping,
  type CadLayerMappingDef,
} from "../modules/export/cad-layer-mapping";
import { cadFileName } from "../modules/export/view-to-cad";
import { writeDxf, DWG_VERSIONS, DEFAULT_DWG_VERSION, type DwgVersionCode } from "../modules/drawings/dxf-writer";
import { zipStore, type ZipFile } from "../modules/export/zip-store";
import { registerCommand } from "./command-palette";
import { confirmDialog } from "./form-modal";
import { uiAlert } from "../core/notify";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));

const LABEL = "font-size:12px;color:#94a3b8;display:block;margin-bottom:4px;";
const FIELD = "width:100%;box-sizing:border-box;background:#1e293b;border:1px solid #475569;color:#f8fafc;padding:6px 10px;border-radius:6px;font-size:13px;";
const BTN = "background:#334155;color:#f8fafc;border:1px solid #475569;padding:6px 12px;border-radius:6px;font-size:12px;cursor:pointer;";
const PRIMARY = "background:#2563eb;color:#fff;border:0;padding:7px 16px;border-radius:6px;font:600 12px system-ui;cursor:pointer;";

/** Category resolver from authored elements (source id → VG category). */
export function elementCategoryResolver(): (
  e: SceneEntity, band: keyof Scene2D["layers"],
) => string | null {
  const byId = new Map<string, string>();
  for (const el of getElements() as unknown as Array<Record<string, unknown>>) {
    const id = typeof el.id === "string" ? el.id : null;
    if (!id) continue;
    const raw = typeof el.category === "string" && el.category
      ? el.category
      : typeof el.type === "string" ? el.type : "";
    const cat = toVgCategory(raw);
    if (cat) byId.set(id, cat);
  }
  return (e) => {
    const source = "source" in e ? e.source : undefined;
    return source ? byId.get(source) ?? null : null;
  };
}

function sceneEntityCount(scene: Scene2D): number {
  const l = scene.layers;
  return l.cut.length + l.project.length + l.overhead.length + l.below.length
    + l.grid.length + (l.detail?.length ?? 0) + l.annotation.length
    + l.symbols.length;
}

/** Prepare one sheet's CAD input from the live stores (sheet-pdf parity). */
export async function prepareSheetCadInput(
  sheet: SheetDef,
): Promise<SheetCadInput> {
  const tb = listTitleblocks().find((t) => t.id === sheet.titleblockId);
  const layout = sheetRenderLayout(sheet, tb);
  const viewports: SheetCadViewportInput[] = [];
  const drawnScales: Array<number | undefined> = [];
  for (const vp of sheet.viewports) {
    const view = getView(vp.viewId);
    const style = resolveViewportStyle(vp, getViewportType(vp.viewportTypeId));
    if (!view) {
      viewports.push({
        vp, viewName: vp.title || vp.viewId, scene: null, transform: null,
        caption: null, showScaleBar: false, borderStyle: style.borderStyle,
        missingText: missingViewportText(vp.viewId),
      });
      drawnScales.push(undefined);
      continue;
    }
    const base = await generateSceneForView(view).catch(() => emptyScene());
    const tf = computeViewportTransform(vp, sheet, view, base);
    const ann = buildAnnotationLayer(vp.viewId, tf.scaleDenom, undefined, {
      fallbackTemplateId: view.templateId ?? null,
    });
    const scene = withAnnotationLayer(base, ann.entities, ann.detailEntities);
    const empty = sceneEntityCount(scene) === 0;
    drawnScales.push(tf.scaleDenom);
    viewports.push({
      vp, viewName: view.name,
      scene: empty ? null : scene,
      transform: empty ? null : tf,
      caption: viewTitleText(vp, view.name, tf.scaleDenom, style.titleStyle),
      showScaleBar: style.showScaleBar,
      borderStyle: style.borderStyle,
      isSchedule: vp.viewType === "schedule" || view.kind === "schedule"
        || view.kind === "legend",
      missingText: empty ? emptyViewportText(vp.title || view.name, view.kind) : null,
    });
  }

  const revs = getSheetRevisions(sheet.id);
  const rows = titleblockRows(
    tb, sheet, new Date().toISOString().slice(0, 10),
    sheet.viewports.map((v) => v.scale), drawnScales,
    {
      project: getProjectInfoContext(),
      revisionLabel: revs.length ? revs[revs.length - 1].sequenceLabel : undefined,
    },
  );

  let revisionTable: SheetCadInput["revisionTable"] = null;
  if (revs.length) {
    const lay = revisionTableLayout({
      sheetW: layout.sheetW, sheetH: layout.sheetH,
      layout: layout.revisionTable.layout,
      margin: layout.revisionTable.margin, rowCount: revs.length,
    });
    revisionTable = {
      x: lay.x, y: lay.y, width: lay.width, rowHeight: lay.rowHeight,
      columns: lay.columns.map((c) => ({ ...c })),
      rows: revisionTableRows(revs, lay.maxRows).map((row) => {
        const out: Record<string, string> = {};
        for (const c of lay.columns) {
          out[c.key] = fitRevisionTableText(
            String((row as unknown as Record<string, string>)[c.key] ?? ""),
            c.width,
          );
        }
        return out;
      }),
    };
  }

  const sheetLists: NonNullable<SheetCadInput["sheetLists"]> = [];
  const missingSheetLists: NonNullable<SheetCadInput["missingSheetLists"]> = [];
  const notes: NonNullable<SheetCadInput["notes"]> = [];
  for (const ann of sheet.annotations ?? []) {
    if (ann.kind === "sheet-list") {
      const def = ann.listId ? getSheetList(ann.listId) : undefined;
      if (!def) {
        missingSheetLists.push({
          text: `Sheet List missing: ${ann.text || ann.listId || ""}`,
          x: ann.x, y: ann.y,
        });
        continue;
      }
      const lay = sheetListTableLayout(
        def, buildSheetListRows(listSheets(), def), ann.x, ann.y, ann.width,
      );
      sheetLists.push({
        x: lay.x, y: lay.y, width: lay.width,
        lines: lay.lines.map((line) => ({
          kind: line.kind, y: line.y, height: line.height,
          text: line.text,
          cells: line.cells.map((cell) => ({
            x: cell.x, width: cell.width,
            text: fitSheetListText(cell.text, cell.width),
          })),
        })),
      });
      continue;
    }
    if (typeof ann.text === "string" && ann.text) {
      notes.push({ text: ann.text, x: ann.x, y: ann.y });
    }
  }

  const seqById = new Map(listAllRevisions().map((r) => [
    r.id, { sequence: r.sequence, label: revisionShortLabel(r) },
  ]));
  const clouds = sheetCloudDrawList(listCloudsForSheet(sheet.id), seqById)
    .map((c) => ({
      polyline: c.polyline, triangle: c.triangle,
      center: c.center, label: c.label,
    }));

  return {
    sheet, titleblock: tb, titleblockRows: rows, viewports,
    revisionTable, sheetLists, missingSheetLists, notes, clouds,
    trueNorthAngle: getNorthState().trueNorthAngle,
  };
}

export interface SheetCadExportRequest {
  sheetIds: string[];
  format: "dxf" | "dwg";
  /** combined = one file, layout per sheet; separate = ZIP of files. */
  mode: "combined" | "separate";
  dwgVersion: DwgVersionCode;
}

export interface SheetCadExportResult {
  files: ZipFile[];
  notes: string[];
  stats: SheetCadStats;
}

/** Build the export files (no download), reporting everything dropped. */
export async function buildSheetCadExport(
  req: SheetCadExportRequest,
): Promise<SheetCadExportResult> {
  const sheets = req.sheetIds
    .map((id) => getSheet(id))
    .filter((s): s is SheetDef => !!s);
  if (!sheets.length) throw new Error("Nothing to export: no sheets selected.");
  const mapping = getCadLayerMapping();
  const opts = {
    mapping,
    userPatterns: fillPatternsStore.list(),
    categoryOf: elementCategoryResolver(),
  };
  const notes: string[] = [];
  const files: ZipFile[] = [];
  const used = new Set<string>();
  const agg: SheetCadStats = {
    sheets: sheets.length, entities: 0, byLayer: {}, unmapped: [],
    hatchUnknown: [], hatchApproximated: [], clipped: 0, skipped: {},
    imagesNotCarried: 0, logosByName: [], missingViewports: [], blocks: [],
  };
  const mergeStats = (s: SheetCadStats) => {
    agg.entities += s.entities;
    agg.clipped += s.clipped;
    agg.imagesNotCarried += s.imagesNotCarried;
    for (const k of s.unmapped) if (!agg.unmapped.includes(k)) agg.unmapped.push(k);
    for (const k of s.hatchUnknown) if (!agg.hatchUnknown.includes(k)) agg.hatchUnknown.push(k);
    for (const k of s.hatchApproximated) if (!agg.hatchApproximated.includes(k)) agg.hatchApproximated.push(k);
    agg.logosByName.push(...s.logosByName);
    agg.missingViewports.push(...s.missingViewports);
    agg.blocks.push(...s.blocks);
    for (const [k, n] of Object.entries(s.byLayer)) agg.byLayer[k] = (agg.byLayer[k] ?? 0) + n;
    for (const [k, n] of Object.entries(s.skipped)) {
      agg.skipped[k] = (agg.skipped[k] ?? 0) + n;
    }
  };
  const toFile = async (
    inputs: SheetCadInput[], baseName: string,
  ): Promise<void> => {
    const { doc, stats } = buildSheetsCadDocument(inputs, opts);
    mergeStats(stats);
    const dxf = writeDxf(doc, { version: req.dwgVersion });
    if (req.format === "dxf") {
      files.push({
        name: cadFileName(baseName, "dxf", used),
        data: new TextEncoder().encode(dxf),
      });
    } else {
      const { exportDxfToDwg } = await import("../modules/drawings/acad-engine");
      files.push({
        name: cadFileName(baseName, "dwg", used),
        data: await exportDxfToDwg(dxf),
      });
    }
  };

  if (req.mode === "combined") {
    const inputs: SheetCadInput[] = [];
    for (const sheet of sheets) inputs.push(await prepareSheetCadInput(sheet));
    await toFile(inputs,
      sheets.length === 1
        ? `${sheets[0].number} - ${sheets[0].name}`
        : "Sheets");
  } else {
    for (const sheet of sheets) {
      await toFile([await prepareSheetCadInput(sheet)],
        `${sheet.number} - ${sheet.name}`);
    }
  }

  if (agg.unmapped.length) {
    notes.push(`Unmapped categories on layer ${mapping.entries.Unmapped?.layer ?? "A-UNMAPPED"}: ${agg.unmapped.join(", ")} — add them in CAD Layer Mapping.`);
  }
  if (agg.hatchUnknown.length) {
    notes.push(`Hatch patterns written by name only (unknown pattern): ${agg.hatchUnknown.join(", ")}.`);
  }
  if (agg.hatchApproximated.length) {
    notes.push(`Hatch motifs approximated by line families: ${agg.hatchApproximated.join(", ")} (boundary and spacing are exact).`);
  }
  if (agg.imagesNotCarried) {
    notes.push(`${agg.imagesNotCarried} raster image(s) in views could not be carried into CAD geometry.`);
  }
  if (agg.logosByName.length) {
    notes.push(`Titleblock logo printed by name (raster cannot embed in DXF/DWG): ${agg.logosByName.join(", ")}.`);
  }
  if (agg.missingViewports.length) {
    notes.push(`Missing/empty viewports drawn as marked boxes: ${agg.missingViewports.join(", ")}.`);
  }
  if (req.format === "dwg") {
    notes.push("DWG: the converter expands blocks to geometry and does not keep layout (sheet) names; DXF keeps both.");
  }
  return { files, notes, stats: agg };
}

function download(name: string, bytes: Uint8Array, type: string): void {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  const url = URL.createObjectURL(new Blob([buf], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function overlayCard(id: string, label: string, width: number): {
  overlay: HTMLDivElement; card: HTMLDivElement;
} {
  document.getElementById(id)?.remove();
  const overlay = document.createElement("div");
  overlay.id = id;
  overlay.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.65);display:flex;align-items:center;justify-content:center";
  const card = document.createElement("div");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", label);
  card.style.cssText = `background:#1e293b;color:#f8fafc;border-radius:12px;width:${width}px;max-width:96vw;max-height:90vh;overflow:auto;padding:18px 20px;font:13px system-ui;box-shadow:0 20px 50px rgba(0,0,0,.5)`;
  overlay.appendChild(card);
  overlay.addEventListener("pointerdown", (e) => {
    if (e.target === overlay) overlay.remove();
  });
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") overlay.remove();
  });
  document.body.appendChild(overlay);
  return { overlay, card };
}

/** Sheets panel "Export CAD" dialog. */
export function openSheetCadExportPanel(currentSheetId: string | null): void {
  const { overlay, card } = overlayCard(
    "obs-export-sheet-cad", "Export sheets to CAD", 640,
  );
  const render = () => {
    const sheets = listSheets();
    const mapping = getCadLayerMapping();
    const standardLabel = mapping.standardId === "custom"
      ? "Custom mapping"
      : CAD_LAYER_STANDARDS.find((s) => s.id === mapping.standardId)?.label
        ?? mapping.standardId;
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <h2 style="margin:0;font-size:16px">Export Sheets to CAD (DXF / DWG)</h2>
        <button data-close style="${BTN}">✕</button>
      </div>
      <p style="opacity:.75;margin:6px 0 12px">Full sheet composition — titleblock, viewports, annotation, schedules, revision table, north arrow — as paper-space layouts at true paper size (mm). Viewport content is placed geometry clipped to its frame, not a live CAD viewport into model space; no xrefs are written.</p>
      <div style="font-weight:600;margin-bottom:4px">Sheets to export</div>
      ${sheets.length ? `<div style="max-height:190px;overflow:auto;border:1px solid #475569;border-radius:6px;padding:6px">${sheets.map((s) => `
        <label style="display:flex;gap:8px;padding:3px 2px">
          <input type="checkbox" data-sheet="${esc(s.id)}" ${s.id === currentSheetId ? "checked" : ""}>
          <span>${esc(s.number)} — ${esc(s.name)}</span>
          <span style="opacity:.55;margin-inline-start:auto">${esc(String(s.size))}${s.placeholder ? " · placeholder" : ""}</span>
        </label>`).join("")}</div>
      <div style="display:flex;gap:8px;margin-top:6px">
        <button data-select-current style="${BTN}">Current sheet</button>
        <button data-select-all style="${BTN}">All sheets</button>
        <button data-select-none style="${BTN}">None</button>
      </div>` : `<div style="padding:12px;border:1px dashed #475569;border-radius:6px;text-align:center">This project has no sheets yet.</div>`}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px">
        <div><label style="${LABEL}">Format</label>
          <select data-format style="${FIELD}">
            <option value="dxf">DXF (keeps layouts + blocks)</option>
            <option value="dwg">DWG (blocks expanded, layout names dropped)</option>
          </select></div>
        <div><label style="${LABEL}">Output</label>
          <select data-mode style="${FIELD}">
            <option value="combined">One file, one layout per sheet</option>
            <option value="separate">Separate file per sheet (ZIP)</option>
          </select></div>
        <div><label style="${LABEL}">DWG / DXF version</label>
          <select data-version style="${FIELD}">${DWG_VERSIONS.map((v) => `<option value="${v.code}" ${v.code === DEFAULT_DWG_VERSION ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></div>
        <div><label style="${LABEL}">Layer mapping</label>
          <div style="display:flex;gap:8px;align-items:center">
            <span data-standard style="flex:1">${esc(standardLabel)}</span>
            <button data-mapping style="${BTN}">Edit layer mapping…</button>
          </div></div>
      </div>
      <div data-msg style="min-height:18px;margin-top:12px;font-size:12px;white-space:pre-wrap"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button data-close style="${BTN}">Cancel</button>
        <button data-go style="${PRIMARY}" ${sheets.length ? "" : "disabled"}>Export CAD</button>
      </div>`;
    const q = <T extends Element>(s: string) => card.querySelector(s) as T;
    card.querySelectorAll("[data-close]").forEach((b) =>
      b.addEventListener("click", () => overlay.remove()));
    const setChecked = (fn: (id: string) => boolean) => {
      card.querySelectorAll<HTMLInputElement>("[data-sheet]")
        .forEach((c) => { c.checked = fn(c.dataset.sheet ?? ""); });
    };
    q<HTMLButtonElement>("[data-select-current]")?.addEventListener(
      "click", () => setChecked((id) => id === currentSheetId));
    q<HTMLButtonElement>("[data-select-all]")?.addEventListener(
      "click", () => setChecked(() => true));
    q<HTMLButtonElement>("[data-select-none]")?.addEventListener(
      "click", () => setChecked(() => false));
    q<HTMLButtonElement>("[data-mapping]")?.addEventListener("click", () => {
      openCadLayerMappingPanel(() => render());
    });
    q<HTMLButtonElement>("[data-go]")?.addEventListener("click", async () => {
      const msg = q<HTMLElement>("[data-msg]");
      const go = q<HTMLButtonElement>("[data-go]");
      const ids = Array.from(
        card.querySelectorAll<HTMLInputElement>("[data-sheet]:checked"),
      ).map((c) => c.dataset.sheet ?? "");
      if (!ids.length) {
        msg.style.color = "#fbbf24";
        msg.textContent = "Select at least one sheet.";
        return;
      }
      const placeholders = ids
        .map((id) => getSheet(id)).filter((s) => s?.placeholder);
      if (placeholders.length) {
        const ok = await confirmDialog(
          "Placeholder sheet",
          `${placeholders.map((s) => `${s!.number} ${s!.name}`).join(", ")} `
          + "is a placeholder. Export it anyway, marked PLACEHOLDER?",
        );
        if (!ok) return;
      }
      go.disabled = true;
      msg.style.color = "#cbd5e1";
      msg.textContent = "Exporting…";
      try {
        const req: SheetCadExportRequest = {
          sheetIds: ids,
          format: q<HTMLSelectElement>("[data-format]").value as "dxf" | "dwg",
          mode: q<HTMLSelectElement>("[data-mode]").value as "combined" | "separate",
          dwgVersion: q<HTMLSelectElement>("[data-version]").value as DwgVersionCode,
        };
        const r = await buildSheetCadExport(req);
        if (r.files.length === 1) {
          download(r.files[0].name, r.files[0].data,
            req.format === "dwg" ? "application/acad" : "application/dxf");
        } else {
          download("openbimstudio-sheets-cad.zip", zipStore(r.files),
            "application/zip");
        }
        msg.style.color = "#86efac";
        msg.textContent = `Exported ${ids.length} sheet(s) as `
          + `${r.files.length} ${req.format.toUpperCase()} file(s)`
          + `${r.files.length > 1 ? " in a ZIP" : ""} — `
          + `${r.stats.entities} entities, `
          + `${Object.keys(r.stats.byLayer).length} layers.`
          + (r.notes.length ? "\n" + r.notes.join("\n") : "");
      } catch (e) {
        msg.style.color = "#fca5a5";
        msg.textContent = "Export failed: "
          + (e instanceof Error ? e.message : String(e));
      } finally {
        go.disabled = false;
      }
    });
  };
  render();
}

/** CAD layer mapping editor (category → layer table, named standards). */
export function openCadLayerMappingPanel(onSaved?: () => void): void {
  const { overlay, card } = overlayCard(
    "obs-cad-layer-mapping", "CAD layer mapping", 860,
  );
  let draft: CadLayerMappingDef = getCadLayerMapping();
  const render = (filter = "") => {
    const keys = cadMappingKeys();
    const needle = filter.trim().toLowerCase();
    let lastGroup = "";
    const rows = keys
      .filter((k) => !needle
        || k.label.toLowerCase().includes(needle)
        || k.key.toLowerCase().includes(needle)
        || (draft.entries[k.key]?.layer ?? "").toLowerCase().includes(needle))
      .map((k) => {
        const e = draft.entries[k.key]
          ?? { layer: "A-UNMAPPED", color: 7 };
        const groupRow = k.group !== lastGroup
          ? `<tr><td colspan="6" style="padding:10px 4px 4px;font-weight:600;color:#94a3b8">${esc(k.group)}</td></tr>`
          : "";
        lastGroup = k.group;
        const cell = "padding:2px 4px;";
        const inp = "background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:4px;padding:3px 6px;font:12px system-ui;width:100%;box-sizing:border-box";
        return `${groupRow}<tr data-key="${esc(k.key)}">
          <td style="${cell}">${esc(k.label)}<div style="opacity:.5;font-size:11px">${esc(k.key)}</div></td>
          <td style="${cell}"><input data-f="layer" value="${esc(e.layer)}" style="${inp}" aria-label="Layer for ${esc(k.label)}"></td>
          <td style="${cell};width:64px"><input data-f="color" type="number" min="1" max="255" value="${e.color}" style="${inp}" aria-label="ACI colour for ${esc(k.label)}"></td>
          <td style="${cell};width:84px"><input data-f="lineweight" type="number" min="0" step="0.05" value="${e.lineweight ?? ""}" placeholder="default" style="${inp}" aria-label="Lineweight mm for ${esc(k.label)}"></td>
          <td style="${cell};width:120px"><input data-f="lineType" value="${esc(e.lineType ?? "")}" placeholder="Continuous" style="${inp}" aria-label="Linetype for ${esc(k.label)}"></td>
          <td style="${cell};width:52px;text-align:center"><input data-f="plot" type="checkbox" ${e.plot === false ? "" : "checked"} aria-label="Plots: ${esc(k.label)}"></td>
        </tr>`;
      }).join("");
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <h2 style="margin:0;font-size:16px">CAD Layer Mapping</h2>
        <button data-close style="${BTN}">✕</button>
      </div>
      <p style="opacity:.75;margin:6px 0 12px">Category, subcategory, annotation and sheet-furniture layers for DXF/DWG sheet and view export. Saved in the project document. A category with no entry exports on the Unmapped layer and is reported — never silently on layer 0.</p>
      <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap">
        <div style="flex:1;min-width:220px"><label style="${LABEL}">Layer standard</label>
          <select data-standard style="${FIELD}">
            ${CAD_LAYER_STANDARDS.map((s) => `<option value="${s.id}" ${draft.standardId === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}
            <option value="custom" ${draft.standardId === "custom" ? "selected" : ""} disabled>Custom (edited)</option>
          </select></div>
        <div style="flex:1;min-width:180px"><label style="${LABEL}">Filter</label>
          <input data-filter value="${esc(filter)}" placeholder="wall, dimension, A-ANNO…" style="${FIELD}"></div>
      </div>
      <div style="max-height:52vh;overflow:auto;margin-top:10px;border:1px solid #334155;border-radius:6px">
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr style="text-align:start;color:#94a3b8">
            <th style="padding:6px 4px">Category</th><th style="padding:6px 4px">CAD layer</th>
            <th style="padding:6px 4px">Colour</th><th style="padding:6px 4px">Weight mm</th>
            <th style="padding:6px 4px">Linetype</th><th style="padding:6px 4px">Plot</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div data-msg style="min-height:18px;margin-top:10px;font-size:12px;white-space:pre-wrap"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:6px">
        <button data-close style="${BTN}">Cancel</button>
        <button data-save style="${PRIMARY}">Save layer mapping</button>
      </div>`;
    const q = <T extends Element>(s: string) => card.querySelector(s) as T;
    card.querySelectorAll("[data-close]").forEach((b) =>
      b.addEventListener("click", () => overlay.remove()));

    const readDraft = (): string[] => {
      const errors: string[] = [];
      card.querySelectorAll<HTMLTableRowElement>("tr[data-key]")
        .forEach((tr) => {
          const key = tr.dataset.key ?? "";
          const get = (f: string) =>
            tr.querySelector<HTMLInputElement>(`[data-f="${f}"]`);
          const layer = get("layer")?.value.trim() ?? "";
          const err = cadLayerNameError(layer);
          if (err) errors.push(`${key}: ${err}`);
          const color = Number(get("color")?.value);
          const lwRaw = get("lineweight")?.value.trim() ?? "";
          const lw = lwRaw === "" ? undefined : Number(lwRaw);
          if (lw !== undefined && !(lw > 0)) {
            errors.push(`${key}: lineweight must be a positive number of mm.`);
          }
          const lt = get("lineType")?.value.trim() ?? "";
          draft.entries[key] = {
            layer,
            color: Number.isFinite(color) ? color : 7,
            ...(lw !== undefined && lw > 0 ? { lineweight: lw } : {}),
            ...(lt ? { lineType: lt.toUpperCase() } : {}),
            ...(get("plot")?.checked === false ? { plot: false } : {}),
          };
        });
      return errors;
    };

    q<HTMLSelectElement>("[data-standard]").addEventListener(
      "change", async (ev) => {
        const id = (ev.target as HTMLSelectElement).value;
        if (id !== "default" && id !== "aia") return;
        readDraft();
        if (!cadMappingMatchesStandard(draft, "default")
          && !cadMappingMatchesStandard(draft, "aia")) {
          const ok = await confirmDialog(
            "Replace layer mapping",
            "Your edited mapping will be replaced by the "
            + `${CAD_LAYER_STANDARDS.find((s) => s.id === id)?.label} standard. Continue?`,
          );
          if (!ok) { render(filter); return; }
        }
        draft = cadLayerPreset(id);
        render(filter);
      });
    q<HTMLInputElement>("[data-filter]").addEventListener("input", (ev) => {
      readDraft();
      const value = (ev.target as HTMLInputElement).value;
      render(value);
      const input = q<HTMLInputElement>("[data-filter]");
      input.focus();
      input.setSelectionRange(value.length, value.length);
    });
    q<HTMLButtonElement>("[data-save]").addEventListener("click", () => {
      const msg = q<HTMLElement>("[data-msg]");
      const errors = readDraft();
      if (errors.length) {
        msg.style.color = "#fca5a5";
        msg.textContent = errors.slice(0, 8).join("\n")
          + (errors.length > 8 ? `\n…and ${errors.length - 8} more.` : "");
        return;
      }
      const standardId = cadMappingMatchesStandard(draft, "default")
        ? "default" as const
        : cadMappingMatchesStandard(draft, "aia")
          ? "aia" as const : "custom" as const;
      const saved = setCadLayerMapping(
        normalizeCadLayerMapping({ standardId, entries: draft.entries }),
      );
      draft = saved;
      msg.style.color = "#86efac";
      msg.textContent = `Saved ${Object.keys(saved.entries).length} layer `
        + `entries (${standardId === "custom" ? "custom mapping" : standardId + " standard"}) `
        + "in the project document.";
      onSaved?.();
      render(filter);
      q<HTMLElement>("[data-msg]").style.color = "#86efac";
      q<HTMLElement>("[data-msg]").textContent = msg.textContent;
    });
  };
  render();
}

registerCommand({
  id: "export.sheet_cad",
  label: "Export: Sheets to CAD (DXF / DWG)",
  category: "Export",
  hint: "Export BIM sheets as paper-space DXF/DWG layouts with titleblock, viewports and annotation",
  run: () => {
    try { openSheetCadExportPanel(null); } catch (e) {
      uiAlert("Export sheets to CAD failed: "
        + (e instanceof Error ? e.message : String(e)));
    }
  },
});

registerCommand({
  id: "export.cad_layer_mapping",
  label: "Export: CAD Layer Mapping",
  category: "Export",
  hint: "Edit the category to CAD layer table (Default / AIA-style / custom) saved in the project",
  run: () => {
    try { openCadLayerMappingPanel(); } catch (e) {
      uiAlert("CAD layer mapping failed: "
        + (e instanceof Error ? e.message : String(e)));
    }
  },
});
