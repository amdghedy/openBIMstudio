/**
 * CAD editor style tools: appearance editor for the selection (layer, colour,
 * linetype, lineweight, text font/style), Linetype Manager, Text Style Manager,
 * the Text tool dialog, layer property editing and Match Properties.
 *
 * The CAD viewer owns the drawing state; it passes a small `CadStyleApi` so this
 * file never reaches into its closure.
 */
import type { DxfDocument, DxfEntity, DxfTextStyle } from "../modules/drawings/dxf-types";
import { aciToRgb, rgbToCss } from "../modules/drawings/aci";
import {
  CAD_FONTS, LINETYPE_LIBRARY, LINEWEIGHTS_MM, TEXT_STYLE_PRESETS,
  applyTextStyle, cssFontFor, ensureLinetypes, findFont, formatLineweight, lineweightLabel,
  lineweightPxFor, nearestLineweight, previewDash, scaledPattern,
  type TextStyle,
} from "../modules/drawings/cad-styles";
import { openFormModal } from "./form-modal";
import * as FontCat from "../modules/cad-viewer/font-catalogue";

type TextEnt = Extract<DxfEntity, { type: "TEXT" }>;

export interface CadStyleApi {
  doc(): DxfDocument | null;
  entities(): DxfEntity[];
  /** Indices (into entities()) of the selected objects. */
  selection(): number[];
  commitModify(before: DxfEntity[], after: DxfEntity[]): void;
  addEntity(e: DxfEntity): void;
  redraw(): void;
  log(msg: string): void;
  /** Refresh layer list / layer manager after layer property edits. */
  refreshLayers(): void;
  currentLayer(): string;
  /** Lineweight display (AutoCAD's LWT): drawn at weight, or as hairlines. */
  lineweightDisplay(): boolean;
  setLineweightDisplay(on: boolean): void;
  /** The canvas view: world point at the centre, canvas size in px, px per drawing unit. */
  view?(): { cx: number; cy: number; w: number; h: number; scale: number } | null;
  /** Move the view centre and/or set the visible height, in drawing units. */
  setView?(v: { cx?: number; cy?: number; height?: number }): void;
  /** Drawing-wide display state for the Plot style and Misc groups. */
  drawingInfo?(): {
    plotStyleName: string | null;
    plotStyleType: "CTB" | "STB" | null;
    colorMode: "layer" | "bw" | "invert" | "style";
    annoScale: number;
    annoScaleLabel: string;
    ucsDisplay: boolean;
  } | null;
  /** Step the annotation scale to the next standard factor (the status-bar button). */
  nextAnnoScale?(): void;
  /** UCS display: ON applies the drawing's saved view rotation. */
  setUcsDisplay?(on: boolean): void;
}

/* ───────────────────── current properties for new objects ───────────────────── */

export interface CurrentProps { lineType?: string; lineweight?: number; color?: number; ltScale?: number; textStyle: TextStyle }

const STYLE_KEY = "obs.cad.textStyles";
const CUR_KEY = "obs.cad.currentTextStyle";
const current: CurrentProps = { textStyle: TEXT_STYLE_PRESETS[0] };

function readJson<T>(key: string): T | null {
  try { const s = localStorage.getItem(key); return s ? (JSON.parse(s) as T) : null; } catch { return null; }
}
function writeJson(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ }
}

export function customTextStyles(): TextStyle[] {
  const v = readJson<TextStyle[]>(STYLE_KEY);
  return Array.isArray(v) ? v.filter((s) => s && typeof s.name === "string" && typeof s.font === "string" && Number.isFinite(s.height)) : [];
}
export function allTextStyles(): TextStyle[] {
  const custom = customTextStyles();
  const names = new Set(custom.map((s) => s.name.toLowerCase()));
  return [...TEXT_STYLE_PRESETS.filter((s) => !names.has(s.name.toLowerCase())), ...custom];
}
export function getCurrent(): CurrentProps {
  const saved = readJson<string>(CUR_KEY);
  if (saved && saved !== current.textStyle.name) {
    const st = allTextStyles().find((s) => s.name === saved);
    if (st) current.textStyle = st;
  }
  return current;
}
function setCurrentTextStyle(st: TextStyle): void { current.textStyle = st; writeJson(CUR_KEY, st.name); }

/** Properties a newly drawn object should carry (only the non-default ones). */
export function setCurrentColor(aci: number | undefined): void { current.color = aci; }
export function setCurrentLineType(name: string | undefined): void { current.lineType = name || undefined; }
/** CELTSCALE: the linetype scale new objects are drawn with. */
export function setCurrentLtScale(v: number | undefined): void { current.ltScale = v && v > 0 ? v : undefined; }
export function setCurrentLineweight(mm: number | undefined): void { current.lineweight = mm; }
export function getCurrentDrawingProps(): CurrentProps { return { ...current }; }

export function newObjectProps(): { lineType?: string; lineweight?: number; color?: number; ltScale?: number } {
  const out: { lineType?: string; lineweight?: number; color?: number; ltScale?: number } = {};
  if (current.lineType) out.lineType = current.lineType;
  if (current.lineweight != null) out.lineweight = current.lineweight;
  if (current.color != null) out.color = current.color;
  if (current.ltScale != null) out.ltScale = current.ltScale;
  return out;
}

/** On-screen line width (px) for a lineweight in mm, at the current display scale. */
export const lineweightPx = (mm: number): number => lineweightPxFor(mm, getLineweightSettings().displayScale);

/* ───────────────────────────── small DOM helpers ───────────────────────────── */

const CARD = "background:#151a23;color:#e5e7eb;border:1px solid #334155;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.6);font:12px system-ui,sans-serif";
const INPUT = "background:#0e1017;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:3px 6px;font:12px system-ui,sans-serif";
const BTN = "background:#1b212c;color:#e5e7eb;border:1px solid #2f3846;border-radius:5px;padding:3px 9px;cursor:pointer;font:12px system-ui,sans-serif";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, css = "", text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (css) e.style.cssText = css;
  if (text != null) e.textContent = text;
  return e;
}

/**
 * One line for a style row: which shipped face will draw the name, or why none will.
 * The presets and the drawing's own STYLE table both read it, so a style the file
 * brought with it answers the same question a preset does.
 */
function styleNote(font: string | undefined): string | undefined {
  if (!font) return undefined;
  return FontCat.substitutionLabel(font)
    ?? (findFont(font)?.kind === "stroke" ? `${font} (stroke face - drawn as lines)` : `${font} (no shipped face - browser default)`);
}

function modal(title: string, width: number, build: (body: HTMLElement, close: () => void) => void): void {
  const ov = el("div", "position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center");
  const card = el("div", `${CARD};width:min(${width}px,94vw);max-height:86vh;display:flex;flex-direction:column;overflow:hidden`);
  const head = el("div", "display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid #2a2e3a;background:#10141b");
  head.append(el("b", "flex:1;font-size:14px;color:#38bdf8", title));
  const close = () => { ov.remove(); document.removeEventListener("keydown", onKey, true); };
  const x = el("button", BTN, "Close"); x.onclick = close; head.append(x);
  const body = el("div", "padding:12px 14px;overflow:auto");
  card.append(head, body); ov.append(card);
  ov.addEventListener("pointerdown", (e) => { if (e.target === ov) close(); });
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  document.body.append(ov);
  build(body, close);
}

function option(value: string, label: string, selected = false): HTMLOptionElement {
  const o = document.createElement("option"); o.value = value; o.textContent = label; o.selected = selected; return o;
}

function fontSelect(value: string | undefined, withKeep = false): HTMLSelectElement {
  const s = el("select", INPUT + ";max-width:170px");
  if (withKeep) s.append(option("", "(varies)", true));
  const groups: Record<string, string> = { sans: "Sans-serif", serif: "Serif", mono: "Monospace", script: "Handwriting", stroke: "CAD stroke fonts (SHX)" };
  for (const kind of Object.keys(groups)) {
    const g = document.createElement("optgroup"); g.label = groups[kind];
    for (const f of CAD_FONTS.filter((x) => x.kind === kind)) g.append(option(f.id, f.label, !withKeep && findFont(value)?.id === f.id));
    s.append(g);
  }
  if (!withKeep && value && !findFont(value)) s.prepend(option(value, value + " (custom)", true));
  return s;
}

function linetypeOptions(doc: DxfDocument | null, selected: string | undefined, extra: Array<[string, string]> = []): HTMLOptionElement[] | HTMLOptGroupElement[] {
  const out: Array<HTMLOptionElement | HTMLOptGroupElement> = [];
  for (const [v, l] of extra) out.push(option(v, l, (selected ?? "") === v));
  out.push(option("Continuous", "Continuous", selected?.toUpperCase() === "CONTINUOUS"));
  const known = new Set(LINETYPE_LIBRARY.map((l) => l.name));
  const own = Object.keys(doc?.linetypes ?? {}).filter((n) => !known.has(n) && n !== "CONTINUOUS");
  if (own.length) {
    const g = document.createElement("optgroup"); g.label = "In this drawing";
    for (const n of own) g.append(option(n, n, selected?.toUpperCase() === n));
    out.push(g);
  }
  for (const group of ["Basic", "Centre / Phantom", "Dash-dot", "Utility", "ISO"] as const) {
    const g = document.createElement("optgroup"); g.label = group;
    for (const l of LINETYPE_LIBRARY.filter((x) => x.group === group)) g.append(option(l.name, `${l.name} - ${l.description}`, selected?.toUpperCase() === l.name));
    out.push(g);
  }
  return out as HTMLOptionElement[];
}

function lineweightOptions(selected: number | undefined, byLayerLabel = "ByLayer"): HTMLOptionElement[] {
  return [option("", byLayerLabel, selected == null), ...LINEWEIGHTS_MM.map((w) => option(String(w), lineweightLabel(w), selected === w))];
}

function linePreview(pattern: number[], w = 150, h = 14, color = "#e5e7eb"): HTMLCanvasElement {
  const c = document.createElement("canvas");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = w * dpr; c.height = h * dpr; c.style.cssText = `width:${w}px;height:${h}px;background:#0c0e13;border-radius:3px`;
  const g = c.getContext("2d");
  if (g) {
    g.scale(dpr, dpr); g.strokeStyle = color; g.lineWidth = 1.5;
    g.setLineDash(previewDash(pattern)); g.beginPath(); g.moveTo(4, h / 2); g.lineTo(w - 4, h / 2); g.stroke();
  }
  return c;
}

/* ───────────────────────── apply changes to the selection ───────────────────────── */

function applyToSelection(api: CadStyleApi, label: string, patch: (e: DxfEntity) => DxfEntity | null): number {
  const ents = api.entities();
  const before: DxfEntity[] = [], after: DxfEntity[] = [];
  for (const i of api.selection()) {
    const e = ents[i]; if (!e) continue;
    const n = patch(e);
    if (n) { before.push(e); after.push(n); }
  }
  if (!before.length) return 0;
  const doc = api.doc();
  if (doc) ensureLinetypes(doc, after.map((e) => e.lineType));
  api.commitModify(before, after);
  api.log(`${label}: ${before.length} object(s)`);
  api.redraw();
  return before.length;
}

function withoutKeys<T extends object>(e: T, ...keys: string[]): T {
  const c: Record<string, unknown> = { ...(e as Record<string, unknown>) };
  for (const k of keys) delete c[k];
  return c as T;
}

/* ───────────────────────────── appearance editor ───────────────────────────── */

/**
 * Fills `host` with controls that edit the selected objects' layer, colour, linetype,
 * lineweight and (for TEXT) font, style and text options. Every change is one undo step.
 */
export function renderAppearanceEditor(host: HTMLElement, api: CadStyleApi): void {
  host.textContent = "";
  const doc = api.doc();
  const ents = api.entities();
  const sel = api.selection().map((i) => ents[i]).filter(Boolean);
  if (!doc || !sel.length) return;

  const wrap = el("div", "margin-top:8px;border-top:1px solid #2a3140;padding-top:6px;display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;font-size:11px");
  const lab = (t: string) => el("span", "color:#9aa4b2", t);
  const same = <T,>(f: (e: DxfEntity) => T): T | undefined => { const v = f(sel[0]); return sel.every((e) => f(e) === v) ? v : undefined; };
  const head = (t: string) => wrap.append(el("div", "grid-column:1/-1;color:#38bdf8;font-weight:600;margin-top:4px", t));

  head("General");

  // Layer
  const layerSel = el("select", INPUT);
  const curLayer = same((e) => e.layer);
  if (curLayer === undefined) layerSel.append(option("", "(varies)", true));
  for (const l of doc.layers) layerSel.append(option(l.name, l.name, l.name === curLayer));
  layerSel.onchange = () => { if (layerSel.value) applyToSelection(api, "Layer", (e) => (e.layer === layerSel.value ? null : { ...e, layer: layerSel.value })); };
  wrap.append(lab("Layer"), layerSel);

  // Colour
  const colorRow = el("div", "display:flex;gap:4px;align-items:center");
  const colorIn = el("input", "width:34px;height:22px;padding:0;background:none;border:1px solid #2a2e3a;border-radius:3px") as HTMLInputElement;
  colorIn.type = "color";
  const e0 = sel[0];
  const layerColor = doc.layers.find((l) => l.name === e0.layer)?.color ?? 7;
  colorIn.value = rgbToCss(e0.rgb ?? aciToRgb(e0.color ?? layerColor, 0xffffff)).slice(0, 7);
  colorIn.onchange = () => {
    const v = parseInt(colorIn.value.slice(1), 16);
    applyToSelection(api, "Colour", (e) => ({ ...e, rgb: v }));
  };
  const byLayerBtn = el("button", BTN, "ByLayer");
  byLayerBtn.onclick = () => applyToSelection(api, "Colour ByLayer", (e) => (e.rgb == null && e.color == null ? null : withoutKeys(e, "rgb", "color")));
  colorRow.append(colorIn, byLayerBtn);
  wrap.append(lab("Colour"), colorRow);

  // Linetype
  const ltSel = el("select", INPUT + ";max-width:200px");
  const ltVal = same((e) => e.lineType ?? "");
  if (ltVal === undefined) ltSel.append(option("__varies", "(varies)", true));
  for (const o of linetypeOptions(doc, ltVal || undefined, [["", "ByLayer"]])) ltSel.append(o);
  ltSel.onchange = () => {
    const v = ltSel.value; if (v === "__varies") return;
    applyToSelection(api, "Linetype", (e) => ((e.lineType ?? "") === v ? null : v ? { ...e, lineType: v } : withoutKeys(e, "lineType")));
  };
  wrap.append(lab("Linetype"), ltSel);

  // Lineweight
  const lwSel = el("select", INPUT);
  const lwVal = same((e) => e.lineweight);
  if (lwVal === undefined && sel.some((e) => e.lineweight != null)) lwSel.append(option("__varies", "(varies)", true));
  for (const o of lineweightOptions(lwVal)) lwSel.append(o);
  lwSel.onchange = () => {
    const v = lwSel.value; if (v === "__varies") return;
    applyToSelection(api, "Lineweight", (e) => (v === "" ? (e.lineweight == null ? null : withoutKeys(e, "lineweight")) : e.lineweight === Number(v) ? null : { ...e, lineweight: Number(v) }));
  };
  wrap.append(lab("Lineweight"), lwSel);

  // Linetype scale (DXF group 48): the object's own multiplier over LTSCALE.
  // 1 is the default and is stored as absent, so a blank field means "1".
  const ltsVal = same((e) => e.ltScale ?? 1);
  const ltsIn = el("input", INPUT + ";width:100px") as HTMLInputElement;
  ltsIn.type = "number"; ltsIn.step = "any"; ltsIn.min = "0"; ltsIn.placeholder = "1"; ltsIn.dataset.prop = "ltScale";
  ltsIn.value = ltsVal === undefined ? "" : String(+ltsVal.toFixed(6));
  if (ltsVal === undefined) { ltsIn.title = "Varies across the selection"; ltsIn.placeholder = "(varies)"; }
  ltsIn.onchange = () => {
    const raw = ltsIn.value.trim();
    const v = raw === "" ? 1 : Number(raw);
    if (!Number.isFinite(v) || v < 0) { ltsIn.value = ltsVal === undefined ? "" : String(ltsVal); return; }
    applyToSelection(api, "Linetype scale", (e) =>
      (e.ltScale ?? 1) === v ? null : v === 1 ? withoutKeys(e, "ltScale") : { ...e, ltScale: v },
    );
    renderAppearanceEditor(host, api);
  };
  wrap.append(lab("Linetype scale"), ltsIn);

  // Transparency (DXF group 440), percent 0-90. Blank = ByLayer/opaque.
  const trVal = same((e) => e.transparency ?? 0);
  const trIn = el("input", INPUT + ";width:100px") as HTMLInputElement;
  trIn.type = "number"; trIn.step = "1"; trIn.min = "0"; trIn.max = "90"; trIn.placeholder = "ByLayer"; trIn.dataset.prop = "transparency";
  trIn.value = trVal === undefined ? "" : String(trVal);
  if (trVal === undefined) { trIn.title = "Varies across the selection"; trIn.placeholder = "(varies)"; }
  trIn.onchange = () => {
    const raw = trIn.value.trim();
    const v = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > 90) { trIn.value = trVal === undefined ? "" : String(trVal); return; }
    applyToSelection(api, "Transparency", (e) =>
      (e.transparency ?? 0) === v ? null : v === 0 ? withoutKeys(e, "transparency") : { ...e, transparency: v },
    );
    renderAppearanceEditor(host, api);
  };
  wrap.append(lab("Transparency"), trIn);

  // Thickness (DXF group 39): extrusion depth. 0 = flat, stored as absent.
  const thVal = same((e) => e.thickness ?? 0);
  const thIn = el("input", INPUT + ";width:100px") as HTMLInputElement;
  thIn.type = "number"; thIn.step = "any"; thIn.placeholder = "0"; thIn.dataset.prop = "thickness";
  thIn.value = thVal === undefined ? "" : String(+thVal.toFixed(6));
  if (thVal === undefined) { thIn.title = "Varies across the selection"; thIn.placeholder = "(varies)"; }
  thIn.onchange = () => {
    const raw = thIn.value.trim();
    const v = raw === "" ? 0 : Number(raw);
    if (!Number.isFinite(v)) { thIn.value = thVal === undefined ? "" : String(thVal); return; }
    applyToSelection(api, "Thickness", (e) =>
      (e.thickness ?? 0) === v ? null : v === 0 ? withoutKeys(e, "thickness") : { ...e, thickness: v },
    );
    renderAppearanceEditor(host, api);
  };
  wrap.append(lab("Thickness"), thIn);

  // Text options
  const texts = sel.filter((e): e is TextEnt => e.type === "TEXT");
  if (texts.length) {
    const tt = (f: (e: TextEnt) => unknown) => { const v = f(texts[0]); return texts.every((e) => f(e) === v) ? v : undefined; };
    const patchText = (label: string, p: (e: TextEnt) => TextEnt | null) =>
      applyToSelection(api, label, (e) => (e.type === "TEXT" ? p(e) : null));

    wrap.append(el("div", "grid-column:1/-1;color:#38bdf8;font-weight:600;margin-top:4px", "Text"));

    if (texts.length === 1) {
      const val = el("textarea", INPUT + ";width:100%;min-height:42px;resize:vertical") as HTMLTextAreaElement;
      val.value = texts[0].value;
      val.onchange = () => patchText("Edit text", (e) => (e.value === val.value ? null : { ...e, value: val.value }));
      wrap.append(lab("Contents"), val);
    }

    const stSel = el("select", INPUT + ";max-width:170px");
    stSel.append(option("", "Apply style...", true));
    for (const s of allTextStyles()) stSel.append(option(s.name, `${s.name} - ${s.font}, ${s.height}`));
    stSel.onchange = () => {
      const st = allTextStyles().find((s) => s.name === stSel.value);
      if (st) patchText("Text style", (e) => applyTextStyle(e, st));
    };
    wrap.append(lab("Style"), stSel);

    const fSel = fontSelect(tt((e) => e.font) as string | undefined, tt((e) => e.font) === undefined);
    fSel.onchange = () => { if (fSel.value) patchText("Font", (e) => (e.font === fSel.value ? null : { ...e, font: fSel.value })); };
    wrap.append(lab("Font"), fSel);

    const num = (label: string, get: (e: TextEnt) => number, set: (e: TextEnt, v: number) => TextEnt, step: string, min?: number) => {
      const i = el("input", INPUT + ";width:80px") as HTMLInputElement;
      i.type = "number"; i.step = step; if (min != null) i.min = String(min);
      const v = tt(get) as number | undefined; i.value = v === undefined ? "" : String(+v.toFixed(4)); i.placeholder = v === undefined ? "varies" : "";
      i.onchange = () => { const n = Number(i.value); if (Number.isFinite(n) && (min == null || n >= min)) patchText(label, (e) => (get(e) === n ? null : set(e, n))); };
      wrap.append(lab(label), i);
    };
    num("Height", (e) => e.height, (e, v) => ({ ...e, height: v }), "0.1", 0.0001);
    num("Rotation", (e) => e.rotation ?? 0, (e, v) => ({ ...e, rotation: v }), "1");
    num("Width factor", (e) => e.widthFactor ?? 1, (e, v) => (Math.abs(v - 1) < 1e-9 ? withoutKeys(e, "widthFactor") : { ...e, widthFactor: v }), "0.1", 0.01);
    num("Oblique", (e) => e.oblique ?? 0, (e, v) => (Math.abs(v) < 1e-9 ? withoutKeys(e, "oblique") : { ...e, oblique: v }), "1");

    const flags = el("div", "display:flex;gap:10px");
    const flag = (label: string, key: "bold" | "italic") => {
      const l = el("label", "display:flex;gap:4px;align-items:center;cursor:pointer");
      const c = el("input", "") as HTMLInputElement; c.type = "checkbox"; c.checked = !!tt((e) => !!e[key]);
      c.onchange = () => patchText(label, (e) => (!!e[key] === c.checked ? null : c.checked ? { ...e, [key]: true } : withoutKeys(e, key)));
      l.append(c, document.createTextNode(label)); flags.append(l);
    };
    flag("Bold", "bold"); flag("Italic", "italic");
    wrap.append(lab("Format"), flags);

    const aSel = el("select", INPUT);
    const aVal = tt((e) => e.align ?? "left") as string | undefined;
    for (const a of ["left", "center", "right"]) aSel.append(option(a, a[0].toUpperCase() + a.slice(1), a === aVal));
    aSel.onchange = () => patchText("Justify", (e) => ((e.align ?? "left") === aSel.value ? null : { ...e, align: aSel.value as TextEnt["align"] }));
    wrap.append(lab("Justify"), aSel);
  }
  host.append(wrap);
}

/* ───────────────────────────── Linetype Manager ───────────────────────────── */

export function openLinetypeManager(api: CadStyleApi): void {
  const doc = api.doc();
  if (!doc) { api.log("Open a drawing first"); return; }
  modal("Linetype Manager", 780, (body) => {
    const top = el("div", "display:flex;gap:16px;flex-wrap:wrap;align-items:center;margin-bottom:10px");
    const ltsLabel = el("label", "display:flex;gap:6px;align-items:center", "Global scale (LTSCALE)");
    const lts = el("input", INPUT + ";width:80px") as HTMLInputElement; lts.type = "number"; lts.step = "0.1"; lts.min = "0.0001"; lts.value = String(doc.ltscale ?? 1);
    lts.onchange = () => { const v = Number(lts.value); if (v > 0) { doc.ltscale = v; api.redraw(); api.log(`LTSCALE set to ${v}`); } };
    ltsLabel.append(lts);
    const curLabel = el("label", "display:flex;gap:6px;align-items:center", "Current linetype for new objects");
    const curSel = el("select", INPUT + ";max-width:230px");
    const fillCur = () => { curSel.textContent = ""; for (const o of linetypeOptions(doc, current.lineType, [["", "ByLayer"]])) curSel.append(o); };
    fillCur();
    curSel.onchange = () => { current.lineType = curSel.value || undefined; if (curSel.value) ensureLinetypes(doc, [curSel.value]); api.log(`Current linetype: ${curSel.value || "ByLayer"}`); };
    curLabel.append(curSel);
    const curW = el("label", "display:flex;gap:6px;align-items:center", "Lineweight");
    const wSel = el("select", INPUT); for (const o of lineweightOptions(current.lineweight)) wSel.append(o);
    wSel.onchange = () => { current.lineweight = wSel.value === "" ? undefined : Number(wSel.value); };
    curW.append(wSel);
    top.append(ltsLabel, curLabel, curW);

    const list = el("div", "display:flex;flex-direction:column;gap:2px");
    const render = () => {
      list.textContent = "";
      const row = (name: string, desc: string, pattern: number[], inDoc: boolean, lib: boolean) => {
        const r = el("div", "display:grid;grid-template-columns:160px 220px 1fr auto;gap:8px;align-items:center;padding:3px 4px;border-bottom:1px solid #1f2633");
        r.append(linePreview(inDoc ? pattern : scaledPattern({ name, description: desc, pattern, group: "Basic" }, doc.units)), el("b", "", name), el("span", "color:#9aa4b2", desc));
        const acts = el("div", "display:flex;gap:4px");
        if (lib && !inDoc) {
          const load = el("button", BTN, "Load"); load.onclick = () => { ensureLinetypes(doc, [name]); api.log(`Linetype loaded: ${name}`); render(); fillCur(); }; acts.append(load);
        }
        const use = el("button", BTN, "Apply to selection");
        use.onclick = () => { const n = applyToSelection(api, "Linetype", (e) => (e.lineType === name ? null : { ...e, lineType: name })); if (!n) api.log("Select objects first"); render(); };
        const setCur = el("button", BTN, "Set current");
        setCur.onclick = () => { ensureLinetypes(doc, [name]); current.lineType = name; fillCur(); api.log(`Current linetype: ${name}`); };
        acts.append(use, setCur);
        r.append(acts); list.append(r);
      };
      const own = Object.keys(doc.linetypes ?? {}).filter((n) => !LINETYPE_LIBRARY.some((l) => l.name === n) && n !== "CONTINUOUS");
      if (own.length) { list.append(el("div", "margin:8px 0 2px;color:#38bdf8;font-weight:600", "In this drawing")); for (const n of own) row(n, "Defined by the file", doc.linetypes![n], true, false); }
      for (const group of ["Basic", "Centre / Phantom", "Dash-dot", "Utility", "ISO"] as const) {
        list.append(el("div", "margin:8px 0 2px;color:#38bdf8;font-weight:600", group));
        for (const l of LINETYPE_LIBRARY.filter((x) => x.group === group)) {
          const inDoc = !!doc.linetypes?.[l.name]?.length;
          row(l.name, l.description + (inDoc ? " (loaded)" : ""), inDoc ? doc.linetypes![l.name] : l.pattern, inDoc, true);
        }
      }
    };
    render();
    body.append(top, list);
  });
}

/* ───────────────────────────── Text Style Manager ───────────────────────────── */

/**
 * Fonts offered by the style editor: the built-in CAD font list plus every font
 * the open drawing references (STYLE table + text entities), so fonts read from
 * the file are selectable, with SHX and TTF font faces supplied by the drawing.
 */
export function fontOptionsFor(api: CadStyleApi | null): Array<[string, string]> {
  const fileFonts = new Set<string>();
  for (const st of Object.values(api?.doc()?.textStyles ?? {})) if (st.font) fileFonts.add(st.font);
  for (const e of api?.entities() ?? []) if (e.type === "TEXT" && e.font) fileFonts.add(e.font);
  const known = (f: string) => CAD_FONTS.some((x) => x.id.toLowerCase() === f.toLowerCase() || x.file.toLowerCase() === f.toLowerCase());
  const extra = [...fileFonts].filter((f) => !known(f)).sort((a, b) => a.localeCompare(b)).map((f) => [f, `${f} (from file)`] as [string, string]);
  // The label says which shipped face will draw the name, so the list answers the
  // question the user is actually asking: what will this look like?
  const cad = CAD_FONTS.map((f) => {
    const sub = FontCat.substitutionFor(f.id);
    return [f.id, sub && !sub.exact ? `${f.label} -> ${sub.family.family}` : f.label] as [string, string];
  });
  const shipped = FontCat.fontFamilies().map((f) => [f.family, f.metricCompatible ? `${f.family} (same metrics as ${f.metricCompatible})` : `${f.family} (shipped)`] as [string, string]);
  return [...shipped, ...cad, ...extra];
}

/** Convert a STYLE-table record read from the drawing into an editable TextStyle. */
export function fileStyleToTextStyle(name: string, s: DxfTextStyle): TextStyle {
  const st: TextStyle = {
    name,
    font: s.font ?? "txt.shx",
    height: s.height && s.height > 0 ? s.height : 2.5,
    note: "Read from the drawing's STYLE table",
  };
  if (s.width && Math.abs(s.width - 1) > 1e-9) st.widthFactor = s.width;
  if (s.oblique && Math.abs(s.oblique) > 1e-9) st.oblique = s.oblique;
  if (s.bold) st.bold = true;
  if (s.italic) st.italic = true;
  return st;
}

async function editTextStyle(api: CadStyleApi | null, initial?: TextStyle): Promise<TextStyle | null> {
  const fontOptions: Array<[string, string]> = fontOptionsFor(api);
  const v = await openFormModal({
    title: initial ? `Edit text style "${initial.name}"` : "New text style",
    fields: [
      { kind: "text", key: "name", label: "Style name", default: initial?.name ?? "", validate: (x) => (String(x).trim() ? null : "Name is required") },
      { kind: "select", key: "font", label: "Font", default: initial?.font ?? "Arial", options: fontOptions },
      { kind: "number", key: "height", label: "Text height", default: initial?.height ?? 2.5, min: 0.0001, step: 0.1, validate: (x) => (Number(x) > 0 ? null : "Height must be positive") },
      { kind: "number", key: "widthFactor", label: "Width factor", default: initial?.widthFactor ?? 1, min: 0.01, step: 0.1 },
      { kind: "number", key: "oblique", label: "Oblique angle", default: initial?.oblique ?? 0, step: 1, unit: "deg" },
      { kind: "checkbox", key: "bold", label: "Bold", default: !!initial?.bold },
      { kind: "checkbox", key: "italic", label: "Italic", default: !!initial?.italic },
    ],
    submitLabel: initial ? "Save style" : "Create style",
  });
  if (!v) return null;
  const st: TextStyle = { name: String(v.name).trim(), font: String(v.font), height: Number(v.height) };
  if (Math.abs(Number(v.widthFactor) - 1) > 1e-9) st.widthFactor = Number(v.widthFactor);
  if (Math.abs(Number(v.oblique)) > 1e-9) st.oblique = Number(v.oblique);
  if (v.bold) st.bold = true;
  if (v.italic) st.italic = true;
  return st;
}


/**
 * Searchable face list with a live preview per row.
 *
 * Every shipped family is metrically compatible with the face it stands in for,
 * so the list shows what a name will actually draw as, and picking one loads the
 * face on demand instead of leaving the drawing on a browser default.
 */
export function openFontPicker(current: string | undefined, onPick: (font: string) => void): void {
  modal("Fonts", 640, (body) => {
    const search = el("input", "width:100%;box-sizing:border-box;margin-bottom:8px;padding:6px 8px;background:#0f131a;color:#e5e7eb;border:1px solid #2f3846;border-radius:5px;font:12px system-ui,sans-serif");
    search.placeholder = "Search faces - Arial, Calibri, simplex, Arimo...";
    const list = el("div", "max-height:430px;overflow:auto;display:flex;flex-direction:column;gap:2px");
    const note = el("div", "color:#7c8696;font-size:10.5px;margin-top:6px", FontCat.fontFamilies().length + " shipped families; the rest are the CAD names that map onto them. Stroke (SHX) faces keep their own line-drawing.");
    type Row = { font: string; label: string; sub: string };
    const rows: Row[] = [];
    for (const fam of FontCat.fontFamilies()) {
      rows.push({
        font: fam.family,
        label: fam.family,
        sub: fam.metricCompatible
          ? "shipped - same metrics as " + fam.metricCompatible
          : fam.closestTo?.length
            ? "shipped - closest face for " + fam.closestTo.join(", ") + " (metrics differ)"
            : "shipped",
      });
    }
    for (const f of CAD_FONTS) {
      if (FontCat.substitutionFor(f.id)) continue;
      rows.push({ font: f.id, label: f.label, sub: f.kind === "stroke" ? "stroke face (drawn as lines)" : "system name" });
    }
    const render = () => {
      list.textContent = "";
      const q = search.value.trim().toLowerCase();
      for (const r of rows) {
        if (q && !r.label.toLowerCase().includes(q) && !r.font.toLowerCase().includes(q) && !r.sub.toLowerCase().includes(q)) continue;
        const row = el("button", "display:grid;grid-template-columns:180px 1fr;gap:10px;align-items:center;text-align:start;padding:5px 6px;border:1px solid transparent;border-bottom:1px solid #1f2633;background:transparent;color:#e5e7eb;cursor:pointer");
        const meta = el("div", "");
        meta.append(el("b", "", r.label), el("div", "color:#9aa4b2;font-size:10px", r.sub + (current && r.font.toLowerCase() === String(current).toLowerCase() ? " - current" : "")));
        const sample = el("div", "font:" + FontCat.previewFontCss(r.font, 16) + ";color:#e8eaf0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis", "AaBbCc 0123456789  L@50 cm from G.L");
        row.append(meta, sample);
        row.onclick = () => { void FontCat.ensureFontFor(r.font); onPick(r.font); };
        list.append(row);
      }
      if (!list.childElementCount) list.append(el("div", "color:#7c8696;font-size:11px;padding:6px", "No face matches that search."));
    };
    search.oninput = render;
    body.append(search, list, note);
    render();
    search.focus();
  });
}

export function openTextStyleManager(api: CadStyleApi): void {
  modal("Text Style Manager", 760, (body) => {
    const list = el("div", "display:flex;flex-direction:column;gap:2px");
    const saveCustom = (next: TextStyle[]) => writeJson(STYLE_KEY, next);
    const render = () => {
      list.textContent = "";
      const custom = customTextStyles();
      for (const st of allTextStyles()) {
        const isCustom = custom.some((c) => c.name.toLowerCase() === st.name.toLowerCase());
        const r = el("div", "display:grid;grid-template-columns:150px 1fr auto;gap:10px;align-items:center;padding:5px 4px;border-bottom:1px solid #1f2633");
        const nm = el("div", "");
        nm.append(el("b", "", st.name + (getCurrent().textStyle.name === st.name ? "  (current)" : "")), el("div", "color:#9aa4b2;font-size:10px", `${findFont(st.font)?.label ?? st.font}, h=${st.height}${st.widthFactor ? `, w=${st.widthFactor}` : ""}${st.oblique ? `, ${st.oblique}°` : ""}`), el("div", "color:#6f7a8a;font-size:10px", styleNote(st.font) ?? ""));
        const sample = el("div", `font:${FontCat.previewFontCss(st.font, 18, st.bold, st.italic)};color:#e8eaf0;white-space:nowrap;overflow:hidden;transform:${st.widthFactor ? `scaleX(${st.widthFactor})` : "none"};transform-origin:left;${st.oblique ? `font-style:italic;` : ""}`, "AaBbCc 0123456789  Plan 1:50");
        const acts = el("div", "display:flex;gap:4px");
        const cur = el("button", BTN, "Set current"); cur.onclick = () => { setCurrentTextStyle(st); api.log(`Current text style: ${st.name}`); render(); };
        const app = el("button", BTN, "Apply to selected text");
        app.onclick = () => {
          const n = applyToSelection(api, "Text style", (e) => (e.type === "TEXT" ? applyTextStyle(e, st) : null));
          if (!n) api.log("Select text objects first");
        };
        const pick = el("button", BTN, "Font...");
        pick.onclick = () => openFontPicker(st.font, (font) => {
          const next = { ...st, font };
          const rest = customTextStyles().filter((c) => c.name.toLowerCase() !== st.name.toLowerCase());
          saveCustom([...rest, next]);
          if (getCurrent().textStyle.name === st.name) setCurrentTextStyle(next);
          api.log(`Text style ${st.name}: font ${font}`);
          render();
        });
        acts.append(cur, app, pick);
        if (isCustom) {
          const ed = el("button", BTN, "Edit"); ed.onclick = () => void editTextStyle(api, st).then((n) => { if (n) { saveCustom(customTextStyles().map((c) => (c.name === st.name ? n : c))); if (getCurrent().textStyle.name === st.name) setCurrentTextStyle(n); render(); } });
          const del = el("button", BTN, "Delete"); del.onclick = () => { saveCustom(customTextStyles().filter((c) => c.name !== st.name)); render(); };
          acts.append(ed, del);
        }
        r.append(nm, sample, acts); list.append(r);
      }
    };
    const add = el("button", BTN + ";margin-bottom:8px", "+ New style");
    add.onclick = () => void editTextStyle(api).then((n) => {
      if (!n) return;
      const rest = customTextStyles().filter((c) => c.name.toLowerCase() !== n.name.toLowerCase());
      writeJson(STYLE_KEY, [...rest, n]); render();
    });
    const note = el("div", "color:#7c8696;font-size:11px;margin-bottom:8px", "Faces ship with the viewer and are picked by metric compatibility, so a drawing keeps its line lengths and spacing. Stroke (SHX) faces are drawn as lines and keep their names in saved DXF files.");

    // ── "From this file" — the STYLE and DIMSTYLE tables exactly as read from the drawing ──
    const fileStyles = Object.entries(api.doc()?.textStyles ?? {});
    const fileDims = api.doc()?.dimStyles ?? [];
    if (fileStyles.length || fileDims.length) {
      const fileBox = el("div", "border:1px solid #1f2633;border-radius:6px;padding:8px 10px;margin-bottom:8px;background:#12141c");
      fileBox.append(el("div", "color:#38bdf8;font-size:11px;font-weight:600;margin-bottom:6px", "From this file (STYLE / DIMSTYLE tables)"));
      if (fileStyles.length) {
        const grid = el("div", "display:grid;grid-template-columns:1fr 1fr;gap:2px 14px;font-size:10.5px;color:#c3cad6");
        const adopt = (name: string, st: DxfTextStyle) => {
          const ts = fileStyleToTextStyle(name, st);
          const rest = customTextStyles().filter((c) => c.name.toLowerCase() !== ts.name.toLowerCase());
          writeJson(STYLE_KEY, [...rest, ts]);
          setCurrentTextStyle(ts);
          api.log(`Current text style: ${ts.name} (from file)`);
          render();
        };
        for (const [name, st] of fileStyles) {
          const bits = [
            st.font ? (findFont(st.font)?.label ?? st.font) : undefined,
            st.height ? `fixed h=${st.height}` : undefined,
            st.width ? `w=${st.width}` : undefined,
            st.oblique ? `${st.oblique}°` : undefined,
            st.bold ? "bold" : undefined,
            st.italic ? "italic" : undefined,
            st.backwards ? "backwards" : undefined,
            st.upsideDown ? "upside-down" : undefined,
            st.bigFont ? `big: ${st.bigFont}` : undefined,
          ].filter(Boolean).join(", ");
          const note = styleNote(st.font);
          const row = el("div", "display:flex;align-items:center;gap:6px;min-width:0");
          const label = el("div", "min-width:0;flex:1");
          const head = el("div", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap");
          head.title = `${name}: ${bits}${note ? ` — ${note}` : ""}`;
          head.append(el("b", "", name), document.createTextNode(` — ${bits || "default"}`));
          label.append(head);
          if (note) label.append(el("div", "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#6f7a8a;font-size:9.5px", note));
          const use = el("button", BTN + ";font-size:10px;padding:1px 7px;flex:none", "Set current");
          use.title = "Make this STYLE from the drawing the current style for new text";
          use.onclick = () => adopt(name, st);
          row.append(label, use);
          grid.append(row);
        }
        fileBox.append(grid);
      }
      if (fileDims.length) {
        fileBox.append(el("div", "color:#9aa4b2;font-size:10.5px;margin-top:6px", `Dimension styles (${fileDims.length}): ${fileDims.slice(0, 12).join(", ")}${fileDims.length > 12 ? ", …" : ""}`));
      }
      body.append(fileBox);
    }

    body.append(add, note, list);
    render();
  });
}

/* ───────────────────────────── Text tool ───────────────────────────── */

/** Ask for text and place a TEXT entity at `p` using the current text style. */
export async function placeText(api: CadStyleApi, p: { x: number; y: number }): Promise<void> {
  const st = getCurrent().textStyle;
  const v = await openFormModal({
    title: "Text",
    subtitle: `Style: ${st.name}`,
    fields: [
      { kind: "textarea", key: "text", label: "Text", default: "", validate: (x) => (String(x).trim() ? null : "Enter some text") },
      { kind: "select", key: "style", label: "Style", default: st.name, options: allTextStyles().map((s) => [s.name, s.name] as [string, string]) },
      { kind: "select", key: "font", label: "Font", default: st.font ?? "Arial", options: fontOptionsFor(api) },
      { kind: "number", key: "height", label: "Height", default: st.height, min: 0.0001, step: 0.1 },
      { kind: "number", key: "rotation", label: "Rotation", default: 0, step: 1, unit: "deg" },
      { kind: "select", key: "align", label: "Justify", default: "left", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] },
    ],
    submitLabel: "Place text",
  });
  if (!v) return;
  const picked = allTextStyles().find((s) => s.name === v.style) ?? st;
  // A face picked here belongs to this text, so it is carried on the style it
  // draws with rather than quietly changing the style for everything else.
  const chosen = v.font && v.font !== picked.font ? { ...picked, font: String(v.font) } : picked;
  if (chosen.font) void FontCat.ensureFontFor(chosen.font);
  setCurrentTextStyle(picked);
  const base: TextEnt = { type: "TEXT", layer: api.currentLayer(), position: { x: p.x, y: p.y }, height: Number(v.height) || chosen.height, value: String(v.text), ...newObjectProps() };
  let e = applyTextStyle(base, chosen, { keepHeight: true });
  if (Number(v.rotation)) e = { ...e, rotation: Number(v.rotation) };
  if (v.align !== "left") e = { ...e, align: v.align as TextEnt["align"] };
  api.addEntity(e);
  api.log(`TEXT placed (${chosen.name})`);
}

/**
 * Ask for text and place a wrapped MTEXT entity: a TEXT entity carrying a
 * column `width`, so the viewer wraps it at render and the DXF writer
 * emits a real MTEXT record (group 41) that round-trips as wrapping.
 * The first corner is the anchor (AutoCAD's top-left attachment default);
 * the column grows downward from it, so the entity is anchored top.
 */
export async function placeMText(api: CadStyleApi, p: { x: number; y: number }, width: number): Promise<void> {
  const st = getCurrent().textStyle;
  const v = await openFormModal({
    title: "Multiline Text",
    subtitle: `Style: ${st.name}`,
    fields: [
      { kind: "textarea", key: "text", label: "Text", default: "", validate: (x) => (String(x).trim() ? null : "Enter some text") },
      { kind: "select", key: "style", label: "Style", default: st.name, options: allTextStyles().map((s) => [s.name, s.name] as [string, string]) },
      { kind: "number", key: "height", label: "Height", default: st.height, min: 0.0001, step: 0.1 },
      { kind: "number", key: "width", label: "Width", default: Math.max(1e-4, width), min: 0.0001, step: 1, hint: "Column width — text wraps at this width" },
      { kind: "number", key: "rotation", label: "Rotation", default: 0, step: 1, unit: "deg" },
      { kind: "select", key: "align", label: "Justify", default: "left", options: [["left", "Left"], ["center", "Center"], ["right", "Right"]] },
    ],
    submitLabel: "Place multiline text",
  });
  if (!v) return;
  const chosen = allTextStyles().find((s) => s.name === v.style) ?? st;
  setCurrentTextStyle(chosen);
  const w = Math.max(1e-4, Number(v.width) || width);
  const base: TextEnt = {
    type: "TEXT", layer: api.currentLayer(), position: { x: p.x, y: p.y },
    height: Number(v.height) || chosen.height, value: String(v.text),
    wrapWidth: w, valign: "top", ...newObjectProps(),
  };
  let e = applyTextStyle(base, chosen, { keepHeight: true });
  // applyTextStyle does not touch the anchor — keep the MTEXT top-anchored.
  e = { ...e, wrapWidth: w, valign: "top" };
  if (Number(v.rotation)) e = { ...e, rotation: Number(v.rotation) };
  if (v.align !== "left") e = { ...e, align: v.align as TextEnt["align"] };
  api.addEntity(e);
  api.log(`MTEXT placed (${chosen.name}, width ${w})`);
}

/* ───────────────────────────── layer property editing ───────────────────────────── */

export type LayerField = "color" | "lineType" | "lineweight" | "transparency";

/** Edit one property of a layer through a small dialog. Returns true if it changed. */
export async function editLayerProperty(api: CadStyleApi, layerName: string, field: LayerField): Promise<boolean> {
  const doc = api.doc(); const lyr = doc?.layers.find((l) => l.name === layerName);
  if (!doc || !lyr) return false;
  if (field === "transparency") {
    const v = await openFormModal({
      title: `Layer "${layerName}" transparency`,
      fields: [{ kind: "number", key: "pct", label: "Transparency (0-90%)", default: lyr.transparency ?? 0, min: 0, max: 90, step: 1, hint: "0 = opaque, 90 = most transparent (DXF group 440)" }],
      submitLabel: "Set transparency",
    });
    if (!v) return false;
    const pct = Math.round(Number(v.pct));
    if (!Number.isInteger(pct) || pct < 0 || pct > 90) return false;
    if (pct === 0) delete lyr.transparency;
    else lyr.transparency = pct;
    return true;
  }
  if (field === "color") {
    const v = await openFormModal({
      title: `Layer "${layerName}" colour`,
      fields: [{ kind: "number", key: "aci", label: "ACI colour index (1-255)", default: lyr.color || 7, min: 1, max: 255, step: 1, hint: "1 red, 2 yellow, 3 green, 4 cyan, 5 blue, 6 magenta, 7 white/black" }],
      submitLabel: "Set colour",
    });
    if (!v) return false;
    lyr.color = Math.min(255, Math.max(1, Math.round(Number(v.aci))));
    return true;
  }
  if (field === "lineType") {
    const names: Array<[string, string]> = [["Continuous", "Continuous"], ...Object.keys(doc.linetypes ?? {}).filter((n) => n !== "CONTINUOUS").map((n) => [n, n] as [string, string]), ...LINETYPE_LIBRARY.filter((l) => !doc.linetypes?.[l.name]).map((l) => [l.name, `${l.name} - ${l.description}`] as [string, string])];
    const v = await openFormModal({ title: `Layer "${layerName}" linetype`, fields: [{ kind: "select", key: "lt", label: "Linetype", default: lyr.lineType || "Continuous", options: names }], submitLabel: "Set linetype" });
    if (!v) return false;
    lyr.lineType = String(v.lt);
    ensureLinetypes(doc, [lyr.lineType]);
    return true;
  }
  const v = await openFormModal({
    title: `Layer "${layerName}" lineweight`,
    fields: [{ kind: "select", key: "lw", label: "Lineweight", default: lyr.lineweight == null ? "" : String(lyr.lineweight), options: [["", "Default"], ...LINEWEIGHTS_MM.map((w) => [String(w), lineweightLabel(w)] as [string, string])] }],
    submitLabel: "Set lineweight",
  });
  if (!v) return false;
  if (v.lw === "") delete lyr.lineweight; else lyr.lineweight = Number(v.lw);
  return true;
}

/* ───────────────────────────── Match Properties ───────────────────────────── */

/** Copy layer, colour, linetype and lineweight (and text style fields for text->text) from `source` onto `targets`. */
export function matchProperties(api: CadStyleApi, source: DxfEntity, targetIdx: number[]): number {
  const ents = api.entities();
  const before: DxfEntity[] = [], after: DxfEntity[] = [];
  for (const i of targetIdx) {
    const t = ents[i]; if (!t || t === source) continue;
    let n: DxfEntity = { ...t, layer: source.layer };
    for (const k of ["color", "rgb", "lineType", "lineweight"] as const) {
      if (source[k] == null) n = withoutKeys(n, k); else n = { ...n, [k]: source[k] } as DxfEntity;
    }
    if (n.type === "TEXT" && source.type === "TEXT") {
      for (const k of ["font", "style", "bold", "italic", "widthFactor", "oblique"] as const) {
        const sv = source[k]; n = (sv == null ? withoutKeys(n, k) : { ...n, [k]: sv }) as DxfEntity;
      }
    }
    before.push(t); after.push(n);
  }
  if (!before.length) return 0;
  const doc = api.doc(); if (doc) ensureLinetypes(doc, after.map((e) => e.lineType));
  api.commitModify(before, after);
  api.log(`MATCHPROP: properties copied to ${before.length} object(s)`);
  api.redraw();
  return before.length;
}

/* ───────────────────────────── LWEIGHT settings ───────────────────────────── */

/**
 * The settings behind AutoCAD's LWEIGHT dialog that are not part of the drawing:
 * how thick a weight looks on screen, the default weight, and the units the list
 * is written in. Kept per user, not per drawing, like AutoCAD's.
 */
export interface LineweightSettings {
  /** Multiplier on the on-screen pixel curve. 1 = the width the canvas always drew. */
  displayScale: number;
  /** The weight "Default" stands for (AutoCAD's LWDEFAULT). */
  defaultMm: number;
  /** Units for listing (AutoCAD's LWUNITS): millimetres or inches. */
  units: "mm" | "in";
  /**
   * AutoCAD's plot-dialog "Plot object lineweights" box: when on (the shipped
   * default) plotted output carries each object's weight; when off every stroke
   * plots at the hairline width.
   */
  plotObjectLineweights: boolean;
}

const LW_KEY = "obs.cad.lineweightSettings";
const LW_FALLBACK: LineweightSettings = { displayScale: 1, defaultMm: 0.25, units: "mm", plotObjectLineweights: true };
let lwSettings: LineweightSettings | null = null;

const clampDisplayScale = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(5, Math.max(0.1, n)) : LW_FALLBACK.displayScale;
};

export function getLineweightSettings(): LineweightSettings {
  if (!lwSettings) {
    const saved = readJson<Partial<LineweightSettings>>(LW_KEY);
    lwSettings = {
      displayScale: clampDisplayScale(saved?.displayScale),
      defaultMm: Number.isFinite(Number(saved?.defaultMm))
        ? nearestLineweight(Number(saved?.defaultMm))
        : LW_FALLBACK.defaultMm,
      units: saved?.units === "in" ? "in" : "mm",
      plotObjectLineweights: saved?.plotObjectLineweights !== false,
    };
  }
  return { ...lwSettings };
}

export function setLineweightSettings(patch: Partial<LineweightSettings>): LineweightSettings {
  const next = { ...getLineweightSettings(), ...patch };
  lwSettings = {
    displayScale: clampDisplayScale(next.displayScale),
    defaultMm: nearestLineweight(Number(next.defaultMm)),
    units: next.units === "in" ? "in" : "mm",
    plotObjectLineweights: next.plotObjectLineweights !== false,
  };
  writeJson(LW_KEY, lwSettings);
  return { ...lwSettings };
}

/** Options of the weight list: the three sentinels AutoCAD offers, then every standard weight. */
export const LINEWEIGHT_SENTINELS = ["ByLayer", "ByBlock", "Default"] as const;
export type LineweightChoice = { value: string; label: string; mm?: number };

export function lineweightChoices(units: "mm" | "in", defaultMm: number): LineweightChoice[] {
  return [
    { value: "bylayer", label: "ByLayer" },
    { value: "byblock", label: "ByBlock" },
    { value: "default", label: `Default (${formatLineweight(defaultMm, units)})`, mm: defaultMm },
    ...LINEWEIGHTS_MM.map((mm) => ({ value: String(mm), label: formatLineweight(mm, units), mm })),
  ];
}

/** The list entry a current weight corresponds to. */
export function lineweightChoiceFor(mm: number | undefined, defaultMm: number): string {
  if (mm == null) return "bylayer";
  return Math.abs(mm - defaultMm) < 1e-9 ? "default" : String(nearestLineweight(mm));
}

/**
 * AutoCAD's Lineweight Settings dialog (LWEIGHT).
 *
 * The drawing keeps the weight; these are the display settings around it: which
 * weight a new object gets, whether weights are drawn at all, how thick they look,
 * and the units the list is written in. Cancel changes nothing.
 */
export function openLineweightDialog(api: CadStyleApi): void {
  const start = getLineweightSettings();
  const cur = getCurrentDrawingProps().lineweight;
  let units: "mm" | "in" = start.units;
  let choice = lineweightChoiceFor(cur, start.defaultMm);
  let display = api.lineweightDisplay();
  let displayScale = start.displayScale;
  let defaultMm = start.defaultMm;

  modal("Lineweight Settings", 560, (body, close) => {
    const wrap = el("div", "display:grid;grid-template-columns:190px 1fr;gap:12px;align-items:start");

    const list = el("select", `${INPUT};height:250px;font-size:12px`);
    list.size = 13;
    const fill = () => {
      list.innerHTML = lineweightChoices(units, defaultMm)
        .map((c) => `<option value="${c.value}"${c.value === choice ? " selected" : ""}>${c.label}</option>`)
        .join("");
    };
    fill();
    list.onchange = () => { choice = list.value; syncPreview(); };

    const right = el("div", "display:grid;gap:10px");
    const curLine = el("div", "font-size:12px;color:#cbd5e1");
    const preview = el("div", "height:34px;display:flex;align-items:center;gap:10px;border:1px solid #2a2e3a;border-radius:6px;padding:0 10px;background:#0e1017");
    const bar = el("div", "flex:1;background:#e5e7eb;border-radius:2px");
    const previewLabel = el("span", "font-size:11px;color:#9aa4b2;min-width:92px;text-align:end");

    const displayRow = el("label", "display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1");
    const displayBox = el("input") as HTMLInputElement;
    displayBox.type = "checkbox";
    displayBox.checked = display;
    displayBox.onchange = () => { display = displayBox.checked; syncPreview(); };
    displayRow.append(displayBox, el("span", "", "Display lineweight"));

    const defaultRow = el("label", "display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1");
    const defaultSel = el("select", INPUT) as HTMLSelectElement;
    defaultSel.innerHTML = LINEWEIGHTS_MM.map((mm) => `<option value="${mm}"${mm === defaultMm ? " selected" : ""}>${formatLineweight(mm, units)}</option>`).join("");
    defaultSel.onchange = () => { defaultMm = Number(defaultSel.value); fill(); syncPreview(); };
    defaultRow.append(el("span", "flex:1", "Default"), defaultSel);

    const scaleRow = el("label", "display:grid;gap:4px;font-size:12px;color:#cbd5e1");
    const scaleHead = el("span", "display:flex;justify-content:space-between");
    const scaleValue = el("span", "color:#9aa4b2", `x${displayScale.toFixed(1)}`);
    scaleHead.append(el("span", "", "Adjust display scale"), scaleValue);
    const scale = el("input") as HTMLInputElement;
    scale.type = "range";
    scale.min = "0.1";
    scale.max = "5";
    scale.step = "0.1";
    scale.value = String(displayScale);
    scale.style.cssText = "width:100%";
    scale.oninput = () => { displayScale = clampDisplayScale(scale.value); scaleValue.textContent = `x${displayScale.toFixed(1)}`; syncPreview(); };
    scaleRow.append(scaleHead, scale);

    const unitsRow = el("label", "display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1");
    const unitsSel = el("select", INPUT) as HTMLSelectElement;
    unitsSel.innerHTML = `<option value="mm"${units === "mm" ? " selected" : ""}>Millimetres</option><option value="in"${units === "in" ? " selected" : ""}>Inches</option>`;
    unitsSel.onchange = () => { units = unitsSel.value === "in" ? "in" : "mm"; fill(); syncPreview(); };
    unitsRow.append(el("span", "flex:1", "Units for listing"), unitsSel);

    function syncPreview(): void {
      const chosen = lineweightChoices(units, defaultMm).find((c) => c.value === choice);
      const mm = choice === "bylayer" ? (cur ?? 0.25) : (chosen?.mm ?? 0.25);
      const px = display ? lineweightPxFor(mm, displayScale) : 1;
      bar.style.height = `${Math.max(1, Math.min(18, px))}px`;
      previewLabel.textContent = display ? `${formatLineweight(mm, units)} -> ${px.toFixed(1)} px` : "hairline (display off)";
      curLine.textContent = `Current lineweight: ${choice === "bylayer" ? "ByLayer" : formatLineweight(mm, units)}`;
    }
    syncPreview();

    right.append(curLine, preview, displayRow, defaultRow, scaleRow, unitsRow);
    preview.append(bar, previewLabel);
    wrap.append(list, right);

    const actions = el("div", "display:flex;justify-content:flex-end;gap:8px;margin-top:14px");
    const cancel = el("button", BTN, "Cancel") as HTMLButtonElement;
    cancel.onclick = close;
    const ok = el("button", "background:#0284c7;color:white;border:none;padding:6px 16px;border-radius:5px;cursor:pointer;font:600 12px system-ui", "OK") as HTMLButtonElement;
    ok.onclick = () => {
      setLineweightSettings({ displayScale, defaultMm, units });
      api.setLineweightDisplay(display);
      const chosen = lineweightChoices(units, defaultMm).find((c) => c.value === choice);
      if (choice === "bylayer") {
        setCurrentLineweight(undefined);
        api.log("LWEIGHT: new objects are ByLayer");
      } else if (choice === "byblock") {
        setCurrentLineweight(undefined);
        api.log("LWEIGHT: ByBlock only resolves inside a block, so a new object outside one draws ByLayer");
      } else {
        const mm = chosen?.mm ?? defaultMm;
        setCurrentLineweight(mm);
        api.log(`LWEIGHT: new objects are ${formatLineweight(mm, units)}${choice === "default" ? " (the default weight)" : ""}`);
      }
      api.redraw();
      close();
    };
    actions.append(cancel, ok);
    body.append(wrap, actions);
  });
}

/* ───────────────────────────── View group ───────────────────────────── */

/**
 * The View group of the properties palette: the world point at the canvas
 * centre and the world height and width the canvas currently shows. Centre X,
 * centre Y and height are editable; width follows the canvas aspect, so it is
 * reported, never set. Nothing is invented: with no drawing open the group says
 * so instead of showing zeros that look like data.
 */
export function renderViewSection(host: HTMLElement, api: CadStyleApi): void {
  host.textContent = "";
  const v = api.view?.() ?? null;
  const wrap = el("div", "margin-top:8px;border-top:1px solid #2a3140;padding-top:6px;display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;font-size:11px");
  wrap.append(el("div", "grid-column:1/-1;color:#38bdf8;font-weight:600", "View"));
  const lab = (t: string) => el("span", "color:#9aa4b2", t);
  if (!v || !(v.scale > 0)) {
    wrap.append(el("span", "grid-column:1/-1;color:#9aa4b2", "No view yet — open a drawing."));
    host.append(wrap);
    return;
  }
  const height = v.h / v.scale;
  const width = v.w / v.scale;
  const num = (n: number) =>
    n !== 0 && (Math.abs(n) >= 1e6 || Math.abs(n) < 1e-4) ? n.toExponential(4) : String(+n.toFixed(4));

  const editable = (label: string, value: number, apply: (n: number) => void) => {
    const inp = el("input", INPUT + ";width:130px") as HTMLInputElement;
    inp.type = "number"; inp.step = "any";
    inp.dataset.view = label.toLowerCase().replace(/\s+/g, "-");
    inp.value = num(value);
    inp.onchange = () => {
      const n = Number(inp.value);
      if (!Number.isFinite(n)) { inp.value = num(value); return; }
      apply(n);
      renderViewSection(host, api);
    };
    wrap.append(lab(label), inp);
  };

  editable("Centre X", v.cx, (n) => api.setView?.({ cx: n }));
  editable("Centre Y", v.cy, (n) => api.setView?.({ cy: n }));
  wrap.append(lab("Centre Z"), el("span", "color:#e8eaf0", "0 (2D drawing)"));
  editable("Height", height, (n) => { if (n > 0) api.setView?.({ height: n }); });
  wrap.append(lab("Width"), el("span", "color:#e8eaf0", num(width)));
  host.append(wrap);
}

/* ─────────────────── Plot style and Misc groups ─────────────────── */

/**
 * The two drawing-wide groups the reference palette shows under a selection or
 * without one: Plot style (the table in force and its type) and Misc
 * (annotation scale, UCS icon display). Every row reports the live state, and
 * the ones this engine does not have say so in words rather than showing a
 * plausible-looking value.
 */
export function renderDrawingGroups(host: HTMLElement, api: CadStyleApi): void {
  host.textContent = "";
  const info = api.drawingInfo?.() ?? null;
  const wrap = el("div", "margin-top:8px;border-top:1px solid #2a3140;padding-top:6px;display:grid;grid-template-columns:auto 1fr;gap:4px 8px;align-items:center;font-size:11px");
  const lab = (t: string) => el("span", "color:#9aa4b2", t);
  const val = (t: string) => el("span", "color:#e8eaf0", t);
  const head = (t: string) => wrap.append(el("div", "grid-column:1/-1;color:#38bdf8;font-weight:600;margin-top:4px", t));

  head("Plot style");
  if (!info) {
    wrap.append(el("span", "grid-column:1/-1;color:#9aa4b2", "No drawing open."));
    host.append(wrap);
    return;
  }
  const modeText: Record<string, string> = {
    layer: "by layer",
    bw: "black and white",
    invert: "inverted",
    style: "plot style table",
  };
  wrap.append(lab("Plot style"), val(modeText[info.colorMode] ?? info.colorMode));
  wrap.append(lab("Plot style table"), val(info.plotStyleName ?? "none loaded"));
  wrap.append(lab("Plot table type"), val(info.plotStyleType ?? "not set"));
  wrap.append(lab("Plot table attached"), val(info.plotStyleName ? "drawing" : "not attached"));
  wrap.append(lab("Plot table in force"), val(info.colorMode === "style" ? "yes" : "no"));

  head("Misc");
  const annoBtn = el("button", BTN, info.annoScaleLabel);
  annoBtn.title = "Annotation scale (CANNOSCALE) — click for the next standard scale";
  annoBtn.onclick = () => { api.nextAnnoScale?.(); renderDrawingGroups(host, api); };
  wrap.append(lab("Annotation scale"), annoBtn);

  const ucsBtn = el("button", BTN, info.ucsDisplay ? "On" : "Off");
  ucsBtn.title = "UCS display — ON applies the drawing's saved view rotation";
  ucsBtn.onclick = () => { api.setUcsDisplay?.(!info.ucsDisplay); renderDrawingGroups(host, api); };
  wrap.append(lab("UCS icon"), ucsBtn);
  wrap.append(lab("UCS icon at origin"), val("yes (2D icon is drawn at the origin)"));
  wrap.append(lab("UCS per viewport"), val("not supported in this engine"));

  host.append(wrap);
}
