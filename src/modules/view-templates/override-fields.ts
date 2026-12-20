/**
 * Shared graphic-override editor (Batch 4 Wave 4).
 *
 * One field set for every override layer — named filter, per-view
 * filter application, element override, linked-model override,
 * phase status — because they are one type (GraphicOverride) in one
 * precedence cascade. Every field is tri-state: "Default" leaves the
 * field unset so lower layers show through; a set value wins over
 * them, including Halftone Off un-halftoning a halftoned category.
 */

import { cleanGraphicOverride, type GraphicOverride } from "./types";
import { allLinePatterns } from "../object-styles/types";
import { objectStylesStore } from "../object-styles/store";
import { fillPatternsForContext, FILL_PATTERN_NONE } from "../fill-patterns/types";
import { fillPatternsStore } from "../fill-patterns/store";

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  ErrorBrush: "#D13438",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

let styleInjected = false;

export function injectOverrideCss(): void {
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-override-css";
  s.textContent = `
.ovf-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:8px 16px; }
.ovf-field { display:flex; align-items:center; gap:8px; font:400 12px ${TOKENS.Font}; color:${TOKENS.TextBrush}; }
.ovf-field > span { flex:1; color:${TOKENS.TextMutedBrush}; }
.ovf-field select, .ovf-field input[type="number"], .ovf-field input[type="text"] {
  height:30px; padding:0 8px; border-radius:6px; border:1px solid ${TOKENS.BorderBrush};
  background:${TOKENS.SurfaceBrush}; font:400 12px ${TOKENS.Font}; color:${TOKENS.TextBrush};
}
.ovf-field input[type="color"] { width:44px; height:30px; padding:2px; border:1px solid ${TOKENS.BorderBrush}; border-radius:6px; background:${TOKENS.SurfaceBrush}; }
.ovf-field input[type="checkbox"] { width:16px; height:16px; accent-color:${TOKENS.AccentBrush}; }
.ovf-hint { font-size:11px; color:${TOKENS.TextMutedBrush}; margin:4px 0 10px; line-height:1.45; }
.ovf-section { font:700 11px ${TOKENS.Font}; color:${TOKENS.TextMutedBrush}; text-transform:uppercase; letter-spacing:.05em; margin:14px 0 8px; }
#obs-override-overlay {
  position:fixed; inset:0; z-index:9350; background:rgba(0,0,0,.28);
  display:none; align-items:center; justify-content:center; font-family:${TOKENS.Font};
}
#obs-override-overlay.is-open { display:flex; }
#obs-override-dialog {
  width:min(720px,97vw); max-height:min(760px,94vh); background:${TOKENS.SurfaceBrush};
  color:${TOKENS.TextBrush}; border-radius:12px; border:1px solid ${TOKENS.BorderBrush};
  box-shadow:0 16px 48px rgba(0,0,0,.18); display:flex; flex-direction:column; overflow:hidden;
}
#obs-override-dialog .ovf-hdr { padding:14px 18px; border-bottom:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.BgBrush}; }
#obs-override-dialog .ovf-hdr h2 { margin:0; font-size:16px; font-weight:600; }
#obs-override-dialog .ovf-sub { font-size:12px; color:${TOKENS.TextMutedBrush}; margin-top:2px; }
#obs-override-dialog .ovf-body { flex:1; overflow:auto; padding:16px 18px; background:${TOKENS.BgBrush}; }
#obs-override-dialog .ovf-footer { display:flex; gap:8px; justify-content:flex-end; padding:12px 18px; border-top:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.SurfaceBrush}; }
.ovf-btn { height:32px; padding:0 14px; border-radius:6px; border:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.SurfaceBrush}; font:600 12px ${TOKENS.Font}; color:${TOKENS.TextBrush}; cursor:pointer; }
.ovf-btn:hover { background:#EDEBE9; }
.ovf-btn.primary { background:${TOKENS.AccentBrush}; color:#fff; border-color:${TOKENS.AccentBrush}; }
.ovf-btn.danger { color:${TOKENS.ErrorBrush}; }
`;
  document.head.appendChild(s);
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function triState(
  prefix: string, field: string, label: string,
  value: boolean | undefined, onLabel: string, offLabel: string,
): string {
  const cur = value === undefined ? "" : value ? "on" : "off";
  return `<label class="ovf-field"><span>${label}</span>
    <select data-ovf="${prefix}:${field}">
      <option value="" ${cur === "" ? "selected" : ""}>Default</option>
      <option value="on" ${cur === "on" ? "selected" : ""}>${onLabel}</option>
      <option value="off" ${cur === "off" ? "selected" : ""}>${offLabel}</option>
    </select></label>`;
}

function colourField(
  prefix: string, field: string, label: string, value: string | null | undefined,
): string {
  return `<label class="ovf-field"><span>${label}</span>
    <input type="checkbox" data-ovf-set="${prefix}:${field}" ${value ? "checked" : ""} title="Set this colour (unchecked = default)"/>
    <input type="color" data-ovf="${prefix}:${field}" value="${escapeHtml(value ?? "#111827")}"/>
  </label>`;
}

function weightField(
  prefix: string, field: string, label: string, value: number | null | undefined,
): string {
  let opts = `<option value="" ${value == null ? "selected" : ""}>Default</option>`;
  for (let w = 1; w <= 16; w++) {
    opts += `<option value="${w}" ${value === w ? "selected" : ""}>${w}</option>`;
  }
  if (value != null && !Number.isInteger(value)) {
    opts += `<option value="${value}" selected>${value}</option>`;
  }
  return `<label class="ovf-field"><span>${label}</span>
    <select data-ovf="${prefix}:${field}">${opts}</select></label>`;
}

function patternField(
  prefix: string, field: string, label: string, value: string | null | undefined,
): string {
  let opts = `<option value="" ${!value ? "selected" : ""}>Default</option>`;
  for (const p of allLinePatterns(objectStylesStore.getState())) {
    opts += `<option value="${escapeHtml(p.id)}" ${value === p.id ? "selected" : ""}>${escapeHtml(p.name)}</option>`;
  }
  return `<label class="ovf-field"><span>${label}</span>
    <select data-ovf="${prefix}:${field}">${opts}</select></label>`;
}

function fillField(
  prefix: string, field: string, label: string,
  value: string | null | undefined, context: "drafting" | "surface",
): string {
  let opts = `<option value="" ${!value ? "selected" : ""}>Default</option>`;
  opts += `<option value="${FILL_PATTERN_NONE}" ${value === FILL_PATTERN_NONE ? "selected" : ""}>None</option>`;
  const offered = fillPatternsForContext(context, fillPatternsStore.list());
  for (const p of offered) {
    opts += `<option value="${escapeHtml(p.id)}" ${value === p.id ? "selected" : ""}>${escapeHtml(p.name)}${p.kind === "model" ? " (model)" : ""}</option>`;
  }
  if (value && value !== FILL_PATTERN_NONE && !offered.some((p) => p.id === value)) {
    opts += `<option value="${escapeHtml(value)}" selected>${escapeHtml(value)} (missing)</option>`;
  }
  return `<label class="ovf-field"><span>${label}</span>
    <select data-ovf="${prefix}:${field}">${opts}</select></label>`;
}

/**
 * The override fields as HTML. `prefix` namespaces the inputs so
 * several editors (phase statuses) can share one dialog.
 */
export function graphicOverrideFieldsHtml(
  prefix: string,
  ov: GraphicOverride,
  opts: { showVisible?: boolean } = {},
): string {
  injectOverrideCss();
  return `
  <div class="ovf-grid">
    ${opts.showVisible === false ? "" : triState(prefix, "visible", "Visibility", ov.visible, "Visible", "Hidden")}
    ${triState(prefix, "halftone", "Halftone", ov.halftone, "On", "Off")}
    ${triState(prefix, "transparent", "Transparent (35%)", ov.transparent, "On", "Off")}
    <label class="ovf-field"><span>Transparency %</span>
      <input type="number" min="0" max="100" step="1" style="width:76px"
        data-ovf="${prefix}:transparency" value="${ov.transparency ?? ""}" placeholder="Default"/>
    </label>
  </div>
  <div class="ovf-section">Projection lines</div>
  <div class="ovf-grid">
    ${colourField(prefix, "lineColor", "Line colour", ov.lineColor)}
    ${weightField(prefix, "lineWeight", "Line weight", ov.lineWeight)}
    ${patternField(prefix, "linePattern", "Line pattern", ov.linePattern)}
  </div>
  <div class="ovf-section">Cut lines</div>
  <div class="ovf-grid">
    ${colourField(prefix, "cutLineColor", "Cut line colour", ov.cutLineColor)}
    ${weightField(prefix, "cutLineWeight", "Cut line weight", ov.cutLineWeight)}
    ${patternField(prefix, "cutLinePattern", "Cut line pattern", ov.cutLinePattern)}
  </div>
  <div class="ovf-section">Fill</div>
  <div class="ovf-grid">
    ${colourField(prefix, "surfaceColor", "Surface colour", ov.surfaceColor)}
    ${fillField(prefix, "surfacePattern", "Surface fill pattern", ov.surfacePattern, "surface")}
    ${fillField(prefix, "cutPattern", "Cut fill pattern", ov.cutPattern, "drafting")}
  </div>`;
}

/** Read the fields back; only set fields appear in the result. */
export function readGraphicOverrideFields(
  root: ParentNode, prefix: string,
): GraphicOverride {
  const out: Record<string, unknown> = {};
  const get = (field: string) =>
    root.querySelector(`[data-ovf="${prefix}:${field}"]`) as
      HTMLInputElement | HTMLSelectElement | null;
  for (const field of ["visible", "halftone", "transparent"]) {
    const el = get(field);
    if (el && el.value) out[field] = el.value === "on";
  }
  for (const field of ["lineColor", "cutLineColor", "surfaceColor"]) {
    const set = root.querySelector(
      `[data-ovf-set="${prefix}:${field}"]`,
    ) as HTMLInputElement | null;
    const el = get(field);
    if (set?.checked && el?.value) out[field] = el.value;
  }
  for (const field of ["lineWeight", "cutLineWeight"]) {
    const el = get(field);
    if (el && el.value) out[field] = Number(el.value);
  }
  for (const field of ["linePattern", "cutLinePattern", "surfacePattern", "cutPattern"]) {
    const el = get(field);
    if (el && el.value) out[field] = el.value;
  }
  const transparency = get("transparency");
  if (transparency && transparency.value !== "") {
    out.transparency = Number(transparency.value);
  }
  return cleanGraphicOverride(out) ?? {};
}

let dialogRoot: HTMLDivElement | null = null;

/**
 * A modal editor for one graphic override. onSave receives the
 * override (possibly empty = no override); onReset, when given,
 * renders a Reset button that calls it and closes.
 */
export function openGraphicOverrideDialog(opts: {
  title: string;
  subtitle?: string;
  initial: GraphicOverride;
  showVisible?: boolean;
  saveLabel?: string;
  onSave: (ov: GraphicOverride) => void;
  onReset?: () => void;
}): void {
  injectOverrideCss();
  if (!dialogRoot) {
    dialogRoot = document.createElement("div");
    dialogRoot.id = "obs-override-overlay";
    dialogRoot.addEventListener("click", (e) => {
      if (e.target === dialogRoot) dialogRoot!.classList.remove("is-open");
    });
    document.body.appendChild(dialogRoot);
  }
  dialogRoot.innerHTML = `
    <div id="obs-override-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(opts.title)}">
      <div class="ovf-hdr">
        <h2>${escapeHtml(opts.title)}</h2>
        ${opts.subtitle ? `<div class="ovf-sub">${escapeHtml(opts.subtitle)}</div>` : ""}
      </div>
      <div class="ovf-body">
        <div class="ovf-hint">Fields left at Default inherit from the layers below
          (object style, material, phase, category, subcategory, linked model, filter).
          A set field wins over all of them.</div>
        ${graphicOverrideFieldsHtml("ov", opts.initial, { showVisible: opts.showVisible })}
      </div>
      <div class="ovf-footer">
        ${opts.onReset ? `<button class="ovf-btn danger" data-ovf-act="reset">Reset</button>` : ""}
        <div style="flex:1"></div>
        <button class="ovf-btn" data-ovf-act="cancel">Cancel</button>
        <button class="ovf-btn primary" data-ovf-act="save">${escapeHtml(opts.saveLabel ?? "Apply")}</button>
      </div>
    </div>`;
  const close = () => dialogRoot!.classList.remove("is-open");
  dialogRoot.querySelectorAll("[data-ovf-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = (btn as HTMLElement).dataset.ovfAct;
      if (act === "save") {
        opts.onSave(readGraphicOverrideFields(dialogRoot!, "ov"));
        close();
      } else if (act === "reset") {
        opts.onReset?.();
        close();
      } else {
        close();
      }
    });
  });
  dialogRoot.classList.add("is-open");
}
