/** Project lifecycle: create/open/save/close + import persistence hook.
 *
 *  Offsets
 *  ───────
 *  Each model has an offset stored in the doc at `models[].position`.
 *  On save we read the live offset from importer; on open we restore it.
 *  If the doc has no offsets (fresh project, or pre-migration), the
 *  saved positioning mode is applied instead.
 */
import { MODULE_STATE_CHANGED_EVENT, PROJECT_DATA_MIGRATED_EVENT } from "./module-state";
import { getNorthState, loadNorth, resetNorth } from "../north/north";
import { ctx } from "../../core/context";
import { services, register as registerService } from "../../core/services";
import * as store from "./store";
import { createSaveQueue } from "./save-queue";
import type { ProjectDoc, ProjectTemplate, ProjectStatus, ProjectUnits, AuthoredElement } from "./types";
import {
  establishSceneOffset, computeSceneBounds, fitAll,
  resetPlacementState, updateClipping, resetToDefaultView, resetCameraUpright,
} from "../../features/camera-tools";
import {
  clearElements,
  getGrids, setGrids, getLevels, setLevels,
} from "../../features/authoring";
// Persistence reads and writes element state through the canonical
// element store (Phase 1, decision 2026-11-26-canonical-element-store.md
// step 4), not through side imports of one discipline's internals.
import { serializeKind, hydrateKind } from "../../core/element-store";
import { refreshModelSelectionUI, clearClash } from "../../features/clash";
import { getIssues, setIssues, onIssuesChanged } from "../issues/issues";
import { exportConstraints, importConstraints } from "../parametric-constraints/types";
import { getCostData, setCostData, onCostChanged } from "../cost/cost";
import { uiAlert, notify as toast } from "../../core/notify";
import { history } from "../../features/history";
import { isQuotaError, repairProjectDocInPlace } from "./project-schema";
import { checkProjectDocIntegrity, projectDocComparableJson, stampProjectIntegrity, stampProjectIntegrityFromCanonical } from "./project-integrity";
import { profileForPersistence } from "../mep/kb-csd-profile";
import { recordLastProjectId, clearLastProjectId, readLastProjectId as readLastProjectIdSafe } from "./auto-reopen";
import { setReadOnlyBanner, showIntegrityRecoveryOffer } from "../../features/project-integrity-recovery";
import { fmtDateTime } from "../../core/region";
import { setProjectInfoContext } from "./project-info-context";
import { units, applyProjectUnitFamily } from "../../core/units";
import { resolveProjectUnits, unitFamilyOf } from "../../core/units-config";
import { migrateAnnotationCollections } from "../views/annotation-registry";

let current: ProjectDoc | null = null;
let dirty = false;
let detachedModels = 0;
const listeners = new Set<() => void>();
let workPlaneListenerInstalled = false;
let restoringWorkPlanes = false;

/* ── Save-state machine ──────────────────────────────────────────────────
 * dirtyGeneration increments on every markDirty(). saveProject() captures
 * the generation when it starts collecting state; only if no edit happened
 * during the async write is the project marked clean. Edits made while a
 * save is in flight therefore stay dirty and the next autosave flushes
 * them — they can no longer be silently declared saved.
 */
let dirtyGeneration = 0;
/** One writer at a time, with saves that arrive mid-write coalesced into a
 * follow-up write instead of being dropped (see save-queue.ts). */
const saveQueue = createSaveQueue();

/**
 * Plan Workspace annotation identity migration (Batch 2b item 8):
 * stamp missing ids deterministically and rekey duplicates before
 * the records enter the panel / the project file, so per-view hiding
 * and duplicate cloning key on a stable unique id. Lossless: counts
 * in = counts out, every repair logged. The canonical side migrates
 * in annotation-store.deserializeAll.
 */
function migratePlanAnnotationSnapshot(
  dims: unknown,
  anno: unknown,
): { dims: unknown[]; anno: { tags: unknown[]; notes: unknown[]; callouts: unknown[] } } {
  const a = (anno && typeof anno === "object" ? anno : {}) as Record<string, unknown>;
  const migrated = migrateAnnotationCollections({
    plan: {
      dims: Array.isArray(dims) ? dims : [],
      tags: Array.isArray(a.tags) ? a.tags : [],
      notes: Array.isArray(a.notes) ? a.notes : [],
      callouts: Array.isArray(a.callouts) ? a.callouts : [],
    },
  });
  const r = migrated.report;
  if (r.stamped || r.rekeyed || r.issues.length) {
    console.warn(
      `[annotation-registry] plan-workspace migration: `
      + `${r.input.planWorkspace} record(s) in, ${r.output.planWorkspace} out, `
      + `${r.stamped} stamped, ${r.rekeyed} rekeyed`,
      r.issues,
    );
  }
  return { dims: migrated.plan.dims, anno: {
    tags: migrated.plan.tags, notes: migrated.plan.notes,
    callouts: migrated.plan.callouts,
  } };
}
/** Generation the last successful write stored. A save that was queued while
 * that write ran is only worth a second write when the document has moved
 * past it; the save-state listener re-enters saveProject on every write, and
 * writing for it again duplicated every journal row. */
let storedGeneration = -1;
/** Guards open/create transitions: hydration must never mark the document
 * dirty (a half-restored doc must not be autosaved). */
let transitioning = false;
/** Project id a migration (PROJECT_DATA_MIGRATED_EVENT) wrote into
 *  during hydration; consumed when the transition ends so autosave
 *  persists the migrated state. */
let pendingMigratedProjectId: string | null = null;
export type SaveState =
  | { state: "idle" }
  | { state: "saving"; startedAt: number }
  | { state: "saved"; at: number }
  | { state: "error"; at: number; message: string; quota: boolean };
let saveState: SaveState = { state: "idle" };
let lastSilentErrorToastAt = 0;

export function getSaveState(): SaveState {
  return saveState;
}
/** True while open/create is tearing down or rehydrating the scene. */
export function isTransitioning(): boolean {
  return transitioning;
}
function setSaveState(next: SaveState) {
  saveState = next;
  try { window.dispatchEvent(new CustomEvent("obs:save-state", { detail: { ...next } })); } catch { /* */ }
}

async function restoreProjectWorkPlanes(snapshot: ProjectDoc["workPlanes"]): Promise<void> {
  restoringWorkPlanes = true;
  try {
    const workPlanes = await import("../work-planes/types");
    workPlanes.restoreWorkPlanes(snapshot ?? { schemaVersion: 1, activeId: null, planes: [] });
  } finally {
    restoringWorkPlanes = false;
  }
}

export function getCurrentProject() { return current; }
export function isDirty() { return dirty; }
export function getDetachedModelCount() { return detachedModels; }
export function onProjectChanged(cb: () => void) { listeners.add(cb); }
let lastPublishedProject: ProjectDoc | null = null;
function notify() {
  // Keep the Project Info registry (titleblock bindings) in step with
  // whichever document is current, including create/adopt assignments
  // that do not go through updateProjectMeta.
  if (current !== lastPublishedProject) {
    lastPublishedProject = current;
    setProjectInfoContext(current);
  }
  for (const cb of listeners) {
    try { cb(); } catch { /* */ }
  }
}
/** Mark the document dirty. Suppressed during open/create transitions so
 * hydration side effects (issues/cost restore, level seeds) cannot flag a
 * half-restored document for autosave. */
export function markDirty() {
  if (transitioning) return;
  dirty = true;
  dirtyGeneration += 1;
  notify();
}

/**
 * Apply a document's units to the display (Batch 1b) and record the
 * resolved detailed config back onto the document. A valid detailed
 * unitsConfig wins; a legacy document falls back to its coarse
 * family (preserving a same-family display like metric-cm); a
 * document with neither adopts the current display. Returns true
 * when the document did not already carry exactly this config, so
 * the caller can mark it dirty once hydration ends and autosave
 * writes the migration — the documentationNeedsSave contract.
 * The display is bound to the project: later unit changes write
 * the document (setupProjects listener), never the localStorage
 * no-project default.
 */
function applyProjectUnits(doc: ProjectDoc): boolean {
  const resolved = resolveProjectUnits(doc, units.snapshotProjectUnits());
  doc.unitsConfig = resolved.config;
  doc.units = unitFamilyOf(resolved.config.config);
  units.applyProjectUnitsConfig(resolved.config);
  return resolved.needsSave;
}

export type ProjectMetaPatch = Partial<Pick<
  ProjectDoc,
  "name" | "projectNumber" | "client" | "phase" | "description" | "status" | "units" | "owner"
>>;

export function updateProjectMeta(patch: ProjectMetaPatch): void {
  if (!current) return;
  const next = patch.name !== undefined ? String(patch.name).trim() : undefined;
  if (next !== undefined) current.name = next || "Untitled project";
  if (patch.projectNumber !== undefined) current.projectNumber = String(patch.projectNumber).trim() || undefined;
  if (patch.client !== undefined) current.client = String(patch.client).trim() || undefined;
  if (patch.phase !== undefined) current.phase = String(patch.phase).trim() || undefined;
  if (patch.description !== undefined) current.description = String(patch.description).trim() || undefined;
  if (patch.owner !== undefined) current.owner = String(patch.owner).trim() || undefined;
  if (patch.status !== undefined) current.status = patch.status as ProjectStatus;
  if (patch.units !== undefined) {
    current.units = patch.units as ProjectUnits;
    // The coarse choice drives the display at once (the Project Info
    // dialog also calls applyProjectUnitFamily; the second call is a
    // no-op). The units change listener records the detailed config
    // on the document and marks it dirty.
    applyProjectUnitFamily(current.units);
  }
  // Titleblocks bind to Project Info (Batch 6 Wave 1): republish so sheet
  // surfaces re-render with the new identity immediately.
  setProjectInfoContext(current);
  markDirty();
}

function esc(s: string) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
}

function snapshotAppState() {
  const cam = ctx.world.camera.three;
  const t: any = (ctx.world.camera.controls as any).target;
  return {
    cam: [cam.position.x, cam.position.y, cam.position.z] as [number, number, number],
    target: t?.isVector3 ? ([t.x, t.y, t.z] as [number, number, number]) : undefined,
  };
}

/** List retained recovery checkpoints for the active project, plus the
 *  checkpoints that were damaged and set aside (quarantined) — the
 *  newest verified checkpoint is always listed first, so the user is
 *  offered the last known-good, never a corrupt entry. Quarantined
 *  entries found by this listing are merged with ones quarantined by
 *  earlier sessions, newest first. */
export async function listProjectRecoverySnapshots(): Promise<{ snapshots: store.ProjectRecoverySnapshot[]; quarantined: store.QuarantinedCheckpointSummary[] }> {
  if (!current) return { snapshots: [], quarantined: [] };
  const listed = await store.listProjectRecoverySnapshots(current.id);
  const previous = await store.listQuarantinedRecoverySnapshots(current.id);
  const seen = new Set<number>();
  const quarantined: store.QuarantinedCheckpointSummary[] = [];
  for (const q of [...listed.quarantined, ...previous]) {
    if (seen.has(q.id)) continue;
    seen.add(q.id);
    quarantined.push(q);
  }
  quarantined.sort((a, b) => b.id - a.id);
  return { snapshots: listed.snapshots, quarantined };
}

/** Restore a checkpoint and its linked model bytes; the scene must then be reopened. */
export async function restoreProjectRecoverySnapshot(snapshotId: number): Promise<{ restored: boolean; missingModelIds: string[]; reopenRequired: boolean; quarantined?: boolean; refusedReason?: string }> {
  if (!current) return { restored: false, missingModelIds: [], reopenRequired: false };
  const projectId = current.id;
  const result = await store.restoreProjectSnapshot(projectId, snapshotId);
  if (!result.restored) return { ...result, reopenRequired: false };
  const restored = await store.getProject(projectId);
  if (restored) {
    current = restored;
    setProjectInfoContext(current);
    // The restored document's units are the project's units, even
    // though the scene still needs the reopen this returns.
    dirty = applyProjectUnits(current);
    notify();
  }
  return { ...result, reopenRequired: true };
}

/* ═════════════════════════════════════════════════════════════════════════
   Verified save — P0-02
   A save must never be reported as successful until the written record
   has been read back and proven recoverable. IndexedDB transaction
   completion only proves *something* was committed, not that the doc
   parses, matches the in-memory doc, or that its model blobs exist.
   This verification runs after putProject() and BEFORE any success
   signal (dirty=false, SaveState saved, obs:project-saved, crash-marker
   clear). On any mismatch it throws, so saveProject()'s catch keeps
   the project dirty, sets SaveState error, and never dispatches
   obs:project-saved — the linked-file autosave and cloud save that
   listen for that event therefore cannot report a stale file as saved.
   ═════════════════════════════════════════════════════════════════════════ */
export async function verifySavedProject(expected: ProjectDoc): Promise<void> {
  const load = await store.loadProjectDoc(expected.id);
  if (!load.loaded) {
    throw new Error(`Save verification failed: stored project could not be re-read (${load.fatal})`);
  }
  if (load.doc.id !== expected.id) {
    throw new Error(`Save verification failed: re-read project id mismatch (expected ${expected.id}, got ${load.doc.id})`);
  }
  if (load.doc.updatedAt !== expected.updatedAt) {
    throw new Error(`Save verification failed: updatedAt mismatch (expected ${expected.updatedAt}, got ${load.doc.updatedAt})`);
  }
  const expectedElements = expected.elements?.length ?? 0;
  const savedElements = load.doc.elements?.length ?? 0;
  if (savedElements !== expectedElements) {
    throw new Error(`Save verification failed: element count mismatch (expected ${expectedElements}, got ${savedElements})`);
  }
  const expectedModels = expected.models ?? [];
  if (expectedModels.length) {
    const blobs = await store.getModelBlobs(expected.id);
    for (const model of expectedModels) {
      if (!model.bytes) continue;
      const blob = blobs.find((b) => b.modelId === model.id);
      if (!blob) {
        throw new Error(`Save verification failed: missing model blob ${model.id} (${model.name ?? "unnamed"})`);
      }
      if (blob.blob.size !== model.bytes) {
        throw new Error(`Save verification failed: model blob size mismatch ${model.id} (expected ${model.bytes} bytes, got ${blob.blob.size})`);
      }
    }
  }
  // Stored checksum (P0-02 residual): same-size byte corruption passes
  // every check above, so the re-read record must also hash to the
  // checksum stamped at save time. Hashed over the RAW stored record —
  // never the normalized doc — so a schema migration cannot look like
  // corruption. When the save could not stamp a checksum (no WebCrypto)
  // there is nothing to compare and the older checks stand.
  if (expected.integrity) {
    // The record that was just re-read above, not a second read of the same
    // bytes: a 10k-element project is 4.5 MB and every read is a full pass.
    const raw = load.raw;
    const status = await checkProjectDocIntegrity(raw);
    if (status !== "ok") {
      throw new Error(`Save verification failed: stored checksum ${status} (expected ${expected.integrity.docSha256.slice(0, 12)}…)`);
    }
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Save
   ═════════════════════════════════════════════════════════════════════════ */

/**
 * Deep copy of a project document, so a save writes the document it stamped
 * even if the live object keeps changing underneath it.
 */
function cloneProjectDoc(doc: ProjectDoc): ProjectDoc {
  try {
    return structuredClone(doc);
  } catch {
    // structuredClone refuses functions and class instances; the stored form
    // is plain JSON, so a JSON round-trip is the faithful fallback.
    return JSON.parse(JSON.stringify(doc)) as ProjectDoc;
  }
}
export async function saveProject(silent = false) {
  if (!current) {
    if (!silent) uiAlert("No project is open.");
    return;
  }
  if (quarantineOpen && quarantineOpen.projectId === current.id) {
    // The stored record is damaged; writing it would destroy the evidence the
    // checksum rejected. Save As is the way forward.
    if (!silent) {
      uiAlert("This project is open read-only because its stored data failed its checksum. Use File → Save As… to keep a copy — the damaged record is not modified.");
    }
    return;
  }
  // A save that arrives while a write is in flight is coalesced into one
  // follow-up write, never dropped: the running write already snapshotted the
  // document, so answering with its promise would lose everything edited
  // since (no journal row, and the stored document one edit behind).
  const startingWrite = !saveQueue.inFlight;
  const flight = saveQueue.run(
    () => writeProject(silent),
    () => dirtyGeneration !== storedGeneration,
  ).finally(() => {
    notify();
  });
  // Set the guard before the synchronous save-state listeners can re-enter.
  if (startingWrite) setSaveState({ state: "saving", startedAt: Date.now() });
  return flight;
}

async function writeProject(silent: boolean) {
  // The caller has already checked that a project is open.
  if (!current) return;
  try {
    current.elements = serializeKind("authored") as AuthoredElement[];
    try {
      const lifecycle = (ctx.features as any).mep?.lifecycle;
      if (typeof lifecycle?.snapshot === "function") current.mepLifecycle = lifecycle.snapshot();
      // The CSD rule profile is project data too: an approved clearance that is
      // not saved would silently fall back to a typed number on the next open.
      const kbRules = (ctx.features as any).kbCsdRulesPanel;
      if (typeof kbRules?.getProfile === "function") {
        const profile = kbRules.getProfile();
        // Persist the profile whenever the panel holds one, including a profile
        // with no rules yet: its header (name, jurisdiction, revision) is project
        // data the panel offers to save, and dropping it made "Save header" look
        // like it worked and then quietly revert on the next open.
        const stored = profileForPersistence(profile);
        if (stored) current.kbCsdProfile = stored;
        else delete (current as any).kbCsdProfile;
      }
      // P0-05: MEP topology commit gate. Blocking issues (dangling,
      // duplicate, incompatible/misaligned endpoints, invalid routes)
      // throw here, so saveProject()'s catch keeps the project dirty
      // and never reports success for a corrupt MEP graph.
      // Non-blocking issues (e.g. disconnected equipment mid-authoring)
      // do not block the save, but an explicit save warns about them.
      if (typeof lifecycle?.validateCommit === "function") {
        const nonBlocking = lifecycle.validateCommit();
        if (Array.isArray(nonBlocking) && nonBlocking.length && !silent) {
          toast("warn", `MEP topology: ${nonBlocking.length} non-blocking issue(s) — ${nonBlocking.map((i: any) => `${i.code}: ${i.message}`).join("; ")}`);
        } else if (Array.isArray(nonBlocking) && nonBlocking.length) {
          console.warn("[projects] MEP topology non-blocking issues on autosave:", nonBlocking.map((i: any) => i.code).join(", "));
        }
      }
    } catch (e) {
      // A blocking topology failure must fail the save, not be swallowed.
      if (e instanceof Error && /topology commit blocked|MEP topology commit blocked/i.test(e.message)) throw e;
      console.warn("[projects] MEP lifecycle snapshot failed", e);
    }
    current.grids = getGrids();
    current.levels = getLevels();
    try {
      const workPlanes = await import("../work-planes/types");
      current.workPlanes = workPlanes.serializeWorkPlanes();
    } catch (e) { console.warn("[projects] work plane snapshot failed", e); }
    // Parametric persistence: locked dimensions + the constraint store survive reloads.
    try {
      current.parametricConstraints = exportConstraints();
    } catch (e) { console.warn("[projects] constraint export failed", e); }
    try {
      const locks = (ctx.features as any).authoring?.getDimLocks?.();
      current.dimLocks = Array.isArray(locks) ? locks : [];
    } catch (e) { console.warn("[projects] dim-lock export failed", e); }
    current.issues = getIssues();
    current.cost = getCostData();
    current.appState = snapshotAppState();
    current.north = getNorthState();

    // Persist per-model offset from importer.
    try {
      const importer: any = (ctx.features as any).importer;
      for (const meta of current.models ?? []) {
        const off = importer?.getModelOffset?.(meta.id);
        if (off) meta.position = [off[0], off[1], off[2]];
        const rot = importer?.getModelRotation?.(meta.id);
        if (rot) meta.rotationY = rot;
      }
    } catch (e) {
      console.warn("[projects] offset persistence failed", e);
    }

    try {
      const m = (ctx.features as any).importer?.getPositioningMode?.();
      if (m) (current as any).positioningMode = m;
    } catch { /* */ }

    // openbim-levels:ui-wired:projects
    try {
      const activeId = (ctx.features as any).authoring?.getActiveLevelId?.() ?? null;
      (current as any).activeLevelId = activeId;
    } catch { /* */ }

    try {
      const serialize = (ctx.features as any).fragEdit?.serialize;
      if (typeof serialize === "function") {
        const edits = serialize();
        (current as any).fragEdits = edits; // v48 legacy compatibility
        (current as any).nativeTwins = edits; // rich Native Twin payload
      }
    } catch { /* */ }

    try {
      const clash = services.tryUse("clash");
      (current as any).clashStates = clash?.serializeStates?.() ?? [];
      // Saved scenarios travel with the project (previously localStorage-only,
      // so a project moved between machines lost every saved clash test).
      (current as any).clashScenarios = clash?.serializeScenarios?.() ?? [];
    } catch { /* */ }

    // Classification assignments (UniFormat II / Uniclass 2015 EF / OmniClass
    // Table 21) travel with the project — they drive IFC export, the QTO
    // classification roll-up and schedules grouped by classification code.
    try {
      const cl = await import("../classification");
      (current as any).classificationAssignments = cl.serializeAssignments();
    } catch { /* classification optional */ }

    // User families travel with the project — a project opened on
    // another machine keeps its custom families instead of losing them
    // while its instances keep dangling familyIds.
    try {
      const fam = await import("../families/store");
      (current as any).userFamilies = fam.familyStore.serializeUserFamilies();
    } catch { /* families optional */ }

    // The project's map coordinate system (IFC georeference) travels with the project.
    try {
      const gr = (await import("../export/ifc-georef")).getGeoref();
      if (gr) (current as any).georef = gr; else delete (current as any).georef;
    } catch { /* georef optional */ }

    // The Project Base Point / Survey Point travel with the project, next to the georeference.
    try {
      const bp = await import("../project-base-point/types");
      (current as any).baseSurveyPoints = bp.exportBaseSurveyState();
    } catch { /* base/survey points optional */ }

    // An optional .prj/WKT for lon/lat (not part of the IFC georeference) travels with the project, next to it.
    try {
      const pcs = await import("../gis/point-coordinate-system");
      const wkt = pcs.getCrsWkt();
      if (wkt) (current as any).crsWkt = wkt; else delete (current as any).crsWkt;
    } catch { /* CRS WKT optional */ }

    try {
      const annot = await import("../views/annotation-store");
      current.annotations = annot.serializeAll();
    } catch { /* annotations store optional */ }

    // Production sheets + titleblocks: flush the live sheet store into the doc
    // so sheets, viewports, titleblock fields and sheet annotations survive
    // save / reload exactly like every other project datum.
    try {
      const sheetsMod = await import("../sheets/sheets");
      const snap = sheetsMod.getSheetsForSave();
      current.sheets = snap.sheets;
      current.titleblocks = snap.titleblocks;
      current.viewportTypes = snap.viewportTypes;
      current.sheetLists = snap.sheetLists;
      current.printSets = snap.printSets;
      current.printSettings = snap.printSettings;
      current.cadLayerMapping = snap.cadLayerMapping;
    } catch (e) { console.warn("[projects] sheet snapshot failed", e); }

    // Issued transmittals: the log is project data, not session data.
    try {
      const tl = await import("../sheets/transmittal-log");
      current.transmittals = tl.serializeTransmittals();
    } catch (e) { console.warn("[projects] transmittal log snapshot failed", e); }

    // Project team: the roster is project data too, so a project opened on
    // another machine keeps the people its issues are assigned to.
    try {
      const team = await import("./team");
      current.team = team.serializeTeam();
    } catch (e) { console.warn("[projects] team snapshot failed", e); }

    // Documentation system: views, view templates + bindings, revisions +
    // clouds and schedule definitions travel with the project (previously
    // localStorage-only, so a project moved between machines lost them).
    // Stamp the mirror stores as this project's, so a later legacy open
    // can tell adoption from cross-project inheritance.
    try {
      const docMod = await import("../documentation/documentation-persistence");
      current.documentation = docMod.serializeDocumentation();
      docMod.stampDocumentationOwner(current.id);
    } catch (e) { console.warn("[projects] documentation snapshot failed", e); }

    // In-memory module stores (model groups, scope boxes, view filters,
    // keynotes) travel with the project; see modules/projects/module-state.ts.
    try {
      const msMod = await import("./module-state");
      (await import("./module-state-providers")).registerProjectModuleStates();
      current.moduleState = msMod.serializeModuleState();
    } catch (e) { console.warn("[projects] module state snapshot failed", e); }

    try {
      const pd = (ctx.features as any).planDims?.serialize?.();
      const pa = (ctx.features as any).planAnno?.serialize?.();
      if (Array.isArray(pd) || pa) {
        // Identity migration on the serialized copy: records placed
        // since the last sheet render may still lack ids (the panel
        // stamps lazily); deterministic stamps keep them stable
        // across save/load instead of re-stamping randomly on open.
        const migrated = migratePlanAnnotationSnapshot(
          Array.isArray(pd) ? pd : current.planDimensions ?? [],
          pa ?? current.planAnnotations ?? null,
        );
        current.planDimensions = migrated.dims;
        current.planAnnotations = migrated.anno;
      }
      const pr = (ctx.features as any).planRegions?.serialize?.();
      if (Array.isArray(pr)) current.planRegions2d = pr;
      else {
        // Plan workspace never opened: the region store was still loaded
        // at project open (below), so serialize it directly — migrated
        // legacy keys must persist, not re-migrate on every open.
        const { serializeRegions } = await import("../filled-regions/types");
        current.planRegions2d = serializeRegions();
      }
    } catch { /* plan dimensions optional */ }

    // Pull the project-scoped stores into the document BEFORE it is
    // snapshotted. project-scope.ts writes `doc.bimStores` and marks the
    // project dirty from a store change, and a store change that landed
    // inside the save used to do that between the checksum stamp and the
    // write: the stored record then carried bimStores the stamp never
    // covered ("Autosave failed: checksum mismatch"), and the dirty bump
    // meant the save never declared itself clean, so the crash marker
    // survived a clean save and the next boot reported a crash that never
    // happened. Doing it here makes those bytes part of what is saved.
    try {
      const { syncProjectScopeToDoc } = await import("../bim-gaps/project-scope");
      syncProjectScopeToDoc?.();
    } catch { /* project scope not installed yet: nothing to pull */ }

    // Detailed units (Batch 1b): the display is bound to this
    // project, so its snapshot is the project's config. Written
    // here as well as on every units change, so a config resolved
    // at open/create (legacy migration) is in the first save even
    // if no unit control was touched. The coarse label follows.
    current.unitsConfig = units.snapshotProjectUnits();
    current.units = unitFamilyOf(current.unitsConfig.config);
    current.updatedAt = Date.now();
    // Persist a snapshot, never the live document. Anything that mutates the
    // live doc while the save awaits (a store sync, a late import) would
    // otherwise change the bytes after the stamp was computed.
    repairProjectDocInPlace(current); // idempotent; the stored form is explicit
    const snapshot: ProjectDoc = cloneProjectDoc(current);
    // Re-read the generation here: the store sync above is part of this save,
    // so its dirty bump must not count as an edit made during the write.
    const genAtWrite = dirtyGeneration;
    // Stored save checksum (P0-02 residual): stamp the hash of the exact
    // bytes about to be written (stamping repairs to the stored form
    // first). verifySavedProject below recomputes it from the re-read record.
    // One canonical walk serves both the checksum and the dirty comparison
    // below: the same bytes, hashed once instead of twice. A 10k-element
    // project is 4.5 MB, and each extra walk was a synchronous block.
    const snapshotCanonical = projectDocComparableJson(snapshot);
    await stampProjectIntegrityFromCanonical(snapshot, snapshotCanonical);
    await store.putProject(snapshot);
    // P0-02: verify before declaring success. If the re-read fails,
    // the catch below keeps the project dirty and reports an error —
    // it must never show as saved.
    await verifySavedProject(snapshot);
    storedGeneration = genAtWrite;
    // Clean means "what is in memory is what was stored". Comparing the two
    // documents is what decides that: an edit during the write leaves them
    // different and stays dirty, while a store sync that was folded into the
    // snapshot no longer counts as unsaved work.
    if (dirtyGeneration === genAtWrite || snapshotCanonical === projectDocComparableJson(current)) {
      dirty = false;
    }
    setSaveState({ state: "saved", at: current.updatedAt });
    // Clear the crash marker HERE, before anything reacts to the save.
    // It used to be cleared by a listener on obs:project-saved, so any
    // listener registered earlier that reopened the project (the model
    // timeline does exactly that) still saw the marker and ran crash
    // recovery on a session that had just saved cleanly — which announced
    // "Previous session ended without a clean save" right after a save.
    // The save is the event that ends the unsaved window; it owns the clear.
    if (!dirty) {
      try {
        const { clearCrashMarker } = await import("./persistence");
        clearCrashMarker();
      } catch { /* best effort: the listener in persistence.ts still clears it */ }
    }
    notify();
    // Project activity: record this save, then snapshot the log into the doc so
    // the saved file carries its own history, including the save itself.
    try {
      const act = await import("../collaboration/activity-log");
      act.recordActivity("project-save", silent ? "Project saved (auto-save)" : "Project saved");
      current.activity = act.serializeActivity();
    } catch (e) { console.warn("[projects] activity log snapshot failed", e); }
    try { window.dispatchEvent(new CustomEvent("obs:project-saved", { detail: { silent } })); } catch { /* */ }
  } catch (err) {
    // A failed save must never look like a successful one. Keep the dirty
    // flag, surface the reason, and let the status bar offer a retry.
    dirty = true;
    dirtyGeneration += 1;
    const quota = isQuotaError(err);
    const message = err instanceof Error ? err.message : String(err);
    setSaveState({ state: "error", at: Date.now(), message: quota ? "Browser storage is full." : message, quota });
    console.error("[projects] SAVE FAILED — project remains dirty", err);
    if (!silent) {
      uiAlert(quota
        ? `Could not save: browser storage is full. Free space (or save a .obsproj backup via File → Save As) and try again.\n\n${message}`
        : `Could not save the project: ${message}`);
    } else if (Date.now() - lastSilentErrorToastAt > 60_000) {
      // Autosave failures must not be silent either — but an alert on every
      // 25 s tick would make the app unusable, so throttle the toast.
      lastSilentErrorToastAt = Date.now();
      toast("error", quota
        ? "Autosave failed: browser storage is full. Save a .obsproj backup (File → Save As) to protect your work."
        : `Autosave failed: ${message}`);
    }
    try { window.dispatchEvent(new CustomEvent("obs:save-failed", { detail: { message, quota, silent } })); } catch { /* */ }
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Scene teardown
   ═════════════════════════════════════════════════════════════════════════ */
async function clearScene() {
  try { await (ctx.highlighter as any).clear?.(); } catch { /* */ }
  try { ctx.clipper.deleteAll(); } catch { /* */ }
  try { await clearClash(); } catch { /* */ }

  try { (ctx.features as any).importer?.clearAllOffsets?.(); } catch { /* */ }

  const ids = Array.from(ctx.fragments.list.keys());
  for (const id of ids) {
    try { await (ctx.fragments.list.get(id) as any)?.dispose?.(); } catch { /* */ }
    try { (ctx.fragments.list as any).delete?.(id); } catch { /* */ }
  }
  try { (ctx.fragments.list as any).clear?.(); } catch { /* */ }

  clearElements();
  try { (ctx.features as any).fileInterop?.clearAux?.(); } catch { /* */ }
  try { (ctx.features as any).fragEdit?.clearAll?.(); } catch { /* */ }
  resetPlacementState();
}

/* ═════════════════════════════════════════════════════════════════════════
   Viewpoint pruning
   ═════════════════════════════════════════════════════════════════════════ */
function pruneViewpoint(vp: any, missing: Set<string>) {
  if (!vp || typeof vp !== "object") return;
  if (vp.selection && typeof vp.selection === "object") {
    for (const k of Object.keys(vp.selection)) if (missing.has(k)) delete vp.selection[k];
  }
  if (vp.hidden && typeof vp.hidden === "object") {
    for (const k of Object.keys(vp.hidden)) if (missing.has(k)) delete vp.hidden[k];
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Worker-probe verification
   ═════════════════════════════════════════════════════════════════════════ */
async function verifyLoadedModels(loadedIds: Set<string>): Promise<string[]> {
  const stale: string[] = [];
  for (const id of Array.from(loadedIds)) {
    if (id.startsWith("aux-")) continue;
    const model: any = ctx.fragments.list.get(id);
    if (!model) { stale.push(id); continue; }
    try {
      const probe = await model.getItemsIdsWithGeometry?.();
      if (!Array.isArray(probe) || probe.length === 0) { stale.push(id); continue; }
    } catch { stale.push(id); }
  }
  for (const id of stale) {
    try { (ctx.fragments.list as any).delete?.(id); } catch { /* */ }
    loadedIds.delete(id);
  }
  return stale;
}

/* ═════════════════════════════════════════════════════════════════════════
   New project
   ═════════════════════════════════════════════════════════════════════════ */
export interface CreateProjectOptions {
  template?: ProjectTemplate;
  /**
   * Documentation template payload (Batch 8 Wave 4, audit 76): when
   * present, the new project is seeded with its standards and,
   * optionally, levels/views/sheets. Model geometry is never carried.
   * The `template` label above remains the recorded focus; this is the
   * content. Validated before anything is applied.
   */
  documentationTemplate?: import("../standards/transfer-standards").DocumentationTemplate;
  projectNumber?: string;
  client?: string;
  phase?: string;
  units?: ProjectUnits;
  owner?: string;
  description?: string;
}

export async function createProject(name: string, options: CreateProjectOptions = {}) {
  const resumeHistory = await history.beginDocumentTransition();
  transitioning = true; // hydration side effects must not mark the new document dirty
  const loader = (ctx.features as any).appLoader;
  try {
    // Flush the outgoing document while its scene is still available. The
    // history boundary above prevents new edits from racing this snapshot.
    if (current && dirty) await saveProject(true);
    loader?.begin?.(`Creating project · ${name || "Untitled"}`, { cancellable: false });
    loader?.set?.("Clearing current scene…", 0.2);
    await clearScene();
    try { (ctx.features as any).mep?.lifecycle?.hydrate?.({ connectors: [], connections: [], panels: [], loads: [] }); } catch (e) { console.warn("[projects] MEP lifecycle reset failed", e); }
    loader?.set?.("Preparing document…", 0.6);

    const now = Date.now();
    current = {
      id: (crypto as any).randomUUID?.() ?? `p-${now}`,
      name: name || "Untitled project",
      createdAt: now,
      updatedAt: now,
      projectNumber: options.projectNumber?.trim() || undefined,
      client: options.client?.trim() || undefined,
      phase: options.phase?.trim() || undefined,
      description: options.description?.trim() || undefined,
      owner: options.owner?.trim() || undefined,
      status: "active",
      units: options.units ?? "metric",
      template: options.template ?? "blank",
      elements: [], models: [], issues: [], cost: undefined,
      grids: [], levels: [], appState: {},
      positioningMode: "origin-to-origin",
    } as ProjectDoc;
    detachedModels = 0;
    // Units apply on create too (Batch 1b): the new project's coarse
    // family drives the display (same-family display preserved, so a
    // metric-cm region profile survives creating a metric project)
    // and the resolved detailed config is in the first stored record.
    applyProjectUnits(current);
    setIssues([]); setCostData(null);
    setGrids([]); setLevels([]);
    try {
      await restoreProjectWorkPlanes({ schemaVersion: 1, activeId: null, planes: [] });
    } catch (e) { console.warn("[projects] work plane reset failed", e); }
    dirty = false;

    // openbim-levels:ui-wired:projects
    try {
      const levelsMod: any = await import("../levels/levels");
      const seeded = levelsMod.levels.ensureSeed();
      if (seeded.length) levelsMod.levels.setActiveId(seeded[0].id);
    } catch (e) {
      console.warn("[projects] level seed failed", e);
    }

    // A new project starts with empty module stores (no groups/boxes/filters/keynotes from the previous one).
    try {
      const msMod = await import("./module-state");
      (await import("./module-state-providers")).registerProjectModuleStates();
      msMod.restoreModuleState(null);
    } catch (e) { console.warn("[projects] module state reset failed", e); }
    // Regions too: they draw on sheets now, so the previous project's
    // regions must not ride into the new document on its first save.
    try {
      const { loadRegions } = await import("../filled-regions/types");
      loadRegions([]);
      (ctx.features as any).pendingPlanRegions = undefined;
    } catch (e) { console.warn("[projects] region reset failed", e); }

    // A new project also starts with seed documentation, not the previous
    // project's: views/templates back to seeds, revisions/schedules/
    // sheets/annotations cleared. Without this the previous project's
    // documentation leaked into the new document on its first save.
    // Annotations clear first, while the outgoing views are still listed.
    try {
      const annot = await import("../views/annotation-store");
      annot.deserializeAll(null);
      const docMod = await import("../documentation/documentation-persistence");
      docMod.resetDocumentationStores();
      docMod.stampDocumentationOwner(current.id);
      current.documentation = docMod.serializeDocumentation();
      current.annotations = annot.serializeAll();
      const sheetsMod = await import("../sheets/sheets");
      sheetsMod.loadSheetsFromProject([], []);
      const snap = sheetsMod.getSheetsForSave();
      current.sheets = snap.sheets;
      current.titleblocks = snap.titleblocks;
      current.viewportTypes = snap.viewportTypes;
      current.sheetLists = snap.sheetLists;
      current.printSets = snap.printSets;
      current.printSettings = snap.printSettings;
      current.cadLayerMapping = snap.cadLayerMapping;
    } catch (e) { console.warn("[projects] documentation reset failed", e); }

    // Documentation template seeding (Batch 8 Wave 4, audit 76): the
    // template's standards (and its levels/views/sheets when carried)
    // replace the seed state, then flush back into the document so the
    // stored record is the seeded project, not the empty one. An
    // invalid template seeds nothing and says so — never a silent
    // half-seed.
    if (options.documentationTemplate) {
      try {
        const core = await import("../standards/transfer-standards");
        const validation = core.validateTemplate(options.documentationTemplate);
        if (!validation.ok) {
          toast("warn", `Documentation template was not applied: ${validation.error}. The project starts empty.`);
        } else {
          const tpl = validation.template;
          loader?.set?.(`Seeding from template · ${tpl.name}`, 0.75);
          if (tpl.levels?.length) {
            setLevels(tpl.levels as unknown as ProjectDoc["levels"]);
            current.levels = getLevels();
            try {
              const levelsMod: any = await import("../levels/levels");
              levelsMod.levels.setActiveId(tpl.levels[0].id);
            } catch { /* active level is a convenience */ }
          }
          const applyMod = await import("../standards/apply-standards");
          const applied = applyMod.applyDocumentationTemplate(tpl);
          const docMod = await import("../documentation/documentation-persistence");
          current.documentation = docMod.serializeDocumentation();
          const sheetsMod = await import("../sheets/sheets");
          const snap = sheetsMod.getSheetsForSave();
          current.sheets = snap.sheets;
          current.titleblocks = snap.titleblocks;
          current.viewportTypes = snap.viewportTypes;
          current.sheetLists = snap.sheetLists;
          current.printSets = snap.printSets;
          current.printSettings = snap.printSettings;
          current.cadLayerMapping = snap.cadLayerMapping;
          const msMod = await import("./module-state");
          current.moduleState = msMod.serializeModuleState();
          if (applied.issues.length) {
            console.warn("[projects] template seeding issues", applied.issues);
            toast("warn",
              `Template "${tpl.name}" seeded with ${applied.issues.length} issue(s): ${applied.issues[0]}`);
          }
        }
      } catch (e) {
        console.warn("[projects] documentation template seeding failed", e);
        toast("warn", "Documentation template seeding failed — the project starts empty. See console.");
      }
    }

    loader?.set?.("Writing to storage…", 0.85);
    // Stored save checksum (P0-02 residual): a new project is verified
    // like any other save — stamp before writing, verify after — and, like
    // saveProject, it writes a snapshot so a store that writes into the live
    // document during the awaits cannot land bytes the stamp never covered.
    repairProjectDocInPlace(current);
    const snapshot: ProjectDoc = cloneProjectDoc(current);
    await stampProjectIntegrity(snapshot);
    await store.putProject(snapshot);
    await verifySavedProject(snapshot);
    computeSceneBounds();
    try { void refreshModelSelectionUI(); } catch { /* */ }
    resetNorth();
    resetToDefaultView();     // empty scene: fitAll has nothing to frame, so never keep the old project's camera
    fitAll();
    recordLastProjectId(current.id); // so the next boot can auto-reopen
    loader?.set?.("Done.", 1);
    notify();
  } finally {
    transitioning = false;
    if (pendingMigratedProjectId && current?.id === pendingMigratedProjectId) markDirty();
    pendingMigratedProjectId = null;
    resumeHistory();
    setTimeout(() => loader?.finish?.(), 150);
  }
}

/**
 * Adopt the live scene as a project without clearing it.
 *
 * A fresh authoring session has no project: the user can draw and import
 * (detached) before ever creating one, and createProject() clears the scene,
 * so "create a project, then share" would destroy the very model being
 * shared. Adopting builds the same project record createProject() builds,
 * then saveProject() flushes the live elements / grids / levels into it and
 * persists it. Model files imported while detached were never stored (their
 * bytes are dropped by onModelImported), so an adopted project carries the
 * authored elements, not those model blobs.
 */
export async function adoptSceneAsProject(name = "Untitled project"): Promise<ProjectDoc> {
  if (current) return current;
  const now = Date.now();
  current = {
    id: (crypto as any).randomUUID?.() ?? `p-${now}`,
    name: name || "Untitled project",
    createdAt: now,
    updatedAt: now,
    status: "active",
    // Adopting keeps the live display: the coarse family and the
    // detailed config are whatever the session is showing, recorded
    // on the new document instead of resetting it to metric.
    units: unitFamilyOf(units.getConfig()),
    unitsConfig: units.snapshotProjectUnits(),
    template: "blank",
    elements: [], models: [], issues: [], cost: undefined,
    grids: [], levels: [], appState: {},
    positioningMode: "origin-to-origin",
  } as ProjectDoc;
  detachedModels = 0;
  units.setProjectBound(true);
  // Bind the live stores to this document BEFORE the save (see
  // bim-gaps/project-scope). The document is new, so project-scope has never
  // seen it; without the binding the record is written without bimStores and
  // the post-save adoption re-boots the stores and marks the document dirty
  // again — the pill read UNSAVED seconds after the save reported success.
  try {
    const scope = await import("../bim-gaps/project-scope");
    scope.bindLiveStoresToDoc();
  } catch (e) { console.warn("[projects] store binding failed", e); }
  await saveProject(true);
  recordLastProjectId(current.id); // so the next boot can auto-reopen
  notify();
  return current;
}

/* ═════════════════════════════════════════════════════════════════════════
   Open project
   ═════════════════════════════════════════════════════════════════════════ */
/**
 * Set while a checksum-damaged project is open read-only (item 4, choice B).
 *
 * The record on disk is never written in this mode: saves and autosaves are
 * refused with the way forward (Save As), and the note that the contents are
 * unverified is carried into the copy the user makes.
 */
let quarantineOpen: { projectId: string; at: number } | null = null;

export function isQuarantineReadOnly(): boolean {
  return !!quarantineOpen;
}

/** The note a quarantined project carries into the copy the user saves. */
export function quarantineNote(at: number): string {
  return `Opened read-only after the stored record failed its checksum (${fmtDateTime(at)}). Treat everything here as unverified.`;
}

/**
 * Save the stored record exactly as it is, so a damaged project can leave the
 * browser. No normalization, no repair, no re-stamp: what the user gets is the
 * bytes the checksum rejected, which is what a bug report needs.
 */
async function exportRawProjectRecord(projectId: string, projectName: string): Promise<void> {
  try {
    const raw = await store.readProjectRecord(projectId);
    if (!raw) {
      uiAlert("The stored record could not be read, so there is nothing to export.");
      return;
    }
    const blob = new Blob([JSON.stringify(raw, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(projectName || "project").replace(/[^\w.-]+/g, "_")}.damaged.obs.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
  } catch (error) {
    console.error("[projects] exporting the damaged record failed", projectId, error);
    uiAlert("The damaged record could not be exported. Your project is still stored exactly as it is.");
  }
}

export async function openProject(id: string) {
  const loader = (ctx.features as any).appLoader;
  if (loader?.isActive?.()) return;
  /** Longest a restore may sit on one stage before the overlay is released. */
  const RESTORE_WATCHDOG_MS = 60_000;
  let lastStage = "starting";
  let restoreWatchdog: number | null = null;
  const stage = (text: string, pct: number): void => {
    lastStage = text;
    try { loader?.set?.(text, pct); } catch { /* */ }
  };

  // Crash triage for a manual open (#101 follow-up, rank 4): the boot
  // step only recovers the auto-reopen target, and only when it runs — a
  // crash whose marker was never triaged (boot recovery failed and kept
  // the marker) must be replayed HERE, before loadProjectDoc refuses a
  // corrupt primary record or concludes "project not found". Gated on
  // the marker for THIS project only: no marker, no journal read — a
  // clean open never touches the journal. Dynamic imports keep the
  // persistence cycle (persistence imports projects) out of the static
  // graph; both modules are loaded by the time any open runs.
  try {
    const { readCrashMarker } = await import("./persistence");
    const marker = readCrashMarker();
    if (marker && marker.projectId === id) {
      const { recoverCrashedProject, dispatchRecoveryOutcome } = await import("./journal-recovery");
      const outcome = await recoverCrashedProject(id);
      dispatchRecoveryOutcome(outcome);
      if (outcome.suppressReopen) {
        toast("warn", "This project was deleted before the crash — it will not be reopened.");
        return;
      }
      if (outcome.error) {
        console.warn("[projects] crash recovery reported an error; opening the last saved record", outcome.error);
        toast("warn", `Crash recovery ran into a problem — opening the last saved project instead. (${outcome.error})`);
      } else if (outcome.restored) {
        const n = outcome.appliedSeqs.length;
        toast("success", outcome.status === "partial"
          ? `Journal replay recovered ${n} change${n === 1 ? "" : "s"} up to entry #${outcome.lastAppliedSeq}; ${outcome.quarantined.length} damaged ${outcome.quarantined.length === 1 ? "entry was" : "entries were"} set aside.`
          : `Journal replay recovered ${n} change${n === 1 ? "" : "s"} — your work is back.`);
      }
    }
  } catch (e) {
    // Recovery must never block opening: fall through to the normal
    // load, which reports a corrupt primary honestly.
    console.warn("[projects] manual-open crash recovery failed; opening the last saved record", e);
  }

  // Triage the stored document BEFORE touching the scene: a corrupted or
  // newer-schema record is reported here, never silently discarded.
  const load = await store.loadProjectDoc(id);
  if (!load.loaded) {
    if (load.fatal === "Project not found.") {
      uiAlert("Project not found.");
      return;
    }
    console.error("[projects] refusing to open corrupted project", id, load.fatal, load.issues);
    uiAlert(`This project's stored data is damaged and cannot be opened safely.\n\n${load.fatal}` +
      (load.issues.length ? `\n\nDetails:\n· ${load.issues.join("\n· ")}` : "") +
      `\n\nYour data was NOT deleted — restore a checkpoint via File → Menu → Recovery checkpoints…, or open a .obsproj backup.`);
    return;
  }
  const doc = load.doc;

  // Stored checksum triage (P0-02 residual): verify the stored bytes
  // hash to the checksum stamped at save time BEFORE touching the scene.
  // A mismatch means the stored record is corrupt — refuse to open it,
  // exactly like the corrupt-record refusal above. A legacy record
  // without a checksum opens with a warning and is stamped on first save.
  const rawRecord = await store.readProjectRecord(id);
  const integrityStatus = await checkProjectDocIntegrity(rawRecord);
  if (integrityStatus === "mismatch") {
    console.error("[projects] refusing to open project with checksum mismatch", id);
    // The refusal offers the way back instead of naming a menu path: the newest
    // verified checkpoint (restored here, with the damaged record left exactly
    // as it is) or an export of the damaged record itself. Nothing is deleted
    // on any path out of this branch.
    let newest: { id: number; createdAt: number; elementCount: number } | null = null;
    try {
      const listed = await store.listProjectRecoverySnapshots(id);
      const first = listed.snapshots[0];
      if (first) newest = { id: first.id, createdAt: first.createdAt, elementCount: first.elementCount };
    } catch (error) {
      console.error("[projects] could not list recovery checkpoints for a damaged project", id, error);
    }
    const choice = await showIntegrityRecoveryOffer({
      projectName: doc.name,
      checkpoint: newest ? { at: newest.createdAt, elementCount: newest.elementCount } : null,
    });
    if (choice === "restore" && newest) {
      // Store-level restore on this project id: `current` is still the previous
      // project here, so the project-scoped restore helper would target the
      // wrong record.
      const result = await store.restoreProjectSnapshot(id, newest.id);
      if (result.restored) {
        toast("info", "Checkpoint restored — reopening the project.");
        await openProject(id);
      } else {
        uiAlert(result.refusedReason
          ? `That checkpoint could not be restored: ${result.refusedReason}`
          : "That checkpoint could not be restored. Your damaged record is untouched — export it, or open a .obsproj backup through File → Open File.");
      }
      return;
    }
    if (choice === "export") {
      await exportRawProjectRecord(id, doc.name);
      return;
    }
    if (choice !== "quarantine") return;
    // Read-only from here: the record is hydrated so the user can see what is
    // in it, but every write is refused (see saveProject) and the note travels
    // into whatever copy he saves.
    quarantineOpen = { projectId: id, at: Date.now() };
    toast("warn", "Read-only: this project failed its checksum. File → Save As… keeps a copy; the damaged record is not modified.");
  }
  if (integrityStatus === "legacy") {
    toast("warn", "This project was saved before integrity checks — it will be verified from its next save.");
  }
  if (quarantineOpen && quarantineOpen.projectId === id) {
    const note = quarantineNote(quarantineOpen.at);
    doc.description = doc.description ? `${doc.description}\n${note}` : note;
    // The dialog warned once; this keeps the warning visible while the project
    // is open, because the title bar would otherwise still read "SAVED".
    setReadOnlyBanner(true, doc.name);
  } else {
    setReadOnlyBanner(false);
  }
  const resumeHistory = await history.beginDocumentTransition();
  transitioning = true; // hydration must not flag the document dirty (set after the await above so a rejection cannot latch it on)
  // Set when documentation adoption/reset during hydration must be
  // written back into the document; consumed in the finally below,
  // once markDirty is no longer suppressed by the transition.
  let documentationNeedsSave = false;
  // Same contract for units: a legacy document's detailed config is
  // resolved at open and written back by autosave (Batch 1b).
  let unitsNeedsSave = false;
  try {
    // Persist the outgoing project before tearing down its scene.
    if (current && current.id !== id && dirty) await saveProject(true);
    loader?.begin?.(`Opening ${doc.name}…`, { cancellable: false });
    // Every stage is recorded, and a watchdog finishes the overlay if the
    // restore stops moving. A restore that never settles used to leave the
    // overlay at its last percentage for ever: no error, no workspace, nothing
    // to click. Landing the user in the workspace with a named stage is worse
    // than a clean restore and far better than a dead screen.
    stage("Clearing current scene…", 0.05);
    restoreWatchdog = window.setTimeout(() => {
      console.error(`[projects] restore stalled at "${lastStage}"`);
      try { loader?.finish?.(); } catch { /* */ }
      toast("warn", `Opening this project is taking unusually long — it stopped at "${lastStage}". The workspace was opened so you can carry on; some saved data may be missing.`);
    }, RESTORE_WATCHDOG_MS);
    // A hydration that never settles must not hold the open. Reported on the
    // deployed build: the page stayed responsive, no console error, all models
    // loaded, and the overlay sat at 82% with the document-transition lock
    // still held - so one awaited step in this tail never settled and the open
    // never reached its finally. Each awaited step below now runs under a
    // deadline; one that overruns is recorded as a load issue naming what did
    // not come back, and the open carries on to completion, the lock release
    // and the overlay finish.
    const RESTORE_STEP_MS = 20_000;
    const RESTORE_TAIL_BUDGET_MS = 45_000;
    let restoreTailDeadline = 0;
    async function bounded<T>(label: string, work: Promise<T>): Promise<T | undefined> {
      if (!restoreTailDeadline) restoreTailDeadline = Date.now() + RESTORE_TAIL_BUDGET_MS;
      const remaining = restoreTailDeadline - Date.now();
      if (remaining <= 0) {
        load.issues.push(`${label} was skipped: the restore ran out of time`);
        return undefined;
      }
      const ms = Math.min(RESTORE_STEP_MS, remaining);
      const settled = work.then(
        (value) => ({ ok: true as const, value }),
        (error) => ({ ok: false as const, error }),
      );
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<"expired">((resolve) => {
        timer = setTimeout(() => resolve("expired"), ms);
      });
      try {
        const result = await Promise.race([settled, expired]);
        if (result === "expired") {
          console.warn(`[projects] restore step "${label}" did not finish in ${Math.round(ms / 1000)}s; carrying on`);
          load.issues.push(`${label} did not finish within ${Math.round(ms / 1000)}s`);
          return undefined;
        }
        if (!result.ok) throw result.error;
        return result.value;
      } finally {
        if (timer != null) clearTimeout(timer);
      }
    }

    await clearScene();

    current = doc;
    setProjectInfoContext(current);
    dirty = false;
    // The project's units drive the display from the start of
    // hydration, so every panel rebuilt below reads in them. The
    // change listener's dirty write is suppressed by the transition;
    // unitsNeedsSave carries the migration to the finally below.
    try { unitsNeedsSave = applyProjectUnits(doc); }
    catch (e) { console.warn("[projects] units apply failed", e); }
    detachedModels = 0;

    stage("Reading stored blobs…", 0.12);
    const blobs = await store.getModelBlobs(id);
    const loadedIds = new Set<string>();
    const missingModels: string[] = [];
    const importer = (ctx.features as any).importer;

    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      const pct = 0.15 + 0.6 * ((i + 1) / Math.max(1, blobs.length));
      stage(`Loading model ${i + 1} / ${blobs.length} · ${b.name}`, pct);
      try {
        if (b.modelId.startsWith("aux-")) {
          await (ctx.features as any).fileInterop?.restoreAux?.(b.blob, b.name, b.modelId);
          loadedIds.add(b.modelId);
          continue;
        }
        const buf = await b.blob.arrayBuffer();
        await ctx.fragments.core.load(new Uint8Array(buf), { modelId: b.modelId });

        // Register (default offset 0,0,0) and immediately apply saved offset.
        importer?.registerModel?.(b.modelId);
        const meta = doc.models?.find((m) => m.id === b.modelId);
        if (meta?.position) {
          importer?.setModelOffset?.(b.modelId, meta.position);
          if (meta.rotationY) importer?.setModelRotation?.(b.modelId, meta.rotationY);
          console.log(
            `[projects] applied offset for "${b.modelId}" → ` +
              `(${meta.position[0].toFixed(3)}, ${meta.position[1].toFixed(3)}, ${meta.position[2].toFixed(3)})`,
          );
        }
        establishSceneOffset(b.modelId);
        loadedIds.add(b.modelId);
      } catch (e) {
        console.error("[projects] model load failed:", b.name, e);
        try { (ctx.fragments.list as any).delete?.(b.modelId); } catch { /* */ }
        missingModels.push(b.modelId);
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    for (const m of doc.models ?? []) {
      if (!loadedIds.has(m.id) && !missingModels.includes(m.id)) {
        missingModels.push(m.id);
        try { (ctx.fragments.list as any).delete?.(m.id); } catch { /* */ }
      }
    }

    stage("Verifying loaded models…", 0.78);
    const stale = (await bounded("linked model verification", verifyLoadedModels(loadedIds))) ?? [];
    for (const sid of stale) if (!missingModels.includes(sid)) missingModels.push(sid);

    if (missingModels.length) {
      const missing = new Set(missingModels);
      for (const m of doc.models ?? []) if (missing.has(m.id)) (m as any).missing = true;
      for (const issue of doc.issues ?? []) {
        pruneViewpoint(issue.viewpoint, missing);
        for (const c of issue.comments ?? []) if (c.viewpoint) pruneViewpoint(c.viewpoint, missing);
      }
    }

    stage("Restoring project data…", 0.82);
    // Each hydration owns its failure: one bad legacy value must cost that
    // store, not the whole open. They were bare calls, so a throw here
    // rejected the restore and (before the watchdog) left the overlay dead.
    try { setIssues(doc.issues ?? []); } catch (e) { load.issues.push(`issues did not restore: ${(e as Error).message}`); }
    try { setCostData(doc.cost ?? null); } catch (e) { load.issues.push(`cost data did not restore: ${(e as Error).message}`); }
    try { setGrids(doc.grids ?? []); } catch (e) { load.issues.push(`grids did not restore: ${(e as Error).message}`); }
    try { setLevels(doc.levels ?? []); } catch (e) { load.issues.push(`levels did not restore: ${(e as Error).message}`); }
    try { hydrateKind("authored", doc.elements ?? []); } catch (e) { load.issues.push(`elements did not restore: ${(e as Error).message}`); }
    // The document holds everything up to its last completed save. A session
    // mirror newer than this document holds the edits made after that save —
    // the ones a reload during a save would otherwise lose — and it is applied
    // here, where the document's own elements have just landed, so it can
    // replace them rather than race the open.
    try {
      // Bounded like every other hydration in this restore tail: a slow or
      // failing mirror must not hold the open past the watchdog.
      const mirrorMod: any = await bounded("session mirror", import("./session-elements"));
      const kept = mirrorMod.applyMirrorOverDocument(doc as { id?: string; updatedAt?: number });
      if (kept > 0) {
        console.log(`[session-elements] kept ${kept} authored element(s) made after the last save`);
        // The recovery banner has already told the user what the journal did,
        // and its wording says to redraw anything drawn after the last save.
        // The mirror just brought that work back, so the banner has to say so.
        void import("../../features/project-recovery")
          .then((m) => m.noteSessionMirrorRestored(kept))
          .catch(() => { /* the banner is a message, not the recovery */ });
      }
    } catch (e) { console.warn("[session-elements] the newer session mirror could not be applied", e); }
    // Parametric restore: constraints + dim locks back into their stores
    // (passive — the saved elements already sit at their locked values).
    try {
      const n = importConstraints((doc as any).parametricConstraints ?? []);
      if (n > 0) console.log(`[projects] restored ${n} parametric constraint(s)`);
    } catch (e) { console.warn("[projects] constraint restore failed", e); }
    try {
      const locks = (doc as any).dimLocks ?? [];
      const restored = (ctx.features as any).authoring?.setDimLocks?.(locks);
      if (restored > 0) console.log(`[projects] restored ${restored} dimension lock(s)`);
    } catch (e) { console.warn("[projects] dim-lock restore failed", e); }
    try {
      await bounded("work planes", restoreProjectWorkPlanes(doc.workPlanes));
    } catch (e) { console.warn("[projects] work plane restore failed", e); }
    try {
      const lifecycle = (ctx.features as any).mep?.lifecycle;
      if (typeof lifecycle?.hydrate === "function") lifecycle.hydrate(doc.mepLifecycle ?? {});
      const kbRules = (ctx.features as any).kbCsdRulesPanel;
      if (typeof kbRules?.setProfile === "function") kbRules.setProfile(doc.kbCsdProfile ?? null);
    } catch (e) { console.warn("[projects] MEP lifecycle restore failed", e); }

    // openbim-levels:ui-wired:projects
    try {
      const levelsMod: any = await bounded("levels", import("../levels/levels"));
      const seeded = levelsMod.levels.ensureSeed();
      const savedActive = (doc as any).activeLevelId;
      if (savedActive && seeded.some((l: any) => l.id === savedActive)) {
        levelsMod.levels.setActiveId(savedActive);
      } else if (seeded.length) {
        levelsMod.levels.setActiveId(seeded[0].id);
      }
    } catch (e) {
      console.warn("[projects] level restore failed", e);
    }
    // Documentation system: views, view templates + bindings, revisions +
    // clouds and schedule definitions back into their stores, BEFORE
    // annotations/sheets so they clear against this project's views.
    // Absent sections follow the ownership rule (adopt the local mirror
    // once as migration, or reset when it belongs to another project);
    // adoption/reset sets documentationNeedsSave so the migrated state
    // is written back into the document by autosave. A malformed section
    // is repaired entry by entry (never throws); drops are logged.
    try {
      const docMod: any = await bounded("documentation persistence", import("../documentation/documentation-persistence"));
      const restored = docMod.restoreDocumentation((doc as any).documentation ?? null, id);
      if (restored.needsSave) documentationNeedsSave = true;
      if (restored.issues.length) {
        console.warn("[projects] documentation restore issues:", restored.issues);
      } else if (restored.applied) {
        console.log(`[projects] restored documentation: ${restored.counts.views} view(s), ${restored.counts.templates} template(s), ${restored.counts.revisions} revision(s), ${restored.counts.clouds} cloud(s), ${restored.counts.schedules} schedule(s)`);
      }
    } catch (e) { console.warn("[projects] documentation restore failed", e); }
    try {
      const annot: any = await bounded("annotation store", import("../views/annotation-store"));
      annot.deserializeAll((doc.annotations as any) ?? null);
    } catch { /* */ }
    try {
      const sheetsMod: any = await bounded("sheets", import("../sheets/sheets"));
      sheetsMod.loadSheetsFromProject(doc.sheets, doc.titleblocks, doc.viewportTypes, doc.sheetLists, doc.printSets, doc.printSettings, doc.cadLayerMapping);
    } catch (e) { console.warn("[projects] sheet restore failed", e); }
    try {
      const tl: any = await bounded("transmittal log", import("../sheets/transmittal-log"));
      tl.loadTransmittalsFromProject(doc.transmittals);
    } catch (e) { console.warn("[projects] transmittal log restore failed", e); }
    try {
      const team: any = await bounded("team", import("./team"));
      const kept = team.loadTeamFromProject((doc as any).team);
      if (kept) console.log(`[projects] restored project team: ${kept} member(s)`);
    } catch (e) { console.warn("[projects] team restore failed", e); }
    // Project activity: the project's own log comes back first, then this open
    // is appended to it, so the newest line is the open that just happened.
    try {
      const act: any = await bounded("activity log", import("../collaboration/activity-log"));
      act.loadActivityFromProject((doc as any).activity);
      act.recordActivity("project-open", `Opened "${String((doc as any).name ?? "project")}"`);
    } catch (e) { console.warn("[projects] activity log restore failed", e); }
    try {
      const msMod: any = await bounded("module state", import("./module-state"));
      (await bounded("module state providers", import("./module-state-providers")))?.registerProjectModuleStates();
      const res = msMod.restoreModuleState((doc as any).moduleState ?? null);
      if (res.issues.length) console.warn("[projects] module state restore issues:", res.issues);
    } catch (e) { console.warn("[projects] module state restore failed", e); }
    try {
      // Adopt legacy plan records losslessly (deterministic id
      // stamps / duplicate rekeys, counts logged) before they enter
      // the panel or the pending slot.
      const migratedPlan = migratePlanAnnotationSnapshot(
        doc.planDimensions ?? [], doc.planAnnotations ?? null,
      );
      const pdApi = (ctx.features as any).planDims;
      if (pdApi?.load) pdApi.load(migratedPlan.dims);
      else (ctx.features as any).pendingPlanDims = migratedPlan.dims;
      const paApi = (ctx.features as any).planAnno;
      if (paApi?.load) paApi.load(migratedPlan.anno);
      else (ctx.features as any).pendingPlanAnno = migratedPlan.anno;
      const prApi = (ctx.features as any).planRegions;
      if (prApi?.load) prApi.load((doc as any).planRegions2d ?? []);
      else {
        (ctx.features as any).pendingPlanRegions = (doc as any).planRegions2d ?? [];
        // Load the store now anyway: a sheet drawn before the plan
        // workspace ever opens must still show its regions (the
        // annotation layer reads the store, and migrates legacy
        // `plan:<levelName>` keys at draw time).
        const regionsMod = await bounded("plan regions", import("../filled-regions/types"));
        regionsMod?.loadRegions((doc as any).planRegions2d ?? []);
      }
    } catch { /* */ }

    // If no saved offsets, apply the saved positioning mode instead.
    const hasSavedOffsets = (doc.models ?? []).some(
      (m) => m.position && (Math.abs(m.position[0]) > 1e-6 || Math.abs(m.position[1]) > 1e-6 || Math.abs(m.position[2]) > 1e-6),
    );
    if (!hasSavedOffsets && importer?.applyPositioningMode) {
      const mode = (doc as any).positioningMode ?? "origin-to-origin";
      try { await bounded("model positioning", importer.applyPositioningMode(mode)); } catch (e) { console.warn(e); }
    }

    try { computeSceneBounds(); } catch (e) { load.issues.push(`scene bounds not recomputed: ${(e as Error).message}`); }

    const nativeTwins = Array.isArray((doc as any).nativeTwins)
      ? (doc as any).nativeTwins
      : ((doc as any).fragEdits ?? []);
    if (Array.isArray(nativeTwins) && nativeTwins.length) {
      stage(`Restoring ${nativeTwins.length} native twin(s)…`, 0.9);
      try { await bounded("native twins", (ctx.features as any).fragEdit?.deserializeNativeTwins?.(nativeTwins)); } catch {
        try { await bounded("native edits", (ctx.features as any).fragEdit?.deserialize?.(nativeTwins)); } catch { /* */ }
      }
    }

    try {
      const clash = services.tryUse("clash");
      clash?.deserializeStates?.((doc as any).clashStates ?? []);
      // Only when the document carries scenarios: legacy projects keep their
      // localStorage working copy instead of being wiped.
      if ((doc as any).clashScenarios != null) {
        clash?.restoreScenarios?.((doc as any).clashScenarios);
      }
    } catch { /* */ }

    // Same legacy guard as scenarios: a document without the field (older
    // project) keeps the working classification assignments it has.
    try {
      if ((doc as any).classificationAssignments != null) {
        const cl: any = await bounded("classification", import("../classification"));
        cl.restoreAssignments((doc as any).classificationAssignments);
      }
    } catch { /* classification optional */ }

    stage("Rebuilding panels…", 0.96);
    setTimeout(() => { try { void refreshModelSelectionUI(); } catch { /* */ } }, 300);

    loadNorth(doc.north);
    resetCameraUpright();
    const st = doc.appState;
    if (st?.cam && st?.target) {
      ctx.world.camera.controls.setLookAt(
        st.cam[0], st.cam[1], st.cam[2],
        st.target[0], st.target[1], st.target[2], true,
      );
      updateClipping();
    } else fitAll();

    setTimeout(() => {
      try { (ctx.cam as any)?.recoverView?.(); } catch { /* */ }
    }, 600);

    if (missingModels.length) showMissingModelsBanner(missingModels);

    recordLastProjectId(id); // so the next boot can auto-reopen
    stage("Done.", 1);
    notify();
    // User families travel with the project. This MUST run after
    // notify() above: the family store's project-change hook clears the
    // store and reloads from localStorage, which would wipe a restore
    // done any earlier. Same legacy guard as classification: a document
    // without the field (older project) keeps the working families it has.
    try {
      if ((doc as any).userFamilies != null) {
        const fam = await bounded("user families", import("../families/store"));
        const report = fam?.familyStore.restoreUserFamilies((doc as any).userFamilies);
        if (report?.skipped.length) {
          load.issues.push(
            `Dropped ${report.skipped.length} invalid user famil${report.skipped.length === 1 ? "y" : "ies"} from the saved document: ` +
            report.skipped.map((s) => `${s.id} (${s.reason})`).join(", "),
          );
        }
      }
    } catch { /* families optional */ }

    // Each project owns its coordinate system: an older document without one clears the previous project's.
    try {
      const rg = (await bounded("coordinate system", import("../export/ifc-georef")))?.restoreGeoref((doc as any).georef);
      if (rg?.reason) load.issues.push(`Dropped the saved coordinate system: ${rg.reason}`);
    } catch { /* georef optional */ }

    // Project Base Point / Survey Point: same ownership rule as the georeference above.
    try {
      const bp = await bounded("project base point", import("../project-base-point/types"));
      const rb = bp?.importBaseSurveyState((doc as any).baseSurveyPoints);
      if (rb?.reason) load.issues.push(`Dropped the saved Project Base Point / Survey Point: ${rb.reason}`);
    } catch { /* base/survey points optional */ }

    // CRS WKT for lon/lat: same ownership rule; it is not part of the IFC georeference.
    try {
      const pcs = await bounded("CRS WKT", import("../gis/point-coordinate-system"));
      const rw = pcs?.restoreCrsWkt((doc as any).crsWkt);
      if (rw?.reason) load.issues.push(`Dropped the saved CRS WKT: ${rw.reason}`);
    } catch { /* CRS WKT optional */ }

    // Missing families on instances are reported, never silently
    // dropped: the elements stay in the document with their familyId
    // intact, so re-importing the family restores them.
    try {
      const fam = await bounded("families", import("../families/store"));
      const famIndex = await bounded("family index", import("../families/project-families"));
      const missing = famIndex?.findMissingFamilies(doc.elements ?? [], (fid) => fam?.familyStore.get(fid) != null) ?? [];
      if (missing.length) {
        const byFamily = new Map<string, number>();
        for (const m of missing) byFamily.set(m.familyId, (byFamily.get(m.familyId) ?? 0) + 1);
        load.issues.push(
          `${missing.length} element(s) reference ${byFamily.size} missing famil${byFamily.size === 1 ? "y" : "ies"}: ` +
          [...byFamily.entries()].map(([fid, n]) => `${fid} (${n} element${n === 1 ? "" : "s"})`).join(", ") +
          ". The elements were kept; re-import the family to restore them.",
        );
      }
    } catch { /* families optional */ }
    // Surface every repair made while loading — never a silent fix.
    if (load.issues.length || load.migrations.length) {
      const detail = [...load.migrations, ...load.issues].join(" ");
      console.warn("[projects] project loaded with repairs:", detail);
      toast("warn", `Project repaired on load: ${detail}`);
    }
  } catch (err) {
    console.error("[projects] openProject failed", err);
    uiAlert(`Could not open project: ${err instanceof Error ? err.message : err}`);
  } finally {
    transitioning = false;
    if (restoreWatchdog != null) { clearTimeout(restoreWatchdog); restoreWatchdog = null; }
    // Units/migration write-back is skipped in quarantine read-only:
    // the damaged record must not be written, and the migration
    // re-derives on the next open of a repaired copy.
    if (current?.id === id && (documentationNeedsSave
      || ((unitsNeedsSave || pendingMigratedProjectId === id)
        && quarantineOpen?.projectId !== id))) markDirty();
    if (pendingMigratedProjectId === id) pendingMigratedProjectId = null;
    resumeHistory();
    setTimeout(() => loader?.finish?.(), 180);
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Banners
   ═════════════════════════════════════════════════════════════════════════ */
function showMissingModelsBanner(models: string[]) {
  const id = "obs-missing-models-banner";
  document.getElementById(id)?.remove();
  const banner = document.createElement("div");
  banner.id = id;
  banner.style.cssText =
    "position:fixed;right:16px;bottom:52px;z-index:9000;max-width:420px;" +
    "background:var(--bg-floating,#1c1e28);color:var(--text-primary,#e8eaf0);" +
    "border:1px solid var(--warning,#f59e0b);border-inline-start:3px solid var(--warning,#f59e0b);" +
    "border-radius:6px;padding:12px 14px;font:12px/1.5 system-ui,sans-serif;" +
    "box-shadow:0 12px 32px rgba(0,0,0,.45)";
  banner.innerHTML =
    `<div style="font-weight:700;margin-bottom:6px;color:var(--warning,#f59e0b)">⚠ ${models.length} linked model(s) not loaded</div>` +
    `<div style="font-size:11px;opacity:.85;margin-bottom:8px;max-height:140px;overflow:auto">` +
      models.map((m) => `<div style="font-family:monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">· ${esc(m)}</div>`).join("") +
    `</div>`;
  const close = document.createElement("button");
  close.textContent = "Dismiss";
  close.style.cssText = "padding:4px 12px;background:var(--bg-hover,#232633);color:inherit;" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;font-size:11px";
  close.onclick = () => banner.remove();
  banner.appendChild(close);
  document.body.appendChild(banner);
  setTimeout(() => { if (banner.isConnected) banner.remove(); }, 20_000);
}

/* ═════════════════════════════════════════════════════════════════════════
   Delete
   ═════════════════════════════════════════════════════════════════════════ */
export async function deleteProjectById(id: string) {
  if (readLastProjectIdSafe() === id) clearLastProjectId(); // never auto-reopen a deleted project
  // The store deletes the project document and all model blobs atomically.
  await store.deleteProjectRecord(id);
  if (current?.id === id) {
    current = null;
    setProjectInfoContext(null);
    // No project open: the display returns to the localStorage
    // no-project default the project never overwrote.
    units.setProjectBound(false);
    notify();
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Import persistence hook
   ═════════════════════════════════════════════════════════════════════════ */
export function onModelImported(modelId: string, name: string, bytes: Uint8Array | null) {
  if (!current) {
    detachedModels++;
    notify();
    return;
  }
  if (!bytes || !bytes.byteLength) {
    const meta = current.models.find((m) => m.id === modelId);
    if (meta) meta.name = name;
    else current.models.push({ id: modelId, name, bytes: 0 });
    markDirty();
    return;
  }
  // Capture the owning project before starting asynchronous storage work.
  // The store updates its persisted document and blob in one transaction, and
  // refuses to recreate the project if it was deleted while the import ran.
  const project = current;
  const projectId = project.id;
  const blob = new Blob([bytes as unknown as BlobPart]);
  const meta = project.models.find((m) => m.id === modelId);
  if (meta) {
    meta.name = name;
    meta.bytes = blob.size;
    (meta as any).missing = false;
  } else {
    project.models.push({ id: modelId, name, bytes: blob.size });
  }
  markDirty();

  void store.putImportedModel(projectId, modelId, name, blob)
    .then((saved) => {
      if (!saved) {
        console.warn(`[projects] skipped model payload for deleted project "${projectId}"`);
      }
    })
    .catch((e) => console.error(`[projects] blob save FAILED for "${name}"`, e));
}

/* ═════════════════════════════════════════════════════════════════════════
   Setup
   ═════════════════════════════════════════════════════════════════════════ */
let moduleStateListenerInstalled = false;
let unitsListenerInstalled = false;
let migrationListenerInstalled = false;

export function setupProjects() {
  if (!workPlaneListenerInstalled) {
    window.addEventListener("obs:work-plane-changed", () => {
      if (!restoringWorkPlanes) markDirty();
    });
    workPlaneListenerInstalled = true;
  }
  if (!moduleStateListenerInstalled) {
    window.addEventListener(MODULE_STATE_CHANGED_EVENT, () => markDirty());
    moduleStateListenerInstalled = true;
  }
  if (!unitsListenerInstalled) {
    unitsListenerInstalled = true;
    // A units change while a project is open is project data
    // (Batch 1b): record the detailed config + coarse family on the
    // document and mark dirty for autosave. Suppressed during
    // open/create hydration (applyProjectUnits already recorded the
    // resolved config; marking dirty there would autosave a
    // half-restored document) and in quarantine read-only, where
    // the stored record must not be written. With no project open
    // the change is the localStorage default's, handled in units.ts.
    units.onChange(() => {
      if (!current || transitioning) return;
      if (quarantineOpen && quarantineOpen.projectId === current.id) return;
      current.unitsConfig = units.snapshotProjectUnits();
      current.units = unitFamilyOf(current.unitsConfig.config);
      markDirty();
    });
  }
  if (!migrationListenerInstalled) {
    migrationListenerInstalled = true;
    window.addEventListener(PROJECT_DATA_MIGRATED_EVENT, (ev) => {
      const projectId = (ev as CustomEvent).detail?.projectId as string | undefined;
      if (!projectId) return;
      if (transitioning) {
        pendingMigratedProjectId = projectId;
      } else if (current?.id === projectId) {
        markDirty();
      }
    });
  }
  const api = {
    getCurrentProject, isDirty, createProject, openProject,
    deleteProjectById, saveProject, onModelImported, markDirty,
    listProjectRecoverySnapshots, restoreProjectRecoverySnapshot,
    getSaveState, isTransitioning,
  };
  ctx.features.projects = api;
  // Register on the typed service registry too. Without this the boot
  // watchdog warned "core service(s) still unregistered: projects" on every
  // load and services.tryUse("projects") returned null.
  registerService("projects", api);
  onIssuesChanged(() => markDirty());
  onCostChanged(() => markDirty());
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      void saveProject();
    }
  });
  // NOTE: the autosave interval intentionally lives in ./persistence.ts
  // (setupProjectPersistence), which adds an in-flight guard, a transition
  // guard and unload safety. All time-based writes stay behind one owner.
        }
