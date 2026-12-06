/**
 * "Save as project" for a session that has work in it but no project open.
 *
 * A fresh authoring session starts detached: you can draw walls, set levels
 * and grids, dimension a plan, and none of it belongs to a project. That work
 * lives in memory and the localStorage session mirrors, and it dies on reload
 * once those are cleared. The ribbon said so ("NO PROJECT — UNSAVED"), but a
 * label is not an action: the only way to make the work survive was to find
 * File ▸ New Project, which creates an empty project and clears the scene.
 *
 * This offers the action instead, quietly and only when there is something to
 * save. It does not create a project on its own: no project appears that the
 * user did not ask for. adoptSceneAsProject() is the existing path that turns
 * the live scene into a project without clearing it.
 */
import { getElements, getGrids, getLevels } from "./authoring";
import { adoptSceneAsProject, getCurrentProject } from "../modules/projects/projects";
import { notify } from "../core/notify";

/** Session mirrors that hold authored plan work while no project is open. */
const PLAN_MIRROR_KEYS = [
  "obs.session.plandims.v1",
  "obs.session.plananno.v1",
  "obs.session.planregions.v1",
];

/**
 * The levels every fresh session is seeded with (modules/levels/levels.ts
 * DEFAULT_LEVELS). They exist before the user does anything, so they are not
 * evidence of authored work: counting them made the offer appear on an empty
 * workspace, which is exactly what it must not do.
 */
const SEEDED_LEVELS = [
  { name: "Level 0", elevation: 0 },
  { name: "Level 1", elevation: 3 },
  { name: "Level 2", elevation: 6 },
];

/** True when the level list is still exactly the seeded defaults. */
function levelsAreSeededOnly(levels: { name?: string; elevation?: number }[]): boolean {
  if (levels.length !== SEEDED_LEVELS.length) return false;
  return SEEDED_LEVELS.every(
    (d, i) => (levels[i]?.name ?? "") === d.name && Number(levels[i]?.elevation) === d.elevation,
  );
}

/**
 * True when a session mirror holds something the user authored. The mirrors
 * are written at boot with an empty payload (`{"version":1,"at":…,"value":
 * {"tags":[],"notes":[],"callouts":[]}}`), so their length says nothing about
 * content — a byte-length check made an untouched workspace look authored.
 * Both shapes are handled: a `{value: …}` wrapper and a bare array/object.
 */
function mirrorHasWork(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const value =
      parsed && typeof parsed === "object" && "value" in (parsed as Record<string, unknown>)
        ? (parsed as Record<string, unknown>).value
        : parsed;
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === "object") {
      return Object.values(value as Record<string, unknown>).some((v) =>
        Array.isArray(v) ? v.length > 0 : v != null && v !== "" && v !== false,
      );
    }
    return false;
  } catch {
    return raw.trim().length > 2; // unreadable mirror: assume something is there
  }
}

/**
 * True when this session holds authored work worth saving: elements, grids,
 * levels beyond the seeded defaults, or plan dimensions / annotations /
 * regions. False for a fresh session and for one whose stores are unreadable,
 * so the offer never appears on an empty workspace.
 */
export function hasAuthoredWork(): boolean {
  try {
    if (getElements().length > 0) return true;
    if (getGrids().length > 0) return true;
    if (!levelsAreSeededOnly(getLevels() as { name?: string; elevation?: number }[])) return true;
    for (const key of PLAN_MIRROR_KEYS) {
      if (mirrorHasWork(localStorage.getItem(key))) return true;
    }
  } catch {
    /* a broken store must not claim there is work */
  }
  return false;
}

/**
 * Turn the live session into a project so it survives a reload. Returns false
 * when there is nothing to do (a project is already open, or the session is
 * empty). Never clears the scene.
 */
export async function saveSessionAsProject(): Promise<boolean> {
  if (getCurrentProject()) return false;
  if (!hasAuthoredWork()) return false;
  const doc = await adoptSceneAsProject();
  notify("success", `Saved this session as the project “${doc.name}”. It now survives a reload.`);
  return true;
}
