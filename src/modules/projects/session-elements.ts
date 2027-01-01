/**
 * Session mirror for authored geometry.
 *
 * The app can be used with no project open (the workspace entry points leave
 * `getCurrentProject()` null and the header says "No project"). In that session
 * everything that only lives in the project document is in memory: drawing a
 * wall and reloading lost it, silently, while sheets and parameters survived
 * because those stores keep a localStorage mirror. Measured on the deployed
 * app: 1 authored element before a reload, 0 after.
 *
 * This gives authored geometry the same treatment as `obs.sheets.v1`:
 *
 *  - written on every edit while no project is open (debounced),
 *  - read once at boot, only when no project opened, and hydrated through the
 *    same `hydrateKind("authored")` path a project restore uses,
 *  - cleared when a project becomes current, so a scratch session's geometry can
 *    never leak into a project (or into the next one),
 *  - ignored rather than repaired when it fails validation: a corrupt mirror is
 *    dropped, never half-loaded.
 *
 * Geometry is bigger than a sheet list, and localStorage is around 5 MB, so
 * there is a hard size ceiling. Above it the mirror is removed and the user is
 * told plainly that this session's geometry is too large to survive a reload and
 * that saving a project is how to keep it — never a silent failure.
 */
import { hydrateKind, serializeKind } from "../../core/element-store";
import { notify as toast } from "../../core/notify";

export const SESSION_ELEMENTS_KEY = "obs.session.elements.v1";
/** Levels and grids are small and travel with the geometry, but under their own
 *  keys so a too-large geometry mirror never costs a session its levels. */
export const SESSION_LEVELS_KEY = "obs.session.levels.v1";
export const SESSION_GRIDS_KEY = "obs.session.grids.v1";
/** Plan-view work is project data too: dimensions, annotations, 2D regions,
 *  dimension locks and parametric constraints only live in the project
 *  document, so a session with no project open used to lose all of it on a
 *  reload while the geometry came back. One key each, so a too-large mirror
 *  never costs the session its other plan data. */
export const SESSION_PLAN_DIMS_KEY = "obs.session.plandims.v1";
export const SESSION_PLAN_ANNO_KEY = "obs.session.plananno.v1";
export const SESSION_PLAN_REGIONS_KEY = "obs.session.planregions.v1";
export const SESSION_DIMLOCKS_KEY = "obs.session.dimlocks.v1";
export const SESSION_CONSTRAINTS_KEY = "obs.session.constraints.v1";
/** Ceiling for one plan-data mirror. localStorage is ~5 MB per origin and the
 *  geometry mirror may already hold 2.5 MB of it. */
export const SESSION_PLAN_MAX_BYTES = 500_000;
/** Ceiling for the serialized mirror. localStorage is ~5 MB per origin; leave room for the other mirrors. */
export const SESSION_ELEMENTS_MAX_BYTES = 2_500_000;
const MIRROR_DEBOUNCE_MS = 1500;
const MIRROR_VERSION = 1;

export interface SessionElementsMirror {
  version: number;
  at: number;
  elements: unknown[];
  /** The project these elements belong to, or null for a scratch session. */
  projectId?: string | null;
}

export type MirrorWriteStatus = "saved" | "empty" | "too-big" | "unavailable";

let warnedTooBig = false;
let warnedPlanTooBig = false;
let warnedUnavailable = false;
/** Set once this boot put mirrored state back, so the late fallback step
 *  never hydrates a second time over a live session. */
let restoredThisBoot = false;
/** The project-change listener is installed once per boot. */
let listenerInstalled = false;

function storage(): Storage | null {
  try {
    const ls = (globalThis as any).localStorage;
    return ls && typeof ls.getItem === "function" ? (ls as Storage) : null;
  } catch {
    return null;
  }
}

/**
 * Serialize the authored elements and keep them for the next reload.
 * Returns what happened so callers (and tests) can see it; never throws.
 */
export function mirrorAuthoredElements(now: number = Date.now(), projectId: string | null = null): MirrorWriteStatus {
  const ls = storage();
  if (!ls) return "unavailable";
  let elements: unknown[];
  try {
    elements = serializeKind("authored");
  } catch {
    return "unavailable";
  }
  if (!elements.length) {
    // An empty write must not delete a mirror that may hold edits made after the
    // last save. Boot sees an empty element list before the document loads, and
    // it does not know yet which project is opening - so a project's mirror is
    // kept for a project write AND for a write that names no project at all.
    if (projectId) return "empty";
    if (readMirrorPayload()?.projectId) return "empty";
    try { ls.removeItem(SESSION_ELEMENTS_KEY); } catch { /* */ }
    return "empty";
  }
  const payload: SessionElementsMirror = { version: MIRROR_VERSION, at: now, elements, projectId };
  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch {
    return "unavailable";
  }
  if (json.length > SESSION_ELEMENTS_MAX_BYTES) {
    // Drop the old copy too: a stale half-model is worse than none.
    try { ls.removeItem(SESSION_ELEMENTS_KEY); } catch { /* */ }
    if (!warnedTooBig) {
      warnedTooBig = true;
      const mb = (json.length / 1_000_000).toFixed(1);
      toast("warn", `This session's geometry is too large to keep across a reload (${mb} MB). ` +
        "Save it as a project to keep it — a reload will discard it.");
    }
    return "too-big";
  }
  try {
    ls.setItem(SESSION_ELEMENTS_KEY, json);
    return "saved";
  } catch {
    if (!warnedUnavailable) {
      warnedUnavailable = true;
      toast("warn", "This browser would not store the session's geometry, so a reload will discard it. " +
        "Save it as a project to keep it.");
    }
    return "unavailable";
  }
}

/** The whole mirror payload, or null when absent, unreadable or another version. */
export function readMirrorPayload(): SessionElementsMirror | null {
  const ls = storage();
  if (!ls) return null;
  let raw: string | null = null;
  try { raw = ls.getItem(SESSION_ELEMENTS_KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SessionElementsMirror>;
    if (!parsed || parsed.version !== MIRROR_VERSION) return null;
    if (!Array.isArray(parsed.elements) || !parsed.elements.length) return null;
    for (const el of parsed.elements) {
      if (!el || typeof el !== "object" || typeof (el as any).id !== "string") return null;
    }
    return { version: MIRROR_VERSION, at: Number(parsed.at) || 0, elements: parsed.elements,
      projectId: typeof parsed.projectId === "string" ? parsed.projectId : null };
  } catch { return null; }
}

/** The mirrored elements, or null when absent or not usable as-is. */
export function readMirroredElements(): unknown[] | null {
  const ls = storage();
  if (!ls) return null;
  let raw: string | null = null;
  try { raw = ls.getItem(SESSION_ELEMENTS_KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SessionElementsMirror>;
    if (!parsed || parsed.version !== MIRROR_VERSION) return null;
    if (!Array.isArray(parsed.elements) || !parsed.elements.length) return null;
    // Every record must be an object with an id — the shape hydrateKind expects.
    for (const el of parsed.elements) {
      if (!el || typeof el !== "object" || typeof (el as any).id !== "string") return null;
    }
    return parsed.elements;
  } catch {
    return null;
  }
}

/** localStorage pointer auto-reopen resolves at the end of boot. */
const LAST_PROJECT_KEY = "obs.projects.lastId";

/**
 * True when a saved project is expected to reopen later in boot. The mirror
 * then waits for it: hydrating first would put a scratch session's geometry on
 * screen and replace it a moment later, and the project document is
 * authoritative either way.
 */
export function reopenPending(): boolean {
  const ls = storage();
  if (!ls) return false;
  try {
    const lastId = ls.getItem(LAST_PROJECT_KEY);
    return typeof lastId === "string" && lastId.length > 0;
  } catch {
    return false;
  }
}

/** True once this boot restored mirrored geometry, levels or grids. */
export function sessionRestored(): boolean {
  return restoredThisBoot;
}

/**
 * Is there anything in the session mirror to bring back?
 *
 * The restore notice is shown from this and nothing else, so a first visit —
 * or a session that was left empty — never sees it.
 */
export function hasSessionMirror(): boolean {
  if (readMirroredElements()) return true;
  if (readMirroredList(SESSION_LEVELS_KEY) || readMirroredList(SESSION_GRIDS_KEY)) return true;
  for (const key of [SESSION_PLAN_DIMS_KEY, SESSION_PLAN_ANNO_KEY, SESSION_PLAN_REGIONS_KEY, SESSION_DIMLOCKS_KEY, SESSION_CONSTRAINTS_KEY]) {
    if (readMirroredJsonValue(key)) return true;
  }
  return false;
}

/** Drop the mirrored levels and grids (a project is authoritative from then on). */
export function clearMirroredDatums(): void {
  const ls = storage();
  if (!ls) return;
  try {
    ls.removeItem(SESSION_LEVELS_KEY);
    ls.removeItem(SESSION_GRIDS_KEY);
  } catch { /* */ }
}

export function clearMirroredElements(): void {
  const ls = storage();
  if (!ls) return;
  try { ls.removeItem(SESSION_ELEMENTS_KEY); } catch { /* */ }
}

/** Write one small session list (levels, grids) — same validation contract as the geometry mirror. */
function mirrorSmallList(key: string, records: unknown[], now: number): MirrorWriteStatus {
  const ls = storage();
  if (!ls) return "unavailable";
  if (!records.length) {
    try { ls.removeItem(key); } catch { /* */ }
    return "empty";
  }
  try {
    ls.setItem(key, JSON.stringify({ version: MIRROR_VERSION, at: now, elements: records }));
    return "saved";
  } catch {
    return "unavailable";
  }
}

/** Read one small session list, or null when absent or not usable as-is. */
export function readMirroredList(key: string): unknown[] | null {
  const ls = storage();
  if (!ls) return null;
  let raw: string | null = null;
  try { raw = ls.getItem(key); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SessionElementsMirror>;
    if (!parsed || parsed.version !== MIRROR_VERSION) return null;
    if (!Array.isArray(parsed.elements) || !parsed.elements.length) return null;
    for (const item of parsed.elements) {
      if (!item || typeof item !== "object" || typeof (item as any).id !== "string") return null;
    }
    return parsed.elements;
  } catch {
    return null;
  }
}

/**
 * Mirror the session's levels and grids. Loaded through a dynamic import so this
 * module stays testable without the authoring scene.
 */
export async function mirrorSessionDatums(now: number = Date.now()): Promise<{ levels: MirrorWriteStatus; grids: MirrorWriteStatus }> {
  let levels: unknown[] = [];
  let grids: unknown[] = [];
  try {
    const authoring = await import("../../features/authoring");
    levels = authoring.getLevels() ?? [];
    grids = authoring.getGrids() ?? [];
  } catch {
    return { levels: "unavailable", grids: "unavailable" };
  }
  return { levels: mirrorSmallList(SESSION_LEVELS_KEY, levels, now), grids: mirrorSmallList(SESSION_GRIDS_KEY, grids, now) };
}

/**
 * Boot: put the session's levels and grids back, but only when no project
 * opened. Returns how many of each were hydrated.
 */
export async function hydrateSessionDatums(): Promise<{ levels: number; grids: number }> {
  const { getCurrentProject } = await import("./projects");
  if (getCurrentProject()) return { levels: 0, grids: 0 };
  const levels = readMirroredList(SESSION_LEVELS_KEY);
  const grids = readMirroredList(SESSION_GRIDS_KEY);
  if (!levels && !grids) return { levels: 0, grids: 0 };
  try {
    const authoring = await import("../../features/authoring");
    if (levels) authoring.setLevels(levels as any);
    if (grids) authoring.setGrids(grids as any);
    if ((levels?.length ?? 0) || (grids?.length ?? 0)) restoredThisBoot = true;
    return { levels: levels?.length ?? 0, grids: grids?.length ?? 0 };
  } catch (e) {
    console.warn("[session-elements] hydrating the mirrored levels/grids failed; starting with the defaults", e);
    return { levels: 0, grids: 0 };
  }
}

/**
 * Boot: put the mirrored geometry back, but only when no project opened.
 * Returns how many elements were hydrated (0 when nothing was mirrored).
 */
export async function hydrateSessionElements(): Promise<number> {
  const { getCurrentProject } = await import("./projects");
  if (getCurrentProject()) return 0;
  const elements = readMirroredElements();
  if (!elements) return 0;
  try {
    hydrateKind("authored", elements);
    if (elements.length) restoredThisBoot = true;
    return elements.length;
  } catch (e) {
    console.warn("[session-elements] hydrating the mirrored geometry failed; starting empty", e);
    return 0;
  }
}

/**
 * Boot: a reopened project is authoritative for everything that reached disk,
 * but the mirror can hold edits made after that save - the ones a reload taken
 * during a save would otherwise lose. Restore them only when the mirror belongs
 * to this same project and was written after the document was last saved;
 * anything else would put one project's geometry on another, or resurrect a
 * state the document has since moved past.
 */
/**
 * The one rule for preferring a mirror over a saved document: same project,
 * and written strictly after the document was last saved. A scratch session's
 * mirror (no project id) never qualifies, and neither does an older one - both
 * would put geometry on a document that does not contain it.
 */
export function mirrorOverridesProject(
  payload: SessionElementsMirror | null,
  proj: { id?: string; updatedAt?: number } | null,
): boolean {
  if (!payload || !proj?.id) return false;
  if (!payload.projectId || payload.projectId !== proj.id) return false;
  const savedAt = Number(proj.updatedAt) || 0;
  return payload.at > savedAt;
}

export function applyMirrorOverDocument(doc: { id?: string; updatedAt?: number } | null): number {
  const payload = readMirrorPayload();
  // TEMPORARY diagnostic: the probe reads this to see the decision.
  try { (globalThis as any).__mirrorDecision = { hasPayload: !!payload, at: payload?.at ?? null,
    pid: payload?.projectId ?? null, n: payload?.elements?.length ?? 0,
    docId: doc?.id ?? null, docAt: doc?.updatedAt ?? null, override: mirrorOverridesProject(payload, doc) }; } catch { /* */ }
  if (!payload || !mirrorOverridesProject(payload, doc)) return 0;
  try {
    hydrateKind("authored", payload.elements);
    restoredThisBoot = true;
    return payload.elements.length;
  } catch (e) {
    console.warn("[session-elements] hydrating the newer session mirror failed; keeping the saved document", e);
    return 0;
  }
}

/**
 * Keep the mirror in step with the session. Every edit is mirrored (debounced);
 * a mirror written while a project is current carries that project's id, and
 * hydrateMirrorOverProject only prefers it when it is newer than the document.
 */
/**
 * True when this project's document has actually been written.
 *
 * A project becomes current before it is persisted: "Save as project" creates
 * the document at once and writes it seconds later (measured at 5.6 s for a
 * one-element project on the deployed app). Clearing the session mirror at the
 * moment the project appears deleted the only copy of the work while the
 * document was still being written, so a reload in that window lost the
 * session entirely - no project stored, no pointer to reopen it, no mirror.
 * The last-project pointer is recorded immediately after the write lands, so
 * it is the honest "this project is on disk" signal.
 */
function projectIsPersisted(id: string): boolean {
  try {
    return localStorage.getItem("obs.projects.lastId") === id;
  } catch {
    return false; // unreadable storage: keep the mirror rather than risk the work
  }
}

export async function setupSessionElementsMirror(): Promise<() => void> {
  // Installed once per boot: the early step and the late fallback step both
  // call this, and two listeners would double every mirror write.
  if (listenerInstalled) return () => { /* already listening */ };
  // Imported here rather than at the top: the mirror's own tests load this
  // module without the project store, the scene or the DOM.
  const { getCurrentProject, onProjectChanged } = await import("./projects");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  const onChange = () => {
    if (!active) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      try {
        const cur = getCurrentProject();
        // Geometry is mirrored either way. With a persisted project open the
        // payload carries its id, so boot can restore edits that never reached
        // disk (a reload during a save) without touching another project.
        mirrorAuthoredElements(Date.now(), cur?.id ?? null);
        if (cur && projectIsPersisted(cur.id)) {
          // Levels, grids and plan data are project-level and the document
          // carries them; mirroring those too would be a second source of truth.
          clearMirroredDatums();
          clearMirroredPlanData();
        } else {
          void mirrorSessionDatums();
          void mirrorSessionPlanData();
        }
      } catch { /* best effort — the project save path still covers a real project */ }
    }, MIRROR_DEBOUNCE_MS);
  };
  onProjectChanged(onChange);
  listenerInstalled = true;
  return () => {
    active = false;
    listenerInstalled = false;
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** Write one plan-data mirror (any JSON value: a list, or an object for the
 *  annotation store). Same contract as the geometry mirror: an empty value
 *  clears the key, an oversized one clears it and says so once, and nothing
 *  ever throws. */
function mirrorJsonValue(key: string, value: unknown, now: number): MirrorWriteStatus {
  const ls = storage();
  if (!ls) return "unavailable";
  const isEmpty = value === null || value === undefined
    || (Array.isArray(value) && value.length === 0)
    || (typeof value === "object" && !Array.isArray(value) && Object.keys(value as object).length === 0);
  if (isEmpty) {
    try { ls.removeItem(key); } catch { /* */ }
    return "empty";
  }
  let json: string;
  try {
    json = JSON.stringify({ version: MIRROR_VERSION, at: now, value });
  } catch {
    return "unavailable";
  }
  if (json.length > SESSION_PLAN_MAX_BYTES) {
    try { ls.removeItem(key); } catch { /* */ }
    if (!warnedPlanTooBig) {
      warnedPlanTooBig = true;
      toast("warn", `This session's plan annotations and dimensions are too large to keep across a reload ` +
        `(${(json.length / 1_000_000).toFixed(1)} MB). Save it as a project to keep it — a reload will discard it.`);
    }
    return "too-big";
  }
  try {
    ls.setItem(key, json);
    return "saved";
  } catch {
    return "unavailable";
  }
}

/** One mirrored plan-data value, or null when absent or unreadable. */
export function readMirroredJsonValue(key: string): unknown | null {
  const ls = storage();
  if (!ls) return null;
  let raw: string | null = null;
  try { raw = ls.getItem(key); } catch { return null; }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { version?: number; value?: unknown };
    if (!parsed || parsed.version !== MIRROR_VERSION) return null;
    return parsed.value ?? null;
  } catch {
    return null;
  }
}

/**
 * Mirror the session's plan-view work: dimensions, annotations, 2D regions,
 * dimension locks and parametric constraints. Every store is optional — a
 * module that is not loaded contributes an empty mirror rather than an error.
 */
export interface PlanMirrorSources {
  /** Feature registry to read from. Defaults to ctx.features; tests pass a stub. */
  features?: any;
  /** Constraint export. Defaults to the parametric store; tests pass a stub. */
  exportConstraints?: () => unknown;
}

export async function mirrorSessionPlanData(
  now: number = Date.now(),
  sources: PlanMirrorSources = {},
): Promise<Record<string, MirrorWriteStatus>> {
  const out: Record<string, MirrorWriteStatus> = {};
  let f: any = sources.features ?? {};
  if (!sources.features) {
    try { f = (await import("../../core/context")).ctx.features; } catch { f = {}; }
  }
  try { out.planDims = mirrorJsonValue(SESSION_PLAN_DIMS_KEY, f.planDims?.serialize?.() ?? null, now); }
  catch { out.planDims = "unavailable"; }
  try { out.planAnno = mirrorJsonValue(SESSION_PLAN_ANNO_KEY, f.planAnno?.serialize?.() ?? null, now); }
  catch { out.planAnno = "unavailable"; }
  try { out.planRegions = mirrorJsonValue(SESSION_PLAN_REGIONS_KEY, f.planRegions?.serialize?.() ?? null, now); }
  catch { out.planRegions = "unavailable"; }
  try { out.dimLocks = mirrorJsonValue(SESSION_DIMLOCKS_KEY, f.authoring?.getDimLocks?.() ?? null, now); }
  catch { out.dimLocks = "unavailable"; }
  try {
    const cons = sources.exportConstraints
      ? sources.exportConstraints()
      : (await import("../parametric-constraints/types")).exportConstraints();
    out.constraints = mirrorJsonValue(SESSION_CONSTRAINTS_KEY, cons, now);
  } catch { out.constraints = "unavailable"; }
  return out;
}

/** Drop every mirrored plan-data key (a project is authoritative from then on). */
export function clearMirroredPlanData(): void {
  const ls = storage();
  if (!ls) return;
  for (const key of [SESSION_PLAN_DIMS_KEY, SESSION_PLAN_ANNO_KEY, SESSION_PLAN_REGIONS_KEY, SESSION_DIMLOCKS_KEY, SESSION_CONSTRAINTS_KEY]) {
    try { ls.removeItem(key); } catch { /* */ }
  }
}

/**
 * Boot: put the session's plan-view work back, but only when no project
 * opened. Restores through the same APIs a project open uses, so a mirrored
 * session behaves exactly like a reopened project.
 */
export async function hydrateSessionPlanData(
  opts: { features?: any; projectOpen?: boolean; importConstraints?: (value: unknown) => number } = {},
): Promise<{ dims: number; anno: number; regions: number; dimLocks: number; constraints: number }> {
  const none = { dims: 0, anno: 0, regions: 0, dimLocks: 0, constraints: 0 };
  if (opts.projectOpen !== undefined) {
    if (opts.projectOpen) return none;
  } else {
    const { getCurrentProject } = await import("./projects");
    if (getCurrentProject()) return none;
  }
  const dims = readMirroredJsonValue(SESSION_PLAN_DIMS_KEY);
  const anno = readMirroredJsonValue(SESSION_PLAN_ANNO_KEY);
  const regions = readMirroredJsonValue(SESSION_PLAN_REGIONS_KEY);
  const locks = readMirroredJsonValue(SESSION_DIMLOCKS_KEY);
  const cons = readMirroredJsonValue(SESSION_CONSTRAINTS_KEY);
  if (!dims && !anno && !regions && !locks && !cons) return none;
  const out = { ...none };
  try {
    const f: any = opts.features ?? (await import("../../core/context")).ctx.features;
    if (Array.isArray(dims) && dims.length) {
      if (typeof f.planDims?.load === "function") f.planDims.load(dims);
      else f.pendingPlanDims = dims;
      out.dims = dims.length;
    }
    if (anno && typeof anno === "object") {
      if (typeof f.planAnno?.load === "function") f.planAnno.load(anno);
      else f.pendingPlanAnno = anno;
      out.anno = Array.isArray((anno as any).annotations) ? (anno as any).annotations.length : 1;
    }
    if (Array.isArray(regions) && regions.length) {
      if (typeof f.planRegions?.load === "function") f.planRegions.load(regions);
      else f.pendingPlanRegions = regions;
      out.regions = regions.length;
    }
    if (Array.isArray(locks) && locks.length) {
      const restored = f.authoring?.setDimLocks?.(locks);
      out.dimLocks = typeof restored === "number" ? restored : locks.length;
    }
    if (Array.isArray(cons) && cons.length) {
      const importFn = opts.importConstraints
        ?? (await import("../parametric-constraints/types")).importConstraints;
      const n = importFn(cons);
      out.constraints = typeof n === "number" ? n : cons.length;
    }
  } catch (e) {
    console.warn("[session-elements] hydrating the mirrored plan data failed; starting without it", e);
  }
  if (out.dims || out.anno || out.regions || out.dimLocks || out.constraints) restoredThisBoot = true;
  return out;
}

/** Test hook: write one small session list without loading the authoring scene. */
export function mirrorSmallListForTest(key: string, records: unknown[], now: number): MirrorWriteStatus {
  return mirrorSmallList(key, records, now);
}

/** Test hook: forget the once-per-session warnings. */
export function resetSessionElementsWarningsForTest(): void {
  warnedTooBig = false;
  warnedPlanTooBig = false;
  warnedUnavailable = false;
  restoredThisBoot = false;
  listenerInstalled = false;
}
