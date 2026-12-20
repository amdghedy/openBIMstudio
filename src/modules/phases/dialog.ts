/**
 * Phase Graphics dialog (Batch 4 Wave 4) — Manage ▸ Phase Graphics.
 *
 * Revit's Phasing ▸ Graphic Overrides: per phase status (New,
 * Existing, Demolished, Temporary) the projection/cut line colour,
 * weight and pattern, surface/cut fill pattern and colour, halftone
 * and transparency elements of that status draw with in 2D (and the
 * fade/dash the 3D bridge reads). Settings persist in the project
 * document with the phases.
 *
 * Defaults reproduce the Revit convention — existing halftone,
 * demolished dashed — which is a deliberate 2D appearance change
 * from before Wave 4 (phase status painted only in 3D). It reaches
 * only phase-assigned elements and only while the phase filter
 * distinguishes statuses; under Show All phase graphics stand down.
 * Per-view phase (each view its own phase/filter) is Batch 1b; the
 * current phase and filter remain global, as the dialog states.
 */

import {
  defaultPhaseGraphics, phasesStore,
  type PhaseGraphicsSettings, type PhaseStatus,
} from "./phases";
import {
  graphicOverrideFieldsHtml, injectOverrideCss, readGraphicOverrideFields,
} from "../view-templates/override-fields";
import { notify as coreNotify } from "../../core/notify";

const TOKENS = {
  BgBrush: "#F3F3F3",
  SurfaceBrush: "#FFFFFF",
  AccentBrush: "#0078D4",
  TextBrush: "#201F1E",
  TextMutedBrush: "#605E5C",
  BorderBrush: "#E1DFDD",
  Font: '"Segoe UI", system-ui, -apple-system, sans-serif',
};

const STATUSES: Array<{
  id: Exclude<PhaseStatus, "none">; label: string; hint: string;
}> = [
  { id: "new", label: "New", hint: "Created in the current phase." },
  { id: "existing", label: "Existing", hint: "Created before the current phase, still standing. Default: halftone." },
  { id: "demolished", label: "Demolished", hint: "Demolished in the current phase. Default: dashed lines." },
  { id: "temporary", label: "Temporary", hint: "Created and demolished in the current phase." },
];

let root: HTMLDivElement | null = null;
let styleInjected = false;
let draft: PhaseGraphicsSettings | null = null;

function injectCss(): void {
  injectOverrideCss();
  if (styleInjected) return;
  styleInjected = true;
  const s = document.createElement("style");
  s.id = "obs-phase-graphics-css";
  s.textContent = `
#obs-phase-graphics-overlay {
  position:fixed; inset:0; z-index:9340; background:rgba(0,0,0,.28);
  display:none; align-items:center; justify-content:center; font-family:${TOKENS.Font};
}
#obs-phase-graphics-overlay.is-open { display:flex; }
#obs-phase-graphics {
  width:min(820px,97vw); max-height:min(840px,95vh); background:${TOKENS.SurfaceBrush};
  color:${TOKENS.TextBrush}; border-radius:12px; border:1px solid ${TOKENS.BorderBrush};
  box-shadow:0 16px 48px rgba(0,0,0,.18); display:flex; flex-direction:column; overflow:hidden;
}
#obs-phase-graphics .pg-hdr { padding:14px 18px; border-bottom:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.BgBrush}; }
#obs-phase-graphics .pg-hdr h2 { margin:0; font-size:16px; font-weight:600; }
#obs-phase-graphics .pg-sub { font-size:12px; color:${TOKENS.TextMutedBrush}; margin-top:2px; line-height:1.45; }
#obs-phase-graphics .pg-body { flex:1; overflow:auto; padding:16px 18px; background:${TOKENS.BgBrush}; }
#obs-phase-graphics .pg-footer { display:flex; gap:8px; justify-content:flex-end; padding:12px 18px; border-top:1px solid ${TOKENS.BorderBrush}; background:${TOKENS.SurfaceBrush}; }
#obs-phase-graphics .pg-card { background:${TOKENS.SurfaceBrush}; border:1px solid ${TOKENS.BorderBrush}; border-radius:8px; padding:14px; margin-bottom:12px; }
#obs-phase-graphics .pg-status { font:600 13px ${TOKENS.Font}; }
`;
  document.head.appendChild(s);
}

function ensureRoot(): HTMLDivElement {
  injectCss();
  if (root) return root;
  root = document.createElement("div");
  root.id = "obs-phase-graphics-overlay";
  root.addEventListener("click", (e) => {
    if (e.target === root) closePhaseGraphicsDialog();
  });
  document.body.appendChild(root);
  return root;
}

export function closePhaseGraphicsDialog(): void {
  root?.classList.remove("is-open");
  draft = null;
}

function render(): void {
  if (!root || !draft) return;
  const current = phasesStore.getCurrent();
  const filter = phasesStore.getFilter();
  const cards = STATUSES.map((st) => `
    <div class="pg-card">
      <div class="pg-status">${st.label}</div>
      <div class="ovf-hint">${st.hint}</div>
      ${graphicOverrideFieldsHtml(`pg-${st.id}`, draft![st.id], { showVisible: false })}
    </div>`).join("");
  root.innerHTML = `
    <div id="obs-phase-graphics" role="dialog" aria-modal="true" aria-label="Phase Graphics">
      <div class="pg-hdr">
        <h2>Phase Graphics</h2>
        <div class="pg-sub">Graphic overrides by phase status, applied in plan, section,
          elevation, the Plan Workspace, sheets and PDF — below VG category overrides,
          filters and element overrides, above object styles.
          Current phase: <b>${current?.name ?? "none"}</b> · phase filter: <b>${filter}</b>
          (global for now; per-view phase is a later batch).
          ${filter === "show-all"
            ? "Under Show All the filter makes no status distinction, so phase graphics stand down until another filter is chosen."
            : ""}</div>
      </div>
      <div class="pg-body">${cards}</div>
      <div class="pg-footer">
        <button class="ovf-btn" data-pg-act="defaults">Reset to Defaults</button>
        <div style="flex:1"></div>
        <button class="ovf-btn" data-pg-act="cancel">Cancel</button>
        <button class="ovf-btn primary" data-pg-act="save">Apply</button>
      </div>
    </div>`;
  root.querySelectorAll("[data-pg-act]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const act = (btn as HTMLElement).dataset.pgAct;
      if (act === "cancel") {
        closePhaseGraphicsDialog();
      } else if (act === "defaults") {
        draft = defaultPhaseGraphics();
        render();
      } else if (act === "save" && draft) {
        for (const st of STATUSES) {
          phasesStore.setGraphics(
            st.id, readGraphicOverrideFields(root!, `pg-${st.id}`),
          );
        }
        coreNotify("success", "Phase graphics applied", { timeout: 3000 });
        closePhaseGraphicsDialog();
      }
    });
  });
}

export function openPhaseGraphicsDialog(): void {
  ensureRoot();
  phasesStore.boot();
  draft = phasesStore.getGraphics();
  render();
  root!.classList.add("is-open");
}
