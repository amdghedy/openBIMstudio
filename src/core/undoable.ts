import { ctx } from "./context";

/**
 * Run an element-editing function so the whole change is one undo step.
 * Delegates to the authoring service (full element snapshot before/after,
 * covers params, properties, name, type, and added/removed elements).
 * Falls back to running fn directly when authoring is not mounted.
 */
export function undoable<T>(label: string, fn: () => T, changed?: (r: T) => boolean): T {
  const a = (ctx.features as Record<string, any>)?.authoring;
  if (typeof a?.runUndoable === "function") return a.runUndoable(label, fn, changed);
  return fn();
}
