/**
 * Project-scoped state for modules that keep their data in memory
 * (model groups, scope boxes, view filters + bindings, keynote assignments).
 *
 * Before this registry those stores were never written into the project
 * document, so everything a user created in them vanished on save/reopen.
 * Each module registers a provider; projects.ts writes `ProjectDoc.moduleState`
 * on save and hands it back on open. A document without a key resets that
 * module, so state from the previous project cannot leak into the next one.
 *
 * Dependency-free on purpose: modules import notifyModuleStateChanged from here
 * and must not pull in projects.ts.
 */

export interface ModuleStateProvider {
  serialize(): unknown;
  restore(data: unknown): void;
  reset(): void;
}

const providers = new Map<string, ModuleStateProvider>();

export const MODULE_STATE_CHANGED_EVENT = "obs-module-state-changed";

/**
 * A one-time migration wrote project data into the live stores
 * (Batch 1b: legacy localStorage saved views imported as kind-"3d"
 * ViewDefs). Detail: { projectId, kind }. projects.ts listens so
 * the migrated state is marked dirty for autosave even when the
 * migration ran during open/create hydration, when markDirty is
 * suppressed — the same needsSave contract documentation restore
 * uses, across the module boundary.
 */
export const PROJECT_DATA_MIGRATED_EVENT = "obs-project-data-migrated";

export function registerModuleState(key: string, provider: ModuleStateProvider): void {
  providers.set(key, provider);
}

export function listModuleStateKeys(): string[] {
  return [...providers.keys()];
}

/** Snapshot of every registered module that has something to save. */
export function serializeModuleState(): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const [key, p] of providers) {
    try {
      const data = p.serialize();
      if (data !== undefined && data !== null) out[key] = data;
    } catch (err) {
      console.warn(`[module-state] serialize failed for ${key}`, err);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

/** Apply a saved snapshot. Modules missing from it are reset. Never throws. */
export function restoreModuleState(data: unknown): { restored: string[]; reset: string[]; issues: string[] } {
  const rec = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const restored: string[] = [];
  const reset: string[] = [];
  const issues: string[] = [];
  for (const [key, p] of providers) {
    try {
      if (Object.prototype.hasOwnProperty.call(rec, key)) {
        p.restore(rec[key]);
        restored.push(key);
      } else {
        p.reset();
        reset.push(key);
      }
    } catch (err) {
      issues.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { restored, reset, issues };
}

/**
 * Restore only the named module stores from a snapshot (Transfer
 * Project Standards, Batch 8 Wave 4): a selective transfer must not
 * reset the stores it did not touch, which restoreModuleState would.
 * Keys with no registered provider are reported, never silently
 * dropped. Never throws.
 */
export function restoreModuleStateKeys(
  data: unknown,
  keys: readonly string[],
): { restored: string[]; issues: string[] } {
  const rec = data && typeof data === "object" && !Array.isArray(data)
    ? (data as Record<string, unknown>) : {};
  const restored: string[] = [];
  const issues: string[] = [];
  for (const key of keys) {
    const p = providers.get(key);
    if (!p) { issues.push(`${key}: no registered store`); continue; }
    try {
      p.restore(rec[key]);
      restored.push(key);
    } catch (err) {
      issues.push(`${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { restored, issues };
}

/** Tell the project a registered store changed, so autosave picks it up. */
export function notifyModuleStateChanged(): void {
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent(MODULE_STATE_CHANGED_EVENT));
    }
  } catch { /* */ }
}
