/**
 * Scope Box — 3D cropping volume that can be applied to multiple views.
 *
 * BIM-equivalent of RVT's "Scope Box" tool. Defines a rectangular volume
 * (XZ footprint + min/max elevation) that crops visible geometry in any
 * view it is applied to.
 *
 * Stored centrally in a registry, so a single scope box can be referenced
 * by N views (plan, section, 3D).
 */

export interface ScopeBox {
  /** Unique ID. */
  id: string;
  /** Human label. */
  name: string;
  /** World min corner. */
  min: { x: number; y: number; z: number };
  /** World max corner. */
  max: { x: number; y: number; z: number };
  /** Colour (hex). */
  color: number;
  /** Views this box is applied to. */
  appliedToViews: string[];
}

import { notifyModuleStateChanged } from "../projects/module-state";

const registry = new Map<string, ScopeBox>();

let counter = 0;

/** Snapshot for the project document. */
export function exportScopeBoxState(): ScopeBox[] {
  return JSON.parse(JSON.stringify([...registry.values()]));
}

const isXyz = (v: any): v is { x: number; y: number; z: number } =>
  !!v && [v.x, v.y, v.z].every((n) => typeof n === "number" && Number.isFinite(n));

/** Replace all scope boxes from a saved snapshot (invalid entries are skipped). */
export function importScopeBoxState(list: unknown): void {
  registry.clear();
  counter = 0;
  if (!Array.isArray(list)) return;
  for (const raw of list) {
    const b = raw as Partial<ScopeBox> | null;
    if (!b || typeof b.id !== "string" || typeof b.name !== "string" || !isXyz(b.min) || !isXyz(b.max)) continue;
    registry.set(b.id, {
      id: b.id, name: b.name, min: { ...b.min }, max: { ...b.max },
      color: typeof b.color === "number" ? b.color : 0x2563eb,
      appliedToViews: Array.isArray(b.appliedToViews) ? b.appliedToViews.map(String) : [],
    });
    const n = Number(/(\d+)$/.exec(b.id)?.[1] ?? 0);
    if (n > counter) counter = n;
  }
}

/** Create and register a new scope box. */
export function createScopeBox(input: Partial<ScopeBox> = {}): ScopeBox {
  const id = input.id ?? `sb-${++counter}`;
  const box: ScopeBox = {
    id,
    name: input.name ?? `Scope Box ${counter}`,
    min: input.min ?? { x: 0, y: 0, z: 0 },
    max: input.max ?? { x: 10, y: 4, z: 10 },
    color: input.color ?? 0x2563eb,
    appliedToViews: input.appliedToViews ?? [],
  };
  registry.set(id, box);
  notifyModuleStateChanged();
  return box;
}

/** List all scope boxes. */
export function listScopeBoxes(): ScopeBox[] {
  return Array.from(registry.values());
}

/** Get a scope box by ID. */
export function getScopeBox(id: string): ScopeBox | undefined {
  return registry.get(id);
}

/** Delete a scope box by ID. */
export function deleteScopeBox(id: string): boolean {
  const ok = registry.delete(id);
  if (ok) notifyModuleStateChanged();
  return ok;
}

/** Update a scope box (returns the updated copy). */
export function updateScopeBox(id: string, patch: Partial<ScopeBox>): ScopeBox | undefined {
  const existing = registry.get(id);
  if (!existing) return undefined;
  const updated: ScopeBox = {
    ...existing,
    ...patch,
    min: { ...existing.min, ...(patch.min ?? {}) },
    max: { ...existing.max, ...(patch.max ?? {}) },
    appliedToViews: patch.appliedToViews ?? existing.appliedToViews,
  };
  registry.set(id, updated);
  notifyModuleStateChanged();
  return updated;
}

/** Apply a scope box to a view. */
export function applyToView(boxId: string, viewId: string): boolean {
  const box = registry.get(boxId);
  if (!box) return false;
  if (!box.appliedToViews.includes(viewId)) box.appliedToViews.push(viewId);
  notifyModuleStateChanged();
  return true;
}

/** Scope boxes applied to one view (R14: a scope box applied to a view crops that view). */
export function scopeBoxesForView(viewId: string): ScopeBox[] {
  return Array.from(registry.values()).filter((b) => b.appliedToViews.includes(viewId));
}

/** Remove a scope box from a view. */
export function removeFromView(boxId: string, viewId: string): boolean {
  const box = registry.get(boxId);
  if (!box) return false;
  box.appliedToViews = box.appliedToViews.filter((v) => v !== viewId);
  notifyModuleStateChanged();
  return true;
}

/** Check if a point is inside the scope box (for view clipping). */
export function pointInScope(box: ScopeBox, x: number, y: number, z: number): boolean {
  return (
    x >= box.min.x && x <= box.max.x &&
    y >= box.min.y && y <= box.max.y &&
    z >= box.min.z && z <= box.max.z
  );
}

/** Check if an element's bounding box intersects the scope box. */
export function bboxIntersectsScope(
  box: ScopeBox,
  elementMin: { x: number; y: number; z: number },
  elementMax: { x: number; y: number; z: number },
): boolean {
  return (
    elementMin.x <= box.max.x && elementMax.x >= box.min.x &&
    elementMin.y <= box.max.y && elementMax.y >= box.min.y &&
    elementMin.z <= box.max.z && elementMax.z >= box.min.z
  );
}

/** Clear the registry (used in tests). */
export function resetScopeBoxes(): void {
  registry.clear();
  counter = 0;
}
