/**
 * Export > CAD Formats — turns the project's plan / section / elevation views into DXF or DWG drawings
 * (the Revit "Export > CAD Formats > DWG/DXF" workflow). One view → one file; several → a ZIP of files.
 */
import { listViews, getView, createView, updateView } from "../modules/views/store";
import { defaultElevationOrigin } from "../modules/views/elevation-marker";
import type { ViewDef } from "../modules/views/types";
import { sceneToDxfDocument, cadFileName, SCENE_LAYER_NAMES, type CadUnits } from "../modules/export/view-to-cad";
import { zipStore, type ZipFile } from "../modules/export/zip-store";
import { writeDxf, DWG_VERSIONS, DEFAULT_DWG_VERSION, type DwgVersionCode } from "../modules/drawings/dxf-writer";
import { getLevels, getElements, getSelectedIds } from "./authoring";
import { meshesToDxf3d, layerForElementType, layerForIfcCategory, type MeshInput } from "../modules/export/model-to-dxf3d";
import { ctx } from "../core/context";
import { fmtNumber } from "../core/region";
import { registerCommand } from "./command-palette";
import { getCadLayerMapping } from "../modules/sheets/sheets";
import { elementCategoryResolver } from "./sheet-cad-export-panel";
import { fillPatternsStore } from "../modules/fill-patterns/store";
import { uiAlert } from "../core/notify";

const EXPORTABLE = new Set(["plan", "rcp", "section", "elevation"]);

export interface CadExportRequest {
  viewIds: string[];
  format: "dxf" | "dwg";
  units: CadUnits;
  layerPrefix: string;
  dwgVersion: DwgVersionCode;
  include: Record<string, boolean>;
  title: boolean;
}

export interface CadExportResult { files: ZipFile[]; notes: string[] }

/** Build the files for a request (no download). */
export async function buildCadExport(req: CadExportRequest): Promise<CadExportResult> {
  const { sceneForView } = await import("../modules/export/batch-plotter");
  const files: ZipFile[] = [];
  const notes: string[] = [];
  const used = new Set<string>();
  for (const id of req.viewIds) {
    const view = getView(id);
    if (!view || !EXPORTABLE.has(view.kind)) { notes.push(`Skipped ${view?.name ?? id}: this view type cannot be exported.`); continue; }
    const scene = await sceneForView(id);
    const { doc, stats } = sceneToDxfDocument(scene, {
      units: req.units, layerPrefix: req.layerPrefix, scale: view.scale,
      include: req.include as any, title: req.title ? view.name : null,
      // Category layers from the project CAD layer mapping (Batch 8
      // Wave 2), the same table sheet export uses.
      mapping: getCadLayerMapping(),
      categoryOf: elementCategoryResolver(),
      userPatterns: fillPatternsStore.list(),
    });
    if (!stats.entities) { notes.push(`${view.name}: the view is empty (no geometry), so no file was written.`); continue; }
    const skipped = Object.entries(stats.skipped).map(([k, n]) => `${n} ${k}`).join(", ");
    if (skipped) notes.push(`${view.name}: skipped ${skipped}.`);
    if (stats.unmapped.length) notes.push(`${view.name}: unmapped categories on the Unmapped layer: ${stats.unmapped.join(", ")}.`);
    if (stats.hatchUnknown.length) notes.push(`${view.name}: hatch patterns written by name only (unknown pattern): ${stats.hatchUnknown.join(", ")}.`);
    if (stats.hatchApproximated.length) notes.push(`${view.name}: hatch motifs approximated by line families: ${stats.hatchApproximated.join(", ")}.`);
    const dxf = writeDxf(doc, { version: req.dwgVersion });
    if (req.format === "dxf") {
      files.push({ name: cadFileName(view.name, "dxf", used), data: new TextEncoder().encode(dxf) });
    } else {
      const { exportDxfToDwg } = await import("../modules/drawings/acad-engine");
      files.push({ name: cadFileName(view.name, "dwg", used), data: await exportDxfToDwg(dxf) });
    }
  }
  return { files, notes };
}

/** Collect the authored elements' visible meshes from the 3D scene, grouped on layers by element type. */
export function collectModelMeshes(opts: { selectedOnly: boolean; visibleOnly: boolean }): { meshes: MeshInput[]; elements: number } {
  const ctx: any = (window as any).__OBS_CTX__;
  const scene = ctx?.world?.scene?.three;
  if (!scene) return { meshes: [], elements: 0 };
  const types = new Map<string, string>(getElements().map((e: any) => [e.id, e.type]));
  const selected = new Set<string>(getSelectedIds());
  const meshes: MeshInput[] = [];
  const seen = new Set<string>();
  scene.updateMatrixWorld(true);
  scene.traverse((o: any) => {
    if (!o.isMesh || !o.geometry || o.isInstancedMesh) return;
    let id: string | undefined; let visible = true;
    for (let p = o; p; p = p.parent) { if (id === undefined && p.userData?.elementId) id = p.userData.elementId; if (p.visible === false) visible = false; }
    if (!id || !types.has(id)) return;
    if (opts.visibleOnly && !visible) return;
    if (opts.selectedOnly && !selected.has(id)) return;
    const pos = o.geometry.getAttribute("position");
    if (!pos) return;
    seen.add(id);
    meshes.push({ layer: layerForElementType(types.get(id)), positions: pos.array as ArrayLike<number>, index: o.geometry.index ? (o.geometry.index.array as ArrayLike<number>) : null, matrix: o.matrixWorld.elements });
  });
  return { meshes, elements: seen.size };
}

/** Triangle cap for the IFC export so a huge federation cannot exhaust the browser; the dialog reports when it is hit. */
export const IFC_EXPORT_TRIANGLE_CAP = 4_000_000;

/**
 * World-space meshes of every loaded IFC/Fragments model, one MeshInput per element, layered by IFC entity.
 * Uses the same extractor as the Native Twin conversion (getItemsGeometry with the model-world decision).
 */
export async function collectIfcMeshes(onProgress?: (done: number, total: number) => void): Promise<{ meshes: MeshInput[]; elements: number; failed: number; capped: boolean }> {
  const { extractElementGeometry } = await import("../modules/native-twin/geometry-extract");
  const meshes: MeshInput[] = [];
  let elements = 0, failed = 0, tris = 0, capped = false;
  const models = Array.from((ctx as any).fragments?.list ?? []) as Array<[string, any]>;
  for (const [modelId, model] of models) {
    let ids: number[] = [];
    try { ids = (await model.getItemsIdsWithGeometry()) ?? []; } catch { continue; }
    const catBy = new Map<number, string>();
    try {
      const cats = await model.getItemsOfCategories([/.+/]);
      for (const [c, list] of Object.entries(cats ?? {})) for (const id of (list as number[]) ?? []) catBy.set(id, c);
    } catch { /* layer falls back to A-MODL */ }
    const BATCH = 12;
    for (let i = 0; i < ids.length && !capped; i += BATCH) {
      const slice = ids.slice(i, i + BATCH);
      const results = await Promise.all(slice.map((id) => extractElementGeometry(model, id, modelId).catch(() => null)));
      results.forEach((r, j) => {
        if (!r || !r.ok || !r.tris.length) { failed++; return; }
        const pos = new Float32Array(r.tris.length * 9);
        r.tris.forEach((t, k) => pos.set(t, k * 9));
        tris += r.tris.length; elements++;
        meshes.push({ layer: layerForIfcCategory(catBy.get(slice[j])), positions: pos, index: null, matrix: null });
      });
      if (tris >= IFC_EXPORT_TRIANGLE_CAP) capped = true;
      onProgress?.(Math.min(i + BATCH, ids.length), ids.length);
    }
  }
  return { meshes, elements, failed, capped };
}

function download(name: string, bytes: Uint8Array, type: string): void {
  const buf = new ArrayBuffer(bytes.byteLength); new Uint8Array(buf).set(bytes);
  const url = URL.createObjectURL(new Blob([buf], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Create a plan per level and the four elevations when the project has no exportable views yet. */
export function createStandardViews(): number {
  let n = 0;
  const levels = getLevels();
  const list = levels.length ? levels : [{ id: "level-0", name: "Level 0", elevation: 0 }];
  for (const lv of list) {
    const v = createView("plan", `Plan - ${lv.name}`, "ARC");
    updateView(v.id, { plan: { ...v.plan!, levelId: lv.id, levelElevation: lv.elevation } }); n++;
  }
  for (const d of ["north", "south", "east", "west"] as const) {
    const v = createView("elevation", `Elevation - ${d[0].toUpperCase()}${d.slice(1)}`, "ARC");
    // Origin on the viewer's side for this direction — overwriting
    // direction alone left every elevation standing at the south
    // default [0, 3, 15] (Batch 3 Wave 2).
    updateView(v.id, { elevation: { ...v.elevation!, direction: d, origin: defaultElevationOrigin(d) } }); n++;
  }
  return n;
}

export function openExportCadDialog(): void {
  document.getElementById("obs-export-cad")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "obs-export-cad";
  overlay.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.65);display:flex;align-items:center;justify-content:center";
  const card = document.createElement("div");
  card.setAttribute("role", "dialog"); card.setAttribute("aria-label", "Export CAD formats");
  card.style.cssText = "background:#1e293b;color:#f8fafc;border-radius:12px;width:640px;max-width:95vw;max-height:88vh;overflow:auto;padding:18px 20px;font:13px system-ui;box-shadow:0 20px 50px rgba(0,0,0,.5)";
  overlay.appendChild(card);
  const inp = "background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:6px;padding:5px 8px;font:12px system-ui";

  const render = () => {
    const views = listViews().filter((v) => EXPORTABLE.has(v.kind));
    const layerChecks = (Object.keys(SCENE_LAYER_NAMES) as Array<keyof typeof SCENE_LAYER_NAMES>)
      .map((k) => `<label style="display:inline-flex;gap:4px;margin-inline-end:10px"><input type="checkbox" data-layer="${k}" checked> ${SCENE_LAYER_NAMES[k].name}</label>`).join("");
    card.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center"><h2 style="margin:0;font-size:16px">Export › CAD Formats</h2><button data-close style="${inp};cursor:pointer">✕</button></div>
      <p style="opacity:.75;margin:6px 0 12px">Export plan, section and elevation views as DXF or DWG drawings, one file per view.</p>
      <div style="font-weight:600;margin-bottom:4px">Views to export</div>
      ${views.length ? `<div style="max-height:190px;overflow:auto;border:1px solid #334155;border-radius:6px;padding:6px">${views.map((v: ViewDef) =>
        `<label style="display:flex;gap:8px;padding:3px 2px"><input type="checkbox" data-view="${v.id}" checked> <span>${esc(v.name)}</span><span style="opacity:.55;margin-inline-start:auto">${v.kind} · 1:${v.scale}</span></label>`).join("")}</div>` :
        `<div style="padding:12px;border:1px dashed #475569;border-radius:6px;text-align:center">This project has no plan, section or elevation views yet.<br><button data-make style="${inp};margin-top:8px;cursor:pointer">Create a plan per level + 4 elevations</button></div>`}
      <div style="display:grid;grid-template-columns:auto 1fr;gap:8px 12px;align-items:center;margin-top:14px">
        <label>Format</label><select data-format style="${inp}"><option value="dwg">DWG (AutoCAD drawing)</option><option value="dxf">DXF (exchange format)</option></select>
        <label>DWG / DXF version</label><select data-version style="${inp}">${DWG_VERSIONS.map((v) => `<option value="${v.code}" ${v.code === DEFAULT_DWG_VERSION ? "selected" : ""}>${v.label}</option>`).join("")}</select>
        <label>Units</label><select data-units style="${inp}"><option value="mm">Millimetres</option><option value="m">Metres</option></select>
        <label>Layer prefix</label><input data-prefix style="${inp}" placeholder="optional, e.g. ARC-" maxlength="20">
        <label>Scene layers</label><div>${layerChecks}<div style="opacity:.65;margin-top:4px">CAD layers come from the project layer mapping (Export: CAD Layer Mapping): category layers for model/annotation ink, scene-band layers for uncategorised ink.</div></div>
        <label>View title</label><label><input type="checkbox" data-title checked> Add the view name and scale under the drawing</label>
      </div>
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid #334155">
        <div style="font-weight:600;margin-bottom:4px">3D model → DXF / DWG (3D faces)</div>
        <div style="opacity:.75;margin-bottom:6px">The authored 3D model as 3DFACE triangles on layers by element type (wall, slab, column…), Z up. Uses the units above. DXF or DWG.</div>
        <label style="margin-inline-end:12px"><input type="checkbox" data-3d-sel> Selected elements only</label>
        <label style="margin-inline-end:12px"><input type="checkbox" data-3d-vis checked> Visible only</label>
        <label style="margin-inline-end:12px" title="Every geometric element of the loaded IFC / Revit models (all of them; the selected/visible filters apply to authored elements only)"><input type="checkbox" data-3d-ifc checked> Include imported IFC models</label>
        <label style="margin-inline-end:12px">Format <select data-3d-fmt style="${inp}"><option value="dxf">DXF</option><option value="dwg">DWG</option></select></label>
        <button data-go3d style="${inp};cursor:pointer">Export 3D model</button>
      </div>
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid #334155">
        <div style="font-weight:600;margin-bottom:4px">Current 3D view → 2D lines (hidden lines removed)</div>
        <div style="opacity:.75;margin-bottom:6px">Draws the model as you see it now (the camera you are using) as 2D linework: outlines and sharp edges, with edges behind other geometry removed. Layers follow the 3D export. Uses the units above.</div>
        <label style="margin-inline-end:12px"><input type="checkbox" data-hl-hidden> Also keep hidden edges (dashed layers)</label>
        <label style="margin-inline-end:12px">Format <select data-hl-fmt style="${inp}"><option value="dxf">DXF</option><option value="dwg">DWG</option></select></label>
        <button data-gohl style="${inp};cursor:pointer">Export current view as lines</button>
      </div>
      <div data-msg style="min-height:18px;margin-top:12px;font-size:12px;white-space:pre-wrap"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:8px">
        <button data-close style="${inp};cursor:pointer">Cancel</button>
        <button data-go style="background:#2563eb;color:#fff;border:0;border-radius:6px;padding:7px 16px;font:600 12px system-ui;cursor:pointer" ${views.length ? "" : "disabled"}>Export</button>
      </div>`;
    const q = <T extends Element>(s: string) => card.querySelector(s) as T;
    card.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => overlay.remove()));
    q<HTMLButtonElement>("[data-gohl]").addEventListener("click", async () => {
      const msg = q<HTMLElement>("[data-msg]"), btn = q<HTMLButtonElement>("[data-gohl]");
      btn.disabled = true; msg.style.color = "#cbd5e1"; msg.textContent = "Collecting geometry…";
      try {
        const cam = (ctx as any).world?.camera?.three as any;
        if (!cam) throw new Error("No 3D camera is available.");
        cam.updateMatrixWorld(true);
        let meshes = collectModelMeshes({ selectedOnly: false, visibleOnly: true }).meshes;
        const ifc = await collectIfcMeshes((d, t) => { msg.textContent = `Reading imported models… ${d}/${t}`; });
        meshes = meshes.concat(ifc.meshes);
        if (!meshes.length) { msg.style.color = "#fbbf24"; msg.textContent = "No 3D geometry to export."; return; }
        // Distance from the eye to the middle of the model sizes a perspective drawing at that depth.
        const eye = cam.getWorldPosition(new (cam.position.constructor)());
        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (const m of meshes) { const P = m.positions; const mat = m.matrix; for (let i = 0; i + 2 < P.length; i += Math.max(3, Math.floor(P.length / 300 / 3) * 3)) { const x = P[i], y = P[i + 1], z = P[i + 2]; if (mat) { sx += mat[0] * x + mat[4] * y + mat[8] * z + mat[12]; sy += mat[1] * x + mat[5] * y + mat[9] * z + mat[13]; sz += mat[2] * x + mat[6] * y + mat[10] * z + mat[14]; } else { sx += x; sy += y; sz += z; } cnt++; } }
        const distance = cnt ? Math.hypot(sx / cnt - eye.x, sy / cnt - eye.y, sz / cnt - eye.z) : 10;
        const { hiddenLineProject, hlrToDxf } = await import("../modules/export/hidden-line");
        const unitsScale = q<HTMLSelectElement>("[data-units]").value === "mm" ? 1000 : 1;
        msg.textContent = "Removing hidden lines…";
        await new Promise((r) => setTimeout(r, 30));
        const res = hiddenLineProject(meshes, { view: cam.matrixWorldInverse.elements, proj: cam.projectionMatrix.elements, distance }, { width: 1600, includeHidden: q<HTMLInputElement>("[data-hl-hidden]").checked, unitsScale });
        const { dxf, lines, layers } = hlrToDxf(res);
        if (!lines) { msg.style.color = "#fbbf24"; msg.textContent = "Nothing is in front of the camera, so no lines were written. Frame the model (press F) and try again."; return; }
        const dwg = q<HTMLSelectElement>("[data-hl-fmt]").value === "dwg";
        if (dwg) { const { exportDxfToDwg } = await import("../modules/drawings/acad-engine"); download("openbimstudio-view-lines.dwg", await exportDxfToDwg(dxf), "application/acad"); }
        else download("openbimstudio-view-lines.dxf", new TextEncoder().encode(dxf), "application/dxf");
        msg.style.color = "#86efac";
        msg.textContent = `Exported ${fmtNumber(lines)} lines on ${layers.length} layer(s) from the ${res.stats.perspective ? "perspective" : "orthographic"} view.` + (res.stats.droppedNearPlane ? `\n${fmtNumber(res.stats.droppedNearPlane)} triangle(s) crossing the camera were clipped at a 2 cm near plane.` : "") + (ifc.capped ? "\nImported models were capped; export a section for the rest." : "") + "\nHidden-line removal is sampled at about 1/1600 of the view width, and perspective views are sized at the model's distance.";
      } catch (e) { msg.style.color = "#fca5a5"; msg.textContent = "View export failed: " + (e instanceof Error ? e.message : String(e)); }
      finally { btn.disabled = false; }
    });
    q<HTMLButtonElement>("[data-go3d]").addEventListener("click", async () => {
      const msg = q<HTMLElement>("[data-msg]"), btn = q<HTMLButtonElement>("[data-go3d]");
      btn.disabled = true;
      try {
        const selOnly = q<HTMLInputElement>("[data-3d-sel]").checked;
        const authored = collectModelMeshes({ selectedOnly: selOnly, visibleOnly: q<HTMLInputElement>("[data-3d-vis]").checked });
        let meshes = authored.meshes, elements = authored.elements, ifcNote = "";
        if (q<HTMLInputElement>("[data-3d-ifc]").checked && !selOnly) {
          msg.style.color = "#cbd5e1"; msg.textContent = "Reading imported models…";
          const ifc = await collectIfcMeshes((d, t) => { msg.textContent = `Reading imported models… ${d}/${t}`; });
          meshes = meshes.concat(ifc.meshes); elements += ifc.elements;
          if (ifc.elements || ifc.failed) ifcNote = `\nImported models: ${ifc.elements} element(s) exported` + (ifc.failed ? `, ${ifc.failed} without readable geometry` : "") + (ifc.capped ? `. Stopped at ${fmtNumber(IFC_EXPORT_TRIANGLE_CAP)} triangles; export a section of the model for the rest.` : ".");
        } else if (selOnly) ifcNote = "\nSelected-only applies to authored elements; imported models were not included.";
        const r = meshesToDxf3d(meshes, { units: q<HTMLSelectElement>("[data-units]").value as CadUnits, layerPrefix: q<HTMLInputElement>("[data-prefix]").value.replace(/[^A-Za-z0-9_\-$]/g, "").slice(0, 20) });
        if (!r.faces) { msg.style.color = "#fbbf24"; msg.textContent = "No 3D elements to export." + ifcNote; return; }
        const asDwg = q<HTMLSelectElement>("[data-3d-fmt]").value === "dwg";
        let dwgNote = "";
        if (asDwg) {
          msg.textContent = "Converting to DWG…";
          const { exportDxfToDwg, parseWithAcadEngine } = await import("../modules/drawings/acad-engine");
          const bytes = await exportDxfToDwg(r.dxf);
          download("openbimstudio-model-3d.dwg", bytes, "application/acad");
          // Re-read what was written so the message reports what actually survived the conversion.
          const back = await parseWithAcadEngine(bytes, "openbimstudio-model-3d.dwg").catch(() => null);
          dwgNote = back ? `\nDWG re-read: ${fmtNumber(back.entityCount)} entities (${back.version}).` : "\nDWG written; it could not be re-read here to verify its contents.";
        } else download("openbimstudio-model-3d.dxf", new TextEncoder().encode(r.dxf), "application/dxf");
        msg.style.color = "#86efac";
        msg.textContent = `Exported ${fmtNumber(r.faces)} 3D faces from ${elements} element(s) on ${Object.keys(r.byLayer).length} layer(s).` + (r.skippedDegenerate ? `\n${r.skippedDegenerate} degenerate triangle(s) skipped.` : "") + dwgNote + ifcNote;
      } catch (e) { msg.style.color = "#fca5a5"; msg.textContent = "3D export failed: " + (e instanceof Error ? e.message : String(e)); }
      finally { btn.disabled = false; }
    });
    q<HTMLButtonElement>("[data-make]")?.addEventListener("click", () => { createStandardViews(); render(); });
    q<HTMLButtonElement>("[data-go]").addEventListener("click", async () => {
      const msg = q<HTMLElement>("[data-msg]"), go = q<HTMLButtonElement>("[data-go]");
      const ids = Array.from(card.querySelectorAll<HTMLInputElement>("[data-view]:checked")).map((c) => c.dataset.view!);
      if (!ids.length) { msg.style.color = "#fbbf24"; msg.textContent = "Select at least one view."; return; }
      const include: Record<string, boolean> = {};
      card.querySelectorAll<HTMLInputElement>("[data-layer]").forEach((c) => { include[c.dataset.layer!] = c.checked; });
      const req: CadExportRequest = {
        viewIds: ids, format: q<HTMLSelectElement>("[data-format]").value as "dxf" | "dwg", units: q<HTMLSelectElement>("[data-units]").value as CadUnits,
        layerPrefix: q<HTMLInputElement>("[data-prefix]").value.replace(/[^A-Za-z0-9_\-$]/g, "").slice(0, 20),
        dwgVersion: q<HTMLSelectElement>("[data-version]").value as DwgVersionCode, include, title: q<HTMLInputElement>("[data-title]").checked,
      };
      go.disabled = true; msg.style.color = "#cbd5e1"; msg.textContent = "Exporting…";
      try {
        const r = await buildCadExport(req);
        if (!r.files.length) { msg.style.color = "#fbbf24"; msg.textContent = r.notes.join("\n") || "Nothing to export."; return; }
        if (r.files.length === 1) download(r.files[0].name, r.files[0].data, req.format === "dwg" ? "application/acad" : "application/dxf");
        else download("openbimstudio-cad-export.zip", zipStore(r.files), "application/zip");
        msg.style.color = "#86efac";
        msg.textContent = `Exported ${r.files.length} ${req.format.toUpperCase()} file(s)${r.files.length > 1 ? " in a ZIP" : ""}.` + (r.notes.length ? "\n" + r.notes.join("\n") : "");
      } catch (e) {
        msg.style.color = "#fca5a5"; msg.textContent = "Export failed: " + (e instanceof Error ? e.message : String(e));
      } finally { go.disabled = false; }
    });
  };
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  overlay.addEventListener("pointerdown", (e) => { if (e.target === overlay) overlay.remove(); });
  overlay.addEventListener("keydown", (e) => { if (e.key === "Escape") overlay.remove(); });
  render();
  document.body.appendChild(overlay);
}

export function setupExportCadViews(): void {
  registerCommand({ id: "export.cad_views", label: "Export: Views to CAD (DWG / DXF)", category: "Export", hint: "Export plan, section and elevation views as DWG or DXF, like Revit's Export > CAD Formats", run: () => { try { openExportCadDialog(); } catch (e) { uiAlert("Export CAD failed: " + (e instanceof Error ? e.message : String(e))); } } });
}
