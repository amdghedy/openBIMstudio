/**
 * Saved views — named camera positions.
 *
 * Batch 1b design: with a project open, a saved view IS a kind-"3d"
 * ViewDef carrying its camera (modules/views/camera-views.ts), so it
 * travels in the project document, lists under Project Browser →
 * 3D Views and in the Views panel, and can be placed on a sheet
 * (where it stays the honest empty-viewport placeholder — no 2D
 * generator, no faked raster). This panel is a camera-focused
 * front-end over those ViewDefs: save current, restore, update
 * camera, rename/duplicate/delete all delegate to the view store.
 *
 * Legacy localStorage views (`obs.saved-views.<projectId>`) are
 * imported once per project into kind-"3d" ViewDefs
 * (migrateLegacySavedViews): deterministic ids + a migrated-ids
 * marker make it idempotent, the localStorage copy is kept
 * untouched as the pre-migration record, and the import is marked
 * dirty for autosave via PROJECT_DATA_MIGRATED_EVENT. With NO
 * project open there is no document to travel in, so the panel
 * keeps the old behaviour against the `__global__` localStorage
 * list — labelled as such in the panel, never silently mixed into
 * a project.
 */
import { promptLine } from "./form-modal";
import { readControlsTarget } from "../core/controls-target";
import * as THREE from "three";
import { ctx } from "../core/context";
import { isCadHotkeyOwnerActive } from "../core/cad-hotkey-ownership";
import { getProjection, setProjection, updateClipping } from "./camera-tools";
import { getCurrentProject, onProjectChanged } from "../modules/projects/projects";
import { PROJECT_DATA_MIGRATED_EVENT } from "../modules/projects/module-state";
import { readDocumentationOwner } from "../modules/documentation/documentation-persistence";
import {
  addView, bootViewsStore, deleteView as deleteStoredView,
  duplicateView as duplicateStoredView, getView, listViews,
  updateView, uniqueViewName,
} from "../modules/views/store";
import {
  cameraViewAsSavedView, cameraViewDef, planSavedViewMigration,
  validateCameraConfig, type LegacySavedView,
} from "../modules/views/camera-views";
import type { CameraViewConfig, ViewDef } from "../modules/views/types";
import { syncOrthoZoom } from "../core/ortho-zoom";
import { fmtDateTime } from "../core/region";
import { safeLoad, SavedViewsSchema } from "../core/safeLoad";
import { uiAlert } from "../core/notify";

/* ═════════════════════════════════════════════════════════════════════════
   Types + legacy storage
   ═════════════════════════════════════════════════════════════════════════ */
export type SavedView = LegacySavedView;

const STORAGE_PREFIX = "obs.saved-views.";
const MIGRATED_PREFIX = "obs.saved-views.migrated.";

function storageKey(): string {
  const p = getCurrentProject();
  return STORAGE_PREFIX + (p?.id ?? "__global__");
}

/** The legacy localStorage list for the current scope (read-only here). */
function loadLegacyViews(): SavedView[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return [];
    const loaded = safeLoad("saved views", raw, SavedViewsSchema, 256 * 1024);
    return loaded.ok ? loaded.value as SavedView[] : [];
  } catch { return []; }
}

function persistLegacyViews(list: SavedView[]): void {
  try { localStorage.setItem(storageKey(), JSON.stringify(list)); } catch { /* */ }
}

function loadMigratedIds(projectId: string): string[] {
  try {
    const raw = localStorage.getItem(MIGRATED_PREFIX + projectId);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string")
      : [];
  } catch { return []; }
}

function persistMigratedIds(projectId: string, ids: string[]): void {
  try {
    localStorage.setItem(MIGRATED_PREFIX + projectId, JSON.stringify([...new Set(ids)]));
  } catch { /* marker loss is covered by the deterministic-id guard */ }
}

/* ═════════════════════════════════════════════════════════════════════════
   Migration: legacy localStorage → kind-"3d" ViewDefs (once per project)
   ═════════════════════════════════════════════════════════════════════════ */
export interface SavedViewMigrationResult {
  /** ViewDefs added by this run. */
  imported: number;
  /** Legacy ids already imported by an earlier run. */
  alreadyMigrated: number;
  /** Legacy ids skipped as malformed (kept in localStorage, reported). */
  invalid: string[];
}

/**
 * Import this project's legacy saved views into the view store.
 * Idempotent (marker + deterministic ids, see camera-views.ts);
 * the localStorage list is kept untouched. Returns null when no
 * project is open, or when the documentation mirror does not yet
 * belong to this project: ownership is stamped by documentation
 * restore (open), reset (create) and save (adopt), so requiring
 * the stamp to name this project keeps the import out of the
 * previous project's views mid-hydration — importing then would
 * lose it when the restore lands, with the marker already set.
 * The project-changed hook and every list call retry, so a
 * deferred import lands once ownership does.
 */
let migrating = false;
const warnedInvalid = new Set<string>();
export function migrateLegacySavedViews(): SavedViewMigrationResult | null {
  // Reentrancy guard: addView below marks the project dirty, whose
  // notify re-enters the project-changed hook — without this, the
  // inner run would import the remaining views and the outer loop
  // would then add its planned copies a second time.
  if (migrating) return null;
  const project = getCurrentProject();
  if (!project) return null;
  if (readDocumentationOwner() !== project.id) return null;
  migrating = true;
  try {
    return migrateLegacySavedViewsInner(project.id);
  } finally {
    migrating = false;
  }
}

function migrateLegacySavedViewsInner(projectId: string): SavedViewMigrationResult {
  const project = { id: projectId };
  const legacy = loadLegacyViews();
  if (!legacy.length) return { imported: 0, alreadyMigrated: 0, invalid: [] };
  try { bootViewsStore(); } catch { /* store may already be booted */ }
  const marker = loadMigratedIds(project.id);
  const plan = planSavedViewMigration(legacy, listViews(), marker);
  for (const def of plan.toAdd) addView(def);
  if (plan.toAdd.length || plan.alreadyMigrated.length) {
    // Record every legacy id now represented in the document, so a
    // migrated view the user deletes is not resurrected next open.
    // Invalid entries stay unmarked (reported once per session
    // below), never silently forgotten or half-imported.
    const represented = new Set([
      ...marker,
      ...plan.alreadyMigrated,
      ...legacy
        .filter((v) => !plan.invalid.includes(v.id))
        .map((v) => v.id),
    ]);
    persistMigratedIds(project.id, [...represented]);
  }
  const freshInvalid = plan.invalid.filter(
    (id) => !warnedInvalid.has(`${project.id}:${id}`),
  );
  if (freshInvalid.length) {
    for (const id of freshInvalid) warnedInvalid.add(`${project.id}:${id}`);
    console.warn(
      `[saved-views] ${freshInvalid.length} legacy saved view(s) were malformed and not imported: ${freshInvalid.join(", ")}`,
    );
  }
  if (plan.toAdd.length) {
    console.info(
      `[saved-views] imported ${plan.toAdd.length} legacy saved view(s) as 3D views in the project document`,
    );
    try {
      window.dispatchEvent(new CustomEvent(PROJECT_DATA_MIGRATED_EVENT, {
        detail: { projectId: project.id, kind: "saved-views" },
      }));
    } catch { /* */ }
    renderPanel();
  }
  return {
    imported: plan.toAdd.length,
    alreadyMigrated: plan.alreadyMigrated.length,
    invalid: plan.invalid,
  };
}

/* ═════════════════════════════════════════════════════════════════════════
   Camera capture / restore
   ═════════════════════════════════════════════════════════════════════════ */

/** The current 3D camera as a storable config. */
export function captureCurrentCamera(): CameraViewConfig {
  const cam = ctx.world.camera.three;
  const controls: any = ctx.world.camera.controls;
  const target = new THREE.Vector3();
  if (readControlsTarget(controls, target)) { /* real controls target */ }
  else {
    const d = new THREE.Vector3();
    cam.getWorldDirection(d);
    target.copy(cam.position).add(d.multiplyScalar(5));
  }
  const projection = getProjection();
  return {
    pos: [cam.position.x, cam.position.y, cam.position.z],
    target: [target.x, target.y, target.z],
    up: [cam.up.x, cam.up.y, cam.up.z],
    projection,
    orthoZoom: (cam as any).isOrthographicCamera ? (cam as any).zoom : undefined,
    fov: projection === "perspective" && Number.isFinite((cam as any).fov)
      ? (cam as any).fov
      : undefined,
  };
}

/** Restore a stored camera in the 3D viewport. False when malformed. */
export function restoreCamera(camera: CameraViewConfig): boolean {
  const valid = validateCameraConfig(camera);
  if (!valid) return false;
  if (valid.projection !== getProjection()) {
    try { setProjection(valid.projection); } catch { /* */ }
  }
  // Re-read after a projection switch: the camera object may have
  // been swapped for the other projection's.
  const cam: any = ctx.world.camera.three;
  if (valid.up && cam?.up) {
    cam.up.set(valid.up[0], valid.up[1], valid.up[2]);
    try { (ctx.world.camera.controls as any)?.updateCameraUp?.(); } catch { /* */ }
  }
  const controls: any = ctx.world.camera.controls;
  if (controls && typeof controls.setLookAt === "function") {
    try {
      controls.setLookAt(
        valid.pos[0], valid.pos[1], valid.pos[2],
        valid.target[0], valid.target[1], valid.target[2],
        true,   // smooth transition
      );
    } catch { /* */ }
  } else if (cam) {
    cam.position.set(valid.pos[0], valid.pos[1], valid.pos[2]);
    cam.lookAt(new THREE.Vector3(...valid.target));
  }
  // An orthographic view is only reproduced if its zoom is restored too.
  if (valid.projection === "orthographic" && Number.isFinite(valid.orthoZoom)) {
    if (cam?.isOrthographicCamera) {
      cam.zoom = valid.orthoZoom;
      syncOrthoZoom(cam);
      cam.updateProjectionMatrix();
    }
  }
  if (valid.projection === "perspective" && Number.isFinite(valid.fov)
    && cam?.isPerspectiveCamera) {
    cam.fov = valid.fov;
    cam.updateProjectionMatrix();
  }
  updateClipping();
  try { ctx.fragments.core.update(true); } catch { /* */ }
  return true;
}

/* ═════════════════════════════════════════════════════════════════════════
   Public API — delegates to kind-"3d" ViewDefs with a project open,
   to the legacy __global__ list without one.
   ═════════════════════════════════════════════════════════════════════════ */

/** True when saved views are project-document 3D views. */
export function savedViewsInProject(): boolean {
  return !!getCurrentProject();
}

function projectCameraViews(): ViewDef[] {
  try { bootViewsStore(); } catch { /* */ }
  return listViews().filter((v) => v.kind === "3d");
}

export function listSavedViews(): SavedView[] {
  if (!getCurrentProject()) return loadLegacyViews();
  migrateLegacySavedViews();
  return projectCameraViews()
    .map(cameraViewAsSavedView)
    .filter((v): v is SavedView => v !== null)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function saveCurrentView(name?: string): SavedView | null {
  const camera = captureCurrentCamera();
  const autoName = name?.trim() ||
    `View ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  if (getCurrentProject()) {
    migrateLegacySavedViews();
    const def = addView(cameraViewDef(uniqueViewName(autoName), camera));
    renderPanel();
    return cameraViewAsSavedView(def);
  }
  const view: SavedView = {
    id: (crypto as any).randomUUID?.() ?? `v-${Date.now()}`,
    name: autoName,
    pos: camera.pos,
    target: camera.target,
    projection: camera.projection,
    orthoZoom: camera.orthoZoom,
    createdAt: Date.now(),
  };
  const list = loadLegacyViews();
  list.unshift(view);
  persistLegacyViews(list.slice(0, 64));
  renderPanel();
  return view;
}

/**
 * Open a saved view: restore its camera. Accepts a kind-"3d" ViewDef
 * id (project scope) or a legacy id (no project). False when the
 * view is gone or carries no usable camera — callers say so instead
 * of claiming the view opened.
 */
export function restoreView(id: string): boolean {
  if (getCurrentProject()) {
    migrateLegacySavedViews();
    const view = getView(id);
    if (view?.kind === "3d" && view.camera) return restoreCamera(view.camera);
    // A legacy id that has not migrated (malformed, or ownership not
    // yet stamped) still restores from its localStorage record.
    const legacy = loadLegacyViews().find((v) => v.id === id);
    return legacy ? restoreCamera(legacy) : false;
  }
  const view = loadLegacyViews().find((v) => v.id === id);
  return view ? restoreCamera(view) : false;
}

/** Open a kind-"3d" ViewDef by id (Project Browser / Views panel). */
export function openCameraView(viewId: string): boolean {
  const view = getView(viewId);
  if (!view || view.kind !== "3d" || !view.camera) return false;
  return restoreCamera(view.camera);
}

/**
 * Update an existing 3D view's camera from the current viewport
 * (Revit's "update camera" for a saved 3D view). Project scope
 * only — a legacy global view is re-saved instead. False when the
 * view is gone or is not a 3D view.
 */
export function updateCameraView(viewId: string): boolean {
  const view = getView(viewId);
  if (!view || view.kind !== "3d") return false;
  updateView(viewId, { camera: captureCurrentCamera() });
  renderPanel();
  return true;
}

export function deleteView(id: string): boolean {
  if (getCurrentProject()) {
    migrateLegacySavedViews();
    const view = getView(id);
    if (view?.kind === "3d") {
      const ok = deleteStoredView(id);
      if (!ok) {
        uiAlert(`"${view.name}" could not be deleted — it may have dependent views sharing it. Delete those first (Project Browser).`);
      }
      renderPanel();
      return ok;
    }
    return false;
  }
  const before = loadLegacyViews();
  const list = before.filter((v) => v.id !== id);
  persistLegacyViews(list);
  renderPanel();
  return list.length !== before.length;
}

/** Rename a saved view (G11 Project Browser menu). */
export function renameView(id: string, name: string): boolean {
  if (getCurrentProject()) {
    migrateLegacySavedViews();
    const view = getView(id);
    if (view?.kind !== "3d") return false;
    updateView(id, { name: name.trim() || view.name });
    renderPanel();
    return true;
  }
  const list = loadLegacyViews();
  const view = list.find((v) => v.id === id);
  if (!view) return false;
  view.name = name.trim() || view.name;
  persistLegacyViews(list);
  renderPanel();
  return true;
}

/** Duplicate a saved view (G11 Project Browser menu): same camera, fresh id. */
export function duplicateView(id: string): SavedView | null {
  if (getCurrentProject()) {
    migrateLegacySavedViews();
    const view = getView(id);
    if (view?.kind !== "3d") return null;
    const copy = duplicateStoredView(id);
    renderPanel();
    return copy ? cameraViewAsSavedView(copy) : null;
  }
  const list = loadLegacyViews();
  const src = list.find((v) => v.id === id);
  if (!src) return null;
  const copy: SavedView = {
    ...src,
    id: (crypto as any).randomUUID?.() ?? `v-${Date.now()}`,
    name: `${src.name} (copy)`,
    createdAt: Date.now(),
  };
  list.unshift(copy);
  persistLegacyViews(list.slice(0, 64));
  renderPanel();
  return copy;
}

/* ═════════════════════════════════════════════════════════════════════════
   Panel
   ═════════════════════════════════════════════════════════════════════════ */
let panelEl: HTMLDivElement | null = null;
let listContainer: HTMLDivElement | null = null;
let scopeEl: HTMLDivElement | null = null;

function ensurePanel(): HTMLDivElement {
  if (panelEl) return panelEl;

  panelEl = document.createElement("div");
  panelEl.id = "obs-saved-views";
  panelEl.style.cssText =
    "position:absolute;right:14px;top:210px;width:270px;max-height:60vh;z-index:34;" +
    "display:none;flex-direction:column;background:var(--bg-floating,#1c1e28);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:10px;" +
    "box-shadow:0 12px 36px rgba(0,0,0,.55);font:12px system-ui,sans-serif;" +
    "color:var(--text-primary,#e8eaf0);overflow:hidden";

  const header = document.createElement("div");
  header.style.cssText =
    "display:flex;align-items:center;gap:6px;padding:9px 10px;" +
    "border-bottom:1px solid var(--border-subtle,#1e2029);" +
    "background:var(--bg-elevated,#181a23)";
  header.innerHTML = `<span style="font-weight:700;flex:1">📌 Saved Views</span>`;

  const saveBtn = document.createElement("button");
  saveBtn.textContent = "Save current";
  saveBtn.style.cssText =
    "padding:4px 10px;background:var(--accent,#38bdf8);color:#0b0d12;" +
    "border:none;border-radius:5px;cursor:pointer;font:600 11px system-ui";
  saveBtn.onclick = () => {
    void promptLine("Save view", "View name", `View ${listSavedViews().length + 1}`).then((name) => {
      if (name == null) return;
      saveCurrentView(name);
    });
  };

  const closeBtn = document.createElement("button");
  closeBtn.textContent = "✕";
  closeBtn.style.cssText =
    "padding:4px 8px;background:transparent;color:var(--text-secondary);" +
    "border:1px solid var(--border-default);border-radius:5px;cursor:pointer;font-size:11px";
  closeBtn.onclick = () => closeSavedViewsPanel();

  header.append(saveBtn, closeBtn);

  // Scope line: where these views live, said plainly. Project 3D
  // views travel with the document; no-project views are this
  // browser's list only and are not part of any project.
  scopeEl = document.createElement("div");
  scopeEl.style.cssText =
    "padding:5px 10px;font-size:10px;color:var(--text-tertiary,#6b7280);" +
    "border-bottom:1px solid var(--border-subtle,#1e2029)";

  listContainer = document.createElement("div");
  listContainer.style.cssText = "overflow-y:auto;padding:6px";

  panelEl.append(header, scopeEl, listContainer);
  ctx.rightHost.appendChild(panelEl);
  return panelEl;
}

function renderPanel(): void {
  if (!listContainer) return;
  const inProject = savedViewsInProject();
  if (scopeEl) {
    scopeEl.textContent = inProject
      ? "3D views saved in this project document."
      : "No project open — views are kept in this browser only.";
  }
  listContainer.innerHTML = "";

  const list = listSavedViews();
  if (!list.length) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:18px;text-align:center;color:var(--text-tertiary,#6b7280);" +
      "font:11.5px/1.5 system-ui;border:1px dashed var(--border-default);" +
      "border-radius:6px";
    empty.textContent = "No saved views. Click Save current to capture the camera.";
    listContainer.appendChild(empty);
    return;
  }

  for (const v of list) {
    const row = document.createElement("div");
    row.style.cssText =
      "display:flex;align-items:center;gap:6px;padding:7px 8px;border-radius:6px;" +
      "margin:2px 0;cursor:pointer;transition:background .12s";
    row.onmouseenter = () => (row.style.background = "rgba(255,255,255,.04)");
    row.onmouseleave = () => (row.style.background = "transparent");
    row.onclick = () => restoreView(v.id);

    const info = document.createElement("div");
    info.style.cssText = "flex:1;min-width:0";
    const name = document.createElement("div");
    name.style.cssText = "font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
    name.textContent = v.name;
    name.title = v.name;
    const meta = document.createElement("div");
    meta.style.cssText = "font-size:10px;color:var(--text-tertiary);margin-top:1px";
    meta.textContent = `${v.projection === "orthographic" ? "Ortho" : "Persp"} · ${fmtDateTime(v.createdAt)}`;
    info.append(name, meta);

    row.append(info);
    if (inProject) {
      const upd = document.createElement("button");
      upd.textContent = "Update camera";
      upd.title = "Replace this view's saved camera with the current 3D camera";
      upd.style.cssText =
        "padding:3px 7px;background:transparent;color:var(--text-secondary);" +
        "border:1px solid var(--border-default);border-radius:4px;cursor:pointer;font-size:10px;flex:none";
      upd.onclick = (e) => { e.stopPropagation(); updateCameraView(v.id); };
      row.append(upd);
    }
    const del = document.createElement("button");
    del.textContent = "🗑";
    del.title = "Delete this view";
    del.style.cssText =
      "padding:3px 7px;background:transparent;color:var(--text-secondary);" +
      "border:1px solid var(--border-default);border-radius:4px;cursor:pointer;font-size:10px;flex:none";
    del.onclick = (e) => { e.stopPropagation(); deleteView(v.id); };
    row.append(del);
    listContainer.appendChild(row);
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Panel visibility
   ═════════════════════════════════════════════════════════════════════════ */
export function isSavedViewsPanelVisible(): boolean {
  return !!panelEl && panelEl.style.display === "flex";
}

export function openSavedViewsPanel(): void {
  ensurePanel();
  if (!panelEl) return;
  panelEl.style.display = "flex";
  renderPanel();
}

export function closeSavedViewsPanel(): void {
  if (panelEl) panelEl.style.display = "none";
}

export function toggleSavedViewsPanel(): void {
  isSavedViewsPanelVisible() ? closeSavedViewsPanel() : openSavedViewsPanel();
}

/* ═════════════════════════════════════════════════════════════════════════
   Setup
   ═════════════════════════════════════════════════════════════════════════ */
export function setupSavedViews(): void {
  // onProjectChanged also fires on every markDirty notify, so the
  // import runs only when the current project actually changes
  // (open/create/adopt all notify after documentation ownership is
  // stamped, so the guard in migrate passes then). Explicit list /
  // panel calls still retry a deferred import.
  let lastProjectId: string | null | undefined;
  onProjectChanged(() => {
    const id = getCurrentProject()?.id ?? null;
    if (id !== lastProjectId) {
      lastProjectId = id;
      migrateLegacySavedViews();
    }
    if (isSavedViewsPanelVisible()) renderPanel();
  });

  // Ctrl+Shift+V to toggle (stands down while a CAD drawing tab is active —
  // the CAD editor owns the combo for PASTECLIP / Super Copy)
  window.addEventListener(
    "keydown",
    (e) => {
      if (isCadHotkeyOwnerActive()) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key ?? "").toLowerCase() === "v") {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleSavedViewsPanel();
      }
    },
    true,
  );

  ctx.features.savedViews = {
    open: openSavedViewsPanel,
    close: closeSavedViewsPanel,
    toggle: toggleSavedViewsPanel,
    isVisible: isSavedViewsPanelVisible,
    list: listSavedViews,
    save: saveCurrentView,
    restore: restoreView,
    remove: deleteView,
    updateCamera: updateCameraView,
    migrateLegacy: migrateLegacySavedViews,
  };
}
