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
 * True when this session holds authored work worth saving: elements, levels,
 * grids, or plan dimensions / annotations / regions. False for a fresh session
 * and for one whose stores are unreadable, so the offer never appears on an
 * empty workspace.
 */
export function hasAuthoredWork(): boolean {
  try {
    if (getElements().length > 0) return true;
    if (getGrids().length > 0) return true;
    if (getLevels().length > 0) return true;
    for (const key of PLAN_MIRROR_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw && raw.length > 2) return true;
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
