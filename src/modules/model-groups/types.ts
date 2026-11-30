// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsModelGroups: any;

/**
 * Model groups — group elements for reuse + placement.
 *
 * RVT's "Model Groups" let users group elements (walls, doors,
 * furniture, etc.) into a reusable unit. The group can be placed
 * multiple times — editing one instance updates all.
 *
 * Also supports "Attached Groups" (detail groups for 2D annotations).
 */

import { notifyModuleStateChanged } from "../projects/module-state";

export interface ModelGroup {
  id: string;
  name: string;
  /** Element IDs in this group. */
  elementIds: string[];
  /** Group type: model (3D) or detail (2D annotations). */
  type: "model" | "detail";
  /** Placed instances: array of [x, z] positions + rotation. */
  instances: Array<{ position: [number, number]; rotation: number }>;
}

const groups = new Map<string, ModelGroup>();
let idCounter = 0;

/** Snapshot for the project document. */
export function exportGroupsState(): ModelGroup[] {
  return JSON.parse(JSON.stringify([...groups.values()]));
}

/** Replace all groups from a saved snapshot (invalid entries are skipped). */
export function importGroupsState(list: unknown): void {
  groups.clear();
  idCounter = 0;
  if (!Array.isArray(list)) return;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const g = raw as Partial<ModelGroup>;
    if (typeof g.id !== "string" || typeof g.name !== "string" || !Array.isArray(g.elementIds)) continue;
    const instances = Array.isArray(g.instances)
      ? g.instances.filter((i) => i && Array.isArray(i.position) && i.position.length === 2 && typeof i.rotation === "number")
      : [];
    groups.set(g.id, { id: g.id, name: g.name, elementIds: g.elementIds.map(String), type: g.type === "detail" ? "detail" : "model", instances });
    const n = Number(/(\d+)$/.exec(g.id)?.[1] ?? 0);
    if (n > idCounter) idCounter = n;
  }
}

export function createGroup(name: string, elementIds: string[], type: "model" | "detail" = "model"): ModelGroup {
  const group: ModelGroup = {
    id: `group-${++idCounter}`,
    name,
    elementIds,
    type,
    instances: [{ position: [0, 0], rotation: 0 }],
  };
  groups.set(group.id, group);
  notifyModuleStateChanged();
  console.log(`[model-groups] created "${name}" with ${elementIds.length} element(s)`);
  return group;
}

export function listGroups(): ModelGroup[] { return [...groups.values()]; }
export function getGroup(id: string): ModelGroup | null { return groups.get(id) ?? null; }

export function placeGroupInstance(groupId: string, position: [number, number], rotation: number = 0): void {
  const group = groups.get(groupId);
  if (!group) return;
  group.instances.push({ position, rotation });
  notifyModuleStateChanged();
  console.log(`[model-groups] placed instance of "${group.name}" at [${position}]`);
}

export function removeGroupInstance(groupId: string, index: number): void {
  const group = groups.get(groupId);
  if (!group || index < 0 || index >= group.instances.length) return;
  group.instances.splice(index, 1);
  notifyModuleStateChanged();
}

export function deleteGroup(id: string): void {
  groups.delete(id);
  notifyModuleStateChanged();
  console.log(`[model-groups] deleted ${id}`);
}

export function dissolveGroup(id: string): string[] | null {
  const group = groups.get(id);
  if (!group) return null;
  groups.delete(id);
  notifyModuleStateChanged();
  console.log(`[model-groups] dissolved "${group.name}" — ${group.elementIds.length} elements freed`);
  return group.elementIds;
}

let installed = false;
export function setupModelGroups() {
  if (installed) return; installed = true;
  obsModelGroups = {
    create: createGroup, list: listGroups, get: getGroup,
    place: placeGroupInstance, removeInstance: removeGroupInstance,
    delete: deleteGroup, dissolve: dissolveGroup,
  };
  console.log("[model-groups] ready. Group elements via the model-groups API create(name, ids).");
}
