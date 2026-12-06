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
/** Ceiling for the serialized mirror. localStorage is ~5 MB per origin; leave room for the other mirrors. */
export const SESSION_ELEMENTS_MAX_BYTES = 2_500_000;
const MIRROR_DEBOUNCE_MS = 1500;
const MIRROR_VERSION = 1;

export interface SessionElementsMirror {
  version: number;
  at: number;
  elements: unknown[];
}

export type MirrorWriteStatus = "saved" | "empty" | "too-big" | "unavailable";

let warnedTooBig = false;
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
export function mirrorAuthoredElements(now: number = Date.now()): MirrorWriteStatus {
  const ls = storage();
  if (!ls) return "unavailable";
  let elements: unknown[];
  try {
    elements = serializeKind("authored");
  } catch {
    return "unavailable";
  }
  if (!elements.length) {
    try { ls.removeItem(SESSION_ELEMENTS_KEY); } catch { /* */ }
    return "empty";
  }
  const payload: SessionElementsMirror = { version: MIRROR_VERSION, at: now, elements };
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
 * Keep the mirror in step with the session. While no project is open every edit
 * is mirrored (debounced); the moment a project becomes current the mirror is
 * dropped, because the project document is authoritative from then on.
 */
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
        if (getCurrentProject()) {
          clearMirroredElements();
          clearMirroredDatums();
        } else {
          mirrorAuthoredElements();
          void mirrorSessionDatums();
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

/** Test hook: write one small session list without loading the authoring scene. */
export function mirrorSmallListForTest(key: string, records: unknown[], now: number): MirrorWriteStatus {
  return mirrorSmallList(key, records, now);
}

/** Test hook: forget the once-per-session warnings. */
export function resetSessionElementsWarningsForTest(): void {
  warnedTooBig = false;
  warnedUnavailable = false;
  restoredThisBoot = false;
  listenerInstalled = false;
}
