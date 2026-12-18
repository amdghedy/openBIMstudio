/**
 * Family Creator panel: text and PDF-text intake, parameters, views, interactive 3D, IFC2X3.
 * Not done yet: OCR for scanned sheets, image/URL intake, AI reading.
 *
 * Product size in, editable family out, IFC2X3 downloadable. Everything
 * runs in the browser with no network call. Status chips show the real
 * pipeline stages (see modules/families/creator/pipeline.ts); there is no
 * "Ready for Revit" state, because only a run in Revit can establish that.
 */
import * as THREE from "three";
import { t } from "../core/i18n";
import { buildParametricFamily } from "../modules/families/parametric-engine";
import { familyStore } from "../modules/families/store";
import { runCreator, writeCreatorIfc, checkIfcStructure, type CreatorResult, type CreatorStatus } from "../modules/families/creator/pipeline";
import { templateFor, buildFamilyFromSpecs, typeById, type ProductSpec } from "../modules/families/creator/build";
import { TEMPLATES } from "../modules/families/creator/templates";
import { resolveParts } from "../modules/families/creator/layout";
import { checkPartMap } from "../modules/families/creator/part-map";
import { extractPdfPages, renderPdfPages, MAX_OCR_PAGES } from "../modules/families/creator/pdf-text";
import { fetchSheetFromUrl } from "../modules/families/creator/url-intake";
import { recognizeImage, tidyOcrText } from "../modules/families/creator/ocr";
import { drawingHtml, bindDrawing } from "./family-creator-drawing";
import { createPreview3D, type Preview3D } from "./family-creator-preview";
import { readBoosterSheets, boosterSpecFromSheet, boosterSpecsFromSheet, sheetValueUnchanged, type BoosterSheet } from "../modules/families/creator/catalogue";
import { storeTypeSpecs, restoreTypeSpecs, type TypeProvRow } from "../modules/families/creator/type-specs";
import { findTables, readTable, specsFromTable, METRES_PER_UNIT, type TableCandidate, type Unit } from "../modules/families/creator/catalogue-auto";
import { renderThreeViews } from "../modules/families/creator/preview-svg";
import type { FamilyDefinition } from "../modules/families/types";

let panel: HTMLElement | null = null;
let visible = false;
/** Link import is only offered when the Worker has it switched on: GET answers 405 when on, 404 when off. */
let urlAvail: "unknown" | "on" | "off" = "unknown";
let probing = false;
/** The size name survives a re-render (a parameter edit commits on blur and redraws the panel). */
let sizeName = "";
/** A button press that started just before a blur-triggered redraw would otherwise be lost. */
let pendingPress: { act: string; at: number } | null = null;
let handledPress: { act: string; at: number } | null = null;

interface FormState { name: string; manufacturer: string; model: string; text: string; pages: string[]; fromOcr: boolean; templateId: string; fileName: string; fileNote: string; url: string; urlConsent: boolean; urlNote: string; wMm: string; dMm: string; hMm: string; sheetIdx: string; sheetVariant: string; sheetDepth: string }
const form: FormState = { name: "", manufacturer: "", model: "", text: "", pages: [], fromOcr: false, templateId: "", fileName: "", fileNote: "", url: "", urlConsent: false, urlNote: "", wMm: "", dMm: "", hMm: "", sheetIdx: "0", sheetVariant: "", sheetDepth: "" };
let result: CreatorResult | null = null;
let liveStatus: CreatorStatus | null = null;
let notice = "";
/** Parts the user has switched off in the preview and views, by name. Whether exports leave them out is a separate, visible choice. */
const hiddenParts = new Set<string>();
let exportShownOnly = false;
/** The person pressed "I reviewed this result" for the result as it is now. Any rerun or part change takes it back. Adding to the library needs it. */
let reviewed = false;
/** The library family the current result was added to or reopened from, and its type. */
let libId: string | null = null;
let libTypeId: string | null = null;
let reopened = false;
let lastIfcName = "";
let preview: Preview3D | null = null;
let previewTried = false;
let previewFit = true;

const esc = (s: string) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);

const deps = {
  buildInEngine(family: FamilyDefinition, type: FamilyDefinition["types"][number]) {
    const r = buildParametricFamily(family, type, {});
    let bbox: [number, number, number, number, number, number] | null = null;
    if (r.object) {
      const b = new THREE.Box3().setFromObject(r.object);
      bbox = [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z];
    }
    return { object: r.object, params: r.params, errors: r.errors, bbox };
  },
};

function mm(v: string): number | null {
  const n = Number(v);
  return v.trim() !== "" && Number.isFinite(n) && n > 0 ? n / 1000 : null;
}

const TPL_IDS = ["box", "cabinet", "table", "shelf", "booster"] as const;
function tplId(): ProductSpec["templateId"] {
  return (TPL_IDS as readonly string[]).includes(form.templateId) ? (form.templateId as ProductSpec["templateId"]) : undefined;
}


let sheetNote = "";
let sheetProv: Array<{ param: string; valueM: number; source: string }> = [];
/** Sizes left out of the last "all sizes" build, with the reason. Empty after a single-size build. */
let sheetSkipped: Array<{ variantId: string; reason: string }> = [];
/** The type of the current family that the preview, views, parameters and exports show. Reset to the first type whenever a family is built or reopened. */
let shownTypeId: string | null = null;
/** For an all-sizes result: each type's own spec and sheet provenance, by type id. Empty for a one-size result. */
let typeSpecs = new Map<string, ProductSpec>();
let typeProv = new Map<string, Array<{ param: string; valueM: number; source: string }>>();
type CreatorType = FamilyDefinition["types"][number];
/** The type being looked at: the chosen one, or the first when the choice no longer exists. */
function shownType(): CreatorType | null { return result?.family ? typeById(result.family, shownTypeId) : null; }
/** The spec behind the shown type. A one-size result has just result.spec. */
function shownSpec(): ProductSpec | undefined { const ty = shownType(); return (ty && typeSpecs.get(ty.id)) || result?.spec; }
/**
 * The catalogue table path. Any table in the pasted or extracted text with a header line and keyed rows (W 600 800)
 * is listed. The person chooses the table, maps three rows to width, depth and height, and states the unit; the unit
 * found in the text is shown as a hint and is never applied. The booster path above is separate and unchanged.
 */
const auto = { table: "", w: "", d: "", h: "", unit: "" };
let autoNote = "";
let autoSkipped: Array<{ columnId: string; reason: string }> = [];
/** The type ids of the family the table path built, so its source lines show only for that family. */
let autoTypeIds = new Set<string>();
const autoPages = (): string[] => (form.pages.length ? form.pages : form.text ? [form.text] : []);
function autoTables(): TableCandidate[] { try { return findTables(autoPages()); } catch { return []; } }
/** The tables the text holds, as one string: a re-render is only needed when this changes. */
const autoSignature = (): string => autoTables().map((c) => `${c.id}:${c.labels.join("/")}`).join("|");
/** What the panel on screen was rendered from, so typing that adds no table does not re-render it. */
let renderedAutoSignature = "";
let textRenderTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Re-render a moment after typing or a paste stops, but only when the tables the text holds changed, so the new
 * catalogue section appears without closing and reopening the panel. The caret, the focus and the panel's scroll
 * position are put back afterwards: the person keeps typing where they were.
 */
function scheduleTextRender() {
  if (textRenderTimer) clearTimeout(textRenderTimer);
  textRenderTimer = setTimeout(() => {
    textRenderTimer = null;
    if (!visible || !panel) return;
    if (autoSignature() === renderedAutoSignature) return;
    const field = panel.querySelector<HTMLTextAreaElement>('[data-f="text"]');
    const focused = !!field && document.activeElement === field;
    const caret = field?.selectionStart ?? null;
    const scroll = panel.scrollTop;
    render();
    panel.scrollTop = scroll;
    const again = panel.querySelector<HTMLTextAreaElement>('[data-f="text"]');
    if (focused && again) { again.focus(); if (caret != null) again.setSelectionRange(caret, caret); }
  }, 250);
}
function autoMapping() {
  return { widthRow: auto.w, depthRow: auto.d, heightRow: auto.h, metresPerUnit: METRES_PER_UNIT[auto.unit as Unit] ?? 0, templateId: tplId(), namePrefix: form.name.trim() || undefined };
}
function sheetsNow(): BoosterSheet[] { try { return form.pages.length ? readBoosterSheets(form.pages) : []; } catch { return []; } }
function catalogueHtml(): string {
  const sheets = sheetsNow();
  if (!sheets.length) return "";
  const sh = sheets[Math.min(Number(form.sheetIdx) || 0, sheets.length - 1)];
  const inch = (v: number | undefined) => (v === undefined ? "-" : String(v));
  const flowLabel = (f: string) => t(f === "full" ? "familyCreator.cat.full" : "familyCreator.cat.half");
  const vOpts = sh.variants.map((v) => `<option value="${esc(v.id)}"${form.sheetVariant === v.id ? " selected" : ""}>${esc(`${flowLabel(v.flow)}, ${v.voltage} (${t("familyCreator.cat.conn")} ${inch(v.connectionIn ?? undefined)} in, A ${inch(v.dimsIn.A)} in)`)}</option>`).join("");
  const v0 = sh.variants.find((v) => v.id === form.sheetVariant) ?? sh.variants[0];
  // The size count on the "all sizes" button: the buildable ones once the depth row is chosen, otherwise every column on the sheet.
  let nAll = sh.variants.length;
  if (form.sheetDepth === "J" || form.sheetDepth === "H") { try { nAll = boosterSpecsFromSheet(sh, { depthRow: form.sheetDepth }).specs.length; } catch { /* the count stays at the column count */ } }
  const dOpts = [["J", t("familyCreator.cat.depthJ")], ["H", t("familyCreator.cat.depthH")]].map(([k, lab]) => `<option value="${k}"${form.sheetDepth === k ? " selected" : ""}>${esc(`${k} = ${inch(v0.dimsIn[k])} in, ${lab}`)}</option>`).join("");
  return `<div class="obs-fc-sec" data-fc="catalogue"><div class="obs-fc-h">${esc(t("familyCreator.cat.title"))}</div>` +
    `<div class="obs-fc-detail">${esc(t("familyCreator.cat.found", { n: sheets.length, model: sh.model ?? "" }))}</div>` +
    `<label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.cat.model"))}<select class="obs-fc-in" data-f="sheetIdx">${sheets.map((x, i) => `<option value="${i}"${Number(form.sheetIdx) === i ? " selected" : ""}>${esc(`${x.model ?? "?"} (${x.hpPerPump ?? "?"} HP)`)}</option>`).join("")}</select></label>` +
    `<label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.cat.type"))}<select class="obs-fc-in" data-f="sheetVariant"><option value="">${esc(t("familyCreator.cat.choose"))}</option>${vOpts}</select></label>` +
    `<label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.cat.depth"))}<select class="obs-fc-in" data-f="sheetDepth"><option value="">${esc(t("familyCreator.cat.choose"))}</option>${dOpts}</select></label>` +
    `<div class="obs-fc-detail">${esc(sh.unitBasis)}</div>` +
    `<div class="obs-fc-detail">${esc(t("familyCreator.cat.inferred"))}</div>` +
    `<button type="button" class="obs-fc-btn" data-act="catalogue-create" style="margin-top:6px">${esc(t("familyCreator.cat.create"))}</button> ` +
    `<button type="button" class="obs-fc-btn" data-act="catalogue-create-all" style="margin-top:6px">${esc(t("familyCreator.cat.createAll", { n: nAll }))}</button>` +
    (sheetNote ? `<div class="obs-fc-detail" data-fc="catalogue-note" style="color:#f59e0b">${esc(sheetNote)}</div>` : "") +
    (sheetSkipped.length ? `<div class="obs-fc-detail" data-fc="catalogue-skipped" style="color:#f59e0b"><div>${esc(t("familyCreator.cat.allSkippedTitle", { n: sheetSkipped.length }))}</div>${sheetSkipped.map((x) => `<div data-fc="catalogue-skipped-row"><bdi dir="ltr">${esc(x.variantId)}</bdi>: ${esc(x.reason)}</div>`).join("")}</div>` : "") +
    (sheetProv.length ? `<div class="obs-fc-detail" data-fc="catalogue-sources">${sheetProv.map((p) => `<div><bdi dir="ltr">${esc(p.param)} = ${p.param === "Pumps" ? p.valueM : Math.round(p.valueM * 10000) / 10}${p.param === "Pumps" ? "" : " mm"}</bdi> - ${esc(p.source)}</div>`).join("")}</div>` : "") +
    `</div>`;
}
function runCatalogue() {
  const sheets = sheetsNow();
  const sh = sheets[Math.min(Number(form.sheetIdx) || 0, sheets.length - 1)];
  sheetNote = ""; sheetProv = []; sheetSkipped = [];
  if (!sh) { sheetNote = t("familyCreator.cat.none"); return; }
  if (!form.sheetVariant || (form.sheetDepth !== "J" && form.sheetDepth !== "H")) { sheetNote = t("familyCreator.cat.needChoice"); return; }
  try {
    const r = boosterSpecFromSheet(sh, { variantId: form.sheetVariant, depthRow: form.sheetDepth as "J" | "H", name: form.name.trim() || undefined });
    sheetProv = r.provenance;
    form.templateId = "booster"; form.name = r.spec.name; form.manufacturer = r.spec.manufacturer ?? form.manufacturer; form.model = r.spec.model ?? form.model;
    form.wMm = String(Math.round(r.spec.widthM * 10000) / 10); form.dMm = String(Math.round(r.spec.depthM * 10000) / 10); form.hMm = String(Math.round(r.spec.heightM * 10000) / 10);
    run(r.spec);
  } catch (e) { sheetNote = (e as Error).message; }
}

/**
 * One family with one type per spec, with every type built in the engine at its
 * own overall size before it is trusted. Throws naming the size that failed.
 * Used both when the sizes come from the sheet and when they come back from the
 * library, so a reopened family is checked the same way a fresh one is.
 */
function manyTypeFamily(specs: ProductSpec[], labels: string[]): FamilyDefinition {
  const family = buildFamilyFromSpecs(specs, labels);
  const TOL = 1e-6;
  for (let i = 0; i < family.types.length; i++) {
    const sp = specs[i];
    const b = deps.buildInEngine(family, family.types[i]);
    if (b.errors.length || !b.bbox) throw new Error(t("familyCreator.cat.allEngine", { label: labels[i], message: b.errors.join("; ") || "no geometry" }));
    const got = [b.bbox[3] - b.bbox[0], b.bbox[5] - b.bbox[2], b.bbox[4] - b.bbox[1]];
    const want = [sp.widthM, sp.depthM, sp.heightM];
    if (got.some((g, k) => Math.abs(g - want[k]) > TOL)) throw new Error(t("familyCreator.cat.allEngine", { label: labels[i], message: `${got.map((g) => Math.round(g * 1000)).join(" x ")} mm, expected ${want.map((g) => Math.round(g * 1000)).join(" x ")} mm (W x D x H)` }));
  }
  return family;
}

/**
 * Every buildable column of the sheet as one family with a type per size. The first size goes through the
 * ordinary pipeline (intake, family, engine, IFC); the family is then rebuilt with all sizes as types, and
 * each type is built in the engine and its overall size checked against its own spec before it is shown.
 * If any type fails, nothing is swapped in and the single-size result stays as it was built.
 */
function runCatalogueAll() {
  const sheets = sheetsNow();
  const sh = sheets[Math.min(Number(form.sheetIdx) || 0, sheets.length - 1)];
  sheetNote = ""; sheetProv = []; sheetSkipped = [];
  if (!sh) { sheetNote = t("familyCreator.cat.none"); return; }
  if (form.sheetDepth !== "J" && form.sheetDepth !== "H") { sheetNote = t("familyCreator.cat.needDepth"); return; }
  try {
    const depthRow = form.sheetDepth as "J" | "H";
    const all = boosterSpecsFromSheet(sh, { depthRow, namePrefix: form.name.trim() || undefined });
    sheetSkipped = all.skipped;
    if (!all.specs.length) { sheetNote = t("familyCreator.cat.allNone"); return; }
    const first = all.specs[0];
    sheetProv = boosterSpecFromSheet(sh, { variantId: first.variantId, depthRow, name: first.spec.name }).provenance;
    form.templateId = "booster"; form.name = first.spec.name; form.manufacturer = first.spec.manufacturer ?? form.manufacturer; form.model = first.spec.model ?? form.model;
    form.wMm = String(Math.round(first.spec.widthM * 10000) / 10); form.dMm = String(Math.round(first.spec.depthM * 10000) / 10); form.hMm = String(Math.round(first.spec.heightM * 10000) / 10);
    run(first.spec);
    if (!result?.family || !result.status.platformReady) return; // the pipeline shows why the first size failed
    const family = manyTypeFamily(all.specs.map((x) => x.spec), all.specs.map((x) => x.label));
    result.family = family;
    shownTypeId = family.types[0]?.id ?? null;
    typeSpecs = new Map(family.types.map((ty, i) => [ty.id, all.specs[i].spec]));
    typeProv = new Map(family.types.map((ty, i) => [ty.id, boosterSpecFromSheet(sh, { variantId: all.specs[i].variantId, depthRow, name: all.specs[i].spec.name }).provenance]));
    const famStage = result.status.stages.find((x) => x.id === "family");
    if (famStage) { famStage.detailKey = "familyCreator.cat.allFamilyDetail"; famStage.detailVars = { n: family.parameters.length, types: family.types.length }; }
    notice = t("familyCreator.cat.allResult", { n: family.types.length, names: family.types.map((x) => x.name).join(", ") });
  } catch (e) { sheetNote = (e as Error).message; }
}

function autoCatalogueHtml(): string {
  const tables = autoTables();
  if (!tables.length) return "";
  const cand = tables.find((c) => c.id === auto.table);
  const choose = `<option value="">${esc(t("familyCreator.cat.choose"))}</option>`;
  const opt = (v: string, label: string, on: boolean) => `<option value="${esc(v)}"${on ? " selected" : ""}>${esc(label)}</option>`;
  let h = `<div class="obs-fc-sec" data-fc="catalogue-auto"><div class="obs-fc-h">${esc(t("familyCreator.auto.title"))}</div>` +
    `<div class="obs-fc-detail">${esc(t("familyCreator.auto.found", { n: tables.length }))}</div>` +
    `<label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.auto.table"))}<select class="obs-fc-in" data-fc-auto="table">${choose}${tables.map((c) => opt(c.id, t("familyCreator.auto.tableOpt", { labels: c.labels.join(" "), page: c.page, line: c.line, rows: c.rowKeys.join(" ") }), c.id === auto.table)).join("")}</select></label>`;
  if (cand) {
    const tb = readTable(autoPages(), cand);
    if (!tb.ok) h += `<div class="obs-fc-detail" data-fc="auto-note" style="color:#f59e0b">${esc(tb.reason ?? "")}</div>`;
    else {
      const rowSel = (k: "w" | "d" | "h", key: string) => `<label class="obs-fc-detail" style="display:block">${esc(t(key))}<select class="obs-fc-in" data-fc-auto="${k}">${choose}${tb.rowKeys.map((r) => opt(r, tb.columns[0].cells[r].text, auto[k] === r)).join("")}</select></label>`;
      const hint = cand.unitHints[0];
      const unitLine = cand.unit && hint ? t("familyCreator.auto.unitSuggested", { unit: cand.unit, page: hint.page, line: hint.line, text: hint.text })
        : cand.unitHints.length ? t("familyCreator.auto.unitMixed") : t("familyCreator.auto.unitNone");
      const unitOpts = (["in", "mm", "cm"] as Unit[]).map((u) => opt(u, t(`familyCreator.auto.unit_${u}`), auto.unit === u)).join("");
      let n = tb.columns.length;
      if (auto.w && auto.d && auto.h && auto.unit) n = specsFromTable(tb, autoMapping()).specs.length;
      h += rowSel("w", "familyCreator.auto.rowW") + rowSel("d", "familyCreator.auto.rowD") + rowSel("h", "familyCreator.auto.rowH") +
        `<div class="obs-fc-detail" data-fc="auto-unit-hint">${esc(unitLine)}</div>` +
        `<label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.auto.unit"))}<select class="obs-fc-in" data-fc-auto="unit">${choose}${unitOpts}</select></label>` +
        `<button type="button" class="obs-fc-btn" data-act="catalogue-auto-create" style="margin-top:6px">${esc(t("familyCreator.auto.createAll", { n }))}</button>`;
    }
  }
  if (autoNote) h += `<div class="obs-fc-detail" data-fc="auto-note" style="color:#f59e0b">${esc(autoNote)}</div>`;
  if (autoSkipped.length) h += `<div class="obs-fc-detail" data-fc="auto-skipped" style="color:#f59e0b"><div>${esc(t("familyCreator.auto.skippedTitle", { n: autoSkipped.length }))}</div>${autoSkipped.map((x) => `<div data-fc="auto-skipped-row"><bdi dir="ltr">${esc(x.columnId)}</bdi>: ${esc(x.reason)}</div>`).join("")}</div>`;
  const shown = shownTypeId && autoTypeIds.has(shownTypeId) ? typeProv.get(shownTypeId) ?? [] : [];
  if (shown.length) h += `<div class="obs-fc-detail" data-fc="auto-sources">${shown.map((p) => `<div><bdi dir="ltr">${esc(p.param)} = ${Math.round(p.valueM * 10000) / 10} mm</bdi> (${esc(p.source)})</div>`).join("")}</div>`;
  return h + `</div>`;
}

/**
 * The chosen table as one family with a type per column. Same steps as the booster all-sizes path: the first size
 * goes through the ordinary pipeline, then every type is built in the engine and checked against its own spec
 * (manyTypeFamily) before the family is shown. A column the table cannot fill is listed, not filled in.
 */
function runCatalogueAuto() {
  sheetNote = ""; sheetProv = []; sheetSkipped = []; autoNote = ""; autoSkipped = [];
  const pages = autoPages();
  const cand = autoTables().find((c) => c.id === auto.table);
  if (!cand) { autoNote = t("familyCreator.auto.needTable"); return; }
  if (!auto.w || !auto.d || !auto.h) { autoNote = t("familyCreator.auto.needRows"); return; }
  if (!METRES_PER_UNIT[auto.unit as Unit]) { autoNote = t("familyCreator.auto.needUnit"); return; }
  try {
    const tb = readTable(pages, cand);
    const all = specsFromTable(tb, autoMapping());
    if (!all.ok) { autoNote = all.reason ?? ""; return; }
    autoSkipped = all.skipped;
    if (!all.specs.length) { autoNote = t("familyCreator.auto.allNone"); return; }
    const first = all.specs[0];
    form.templateId = first.spec.templateId ?? form.templateId; form.name = first.spec.name;
    form.wMm = String(Math.round(first.spec.widthM * 10000) / 10); form.dMm = String(Math.round(first.spec.depthM * 10000) / 10); form.hMm = String(Math.round(first.spec.heightM * 10000) / 10);
    run(first.spec);
    if (!result?.family || !result.status.platformReady) return; // the pipeline shows why the first size failed
    const family = manyTypeFamily(all.specs.map((x) => x.spec), all.specs.map((x) => x.label));
    const colOf = (id: string) => tb.columns.find((c) => c.id === id);
    const provOf = (e: (typeof all.specs)[number]) => (e.spec.sources ?? []).map((s) => ({
      param: s.label, valueM: s.valueM,
      source: `table column ${colOf(e.columnId)?.label ?? e.columnId}, page ${s.page}, line ${s.line}: ${s.sourceText}`,
    }));
    result.family = family;
    shownTypeId = family.types[0]?.id ?? null;
    typeSpecs = new Map(family.types.map((ty, i) => [ty.id, all.specs[i].spec]));
    typeProv = new Map(family.types.map((ty, i) => [ty.id, provOf(all.specs[i])]));
    autoTypeIds = new Set(family.types.map((ty) => ty.id));
    const famStage = result.status.stages.find((x) => x.id === "family");
    if (famStage) { famStage.detailKey = "familyCreator.cat.allFamilyDetail"; famStage.detailVars = { n: family.parameters.length, types: family.types.length }; }
    notice = t("familyCreator.cat.allResult", { n: family.types.length, names: family.types.map((x) => x.name).join(", ") });
  } catch (e) { autoNote = (e as Error).message; }
}

function run(spec?: ProductSpec) {
  notice = "";
  // A new family: back to the first type, and forget the per-type specs of the one before.
  shownTypeId = null; typeSpecs = new Map(); typeProv = new Map();
  const useSpec = spec ?? (() => {
    const w = mm(form.wMm), d = mm(form.dMm), h = mm(form.hMm);
    return w !== null && d !== null && h !== null
      ? { name: form.name.trim() || "New family", manufacturer: form.manufacturer || undefined, model: form.model || undefined, widthM: w, depthM: d, heightM: h, templateId: tplId() } as ProductSpec
      : undefined;
  })();
  const prevWarnings = result?.warnings;
  reviewed = false;
  result = runCreator(
    { name: form.name.trim() || "New family", manufacturer: form.manufacturer || undefined, model: form.model || undefined,
      pages: form.pages.length ? form.pages : form.text ? [form.text] : [], spec: useSpec, templateId: tplId() },
    deps,
    (s) => { liveStatus = s; },
  );
  liveStatus = result.status;
  if (spec && result.warnings === undefined) result.warnings = prevWarnings;
  updatePreview(!spec);
  render();
}


interface PartView { parts: ReturnType<typeof resolveParts>; params: Record<string, number> | null }
function currentParts(): PartView | null {
  const ty = shownType(), sp = shownSpec();
  if (!result?.family || !sp || !ty) return null;
  try {
    const built = deps.buildInEngine(result.family, ty);
    const params = built.params as Record<string, number>;
    return { parts: resolveParts(templateFor(sp), params), params };
  } catch { return null; }
}
/** The preview nodes in part order, only when each node sits at its part's centre; otherwise null and the parts cannot be switched. */
function partNodes(obj: THREE.Object3D, parts: ReturnType<typeof resolveParts>): THREE.Object3D[] | null {
  return checkPartMap(obj.children, parts).ok ? [...obj.children] : null;
}
/** Whether the parts of the current result can be switched on and off safely. */
function partsSwitchable(): boolean {
  const pv = currentParts();
  const ty = shownType();
  if (!pv || !result?.family || !ty) return false;
  try {
    const obj = deps.buildInEngine(result.family, ty).object;
    return !!obj && checkPartMap(obj.children, pv.parts).ok;
  } catch { return false; }
}
function pruneHidden(parts: ReturnType<typeof resolveParts>) {
  const names = new Set(parts.map((q) => q.name));
  for (const n of [...hiddenParts]) if (!names.has(n)) hiddenParts.delete(n);
}

function updatePreview(fit: boolean) {
  if (!previewTried) { previewTried = true; preview = createPreview3D(); }
  if (!preview) return;
  let obj: THREE.Object3D | null = null;
  const shown = shownType();
  if (result?.family && shown && result.status.platformReady) {
    try { obj = deps.buildInEngine(result.family, shown).object ?? null; } catch { obj = null; }
  }
  if (obj && result?.spec) {
    const pv = currentParts();
    const nodes = pv ? partNodes(obj, pv.parts) : null;
    if (pv && !nodes) hiddenParts.clear();
    if (pv && nodes) { pruneHidden(pv.parts); nodes.forEach((k, i) => { k.visible = !hiddenParts.has(pv.parts[i].name); }); }
  }
  preview.setObject(obj, fit || previewFit);
  previewFit = !obj;
}

const setNote = (msg: string) => {
  form.fileNote = msg;
  const n = panel?.querySelector('[data-fc="file-note"]');
  if (n) n.textContent = msg;
};

const IMAGE_RE = /\.(png|jpe?g|webp|bmp)$/i;

/** Read pictures with the on-device OCR. Returns the tidied text and the lowest confidence. */
async function ocrSources(items: Array<HTMLCanvasElement | Blob>, label: string): Promise<{ pages: string[]; confidence: number }> {
  const pages: string[] = [];
  let low = 100;
  for (let i = 0; i < items.length; i++) {
    setNote(t("familyCreator.file.ocrReading", { file: label, n: i + 1, total: items.length }));
    const r = await recognizeImage(items[i], {
      onProgress: (f) => setNote(t("familyCreator.file.ocrReadingPct", { file: label, n: i + 1, total: items.length, pct: Math.round(f * 100) })),
    });
    pages.push(tidyOcrText(r.text));
    low = Math.min(low, r.confidence);
  }
  return { pages, confidence: Math.round(low) };
}

async function loadFile(file: File) {
  form.fileName = file.name;
  form.pages = [];
  form.fromOcr = false;
  setNote("");
  try {
    if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const r = await extractPdfPages(bytes);
      if (!r.noText) {
        form.pages = r.pages;
        setNote(t(r.truncated ? "familyCreator.file.loadedTruncated" : "familyCreator.file.loaded", { file: file.name, n: r.pages.length, total: r.pageCount }));
      } else {
        // No text layer: a scan. Read the page pictures on this device.
        const shown = await renderPdfPages(bytes);
        const o = await ocrSources(shown.canvases, file.name);
        if (o.pages.every((x) => x === "")) setNote(t("familyCreator.file.ocrNothing", { file: file.name }));
        else {
          form.pages = o.pages; form.fromOcr = true;
          setNote(t(shown.pageCount > MAX_OCR_PAGES ? "familyCreator.file.ocrDoneTruncated" : "familyCreator.file.ocrDone", { file: file.name, n: o.pages.length, total: shown.pageCount, conf: o.confidence }));
        }
      }
    } else if (IMAGE_RE.test(file.name) || file.type.startsWith("image/")) {
      const o = await ocrSources([file], file.name);
      if (o.pages[0] === "") setNote(t("familyCreator.file.ocrNothing", { file: file.name }));
      else { form.pages = o.pages; form.fromOcr = true; setNote(t("familyCreator.file.ocrDone", { file: file.name, n: 1, total: 1, conf: o.confidence })); }
    } else {
      form.pages = [await file.text()];
      setNote(t("familyCreator.file.loaded", { file: file.name, n: 1, total: 1 }));
    }
  } catch (e) {
    setNote(t("familyCreator.file.failed", { file: file.name, message: (e as Error).message }));
  }
  render();
}

async function loadFromUrl() {
  const consent = form.urlConsent;
  form.urlConsent = false; // consent is per use
  const r = await fetchSheetFromUrl(form.url, consent);
  if (r.ok === false) { form.urlNote = t("familyCreator.url.err." + r.key); render(); return; }
  form.urlNote = t("familyCreator.url.done", { host: r.host });
  await loadFile(r.file);
}

function chips(s: CreatorStatus): string {
  const icon: Record<string, string> = { pending: "\u25CB", running: "\u2026", done: "\u2713", failed: "\u2717" };
  const color: Record<string, string> = { pending: "#64748b", running: "#f59e0b", done: "#22c55e", failed: "#ef4444" };
  return s.stages.map((st) => {
    const detail = st.detailKey ? t(st.detailKey, st.detailVars) : (st.detail ?? "");
    return `<div class="obs-fc-stage" data-stage="${st.id}" data-state="${st.state}" style="color:${color[st.state]}">` +
      `<b>${icon[st.state]}</b> ${esc(t(st.labelKey))}${detail ? `<div class="obs-fc-detail"><bdi>${esc(detail)}</bdi></div>` : ""}</div>`;
  }).join("");
}

/** The size chooser: only when the family has more than one type. Same select markup as the library's type select. */
function typePickHtml(family: FamilyDefinition, shown: CreatorType): string {
  if (family.types.length < 2) return "";
  return `<div class="obs-fc-sec" data-fc="type-pick"><label class="obs-fc-detail" style="display:block">${esc(t("familyCreator.typePick.label"))}` +
    `<select class="obs-fc-in" data-fc="shown-type">${family.types.map((x) => `<option value="${esc(x.id)}"${x.id === shown.id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>` +
    `<div class="obs-fc-detail">${esc(t("familyCreator.typePick.help"))}</div></div>`;
}

function resultHtml(r: CreatorResult): string {
  const s = r.status;
  let html = `<div class="obs-fc-sec"><div class="obs-fc-h">${esc(t("familyCreator.status"))}</div>${chips(s)}` +
    `<div class="obs-fc-detail" data-fc="progress"><bdi>${esc(t("familyCreator.progress", { done: s.completed, total: s.total }))}</bdi></div></div>`;
  html += `<div class="obs-fc-sec" data-fc="targets"><div class="obs-fc-h">${esc(t("familyCreator.dest.title"))}</div>` +
    `<div>${esc(t("familyCreator.dest.family"))}: <b>${esc(t(s.platformReady ? "familyCreator.dest.familyReady" : "familyCreator.dest.familyNot"))}</b></div>` +
    `<div>${esc(t("familyCreator.dest.ifc"))}: <b>${esc(t(s.exports.ifc2x3.state === "structure-checked" ? "familyCreator.dest.ifcOk" : s.exports.ifc2x3.state === "failed" ? "familyCreator.dest.ifcFailed" : "familyCreator.dest.ifcNot"))}</b></div>` +
    `<div>${esc(t("familyCreator.dest.revit"))}: <b>${esc(t("familyCreator.dest.revitNot"))}</b> <span class="obs-fc-detail">${esc(t("familyCreator.dest.revitNote"))}</span></div></div>`;
  if (r.family && r.spec && s.platformReady) {
    const ty = typeById(r.family, shownTypeId) as CreatorType;
    const sp = (typeSpecs.get(ty.id) ?? r.spec) as ProductSpec;
    const tpl = templateFor(sp);
    let resolved: Record<string, number> = {};
    try { resolved = deps.buildInEngine(r.family, ty).params as Record<string, number>; } catch { /* shown as the type value */ }
    const values = { ...(ty.values as Record<string, number>), ...resolved };
    const srcs = sp.sources ?? [];
    const tagOf = (p: { name: string; label?: string; editable?: boolean }): string => {
      if (p.editable === false) return "";
      const sized = p.name === "Width" || p.name === "Depth" || p.name === "Height";
      const edited = !sized && sp.params?.[p.name] !== undefined && !srcs.some((x) => x.label === p.label);
      const cur = sized ? (p.name === "Width" ? sp.widthM : p.name === "Depth" ? sp.depthM : sp.heightM) : sp.params?.[p.name];
      const key = sp.templateId === "booster" && cur !== undefined && sheetValueUnchanged(sheetProv, p.name, cur) ? "sheet" : sized ? (srcs.some((x) => x.label === p.name) ? "sheet" : (form.wMm && form.dMm && form.hMm) || !(srcs.length || reopened) ? "typed" : "edited")
        : srcs.some((x) => x.label === p.label) ? "sheet" : edited ? "edited" : "default";
      return ` <span class="obs-fc-detail" data-tag="${key}">(${esc(t("familyCreator.tag." + key))})</span>`;
    };
    const rows = r.family.parameters.map((p) => {
      const val = (values[p.name] ?? p.default) as number;
      const isInt = p.type === "integer";
      const mmv = isInt ? Math.round(val) : Math.round(val * 1000 * 10) / 10;
      return `<tr><td>${esc(p.label ?? p.name)}</td><td>` +
        (p.editable
          ? `<input type="number" step="1" min="${isInt ? 0 : 1}" data-param="${esc(p.name)}" data-int="${isInt ? 1 : 0}" value="${mmv}" class="obs-fc-in" style="width:84px">${isInt ? "" : " mm"}${tagOf(p)}`
          : `${mmv} mm <span class="obs-fc-detail">${esc(t("familyCreator.formula"))}</span>`) + `</td></tr>`;
    }).join("");
    html += typePickHtml(r.family, ty);
    html += `<div class="obs-fc-sec"><div class="obs-fc-h">${esc(t("familyCreator.params", { template: tpl.label }))}</div><table class="obs-fc-tbl">${rows}</table></div>`;
    html += `<div class="obs-fc-sec"><div class="obs-fc-h" style="display:flex;justify-content:space-between;align-items:center;gap:8px"><span>${esc(t("familyCreator.preview3d"))}</span> <button type="button" class="obs-fc-btn" data-act="fit">${esc(t("familyCreator.fit"))}</button></div>` +
      (preview ? `<div data-fc-slot="preview3d"></div><div class="obs-fc-detail">${esc(t("familyCreator.preview3dHelp"))}</div>` : `<div class="obs-fc-detail" data-fc="no3d">${esc(t("familyCreator.preview3dUnavailable"))}</div>`) + `</div>`;
    // Views from the engine-resolved parts.
    try {
      const built = deps.buildInEngine(r.family, ty);
      const parts = resolveParts(tpl, built.params);
      pruneHidden(parts);
      const shownParts = parts.filter((q) => !hiddenParts.has(q.name));
      html += `<div class="obs-fc-sec"><div class="obs-fc-h">${esc(t("familyCreator.views"))}</div><div data-fc="views">${renderThreeViews(shownParts, { w: sp.widthM, d: sp.depthM, h: sp.heightM }, { front: t("familyCreator.front"), side: t("familyCreator.side"), top: t("familyCreator.top") })}</div>` +
        `<div class="obs-fc-detail"><bdi>${esc(t("familyCreator.partsLine", { n: parts.length, names: parts.map((p) => p.name).join(", ") }))}</bdi></div></div>`;
      html += partsHtml(parts);
    } catch (e) { html += `<div class="obs-fc-detail">${esc(t("familyCreator.viewsUnavailable", { message: (e as Error).message }))}</div>`; }
  }
  if (r.warnings?.length) {
    html += `<div class="obs-fc-sec" data-fc="warnings" style="color:#f59e0b"><div class="obs-fc-h">${esc(t("familyCreator.warn.title"))}</div>` +
      r.warnings.map((w) => `<div class="obs-fc-detail" style="color:#f59e0b"><bdi>${esc(t(w.key, w.vars))}</bdi></div>`).join("") + `</div>`;
  }
  if (r.spec?.sources?.length) {
    html += `<div class="obs-fc-sec" data-fc="sources"><div class="obs-fc-h">${esc(t("familyCreator.sources"))}</div>` +
      r.spec.sources.map((c) => `<div class="obs-fc-src"><b>${esc(c.label)}</b> ${c.kind === "count" ? c.valueM : `${Math.round(c.valueM * 1000)} mm`}` +
        `<div class="obs-fc-detail"><bdi>${esc(t("familyCreator.sourceLine", { page: c.page, line: c.line, text: c.sourceText }))}</bdi></div></div>`).join("") +
      `<div class="obs-fc-detail">${esc(t("familyCreator.sourceCheck"))}</div>` +
      (form.fromOcr && form.pages.length ? `<div class="obs-fc-detail" data-fc="ocr-warning" style="color:#f59e0b">${esc(t("familyCreator.ocrCheck"))}</div>` : "") + `</div>`;
  }
  if (s.platformReady) {
    html += `<div class="obs-fc-sec" data-fc="review"><div class="obs-fc-detail">${esc(t(reviewed ? "familyCreator.review.done" : "familyCreator.review.needed"))}</div><button type="button" class="obs-fc-btn" data-act="review"${reviewed ? " disabled" : ""}>${esc(t("familyCreator.review.btn"))}</button></div>` + taskStateHtml(r) +
      `<div class="obs-fc-sec"><button type="button" class="obs-fc-btn" data-act="add"${reviewed ? "" : " disabled"}>${esc(t("familyCreator.add"))}</button> ` +
      (r.ifcText ? `<button type="button" class="obs-fc-btn" data-act="ifc">${esc(t("familyCreator.ifcDownload"))}</button>` : "") +
      (r.ifcText && preview ? `<button type="button" class="obs-fc-btn" data-act="glb">${esc(t("familyCreator.glbDownload"))}</button>` : "") + `</div>` +
      (r.ifcText && preview ? `<div class="obs-fc-detail" data-fc="glb-note">${esc(t("familyCreator.glbNote"))}</div>` : "");
    html += libraryHtml();
  }
  return html;
}


/** Read-only summary of where the task stands, for a person or a tool that reads the page. It holds no secrets and does not change anything. */
function taskStateHtml(r: CreatorResult): string {
  const st = {
    version: 1,
    source: { fileName: form.fileName || null, pages: form.pages.length, fromOcr: form.fromOcr, link: form.url ? true : false },
    stages: r.status.stages.map((x) => ({ id: x.id, state: x.state })),
    platformReady: r.status.platformReady,
    size: r.size ? { widthM: r.size.widthM, depthM: r.size.depthM, heightM: r.size.heightM } : null,
    warnings: (r.warnings ?? []).map((w) => w.key),
    exports: { ifc2x3: r.status.exports.ifc2x3.state },
    revit: r.status.revit.state,
    review: { required: true, done: reviewed },
    savedToLibrary: libId !== null,
  };
  return `<details class="obs-fc-sec" data-fc="task-state-box"><summary class="obs-fc-detail">${esc(t("familyCreator.taskState.title"))}</summary><pre class="obs-fc-detail" dir="ltr" data-fc="task-state" style="white-space:pre-wrap">${esc(JSON.stringify(st, null, 1))}</pre></details>`;
}

function partsHtml(parts: ReturnType<typeof resolveParts>): string {
  if (!partsSwitchable()) { hiddenParts.clear(); exportShownOnly = false; return `<div class="obs-fc-sec" data-fc="parts"><div class="obs-fc-h">${esc(t("familyCreator.parts.title"))}</div><div class="obs-fc-detail" data-fc="parts-unavailable" style="color:#f59e0b">${esc(t("familyCreator.parts.unavailable"))}</div></div>`; }
  const nHidden = parts.filter((q) => hiddenParts.has(q.name)).length;
  const boxes = parts.map((q) => `<label class="obs-fc-part" style="display:inline-flex;align-items:center;gap:4px"><input type="checkbox" data-part="${esc(q.name)}"${hiddenParts.has(q.name) ? "" : " checked"}> <bdi>${esc(q.name)}</bdi>${q.basis ? ` <span class="obs-fc-detail" data-basis="${q.basis}">(${esc(t(q.basis === "catalogue" ? "familyCreator.parts.basisCatalogue" : "familyCreator.parts.basisInferred"))})</span>` : ""}</label>`).join("");
  const scope = nHidden === 0 ? t("familyCreator.parts.scopeAll", { n: parts.length })
    : exportShownOnly ? t("familyCreator.parts.scopeShown", { shown: parts.length - nHidden, n: parts.length })
      : t("familyCreator.parts.scopePreviewOnly", { n: parts.length });
  return `<div class="obs-fc-sec" data-fc="parts"><div class="obs-fc-h">${esc(t("familyCreator.parts.title"))}</div>` +
    `<div class="obs-fc-parts" style="display:flex;flex-wrap:wrap;gap:4px 12px">${boxes}</div>` +
    `<div style="margin-top:4px"><button type="button" class="obs-fc-btn" data-act="show-all-parts"${nHidden ? "" : " disabled"}>${esc(t("familyCreator.parts.showAll"))}</button></div>` +
    `<div class="obs-fc-detail" style="margin-top:6px">${esc(t("familyCreator.parts.exportTitle"))}</div>` +
    `<label class="obs-fc-part" style="display:flex;align-items:center;gap:4px"><input type="radio" name="fc-export-scope" data-scope="all"${exportShownOnly ? "" : " checked"}> ${esc(t("familyCreator.parts.exportAll"))}</label>` +
    `<label class="obs-fc-part" style="display:flex;align-items:center;gap:4px"><input type="radio" name="fc-export-scope" data-scope="shown"${exportShownOnly ? " checked" : ""}> ${esc(t("familyCreator.parts.exportShown"))}</label>` +
    `<div class="obs-fc-detail" data-fc="export-scope">${esc(scope)}${nHidden && exportShownOnly ? " " + esc(t("familyCreator.parts.countsNote")) : ""}</div></div>`;
}

function urlBoxHtml(): string {
  if (urlAvail !== "on") return `<div data-fc="url-box" data-state="unavailable" class="obs-fc-detail" style="margin:6px 0">${esc(t("familyCreator.url.unavailable"))}</div>`;
  return `<div data-fc="url-box" style="margin:6px 0"><div style="display:flex;gap:6px"><input class="obs-fc-in" data-f="url" type="url" dir="ltr" placeholder="${esc(t("familyCreator.url.placeholder"))}" value="${esc(form.url)}"><button type="button" class="obs-fc-btn" data-act="fetch-url"${form.urlConsent && form.url.trim() ? "" : " disabled"}>${esc(t("familyCreator.url.fetch"))}</button></div>
        <label class="obs-fc-detail" style="display:flex;gap:6px;align-items:flex-start;margin-top:3px"><input type="checkbox" data-fc="url-consent"${form.urlConsent ? " checked" : ""}><span>${esc(t("familyCreator.url.consent"))}</span></label>
        <div class="obs-fc-detail" data-fc="url-note">${esc(form.urlNote)}</div></div>`;
}

async function probeUrlIntake() {
  if (probing || urlAvail === "on") return;
  probing = true;
  let next: "on" | "off" = "off";
  try {
    const r = await fetch("/api/fetch-sheet", { method: "GET", cache: "no-store", credentials: "same-origin" });
    next = r.status === 405 ? "on" : "off";
  } catch { next = "off"; }
  probing = false;
  const changed = next !== urlAvail;
  urlAvail = next;
  if (changed && visible) render();
}

function render() {
  if (!panel) return;
  renderedAutoSignature = autoSignature();
  panel.innerHTML = `
    <div class="obs-panel-header"><span>${esc(t("familyCreator.title"))}</span><button type="button" class="obs-icon-btn" data-act="close" aria-label="${esc(t("familyCreator.close"))}">\u00d7</button></div>
    <div class="obs-panel-body">
      <div class="obs-fc-detail" style="margin-bottom:8px">${esc(t("familyCreator.intro"))}</div>
      ${reopenHtml()}
      <input class="obs-fc-in" data-f="name" placeholder="${esc(t("familyCreator.name"))}" value="${esc(form.name)}">
      <div style="display:flex;gap:6px"><input class="obs-fc-in" data-f="manufacturer" placeholder="${esc(t("familyCreator.manufacturer"))}" value="${esc(form.manufacturer)}"><input class="obs-fc-in" data-f="model" placeholder="${esc(t("familyCreator.model"))}" value="${esc(form.model)}"></div>
      <div style="display:flex;gap:6px;align-items:center;margin:3px 0"><label class="obs-fc-btn" style="cursor:pointer">${esc(t("familyCreator.file.choose"))}<input type="file" accept=".pdf,.txt,.png,.jpg,.jpeg,.webp,.bmp,application/pdf,text/plain,image/png,image/jpeg,image/webp,image/bmp" data-fc="file" style="display:none"></label><span class="obs-fc-detail" data-fc="file-note">${esc(form.fileNote)}</span></div>
      ${urlBoxHtml()}
      <textarea class="obs-fc-in" data-f="text" rows="4" placeholder="${esc(t("familyCreator.textPlaceholder"))}">${esc(form.text)}</textarea>
      <label class="obs-fc-detail" style="display:block;margin-top:4px">${esc(t("familyCreator.shape"))}
        <select class="obs-fc-in" data-f="templateId"><option value="">${esc(t("familyCreator.shapeAuto"))}</option>${TPL_IDS.map((id) => `<option value="${id}"${form.templateId === id ? " selected" : ""}>${esc(TEMPLATES[id].label)}</option>`).join("")}</select></label>
      <div class="obs-fc-detail">${esc(t("familyCreator.sizeHint"))}</div>
      <div style="display:flex;gap:6px"><input class="obs-fc-in" data-f="wMm" placeholder="${esc(t("familyCreator.w"))}" value="${esc(form.wMm)}"><input class="obs-fc-in" data-f="dMm" placeholder="${esc(t("familyCreator.d"))}" value="${esc(form.dMm)}"><input class="obs-fc-in" data-f="hMm" placeholder="${esc(t("familyCreator.h"))}" value="${esc(form.hMm)}"></div>
      <button type="button" class="obs-fc-btn" data-act="create" style="margin-top:8px">${esc(t("familyCreator.create"))}</button>
      ${catalogueHtml()}
      ${autoCatalogueHtml()}
      ${drawingHtml()}
      ${notice ? `<div class="obs-fc-detail" data-fc="notice" style="color:#22c55e">${esc(notice)}</div>` : ""}
      ${result ? resultHtml(result) : ""}
    </div>`;
  bindDrawing(panel);
  panel.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-f]").forEach((el) => {
    el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
      (form as unknown as Record<string, string>)[el.dataset.f as string] = el.value;
      // Typing replaces the loaded file text, so the run never mixes the two.
      if (el.dataset.f === "text" && form.pages.length) { form.pages = []; form.fromOcr = false; form.fileNote = ""; const n = panel?.querySelector('[data-fc="file-note"]'); if (n) n.textContent = ""; }
      // A pasted or typed catalogue must reach the table section on its own, without closing and reopening the panel.
      if (el.dataset.f === "text") scheduleTextRender();
    });
  });
  panel.querySelectorAll<HTMLElement>("[data-act]").forEach((el) => {
    el.addEventListener("click", () => {
      const a = el.dataset.act as string;
      if (handledPress && handledPress.act === a && Date.now() - handledPress.at < 1500) { handledPress = null; return; }
      act(a);
    });
  });
  if (!panel.dataset.pressGuard) {
    panel.dataset.pressGuard = "1";
    panel.addEventListener("mousedown", (ev) => {
      const b = (ev.target as Element | null)?.closest?.("[data-act]") as HTMLElement | null;
      pendingPress = b && !(b as HTMLButtonElement).disabled ? { act: b.dataset.act as string, at: Date.now() } : null;
    }, true);
  }
  panel.querySelector<HTMLInputElement>('[data-fc="file"]')?.addEventListener("change", (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (f) void loadFile(f);
  });
  panel.querySelector<HTMLInputElement>('[data-fc="url-consent"]')?.addEventListener("change", (ev) => {
    form.urlConsent = (ev.target as HTMLInputElement).checked;
    const b = panel?.querySelector<HTMLButtonElement>('[data-act="fetch-url"]');
    if (b) b.disabled = !(form.urlConsent && form.url.trim());
  });
  panel.querySelector<HTMLInputElement>('[data-f="url"]')?.addEventListener("input", () => {
    const b = panel?.querySelector<HTMLButtonElement>('[data-act="fetch-url"]');
    if (b) b.disabled = !(form.urlConsent && form.url.trim());
  });
  panel.querySelector<HTMLSelectElement>('[data-fc="shown-type"]')?.addEventListener("change", (ev) => {
    shownTypeId = (ev.target as HTMLSelectElement).value;
    const ty = shownType();
    if (ty && typeProv.has(ty.id)) sheetProv = typeProv.get(ty.id) ?? sheetProv; // the sheet source lines follow the size shown
    updatePreview(true);
    render();
  });
  panel.querySelectorAll<HTMLSelectElement>("[data-fc-auto]").forEach((el) => el.addEventListener("change", () => {
    const k = el.dataset.fcAuto as keyof typeof auto;
    auto[k] = el.value;
    if (k === "table") { auto.w = ""; auto.d = ""; auto.h = ""; auto.unit = ""; autoNote = ""; autoSkipped = []; }
    render();
  }));
  panel.querySelector<HTMLSelectElement>('[data-fc="reopen-family"]')?.addEventListener("change", (ev) => {
    const fam = familyStore.get((ev.target as HTMLSelectElement).value);
    const ts = panel?.querySelector<HTMLSelectElement>('[data-fc="reopen-type"]');
    if (ts && fam) ts.innerHTML = fam.types.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("");
  });
  panel.querySelector<HTMLInputElement>('[data-fc="size-name"]')?.addEventListener("input", (ev) => { sizeName = (ev.target as HTMLInputElement).value; });
  panel.querySelectorAll<HTMLElement>("[data-rm-size]").forEach((el) => el.addEventListener("click", () => {
    if (libId && familyStore.removeType(libId, el.dataset.rmSize as string)) { notice = t("familyCreator.lib.sizeRemoved"); render(); }
  }));
  const slot = panel.querySelector<HTMLElement>('[data-fc-slot="preview3d"]');
  if (slot && preview) slot.appendChild(preview.el);
  panel.querySelector('[data-act="fit"]')?.addEventListener("click", () => preview?.fit());
  panel.querySelectorAll<HTMLInputElement>("input[data-part]").forEach((el) => el.addEventListener("change", () => {
    const n = el.dataset.part as string;
    reviewed = false;
    if (el.checked) hiddenParts.delete(n); else hiddenParts.add(n);
    updatePreview(false); render();
  }));
  panel.querySelectorAll<HTMLInputElement>("input[data-scope]").forEach((el) => el.addEventListener("change", () => {
    reviewed = false; exportShownOnly = el.dataset.scope === "shown"; render();
  }));
  panel.querySelectorAll<HTMLInputElement>("[data-param]").forEach((el) => {
    el.addEventListener("change", () => {
      const press = pendingPress && Date.now() - pendingPress.at < 1500 ? pendingPress : null;
      pendingPress = null;
      editParam(el.dataset.param as string, el.dataset.int === "1" ? Number(el.value) : Number(el.value) / 1000);
      // The edit redraws the panel, which drops the button the user was pressing. Run that press once, on the new state.
      if (press) { handledPress = press; act(press.act); }
    });
  });
}

function editParam(name: string, valueM: number) {
  const base = shownSpec();
  if (!base || !Number.isFinite(valueM)) return;
  const spec: ProductSpec = { ...base, params: { ...(base.params ?? {}) } };
  if (name === "Width") spec.widthM = valueM;
  else if (name === "Depth") spec.depthM = valueM;
  else if (name === "Height") spec.heightM = valueM;
  else spec.params![name] = valueM;
  // A value the user changed is no longer "from the sheet": drop its source line so the tag and the list stay true.
  const tp = templateFor(spec).params;
  const label = tp.find((x) => x.name === name)?.label ?? name;
  if (spec.sources) spec.sources = spec.sources.filter((x) => x.label !== label);
  const manySizes = (result?.family?.types.length ?? 0) > 1;
  run(spec);
  // An edit rebuilds the family from this one size. Say so, so the other sizes are not lost without a word.
  if (manySizes) { notice = t("familyCreator.cat.allEdited"); render(); }
}

/** File name stem for an export: the family name, plus the size name when the family has several. */
function exportBase(sp: ProductSpec, ty: CreatorType): string {
  const many = (result?.family?.types.length ?? 0) > 1;
  return (many ? `${sp.name}_${ty.name}` : sp.name).replace(/[^A-Za-z0-9._-]+/g, "_");
}

/** GLB of the same engine geometry as the preview. Metres, Y up, one named node per part. A viewer format only. */
async function downloadGlb() {
  const ty = shownType(), sp = shownSpec();
  if (!result?.family || !sp || !ty) return;
  try {
    const built = deps.buildInEngine(result.family, ty);
    const obj = built.object;
    if (!obj) throw new Error(t("familyCreator.glbNoGeometry"));
    // Name each part node, but only where the node sits exactly at the part's centre. Otherwise leave it unnamed.
    const parts = resolveParts(templateFor(sp), built.params as Record<string, number>);
    if (parts.length === obj.children.length) {
      obj.children.forEach((k, i) => {
        const q = parts[i];
        if (Math.hypot(k.position.x - q.cx, k.position.y - q.cy, k.position.z - q.cz) < 1e-6) k.name = q.name;
      });
    }
    let omitted = 0;
    if (exportShownOnly && hiddenParts.size && !checkPartMap(obj.children, parts).ok) throw new Error(t("familyCreator.parts.unavailable"));
    if (exportShownOnly && hiddenParts.size) {
      const drop = obj.children.filter((_k, i) => hiddenParts.has(parts[i].name));
      if (drop.length === parts.length) throw new Error(t("familyCreator.parts.allHidden"));
      drop.forEach((k) => obj.remove(k));
      omitted = drop.length;
    }
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    const buf = await new GLTFExporter().parseAsync(obj, { binary: true });
    const blob = new Blob([buf as ArrayBuffer], { type: "model/gltf-binary" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const file = `${exportBase(sp, ty)}.glb`;
    link.href = url; link.download = file;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notice = t("familyCreator.glbSaved", { file }) + (omitted ? " " + t("familyCreator.parts.omitted", { omitted, n: parts.length }) : "");
  } catch (e) {
    notice = t("familyCreator.glbFailed", { message: (e as Error).message });
  }
  render();
}

const EPS = 1e-9;
const creatorFamilies = () => familyStore.list().filter((f) => f.creatorSpec && typeof f.creatorSpec === "object");

/** Open a family made here, at one of its types. A value that differs from the stored spec was edited, so it loses its sheet source line. */
function reopenSelected() {
  const fid = (panel?.querySelector<HTMLSelectElement>('[data-fc="reopen-family"]'))?.value;
  const tid = (panel?.querySelector<HTMLSelectElement>('[data-fc="reopen-type"]'))?.value;
  const fam = fid ? familyStore.get(fid) : null;
  if (!fam?.creatorSpec) return;
  const type = fam.types.find((x) => x.id === tid) ?? fam.types[0];
  const spec = JSON.parse(JSON.stringify(fam.creatorSpec)) as ProductSpec;
  spec.params = { ...(spec.params ?? {}) };
  const tp = templateFor(spec).params;
  const dropSource = (label: string) => { if (spec.sources) spec.sources = spec.sources.filter((x) => x.label !== label); };
  const vals = (type?.values ?? {}) as Record<string, number>;
  const dims: Array<["widthM" | "depthM" | "heightM", string]> = [["widthM", "Width"], ["depthM", "Depth"], ["heightM", "Height"]];
  for (const [k, n] of dims) if (typeof vals[n] === "number" && Math.abs(vals[n] - spec[k]) > EPS) { spec[k] = vals[n]; dropSource(n); }
  for (const q of tp) {
    if (q.formula !== undefined || typeof vals[q.name] !== "number") continue;
    const cur = spec.params[q.name] ?? q.default;
    if (Math.abs(vals[q.name] - cur) > EPS) { spec.params[q.name] = vals[q.name]; dropSource(q.label); }
  }
  form.name = spec.name; form.manufacturer = spec.manufacturer ?? ""; form.model = spec.model ?? "";
  form.text = ""; form.pages = []; form.fromOcr = false; form.fileName = ""; form.fileNote = "";
  form.wMm = ""; form.dMm = ""; form.hMm = ""; form.templateId = spec.templateId ?? "";
  libId = fam.id; libTypeId = type?.id ?? null; reopened = true;
  run(spec);
  // A family saved from a catalogue sheet comes back with every size it was
  // saved with, and opens on the size that was picked here, not on the first.
  const restored = restoreTypeSpecs(
    fam.creatorTypeSpecs ? { specs: fam.creatorTypeSpecs, prov: fam.creatorTypeProv } : null,
    fam.types.map((x) => ({ id: x.id, name: x.name })),
  );
  if (restored && result?.family && result.status.platformReady) {
    try {
      const family = manyTypeFamily(restored.ordered, restored.labels);
      result.family = family;
      typeSpecs = new Map(family.types.map((ty) => [ty.id, restored.byType.get(ty.id) as ProductSpec]));
      typeProv = new Map(family.types.map((ty) => [ty.id, restored.provByType.get(ty.id) ?? [] as TypeProvRow[]]));
      shownTypeId = type && family.types.some((x) => x.id === type.id) ? type.id : family.types[0]?.id ?? null;
      sheetProv = typeProv.get(shownTypeId ?? "") ?? [];
    } catch (e) { notice = (e as Error).message; }
  }
  notice = t("familyCreator.lib.reopened", { name: fam.name, type: type?.name ?? "" });
  render();
}

/** Write the current result back to the family it was reopened from: its shape, parameters and the one type that was opened. Other types keep their own sizes. */
function saveToLibrary() {
  if (!result?.family || !result.spec || !libId || !reopened) return;
  const f = result.family;
  const perType = storeTypeSpecs(f.types, typeSpecs, typeProv);
  const fam = familyStore.update(libId, {
    name: f.name, parameters: f.parameters, geometry: f.geometry,
    creatorSpec: JSON.parse(JSON.stringify(shownSpec() ?? result.spec)) as Record<string, unknown>,
    ...(perType ? { creatorTypeSpecs: perType.specs, ...(perType.prov ? { creatorTypeProv: perType.prov } : {}) } : {}),
  });
  if (fam && libTypeId) familyStore.updateType(libId, libTypeId, { values: { ...((shownType() ?? f.types[0]).values as Record<string, unknown>) } });
  notice = fam ? t("familyCreator.lib.saved", { name: f.name }) : t("familyCreator.lib.missing");
  render();
}

function addSize() {
  const inp = panel?.querySelector<HTMLInputElement>('[data-fc="size-name"]');
  const name = (inp ? inp.value : sizeName).trim();
  sizeName = name;
  const fam = libId ? familyStore.get(libId) : null;
  if (!fam?.creatorSpec || !result?.family || !result.spec) return;
  if (!name) { notice = t("familyCreator.lib.sizeNeedsName"); render(); return; }
  if (fam.types.some((x) => x.name.toLowerCase() === name.toLowerCase())) { notice = t("familyCreator.lib.sizeTaken", { name }); render(); return; }
  const base = (fam.creatorSpec.params ?? {}) as Record<string, number>;
  const sp = shownSpec() ?? result.spec;
  const countChanged = templateFor(sp).params.some((q) => q.integer && q.formula === undefined && (sp.params?.[q.name] ?? q.default) !== (base[q.name] ?? q.default));
  if (countChanged) { notice = t("familyCreator.lib.sizeCountDiffers"); render(); return; }
  familyStore.createType(fam.id, name, { ...((shownType() ?? result.family.types[0]).values as Record<string, unknown>) });
  notice = t("familyCreator.lib.sizeAdded", { name });
  sizeName = "";
  render();
}

const mmStr = (v: unknown) => (typeof v === "number" ? String(Math.round(v * 1000)) : "?");

function libraryHtml(): string {
  const fam = libId ? familyStore.get(libId) : null;
  if (!fam || !result?.spec) return "";
  const rows = fam.types.map((ty) => {
    const v = ty.values as Record<string, unknown>;
    return `<div class="obs-fc-src" data-fc="size-row"><b>${esc(ty.name)}</b> <bdi dir="ltr">${mmStr(v.Width)} x ${mmStr(v.Depth)} x ${mmStr(v.Height)} mm</bdi>` +
      (fam.types.length > 1 ? ` <button type="button" class="obs-fc-btn" data-rm-size="${esc(ty.id)}">${esc(t("familyCreator.lib.removeSize"))}</button>` : "") + `</div>`;
  }).join("");
  return `<div class="obs-fc-sec" data-fc="library"><div class="obs-fc-h">${esc(t("familyCreator.lib.sizesTitle", { name: fam.name }))}</div>${rows}` +
    `<div style="display:flex;gap:6px;margin-top:4px"><input class="obs-fc-in" data-fc="size-name" placeholder="${esc(t("familyCreator.lib.sizeName"))}" value="${esc(sizeName)}"><button type="button" class="obs-fc-btn" data-act="add-size">${esc(t("familyCreator.lib.addSize"))}</button></div>` +
    `<div class="obs-fc-detail">${esc(t("familyCreator.lib.sizeHelp"))}</div>` +
    (reopened ? `<div style="margin-top:6px"><button type="button" class="obs-fc-btn" data-act="save-lib">${esc(t("familyCreator.lib.save"))}</button> <span class="obs-fc-detail">${esc(t("familyCreator.lib.saveHelp"))}</span></div>` : "") + `</div>`;
}

function reopenHtml(): string {
  const fams = creatorFamilies();
  if (!fams.length) return "";
  const first = fams[0];
  return `<div class="obs-fc-sec" data-fc="reopen"><div class="obs-fc-h">${esc(t("familyCreator.lib.reopenTitle"))}</div>` +
    `<div style="display:flex;gap:6px"><select class="obs-fc-in" data-fc="reopen-family">${fams.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join("")}</select>` +
    `<select class="obs-fc-in" data-fc="reopen-type">${first.types.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select>` +
    `<button type="button" class="obs-fc-btn" data-act="reopen">${esc(t("familyCreator.lib.open"))}</button></div></div>`;
}

function act(a: string) {
  if (a === "close") setVisible(false);
  else if (a === "create") run();
  else if (a === "catalogue-create") { runCatalogue(); render(); }
  else if (a === "catalogue-create-all") { runCatalogueAll(); render(); }
  else if (a === "catalogue-auto-create") { runCatalogueAuto(); render(); }
  else if (a === "fetch-url") { if (form.urlConsent && form.url.trim()) void loadFromUrl(); }
  else if (a === "fit") preview?.fit();
  else if (a === "review" && result?.family) { reviewed = true; render(); }
  else if (a === "add" && result?.family && reviewed) {
    const f = result.family;
    const perType = storeTypeSpecs(f.types, typeSpecs, typeProv);
    const made = familyStore.create({
      name: f.name, category: f.category, ifcEntity: f.ifcEntity, sourceElementType: f.sourceElementType,
      group: f.group, parameters: f.parameters, geometry: f.geometry, types: f.types,
      ...(result.spec ? { creatorSpec: JSON.parse(JSON.stringify(result.spec)) as Record<string, unknown> } : {}),
      ...(perType ? { creatorTypeSpecs: perType.specs, ...(perType.prov ? { creatorTypeProv: perType.prov } : {}) } : {}),
    } as Parameters<typeof familyStore.create>[0]);
    libId = made.id; libTypeId = made.types[0]?.id ?? null; reopened = false;
    notice = t("familyCreator.added", { name: f.name });
    render();
  } else if (a === "reopen") reopenSelected();
  else if (a === "save-lib") saveToLibrary();
  else if (a === "add-size") addSize();
  else if (a === "show-all-parts") { reviewed = false; hiddenParts.clear(); updatePreview(false); render(); }
  else if (a === "glb" && result?.family && result.spec) void downloadGlb();
  else if (a === "ifc" && result?.ifcText && result.spec) {
    let text = result.ifcText, omittedNote = "";
    const sp = shownSpec() ?? result.spec, ty = shownType();
    // result.ifcText was written for the first type. Any other shown type gets its own IFC, from its own resolved parameters.
    const otherType = !!ty && !!result.family && ty !== result.family.types[0];
    const hide = exportShownOnly && hiddenParts.size > 0;
    const pv = hide || otherType ? currentParts() : null;
    if (hide && !partsSwitchable()) { notice = t("familyCreator.parts.unavailable"); render(); return; }
    if (otherType && !pv) { notice = t("familyCreator.typePick.noGeometry"); render(); return; }
    if (pv && result.family) {
      const keep = hide ? pv.parts.filter((q) => !hiddenParts.has(q.name)) : pv.parts;
      if (!keep.length) { notice = t("familyCreator.parts.allHidden"); render(); return; }
      const out = writeCreatorIfc(result.family, sp, pv.params ?? {}, keep);
      const bad = checkIfcStructure(out.text, keep.length);
      if (bad.length) { notice = t("familyCreator.glbFailed", { message: bad.join("; ") }); render(); return; }
      text = out.text;
      if (hide) omittedNote = " " + t("familyCreator.parts.omitted", { omitted: pv.parts.length - keep.length, n: pv.parts.length });
    }
    const blob = new Blob([text], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    lastIfcName = `${ty ? exportBase(sp, ty) : sp.name.replace(/[^A-Za-z0-9._-]+/g, "_")}.ifc`;
    link.href = url; link.download = lastIfcName;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notice = t("familyCreator.saved", { file: lastIfcName }) + omittedNote;
    render();
  }
}

function ensurePanel(): HTMLElement {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.className = "obs-side-panel obs-fc-panel";
  panel.setAttribute("data-testid", "family-creator-panel");
  panel.style.cssText =
    "position:fixed;top:48px;right:12px;width:min(380px,calc(100vw - 24px));box-sizing:border-box;max-height:calc(100vh - 80px);" +
    "background:#1e2430;color:#e2e8f0;border:1px solid #334155;border-radius:10px;" +
    "box-shadow:0 12px 40px rgba(0,0,0,.45);z-index:8000;display:none;overflow:auto;" +
    "font:13px/1.4 system-ui,sans-serif;";
  document.body.appendChild(panel);
  const style = document.createElement("style");
  style.textContent = `
    .obs-fc-btn { background:#334155;border:1px solid #475569;color:#e2e8f0;border-radius:6px;padding:5px 10px;cursor:pointer;font-size:12px; }
    .obs-fc-btn:hover { background:#475569; }
    .obs-fc-in { box-sizing:border-box;width:100%;margin:3px 0;background:#0f172a;border:1px solid #334155;color:#e2e8f0;border-radius:6px;padding:5px 7px;font:12px system-ui,sans-serif; }
    .obs-fc-sec { margin-top:10px;padding-top:8px;border-top:1px solid #334155; }
    .obs-fc-h { font-weight:600;margin-bottom:4px; }
    .obs-fc-detail { font-size:11px;color:#94a3b8; }
    .obs-fc-stage { padding:2px 0; }
    .obs-fc-tbl { width:100%;border-collapse:collapse; } .obs-fc-tbl td { padding:2px 4px;border-bottom:1px solid #263041; }
    .obs-fc-src { margin:3px 0; }
  `;
  document.head.appendChild(style);
  return panel;
}

export function setVisible(on: boolean) {
  visible = on;
  ensurePanel().style.display = on ? "block" : "none";
  if (on) { render(); void probeUrlIntake(); }
}
export function toggleFamilyCreatorPanel() { setVisible(!visible); }
export function isFamilyCreatorPanelVisible() { return visible; }
export function setupFamilyCreatorPanel() { ensurePanel(); }
