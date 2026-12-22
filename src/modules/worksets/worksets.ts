/**
 * Worksets — element-level workset partitioning for worksharing.
 *
 * BIM-equivalent of RVT's "Worksets" feature. A workset is a named bucket
 * of elements; each element belongs to exactly one workset. Worksets can be
 * visible/invisible per user and can be borrowed (locked) for editing.
 *
 * Stored centrally in a registry; the worksharing client syncs the registry
 * state to the collaboration server.
 */

import { notifyModuleStateChanged } from "../projects/module-state";

export interface Workset {
  id: string;
  name: string;
  /** Default visible? */
  defaultVisible: boolean;
  /** Owner (user ID). Empty = unowned. */
  owner: string;
  /** Element express IDs assigned to this workset. */
  elementIds: Set<number>;
  /** Per-user visibility overrides. */
  userVisibility: Record<string, boolean>;
}

export interface WorksetManagerOptions {
  /** Default workset name. */
  defaultWorksetName?: string;
  /** Current user ID. */
  currentUserId?: string;
}

const worksets = new Map<string, Workset>();
const elementToWorkset = new Map<number, string>();
let counter = 0;
let currentUser = "anonymous";
let restoring = false;
const changed = (): void => { if (!restoring) notifyModuleStateChanged(); };

/** Initialise the manager (creates a default workset if none exist). */
export function initWorksets(options: WorksetManagerOptions = {}): void {
  if (options.currentUserId) currentUser = options.currentUserId;
  if (worksets.size === 0) {
    const name = options.defaultWorksetName ?? "Shared Levels and Grids";
    createWorkset(name);
    createWorkset("Workset1");
  }
}

/** Create a new workset. */
export function createWorkset(name: string, defaultVisible = true): Workset {
  const id = `ws-${++counter}`;
  const ws: Workset = {
    id,
    name,
    defaultVisible,
    owner: "",
    elementIds: new Set(),
    userVisibility: {},
  };
  worksets.set(id, ws);
  changed();
  return ws;
}

/** List all worksets. */
export function listWorksets(): Workset[] {
  return Array.from(worksets.values());
}

/** Get a workset by ID. */
export function getWorkset(id: string): Workset | undefined {
  return worksets.get(id);
}

/** Rename a workset. */
export function renameWorkset(id: string, name: string): boolean {
  const ws = worksets.get(id);
  if (!ws) return false;
  ws.name = name;
  changed();
  return true;
}

/** Delete a workset (elements go back to default workset). */
export function deleteWorkset(id: string): boolean {
  const ws = worksets.get(id);
  if (!ws) return false;
  // Reassign elements to first remaining workset.
  const remaining = Array.from(worksets.values()).filter((w) => w.id !== id);
  const fallback = remaining[0];
  if (fallback) {
    for (const elId of ws.elementIds) {
      fallback.elementIds.add(elId);
      elementToWorkset.set(elId, fallback.id);
    }
  } else {
    for (const elId of ws.elementIds) elementToWorkset.delete(elId);
  }
  worksets.delete(id);
  changed();
  return true;
}

/** Assign an element to a workset. */
export function assignToWorkset(elementId: number, worksetId: string): boolean {
  const ws = worksets.get(worksetId);
  if (!ws) return false;
  // Remove from previous.
  const prev = elementToWorkset.get(elementId);
  if (prev) worksets.get(prev)?.elementIds.delete(elementId);
  ws.elementIds.add(elementId);
  elementToWorkset.set(elementId, worksetId);
  changed();
  return true;
}

/**
 * Numeric key for an authored (string) element id. The workset
 * registry keys elements by number (express-id heritage); authored
 * elements are assigned under this hash (the workset pack stamps
 * them so), and per-view workset visibility resolves through the
 * same hash so assignment and visibility agree.
 */
export function worksetElementKey(elementId: string): number {
  let h = 0;
  for (let i = 0; i < elementId.length; i++) {
    h = (Math.imul(31, h) + elementId.charCodeAt(i)) | 0;
  }
  return Math.abs(h) || 1;
}

/**
 * The workset an authored element belongs to, if any: registry
 * assignment by hashed id first, then the `workset` name stamp the
 * workset pack writes into element properties. Null = unassigned
 * (per-view workset visibility never hides unassigned elements).
 */
export function worksetForAuthoredElement(
  elementId: string,
  properties?: Record<string, unknown> | null,
): Workset | null {
  const byAssignment = getWorksetForElement(worksetElementKey(elementId));
  if (byAssignment) return byAssignment;
  const stamp = properties?.workset;
  if (typeof stamp === "string" && stamp) {
    return listWorksets().find((w) => w.name === stamp || w.id === stamp) ?? null;
  }
  return null;
}

/** Get the workset for an element. */
export function getWorksetForElement(elementId: number): Workset | undefined {
  const wsId = elementToWorkset.get(elementId);
  return wsId ? worksets.get(wsId) : undefined;
}

/** Borrow an element (locks it to current user). */
export function borrowElement(elementId: number, userId: string = currentUser): boolean {
  const ws = getWorksetForElement(elementId);
  if (!ws) return false;
  if (ws.owner && ws.owner !== userId) return false;
  ws.owner = userId;
  changed();
  return true;
}

/** Release a borrowed element. */
export function releaseElement(elementId: number, userId: string = currentUser): boolean {
  const ws = getWorksetForElement(elementId);
  if (!ws || ws.owner !== userId) return false;
  ws.owner = "";
  changed();
  return true;
}

/** Check if current user can edit an element. */
export function canEdit(elementId: number, userId: string = currentUser): boolean {
  const ws = getWorksetForElement(elementId);
  if (!ws) return true; // No workset assigned → freely editable.
  return !ws.owner || ws.owner === userId;
}

/** Toggle visibility of a workset for a user. */
export function setVisibility(worksetId: string, userId: string, visible: boolean): boolean {
  const ws = worksets.get(worksetId);
  if (!ws) return false;
  ws.userVisibility[userId] = visible;
  changed();
  return true;
}

/** Is a workset visible for the current user? */
export function isVisible(worksetId: string, userId: string = currentUser): boolean {
  const ws = worksets.get(worksetId);
  if (!ws) return false;
  if (userId in ws.userVisibility) return ws.userVisibility[userId];
  return ws.defaultVisible;
}

/** Get summary statistics. */
export function getWorksetSummary(): {
  total: number;
  totalElements: number;
  ownedByUser: number;
} {
  let totalElements = 0;
  let ownedByUser = 0;
  for (const ws of worksets.values()) {
    totalElements += ws.elementIds.size;
    if (ws.owner === currentUser) ownedByUser += ws.elementIds.size;
  }
  return {
    total: worksets.size,
    totalElements,
    ownedByUser,
  };
}

/** Reset workset registry (tests). */
export function resetWorksets(): void {
  worksets.clear();
  elementToWorkset.clear();
  counter = 0;
  currentUser = "anonymous";
}

/** Set current user (for testing). */
export function setCurrentUser(userId: string): void {
  currentUser = userId;
}

interface WorksetsState {
  counter: number;
  worksets: Array<Omit<Workset, "elementIds"> & { elementIds: number[] }>;
}

/** Snapshot for the project file. Undefined when nothing was ever created. */
export function exportWorksetsState(): WorksetsState | undefined {
  if (worksets.size === 0) return undefined;
  return {
    counter,
    worksets: Array.from(worksets.values()).map((w) => ({
      id: w.id,
      name: w.name,
      defaultVisible: w.defaultVisible,
      owner: w.owner,
      elementIds: Array.from(w.elementIds),
      userVisibility: { ...w.userVisibility },
    })),
  };
}

/** Restore a project snapshot; null/invalid clears the registry. Never throws. */
export function importWorksetsState(data: unknown): void {
  restoring = true;
  try {
    worksets.clear();
    elementToWorkset.clear();
    counter = 0;
    const d = data as Partial<WorksetsState> | null | undefined;
    if (!d || !Array.isArray(d.worksets)) return;
    for (const raw of d.worksets) {
      if (!raw || typeof raw.id !== "string" || typeof raw.name !== "string") continue;
      const ids = Array.isArray(raw.elementIds) ? raw.elementIds.filter((n) => Number.isFinite(n)) : [];
      worksets.set(raw.id, {
        id: raw.id,
        name: raw.name,
        defaultVisible: raw.defaultVisible !== false,
        owner: typeof raw.owner === "string" ? raw.owner : "",
        elementIds: new Set(ids),
        userVisibility: raw.userVisibility && typeof raw.userVisibility === "object" ? { ...raw.userVisibility } : {},
      });
      for (const id of ids) elementToWorkset.set(id, raw.id);
    }
    const maxId = Array.from(worksets.keys()).reduce((m, k) => Math.max(m, Number(k.replace(/^ws-/, "")) || 0), 0);
    counter = Math.max(typeof d.counter === "number" ? d.counter : 0, maxId);
  } finally {
    restoring = false;
  }
}
