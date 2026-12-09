/** BIM-style File application menu: commands + Recent Documents. */
import { promptLine, confirmDialog } from "../features/form-modal";
import * as THREE from "three";
import { ctx } from "../core/context";
import * as store from "../modules/projects/store";
import { getCurrentProject, saveProject, openProject, deleteProjectById, isDirty } from "../modules/projects/projects";
import { normalizeProjectDoc } from "../modules/projects/project-schema";
import { checkProjectDocIntegrity, stampProjectIntegrity } from "../modules/projects/project-integrity";
import { safeLoad, LegacyProjectJsonSchema } from "../core/safeLoad";
import { showHome } from "./home-screen";
import { captureThumbnail } from "../modules/issues/issues";
import { exportBCF } from "../modules/issues/bcf";
import { exportCostCsv } from "../features/cost-panel";
import { pickAndImport } from "../features/file-interop";
import { settingsBox } from "../features/importer";
import { exportFragFromMenu } from "../modules/export/frag";
import { uiAlert } from "../core/notify";
import { fmtDateTime } from "../core/region";
import { togglePlanView, isPlanViewVisible } from "../features/plan-view-panel";

const menu = document.createElement("div");
// The menu is a fixed overlay under the ribbon: it must never grow past the viewport,
// or the 2D Docs Zone items (Views → CAD, PDF → DWG, Print) end up clipped and
// unclickable on any screen shorter than the menu's content (~1290px). Bound the
// overlay to the viewport and let each column scroll inside it.
const MENU_MAX_H = "max-height:calc(100vh - 112px);max-height:calc(100dvh - 112px)";
menu.style.cssText = `position:fixed;top:100px;left:10px;width:760px;max-width:calc(100vw - 20px);${MENU_MAX_H};z-index:250;display:none;background:#1b1c26;border:1px solid #34353f;border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.6);color:#e2e8f0;font:12px system-ui,sans-serif;overflow:hidden`;
menu.addEventListener("mousedown", (e) => e.stopPropagation());

const BTN = "display:flex;align-items:center;gap:10px;width:100%;padding:9px 12px;background:transparent;color:#dbe2ea;border:none;border-radius:6px;cursor:pointer;font:500 12.5px system-ui,sans-serif;text-align:start";
const BTN_H = BTN + ";background:#24252f";
const SECTION = "font:700 10px system-ui,sans-serif;color:#64748b;text-transform:uppercase;letter-spacing:.6px;padding:10px 12px 4px";

/**
 * Green/red zone system — the File menu is partitioned the way the app is
 * partitioned: the 🟢 3D MODEL ZONE owns files/options/info for the model
 * world, the 🔴 2D DOCS ZONE owns the plan/sheets/P&ID/Print counterparts.
 */
type Zone = "3d" | "2d" | "app";
const ZONE_COLOR: Record<Zone, string> = { "3d": "#22c55e", "2d": "#ef4444", app: "#64748b" };

function zoneHeader(zone: Zone, text: string): HTMLElement {
  const h = document.createElement("div");
  const c = ZONE_COLOR[zone];
  h.style.cssText =
    `display:flex;align-items:center;gap:7px;margin:12px 8px 4px;padding:6px 10px;` +
    `border-radius:7px;border:1px solid ${c}44;background:${c}14;` +
    `font:700 10.5px system-ui,sans-serif;color:${c};text-transform:uppercase;letter-spacing:.8px`;
  h.innerHTML =
    `<span style="width:9px;height:9px;border-radius:50%;background:${c};box-shadow:0 0 6px ${c}88;flex:none"></span>` +
    `<span style="flex:1">${esc(text)}</span>` +
    `<span style="font:600 9px system-ui;color:${c};opacity:.75;border:1px solid ${c}55;border-radius:4px;padding:1px 5px">${zone === "3d" ? "3D" : zone === "2d" ? "2D" : "APP"}</span>`;
  h.title =
    zone === "3d"
      ? "Green zone — everything that acts on the 3D model world: files, options, history and model info"
      : zone === "2d"
        ? "Red zone — 2D documentation counterparts: floor plan, sheets, P&ID and print output"
        : "Application-level commands that leave a project";
  return h;
}

function zitem(zone: Zone, icon: string, label: string, onclick: () => void, hint = "", danger = false): HTMLElement {
  const b = item(icon, label, onclick, hint, danger);
  const c = ZONE_COLOR[zone];
  // item() resets cssText on hover — re-own the handlers so the zone accent survives.
  // Logical corner radii: the accent sits on the inline-start edge, so the
  // rounded corners are the inline-end ones (mirrors under dir="rtl").
  const accent = `;border-inline-start:2px solid ${zone === "app" ? "transparent" : c}55;border-start-start-radius:0;border-start-end-radius:6px;border-end-end-radius:6px;border-end-start-radius:0;margin-inline-start:8px`;
  const base = BTN + (danger ? ";color:#fca5a5" : "") + accent;
  const hover = BTN_H + (danger ? ";color:#fca5a5" : "") + accent;
  b.style.cssText = base;
  b.onmouseenter = () => (b.style.cssText = hover);
  b.onmouseleave = () => (b.style.cssText = base);
  return b;
}

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const uid = () => (crypto as any).randomUUID?.() ?? `p-${Date.now()}`;

let built = false;

function item(icon: string, label: string, onclick: () => void, hint = "", danger = false): HTMLElement {
  const b = document.createElement("button");
  b.style.cssText = BTN + (danger ? ";color:#fca5a5" : "");
  b.innerHTML = `<span style="width:20px;text-align:center;font-size:15px">${icon}</span><span style="flex:1">${esc(label)}</span>${hint ? `<span style="opacity:.45;font-size:10px">${esc(hint)}</span>` : ""}`;
  b.onmouseenter = () => (b.style.cssText = BTN_H + (danger ? ";color:#fca5a5" : ""));
  b.onmouseleave = () => (b.style.cssText = BTN + (danger ? ";color:#fca5a5" : ""));
  b.onclick = () => { closeFileMenu(); onclick(); };
  return b;
}

async function saveAs() {
  const cur = getCurrentProject();
  if (!cur) { uiAlert("No project is open."); return; }
  const name = await promptLine("Save project as", "Project name", `${cur.name} (copy)`);
  if (!name) return;
  await saveProject();
  const copy: any = JSON.parse(JSON.stringify(cur));
  copy.id = uid();
  copy.name = name;
  copy.createdAt = copy.updatedAt = Date.now();
  // The copy's checksum describes the original — stamp a fresh one
  // (repairing to the stored form first) so the copy opens verified.
  await stampProjectIntegrity(copy);
  const blobs = await store.getModelBlobs(cur.id);
  // Document + payloads in one transaction: the copy can never exist with
  // metadata whose model payloads were not written.
  await store.importProjectWithBlobs(copy, blobs, false);
  await openProject(copy.id);
}

function exportProjectJson() {
  const cur = getCurrentProject();
  if (!cur) { uiAlert("No project is open."); return; }
  void saveProject(true).then(() => {
    const blob = new Blob([JSON.stringify(getCurrentProject(), null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${cur.name.replace(/[^\w-]+/g, "_")}.obs.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  });
}

export function printView() {
  const url = captureThumbnail(1800);
  const w = window.open("", "_blank");
  if (!w) { uiAlert("Popup blocked — allow popups to print."); return; }
  w.document.write(`<html><head><title>Open BIM Studio — Print</title></head><body style="margin:0"><img src="${url}" style="width:100%" onload="window.print()"></body></html>`);
  w.document.close();
}

async function exportGlb() {
  const auxObjects: THREE.Object3D[] = (ctx.features as any).fileInterop?.getAuxObjects?.() ?? [];
  if (!ctx.fragments.list.size && !auxObjects.length) {
    uiAlert("Nothing to export — the scene is empty."); return;
  }
  try {
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    const g = new THREE.Group();
    for (const [, m] of ctx.fragments.list) g.add(m.object.clone(true));
    for (const o of auxObjects) g.add(o.clone(true));
    const cur = getCurrentProject();
    new (GLTFExporter as any).parse(g, (res: ArrayBuffer) => {
      const blob = new Blob([res], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `${(cur?.name ?? "scene").replace(/[^\w-]+/g, "_")}.glb`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 8000);
    }, (err: any) => { console.error(err); uiAlert("GLB export failed — see console."); }, { binary: true });
  } catch (err: any) { uiAlert(`GLB export failed: ${err?.message ?? err}`); }
}

async function importProjectFile() {
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".obs.json,.json";
  input.onchange = async () => {
    const f = input.files?.[0]; if (!f) return;
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error("Project JSON exceeds the 20 MB import limit.");
      const loaded = safeLoad(f.name, await f.text(), LegacyProjectJsonSchema, 20 * 1024 * 1024,
        { maxDepth: 64, maxNodes: 2_000_000 });
      if (!loaded.ok) {
        throw new Error(`Project JSON rejected (${loaded.error.stage}): ${loaded.error.issues.join("; ")}`);
      }
      // Stored checksum: a .obs.json export carries one — prove the
      // file's bytes hash to it before trusting the import. Checked on
      // the raw file doc, before normalization can change it.
      const raw = loaded.value;
      if ((await checkProjectDocIntegrity(raw)) === "mismatch") {
        throw new Error("The project file failed its integrity check — its stored checksum does not match its contents, so the file may be corrupted and was not imported.");
      }
      // The schema gate runs before the migration/normalization layer and before storage.
      const parsed = normalizeProjectDoc(raw);
      if (!parsed.ok) {
        throw new Error(`The file contains invalid project data and was not imported. ${parsed.fatal}` +
          (parsed.issues.length ? `\n· ${parsed.issues.join("\n· ")}` : ""));
      }
      // Normalization may change the doc — stamp a fresh checksum over
      // the stored form so the imported copy opens verified.
      await stampProjectIntegrity(parsed.doc);
      await store.putProject(parsed.doc);
      await openProject(parsed.doc.id);
    } catch (e: any) { uiAlert(`Open project file failed: ${e?.message ?? e}`); }
  };
  input.click();
}

function closeProject() {
  const go = () => showHome();
  if (isDirty()) {
    void confirmDialog("Close project", "Project has unsaved changes. Save before closing?").then((save) => {
      if (save) void saveProject(true).then(go); else go();
    });
  } else go();
}

function openOptions() {
  const ov = document.createElement("div");
  ov.style.cssText = "position:fixed;inset:0;z-index:300;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center";
  const card = document.createElement("div");
  card.style.cssText = "background:#1b1c26;border:1px solid #34353f;border-radius:10px;padding:16px;width:420px;max-height:80vh;overflow:auto;color:#e2e8f0;font:12px system-ui,sans-serif";
  const t = document.createElement("div");
  t.style.cssText = "display:flex;align-items:center;gap:8px;margin-bottom:10px";
  t.innerHTML =
    `<span style="width:10px;height:10px;border-radius:50%;background:#22c55e;box-shadow:0 0 6px #22c55e88;flex:none"></span>` +
    `<span style="font-weight:700;font-size:14px">Options</span>` +
    `<span style="font:600 9px system-ui;color:#22c55e;border:1px solid #22c55e55;background:#22c55e14;border-radius:4px;padding:2px 6px;text-transform:uppercase;letter-spacing:.6px">3D Model Zone</span>`;
  const close = document.createElement("button");
  close.textContent = "Close";
  close.style.cssText = "margin-top:10px;padding:7px 14px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:600";
  close.onclick = () => ov.remove();
  ov.onmousedown = (e) => { if (e.target === ov) ov.remove(); };
  card.append(t, settingsBox, close);
  ov.appendChild(card);
  document.body.appendChild(ov);
}

function build() {
  built = true;
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:0;min-height:380px";

  const openPid = () => { const svc = (ctx.features as any).pidModeler; if (svc?.toggle) svc.toggle(); else uiAlert("P&ID Modeler is still loading — try again in a moment."); };
  const openSheets = () => { const svc = (ctx.features as any).sheets2dPanel; if (svc?.toggle) svc.toggle(); else uiAlert("Sheets 2D is still loading — try again in a moment."); };

  const left = document.createElement("div");
  left.style.cssText = `width:320px;flex:none;border-inline-end:1px solid #24252f;padding:4px 6px 10px;${MENU_MAX_H};overflow-y:auto;overscroll-behavior:contain`;
  left.append(
    zoneHeader("3d", "3D Model Zone — files · options · info"),
    zitem("3d", "🆕", "New", () => showHome(), "Ctrl+N"),
    zitem("3d", "📂", "Open Project…", () => showHome()),
    zitem("3d", "🧬", "Open File… (any format)", () => pickAndImport(), "IFC · GLB · OBJ · FBX …"),
    zitem("3d", "📑", "Open Project File…", () => importProjectFile(), ".obs.json"),
    zitem("3d", "🔗", "Live IFC link…", () => { closeFileMenu(); void import("../features/live-ifc-link").then((m) => m.startLiveIfcLink()); }, "IFC file follows your edits"),
    zitem("3d", "💾", "Save", () => void saveProject(), "Ctrl+S"),
    zitem("3d", "📝", "Save As…", () => void saveAs()),
    zitem("3d", "🛟", "Recovery checkpoints…", () => void import("../features/project-recovery").then((m) => m.showProjectRecovery()), "restore an earlier state of this project"),
    zitem("3d", "🕰", "Model history…", () => void import("../modules/history/model-timeline").then((m) => m.showModelTimeline()), "timeline of versions, with restore"),
    zitem("3d", "🧊", "Scene → GLB", () => void exportGlb(), "3D mesh export"),
    zitem("3d", "🧱", "Model → FRAG (ThatOpen)", () => void exportFragFromMenu(), ".frag"),
    zitem("3d", "🖼", "Project → JSON", () => exportProjectJson(), "backup"),
    zitem("3d", "🌐", "Publish as web page…", () => { closeFileMenu(); void import("../modules/publish/publish-web").then((m) => m.publishAsWebPage()); }, "model + viewer as a static page"),
    zitem("3d", "🗣", "Issues → BCF", () => exportBCF()),
    zitem("3d", "🔍", "Review link…", () => void import("../modules/review/review-links").then((m) => m.createReviewLink()), "view-only link, markup returns as BCF"),
    zitem("3d", "💰", "Cost → CSV", () => exportCostCsv()),
    zitem("3d", "⚙️", "Options", () => openOptions(), "3D settings"),
    zoneHeader("2d", "2D Docs Zone — plan · sheets · print"),
    zitem("2d", "📐", "Floor Plan (2D)", () => { closeFileMenu(); togglePlanView(); }, isPlanViewVisible() ? "open — click to close" : "open the plan view"),
    zitem("2d", "🗂", "Sheets 2D", () => { closeFileMenu(); openSheets(); }, "production drawing sheets"),
    zitem("2d", "🏭", "P&ID Modeler", () => { closeFileMenu(); openPid(); }, "2D process diagram"),
    zitem("2d", "📐", "Views → CAD (DWG / DXF)…", () => { closeFileMenu(); void import("../features/export-cad-views").then((m) => m.openExportCadDialog()); }, "plan · section · elevation → CAD"),
    zitem("2d", "📄", "PDF → DWG…", () => { closeFileMenu(); void import("../features/pdf-to-dwg").then((m) => m.openPdfToDwg()); }, "vector PDF → DWG / DXF"),
    zitem("2d", "🖨", "Print…", () => printView(), "2D output"),
    zoneHeader("app", "Application"),
    zitem("app", "🚪", "Close", () => closeProject()),
    zitem("app", "⏻", "Exit", () => closeProject()),
  );

  const right = document.createElement("div");
  right.style.cssText = `flex:1;padding:10px 12px;overflow:auto;${MENU_MAX_H}`;
  const rl = Object.assign(document.createElement("div"), { style: SECTION, textContent: "Recent Documents" });
  const list = document.createElement("div");
  list.id = "obs-filemenu-recent";
  list.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-top:4px";
  right.append(rl, list);

  row.append(left, right);
  menu.appendChild(row);
}

async function renderRecents() {
  // Recent Documents are 3D-model files — the header carries the zone dot.
  const list = menu.querySelector("#obs-filemenu-recent") as HTMLElement;
  if (!list) return;
  list.innerHTML = `<div style="opacity:.5;padding:8px">Loading…</div>`;
  const docs = (await store.listProjectDocs()).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
  list.innerHTML = "";
  if (!docs.length) {
    list.innerHTML = `<div style="opacity:.5;padding:10px;border:1px dashed #34353f;border-radius:8px;text-align:center">Files you open will show up here.</div>`;
    return;
  }
  for (const doc of docs) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px 10px;background:#171821;border:1px solid #24252f;border-radius:7px;cursor:pointer";
    const info = document.createElement("div");
    info.style.cssText = "flex:1;min-width:0";
    info.innerHTML = `<div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">📄 ${esc(doc.name)}</div>
      <div style="opacity:.5;font-size:10px">${doc.elements?.length ?? 0} objects · ${doc.models?.length ?? 0} model(s) · ${fmtDateTime(doc.updatedAt)}</div>`;
    const open = document.createElement("button");
    open.textContent = "Open";
    open.style.cssText = "padding:4px 10px;background:#2563eb;color:#fff;border:none;border-radius:5px;cursor:pointer;font-size:10px;font-weight:600";
    open.onclick = (e) => { e.stopPropagation(); closeFileMenu(); void openProject(doc.id); };
    const del = document.createElement("button");
    del.textContent = "🗑";
    del.style.cssText = "padding:4px 8px;background:#2a2a3a;border:1px solid #3a3a4a;border-radius:5px;cursor:pointer;font-size:10px";
    del.onclick = async (e) => {
      e.stopPropagation();
      if (!(await confirmDialog("Remove from Recent Documents", `Remove "${doc.name}" from Recent Documents?`))) return;
      await deleteProjectById(doc.id);
      void renderRecents();
    };
    row.onclick = () => { closeFileMenu(); void openProject(doc.id); };
    row.append(info, open, del);
    list.appendChild(row);
  }
}

export function toggleFileMenu() {
  menu.style.display === "block" ? closeFileMenu() : openFileMenu();
}
export function isFileMenuVisible() { return menu.style.display === "block"; }
export function openFileMenu() {
  if (!built) build();
  void renderRecents();
  menu.style.display = "block";
}
export function closeFileMenu() { menu.style.display = "none"; }

export function setupFileMenu() {
  document.body.appendChild(menu);
  window.addEventListener("mousedown", (e) => {
    if (menu.style.display === "block" && !menu.contains(e.target as Node)) closeFileMenu();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeFileMenu();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); pickAndImport(); }
  });
  ctx.features.fileMenu = { toggle: toggleFileMenu, open: openFileMenu, close: closeFileMenu };
}