/**
 * Named view filter editor (Batch 4 Wave 4).
 *
 * Edits one registry filter: name, categories (multi-select), rule
 * conditions with AND/OR logic, and the full graphic override —
 * with the legacy Hide / Halftone / Transparent / Emphasize actions
 * as presets over the override fields. Saving writes the registry
 * immediately (a definition is project-wide; every view applying it
 * restyles), unlike the VG dialog's per-view draft.
 */

import {
  createViewFilter, deleteViewFilter, getViewFilter, updateViewFilter,
} from "./view-filters";
import {
  STANDARD_CATEGORIES,
  type FilterCondition, type GraphicOverride, type NamedViewFilter,
} from "../view-templates/types";
import {
  FILTER_ACTIONS, FILTER_OPERATORS, filterActionOverride,
  type FilterAction,
} from "../view-templates/filter-edit";
import {
  graphicOverrideFieldsHtml, injectOverrideCss, readGraphicOverrideFields,
} from "../view-templates/override-fields";
import { notify as coreNotify } from "../../core/notify";
import { confirmDialog } from "../../features/form-modal";

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

let root: HTMLDivElement | null = null;
let styleInjected = false;
let draft: NamedViewFilter | null = null;
let isNew = false;
let onSaved: ((filter: NamedViewFilter) => void) | null = null;

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function injectCss(): void {
  injectOverrideCss();
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-filter-editor-css";
  s.textContent = `
#obs-filter-editor-overlay {
  position:fixed; inset:0; z-index:9340; background:rgba(0,0,0,.28);
  display:none; align-items:center; justify-content:center; font-family:${TOKENS.Font};
}
#obs-filter-editor-overlay.is-open { display:flex; }
#obs-filter-editor {
  width:min(820px,97vw); max-height:min(820px,95vh); background:${TOKENS.SurfaceBrush};
  color:${TOKENS.TextBrush}; border-radius:12px; border:1px solid ${TOKENS.BorderBrush};
  box-shadow:0 16px 48px rgba(0,0,0,.18); display:flex; flex-direction:column; overflow:hidden;
}
#obs-filter-editor .fe-hdr { padding:14px 18px; border-bottom:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.BgBrush}; }
#obs-filter-editor .fe-hdr h2 { margin:0; font-size:16px; font-weight:600; }
#obs-filter-editor .fe-sub { font-size:12px; color:${TOKENS.TextMutedBrush}; margin-top:2px; }
#obs-filter-editor .fe-body { flex:1; overflow:auto; padding:16px 18px; background:${TOKENS.BgBrush}; }
#obs-filter-editor .fe-footer { display:flex; gap:8px; justify-content:flex-end; padding:12px 18px; border-top:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.SurfaceBrush}; }
#obs-filter-editor .fe-card { background:${TOKENS.SurfaceBrush}; border:1px solid ${TOKENS.BorderBrush}; border-radius:8px; padding:14px; margin-bottom:12px; }
#obs-filter-editor .fe-cats { display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:4px 14px; }
#obs-filter-editor .fe-cats label { display:flex; gap:7px; align-items:center; font:400 12px ${TOKENS.Font}; cursor:pointer; }
#obs-filter-editor .fe-cats input { width:15px; height:15px; accent-color:${TOKENS.AccentBrush}; }
#obs-filter-editor .fe-rule { display:flex; gap:8px; align-items:center; margin-bottom:8px; flex-wrap:wrap; }
#obs-filter-editor select, #obs-filter-editor input[type="text"] {
  height:32px; padding:0 10px; border-radius:6px; border:1px solid ${TOKENS.BorderBrush};
  background:${TOKENS.SurfaceBrush}; font:400 12px ${TOKENS.Font}; color:${TOKENS.TextBrush};
}
#obs-filter-editor .fe-presets { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px; }
`;
  document.head.appendChild(s);
}

function ensureRoot(): HTMLDivElement {
  injectCss();
  if (root) return root;
  root = document.createElement("div");
  root.id = "obs-filter-editor-overlay";
  root.addEventListener("click", (e) => {
    if (e.target === root) closeFilterEditor();
  });
  document.body.appendChild(root);
  return root;
}

export function closeFilterEditor(): void {
  root?.classList.remove("is-open");
  draft = null;
  onSaved = null;
}

/** Read the whole draft back from the DOM (before re-renders). */
function captureDraft(): void {
  if (!root || !draft) return;
  const name = root.querySelector<HTMLInputElement>("[data-fe=name]");
  if (name) draft.name = name.value;
  draft.categories = [...root.querySelectorAll<HTMLInputElement>("[data-fe-cat]:checked")]
    .map((el) => el.dataset.feCat!);
  const logic = root.querySelector<HTMLSelectElement>("[data-fe=logic]");
  if (logic) draft.ruleLogic = logic.value === "or" ? "or" : "and";
  draft.rules = [...root.querySelectorAll("[data-fe-rule]")].map((row) => {
    const get = (f: string) =>
      row.querySelector(`[data-fe-rule-field="${f}"]`) as
        HTMLInputElement | HTMLSelectElement | null;
    return {
      parameter: get("parameter")?.value.trim() ?? "",
      operator: (get("operator")?.value ?? "equals") as FilterCondition["operator"],
      value: get("value")?.value ?? "",
    };
  }).filter((r) => r.parameter);
  draft.override = readGraphicOverrideFields(root, "fe");
}

function render(): void {
  if (!root || !draft) return;
  const modelCats = STANDARD_CATEGORIES.filter((c) => c.group !== "Annotation");
  const catBoxes = modelCats.map((c) => `
    <label><input type="checkbox" data-fe-cat="${escapeHtml(c.id)}"
      ${draft!.categories.includes(c.id) ? "checked" : ""}/> ${escapeHtml(c.label)}</label>`).join("");
  const ruleRows = draft.rules.map((r, i) => `
    <div class="fe-rule" data-fe-rule="${i}">
      <input type="text" data-fe-rule-field="parameter" value="${escapeHtml(r.parameter)}"
        placeholder="Parameter (e.g. Fire Rating)" style="width:180px"/>
      <select data-fe-rule-field="operator">
        ${FILTER_OPERATORS.map((o) =>
          `<option value="${o.id}" ${o.id === r.operator ? "selected" : ""}>${o.label}</option>`).join("")}
      </select>
      <input type="text" data-fe-rule-field="value" value="${escapeHtml(String(r.value))}"
        placeholder="Value" style="width:150px"
        ${r.operator === "exists" || r.operator === "notExists" ? "disabled" : ""}/>
      <button class="ovf-btn" data-fe-act="del-rule" data-fe-idx="${i}" style="height:30px;padding:0 10px">✕</button>
    </div>`).join("");
  root.innerHTML = `
    <div id="obs-filter-editor" role="dialog" aria-modal="true" aria-label="View filter editor">
      <div class="fe-hdr">
        <h2>${isNew ? "New View Filter" : "Edit View Filter"}</h2>
        <div class="fe-sub">A named filter is reusable: apply it to views and templates
          in the VG dialog's Filters tab, in priority order.</div>
      </div>
      <div class="fe-body">
        <div class="fe-card">
          <label class="ovf-field"><span>Name</span>
            <input type="text" data-fe="name" value="${escapeHtml(draft.name)}" style="width:280px"/>
          </label>
          <div class="ovf-section">Categories</div>
          <div class="ovf-hint">No category checked = the filter matches every category.</div>
          <div class="fe-cats">${catBoxes}</div>
        </div>
        <div class="fe-card">
          <div class="ovf-section" style="margin-top:0">Rules</div>
          <div class="ovf-hint">An element matches when
            <select data-fe="logic" style="height:26px">
              <option value="and" ${draft.ruleLogic === "and" ? "selected" : ""}>all rules (AND)</option>
              <option value="or" ${draft.ruleLogic === "or" ? "selected" : ""}>any rule (OR)</option>
            </select>
            match. No rules = every element in the categories matches.
            A rule only matches elements that have the named parameter
            (except “has no value”).</div>
          ${ruleRows || `<div class="ovf-hint">No rules yet.</div>`}
          <button class="ovf-btn" data-fe-act="add-rule">+ Add Rule</button>
        </div>
        <div class="fe-card">
          <div class="ovf-section" style="margin-top:0">Graphic override</div>
          <div class="fe-presets">
            ${FILTER_ACTIONS.map((a) =>
              `<button class="ovf-btn" data-fe-preset="${a.id}">${a.label}</button>`).join("")}
            <button class="ovf-btn" data-fe-preset="none">No Override</button>
          </div>
          <div class="ovf-hint">Presets set the fields below; every field stays editable.
            Visibility Hidden hides matches.</div>
          ${graphicOverrideFieldsHtml("fe", draft.override)}
        </div>
      </div>
      <div class="fe-footer">
        ${isNew ? "" : `<button class="ovf-btn danger" data-fe-act="delete">Delete Filter</button>`}
        <div style="flex:1"></div>
        <button class="ovf-btn" data-fe-act="cancel">Cancel</button>
        <button class="ovf-btn primary" data-fe-act="save">${isNew ? "Create Filter" : "Save Filter"}</button>
      </div>
    </div>`;
  root.querySelectorAll("[data-fe-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void handleAction(
        (btn as HTMLElement).dataset.feAct ?? "",
        Number((btn as HTMLElement).dataset.feIdx ?? -1),
      );
    });
  });
  root.querySelectorAll("[data-fe-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      captureDraft();
      if (!draft) return;
      const preset = (btn as HTMLElement).dataset.fePreset!;
      draft.override = preset === "none"
        ? {} : filterActionOverride(preset as FilterAction);
      render();
    });
  });
  root.querySelectorAll("[data-fe-rule-field=operator]").forEach((sel) => {
    sel.addEventListener("change", () => {
      captureDraft();
      render();
    });
  });
}

async function handleAction(act: string, idx: number): Promise<void> {
  if (!draft) return;
  switch (act) {
    case "cancel":
      closeFilterEditor();
      break;
    case "add-rule":
      captureDraft();
      draft.rules.push({ parameter: "", operator: "equals", value: "" });
      render();
      break;
    case "del-rule":
      captureDraft();
      draft.rules.splice(idx, 1);
      render();
      break;
    case "delete": {
      const name = draft.name;
      if (!(await confirmDialog(
        "Delete view filter",
        `Delete “${name}”? It is removed from every view and template applying it.`,
      ))) return;
      deleteViewFilter(draft.id);
      coreNotify("info", `Filter “${name}” deleted`, { timeout: 3000 });
      closeFilterEditor();
      break;
    }
    case "save": {
      captureDraft();
      if (!draft.name.trim()) {
        coreNotify("warn", "Give the filter a name first", { timeout: 3000 });
        return;
      }
      const saved = isNew
        ? createViewFilter({
          name: draft.name.trim(),
          categories: draft.categories,
          rules: draft.rules,
          ruleLogic: draft.ruleLogic,
          override: draft.override as GraphicOverride,
        })
        : updateViewFilter(draft.id, {
          name: draft.name.trim(),
          categories: draft.categories,
          rules: draft.rules,
          ruleLogic: draft.ruleLogic,
          override: draft.override,
        });
      if (!saved) {
        coreNotify("warn", "That filter no longer exists — nothing was saved", { timeout: 3000 });
        closeFilterEditor();
        return;
      }
      coreNotify("success", `Filter “${saved.name}” ${isNew ? "created" : "saved"}`, { timeout: 3000 });
      const cb = onSaved;
      closeFilterEditor();
      cb?.(saved);
      break;
    }
    default:
      break;
  }
}

/**
 * Open the editor for an existing filter, or a new one when
 * filterId is null. onSaved receives the stored filter.
 */
export function openFilterEditor(
  filterId: string | null,
  opts: { onSaved?: (filter: NamedViewFilter) => void } = {},
): void {
  ensureRoot();
  const existing = filterId ? getViewFilter(filterId) : undefined;
  if (filterId && !existing) {
    coreNotify("warn", "That filter no longer exists", { timeout: 3000 });
    return;
  }
  isNew = !existing;
  draft = existing
    ? JSON.parse(JSON.stringify(existing)) as NamedViewFilter
    : {
      id: "", name: "New Filter", categories: ["Walls"],
      rules: [{ parameter: "Type Name", operator: "contains", value: "" }],
      ruleLogic: "and", override: { visible: false },
    };
  onSaved = opts.onSaved ?? null;
  render();
  root!.classList.add("is-open");
}
