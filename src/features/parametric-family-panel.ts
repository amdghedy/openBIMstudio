/**
 * Parametric Family Panel - clear UI to inspect/edit family parameters,
 * formulas, constraints, and rebuild geometry (BIM family types feel).
 */

import { ctx } from "../core/context";

type Any = Record<string, any>;

let panel: HTMLDivElement | null = null;
let styleOk = false;
let selectedFamilyId: string | null = null;
let selectedTypeId: string | null = null;

function familySvc(): Any {
  return (
    (ctx.features as Any)?.family ??
    {}
  );
}

function toast(kind: string, msg: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent("obs-toast", { detail: { kind, message: msg, timeout: 2000 } }),
    );
  } catch {
    console.log(`[param-panel] ${msg}`);
  }
}

function installStyle(): void {
  if (styleOk) return;
  styleOk = true;
  const s = document.createElement("style");
  s.textContent = `
#obs-param-family-panel {
  position: fixed; top: 100px; right: 16px; width: 340px; z-index: 8650;
  max-height: calc(100vh - 140px); overflow: auto;
  background: linear-gradient(180deg,#1a1d27,#12141c);
  border: 1px solid #2a2e3a; border-radius: 12px;
  box-shadow: 0 16px 48px rgba(0,0,0,.55);
  color: #e8eaf0; font: 12px/1.4 Inter, system-ui, sans-serif;
  display: none;
}
#obs-param-family-panel.is-open { display: flex; flex-direction: column; }
#obs-param-family-panel .pf-hdr {
  display:flex;align-items:center;gap:8px;padding:11px 12px;
  border-bottom:1px solid #1e2029;background:#181a23;cursor:grab;
  border-radius:12px 12px 0 0;
}
#obs-param-family-panel .pf-hdr b {
  flex:1;font-size:13px;
  background:linear-gradient(90deg,#e8eaf0,#34d399);
  -webkit-background-clip:text;background-clip:text;color:transparent;
}
#obs-param-family-panel .pf-close {
  width:26px;height:26px;border-radius:6px;border:1px solid #2a2e3a;
  background:transparent;color:#94a3b8;cursor:pointer;
}
#obs-param-family-panel .pf-body { padding:10px 12px 14px; }
#obs-param-family-panel select, #obs-param-family-panel input {
  width:100%;padding:6px 8px;margin:4px 0 8px;
  background:#0e1017;border:1px solid #2a2e3a;border-radius:6px;
  color:#e8eaf0;font:12px Inter,system-ui;
}
#obs-param-family-panel .pf-row {
  display:grid;grid-template-columns:1fr 100px;gap:6px;align-items:center;
  margin-bottom:6px;
}
#obs-param-family-panel .pf-row label {
  color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;
}
#obs-param-family-panel .pf-row label .formula {
  display:block;color:#34d399;font:10px ui-monospace,monospace;
}
#obs-param-family-panel .pf-actions {
  display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:10px;
}
#obs-param-family-panel .pf-btn {
  padding:8px;border-radius:7px;border:1px solid #2a2e3a;
  background:#1e2029;color:#e8eaf0;cursor:pointer;font:600 11px Inter,system-ui;
}
#obs-param-family-panel .pf-btn:hover { border-color:#34d399; }
#obs-param-family-panel .pf-status {
  margin-top:8px;padding:7px 9px;border-radius:6px;
  background:rgba(52,211,153,.08);border:1px solid rgba(52,211,153,.2);
  color:#6ee7b7;font-size:11px;
}
#obs-param-family-panel .pf-geom {
  padding:6px 9px;margin-bottom:6px;border-radius:6px;
  background:#0e1017;border:1px solid #2a2e3a;color:#cbd5e1;font-size:11px;line-height:1.45;
}
#obs-param-family-panel .pf-geom b { color:#e8eaf0;font-weight:600; }
#obs-param-family-panel .pf-sec {
  font:700 9px/1 Inter,system-ui;letter-spacing:.6px;text-transform:uppercase;
  color:#6b7280;margin:10px 0 6px;
}
`;
  document.head.appendChild(s);
}

function buildPanel(): void {
  if (panel) return;
  installStyle();
  panel = document.createElement("div");
  panel.id = "obs-param-family-panel";
  panel.innerHTML = `
    <div class="pf-hdr">
      <b>Parametric Families</b>
      <button class="pf-close" type="button">-</button>
    </div>
    <div class="pf-body">
      <div class="pf-sec">Family</div>
      <select data-family></select>
      <div class="pf-sec">Type</div>
      <select data-type></select>
      <div class="pf-sec">Geometry</div>
      <div class="pf-geom" data-geom>—</div>
      <div class="pf-sec">Parameters</div>
      <div data-params></div>
      <div class="pf-actions">
        <button class="pf-btn" data-act="rebuild" type="button">Rebuild geometry</button>
        <button class="pf-btn" data-act="place" type="button">Place instance</button>
        <button class="pf-btn" data-act="apply-type" type="button">Save type values</button>
        <button class="pf-btn" data-act="constraints" type="button">Show constraints</button>
        <button class="pf-btn" data-act="sketch" type="button" title="Draw an outline and extrude it into the selected family">Sketch profile…</button>
        <button class="pf-btn" data-act="sketch-new" type="button" title="Draw an outline and make a new family from it">New from sketch…</button>
      </div>
      <div class="pf-status" data-status>Select a family to edit parameters.</div>
    </div>
  `;
  document.body.appendChild(panel);

  panel.querySelector(".pf-close")?.addEventListener("click", () => closeParamFamilyPanel());

  panel.querySelector("[data-family]")?.addEventListener("change", (e) => {
    selectedFamilyId = (e.target as HTMLSelectElement).value || null;
    selectedTypeId = null;
    refreshTypes();
    refreshParams();
    const fam = selectedFamilyId ? familySvc().get?.(selectedFamilyId) : null;
    setPanelStatus(
      fam
        ? `${fam.name}: ${fam.types?.length ?? 0} type${(fam.types?.length ?? 0) === 1 ? "" : "s"}, ${fam.parameters?.length ?? 0} parameter${(fam.parameters?.length ?? 0) === 1 ? "" : "s"}`
        : "Select a family to edit parameters.",
    );
  });
  panel.querySelector("[data-type]")?.addEventListener("change", (e) => {
    selectedTypeId = (e.target as HTMLSelectElement).value || null;
    refreshParams();
  });

  panel.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).closest("[data-act]")?.getAttribute("data-act");
    if (!act) return;
    const svc = familySvc();
    if (act === "rebuild") {
      if (!selectedFamilyId) return;
      if (typeof svc.buildParametric === "function") {
        const result = svc.buildParametric(selectedFamilyId, selectedTypeId);
        const err = result?.errors?.length ? result.errors.join("; ") : "";
        const status = panel!.querySelector("[data-status]") as HTMLElement;
        if (result?.object) {
          // Add preview to scene
          try {
            const scene = (ctx as Any).world?.scene?.three;
            if (scene) {
              let g = scene.getObjectByName("obs-param-preview");
              if (g) scene.remove(g);
              result.object.name = "obs-param-preview";
              result.object.position.set(0, 0, 0);
              scene.add(result.object);
            }
          } catch { /* */ }
          status.textContent = err
            ? `Built with warnings: ${err}`
            : `Geometry built - ${Object.keys(result.params ?? {}).length} params`;
          toast("success", "Parametric geometry rebuilt");
        } else {
          status.textContent = err || "Build failed";
          toast("warn", "Build failed");
        }
      } else if (typeof svc.buildGeometry === "function") {
        const obj = svc.buildGeometry(selectedFamilyId, selectedTypeId);
        toast(obj ? "success" : "warn", obj ? "Geometry built" : "Build failed");
      }
    }
    if (act === "place") {
      const fam = svc.get?.(selectedFamilyId);
      if (!fam) return;
      try {
        const a = (ctx.features as Any)?.authoring;
        if (a?.setAuthoringTool && fam.sourceElementType) {
          a.setAuthoringTool(fam.sourceElementType);
          if (a.setActiveFamily) a.setActiveFamily(fam.id, selectedTypeId);
          setPanelStatus(`Place tool armed for ${fam.name}: click in the viewport to place it.`);
          toast("info", `Place tool: ${fam.sourceElementType}`);
        } else {
          // No authoring tool mapping (Creator families have none): open the
          // Family Browser on this family, where "Place this type" bakes the
          // family geometry into the model. Never a dead-end toast.
          openInFamilyBrowser(fam.id);
        }
      } catch {
        openInFamilyBrowser(fam.id);
      }
    }
    if (act === "apply-type") {
      if (!selectedFamilyId || !selectedTypeId) {
        toast("info", "Select a type first");
        return;
      }
      const values = readParamInputs();
      svc.updateType?.(selectedFamilyId, selectedTypeId, { values });
      toast("success", "Type values saved");
      refreshParams();
    }
    if (act === "sketch" || act === "sketch-new") {
      if (act === "sketch" && !selectedFamilyId) { toast("info", "Select a family first, or use New from sketch"); return; }
      void import("./family-sketch-editor").then((m) =>
        m.openFamilySketchEditor({
          familyId: act === "sketch" ? selectedFamilyId ?? undefined : undefined,
          onDone: (id) => { selectedFamilyId = id; selectedTypeId = null; refreshFamilies(); refreshTypes(); refreshParams(); },
        }),
      );
    }
    if (act === "constraints") {
      const list = svc.getConstraints?.(selectedFamilyId) ?? [];
      const status = panel!.querySelector("[data-status]") as HTMLElement;
      status.textContent = list.length
        ? `Constraints: ${list.map((c: Any) => c.kind).join(", ")}`
        : "No constraints on this family";
    }
  });

  // Drag
  const hdr = panel.querySelector(".pf-hdr") as HTMLElement;
  let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
  hdr.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    dragging = true;
    sx = e.clientX;
    sy = e.clientY;
    const r = panel!.getBoundingClientRect();
    ox = r.left;
    oy = r.top;
    hdr.setPointerCapture(e.pointerId);
  });
  hdr.addEventListener("pointermove", (e) => {
    if (!dragging || !panel) return;
    panel.style.left = `${ox + e.clientX - sx}px`;
    panel.style.top = `${oy + e.clientY - sy}px`;
    panel.style.right = "auto";
  });
  hdr.addEventListener("pointerup", () => {
    dragging = false;
  });
}

function readParamInputs(): Record<string, any> {
  const values: Record<string, any> = {};
  panel?.querySelectorAll("[data-param]").forEach((el) => {
    const name = (el as HTMLElement).getAttribute("data-param")!;
    const input = el as HTMLInputElement;
    if (input.type === "checkbox") values[name] = input.checked;
    else if (input.type === "number") values[name] = Number(input.value);
    else values[name] = input.value;
  });
  return values;
}

function refreshFamilies(): void {
  const sel = panel?.querySelector("[data-family]") as HTMLSelectElement | null;
  if (!sel) return;
  const list = familySvc().list?.() ?? [];
  sel.innerHTML =
    `<option value="">- select -</option>` +
    list
      .map(
        (f: Any) =>
          `<option value="${f.id}" ${f.id === selectedFamilyId ? "selected" : ""}>${escapeHtml(
            f.name,
          )} (${f.category ?? "?"})</option>`,
      )
      .join("");
}

function openInFamilyBrowser(familyId: string): void {
  const fb = (ctx.features as Any)?.familyBrowser;
  if (fb?.openWithFamily) {
    fb.openWithFamily(familyId);
    toast("info", "Opened the Family Browser on this family. Press Place this type, then click in the viewport.");
  } else {
    toast("info", "Open the Family Browser (Manage > Browser) and press Place this type.");
  }
}

function refreshTypes(): void {
  const sel = panel?.querySelector("[data-type]") as HTMLSelectElement | null;
  if (!sel) return;
  const fam = selectedFamilyId ? familySvc().get?.(selectedFamilyId) : null;
  const types = fam?.types ?? [];
  if (!selectedTypeId && types[0]) selectedTypeId = types[0].id;
  sel.innerHTML =
    `<option value="">- default -</option>` +
    types
      .map(
        (t: Any) =>
          `<option value="${t.id}" ${t.id === selectedTypeId ? "selected" : ""}>${escapeHtml(
            t.name,
          )}</option>`,
      )
      .join("");
}

/** Write the panel's status line. Until this existed the node carried a
 *  placeholder ("Select a family to edit parameters.") that no code ever
 *  replaced, so a selection looked like it had not taken. */
function setPanelStatus(text: string): void {
  const node = panel?.querySelector("[data-status]") as HTMLElement | null;
  if (node) node.textContent = text;
}

function refreshParams(): void {
  const host = panel?.querySelector("[data-params]") as HTMLElement | null;
  if (!host) return;
  const svc = familySvc();
  const fam = selectedFamilyId ? svc.get?.(selectedFamilyId) : null;
  if (!fam) {
    host.innerHTML = `<div style="color:#6b7280">No family selected.</div>`;
    return;
  }
  // What the family's geometry actually is, so a void (a cutter) is not
  // mistaken for a solid part after it has been sketched in.
  const geomHost = panel?.querySelector("[data-geom]") as HTMLElement | null;
  if (geomHost) {
    const geometry: Any = fam.geometry ?? null;
    const parts: Any[] = geometry?.kind === "composed" ? geometry.parts ?? [] : geometry ? [geometry] : [];
    const voids = parts.filter((p) => p.kind === "void").length;
    const solids = parts.length - voids;
    const kind = geometry?.kind === "custom" && !geometry.builder ? null : geometry?.kind ?? null;
    geomHost.innerHTML = !kind
      ? "No geometry yet — sketch a profile to give this family a shape."
      : parts.length
        ? `<b>${solids}</b> solid part${solids === 1 ? "" : "s"}${voids ? ` + <b>${voids}</b> void${voids === 1 ? "" : "s"} (subtracted from the solids)` : ""}`
          + `<br><span style="color:#6b7280">${escapeHtml(kind)}</span>`
        : `<b>${escapeHtml(kind)}</b>`;
  }
  const values =
    svc.resolveParametric?.(selectedFamilyId, selectedTypeId) ??
    svc.resolveParams?.(selectedFamilyId, selectedTypeId) ??
    {};

  host.innerHTML = (fam.parameters ?? [])
    .map((p: Any) => {
      const v = values[p.name] ?? p.default;
      const isFormula = !!p.formula;
      const readonly = isFormula || p.editable === false;
      if (p.type === "boolean") {
        return `<div class="pf-row">
          <label>${escapeHtml(p.name)}${
            isFormula ? `<span class="formula">= ${escapeHtml(p.formula)}</span>` : ""
          }</label>
          <input data-param="${escapeHtml(p.name)}" type="checkbox" ${v ? "checked" : ""} ${
            readonly ? "disabled" : ""
          }/>
        </div>`;
      }
      const inputType = p.type === "text" ? "text" : "number";
      return `<div class="pf-row">
        <label>${escapeHtml(p.name)}${
          isFormula ? `<span class="formula">= ${escapeHtml(String(p.formula))}</span>` : ""
        }</label>
        <input data-param="${escapeHtml(p.name)}" type="${inputType}" value="${escapeHtml(
          String(v ?? ""),
        )}" step="any" ${readonly ? "readonly" : ""}/>
      </div>`;
    })
    .join("");
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Any)[c],
  );
}

export function openParamFamilyPanel(): void {
  buildPanel();
  refreshFamilies();
  refreshTypes();
  refreshParams();
  panel?.classList.add("is-open");
}

export function closeParamFamilyPanel(): void {
  panel?.classList.remove("is-open");
}

export function toggleParamFamilyPanel(): void {
  if (panel?.classList.contains("is-open")) closeParamFamilyPanel();
  else openParamFamilyPanel();
}

/** Open the Family Creator engine (OBSFamilyEditor modal + parametric panel). */
export function openFamilyCreatorEngine(): void {
  const editor = (window as Any).OBSFamilyEditor;
  if (editor && typeof editor.open === "function") {
    try {
      editor.open();
    } catch (e) {
      console.warn("[family-creator] OBSFamilyEditor.open failed", e);
    }
  } else {
    toast("warn", "Family Creator engine is still loading — try again in a moment.");
  }
  // Always surface the parametric family panel for type/param/sketch workflow
  try {
    openParamFamilyPanel();
  } catch { /* */ }
  try {
    window.dispatchEvent(new CustomEvent("obs:param-ribbon-command", { detail: { id: "fam-edit" } }));
  } catch { /* */ }
}

export function setupParametricFamilyPanel(): void {
  window.addEventListener("obs:open-family-sketch", () => {
    void import("./family-sketch-editor").then((m) => m.openFamilySketchEditor());
  });
  (window as Any).__obsOpenFamilySketch = () => {
    void import("./family-sketch-editor").then((m) => m.openFamilySketchEditor());
  };

  void import("./command-palette").then(({ registerCommand }) => {
    registerCommand({
      id: "family.creator",
      label: "Family Creator",
      category: "Families",
      hint: "Open the parametric family creator engine",
      run: () => openFamilyCreatorEngine(),
    });
    registerCommand({
      id: "family.sketch",
      label: "Family from sketch",
      category: "Families",
      hint: "Draw a profile and create a parametric family",
      run: () => {
        void import("./family-sketch-editor").then((m) => m.openFamilySketchEditor());
      },
    });
  }).catch(() => { /* palette optional at boot */ });

  const launch = document.createElement("button");
  launch.id = "obs-param-launch";
  launch.type = "button";
  launch.title = "Parametric Families (Ctrl+Shift+F)";
  launch.textContent = "FAM";
  launch.style.cssText =
    "position:fixed;left:168px;bottom:52px;z-index:10002;width:44px;height:40px;" +
    "border-radius:10px;border:1px solid #34d399;background:rgba(52,211,153,.14);" +
    "color:#6ee7b7;font:700 11px Inter,system-ui;cursor:pointer;" +
    "box-shadow:0 4px 16px rgba(0,0,0,.35);display:none;";
  launch.onclick = () => toggleParamFamilyPanel();
  document.body.appendChild(launch);

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === "F" || e.key === "f")) {
      const t = e.target as HTMLElement;
      if (t?.closest?.("input,textarea,[contenteditable]")) return;
      e.preventDefault();
      toggleParamFamilyPanel();
    }
  });

  void (async () => {
    try {
      const cp: Any = await import("./command-palette");
      cp.registerCommand?.({
        id: "parametric.familyPanel",
        label: "Parametric Families Panel",
        category: "Architecture",
        kbd: "Ctrl+Shift+F",
        run: () => toggleParamFamilyPanel(),
      });
    } catch { /* */ }
  })();

  (ctx.features as any).paramFamilyPanel = {
    open: openParamFamilyPanel,
    close: closeParamFamilyPanel,
    toggle: toggleParamFamilyPanel,
  };

  // Family bridge: a save in the Family Creator (or any other store
  // change) refreshes the open panel's family list live — the panel
  // sits open behind the creator modal, so without this a just-saved
  // family would not appear until the panel was toggled.
  // refreshFamilies only rebuilds the family select and preserves the
  // selection; it never touches the parameter inputs.
  try {
    familySvc().onChange?.(() => {
      if (panel) refreshFamilies();
    });
  } catch { /* the panel keeps its open-time refresh */ }

  console.log("[parametric-family-panel] ready - FAM button or Ctrl+Shift+F");
}
