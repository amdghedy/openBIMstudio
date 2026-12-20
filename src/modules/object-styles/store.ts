/**
 * Object styles project store (Batch 4 Wave 2).
 *
 * Holds the project's object styles, user line patterns/styles and
 * the line-weight-by-scale table. Persistence follows the module-
 * state pattern: registered in projects/module-state-providers.ts,
 * so the state travels in the project document and a document
 * without the key resets it (no leak between projects).
 * localStorage is only a session mirror, like the view-templates
 * store. Every mutator marks the project dirty and broadcasts
 * obs:vg-changed so open views repaint, the same refresh path the
 * VG dialog uses.
 */

import {
  defaultLineWeightTable,
  defaultObjectStylesState,
  normalizeObjectStylesState,
  objectStylesStateIsDefault,
  type GraphicsBand,
  type LinePatternDef,
  type LineStyleDef,
  type ObjectStyleBand,
  type ObjectStylesState,
} from "./types";
import { notifyModuleStateChanged } from "../projects/module-state";

const STORAGE_KEY = "obs.objectStyles.v1";

type Listener = () => void;

class ObjectStylesStore {
  private state: ObjectStylesState = defaultObjectStylesState();
  private listeners = new Set<Listener>();

  constructor() {
    this.loadMirror();
  }

  getState(): ObjectStylesState {
    return this.state;
  }

  onChange(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private loadMirror(): void {
    try {
      if (typeof localStorage === "undefined") return;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const restored = normalizeObjectStylesState(JSON.parse(raw));
      if (restored) this.state = restored;
    } catch {
      /* mirror is best-effort; defaults stand */
    }
  }

  /** dirty=false on restore/reset: loading a document must not flag
   *  it modified (module-state contract). */
  private commit(dirty = true): void {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      }
    } catch {
      /* mirror only */
    }
    if (dirty) notifyModuleStateChanged();
    for (const cb of this.listeners) {
      try { cb(); } catch { /* swallow listener errors */ }
    }
    if (!dirty) return;
    try {
      if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
        window.dispatchEvent(new CustomEvent("obs:vg-changed", {
          detail: { viewId: null, viewIds: [], objectStyles: true },
        }));
      }
    } catch { /* */ }
  }

  /* ── Object styles ────────────────────────────────────────────── */

  /** Set (or clear, with null) one explicit field of one band. */
  setObjectStyleField(
    key: string,
    band: GraphicsBand,
    field: keyof ObjectStyleBand,
    value: number | string | null,
  ): void {
    const row = { ...(this.state.objectStyles[key] ?? {}) };
    const bandRow: ObjectStyleBand = { ...(row[band] ?? {}) };
    if (value === null) delete bandRow[field];
    else (bandRow as Record<string, unknown>)[field] = value;
    if (Object.keys(bandRow).length) row[band] = bandRow;
    else delete row[band];
    if (row.projection || row.cut) this.state.objectStyles[key] = row;
    else delete this.state.objectStyles[key];
    this.commit();
  }

  /** Clear every explicit field for a key (back to surface defaults). */
  resetObjectStyle(key: string): void {
    if (!(key in this.state.objectStyles)) return;
    delete this.state.objectStyles[key];
    this.commit();
  }

  /* ── Line patterns / styles ───────────────────────────────────── */

  addLinePattern(def: LinePatternDef): boolean {
    if (this.state.linePatterns.some((p) => p.id === def.id)) return false;
    this.state.linePatterns.push({ ...def, builtin: false });
    this.commit();
    return true;
  }

  removeLinePattern(id: string): boolean {
    const before = this.state.linePatterns.length;
    this.state.linePatterns = this.state.linePatterns.filter((p) => p.id !== id);
    if (this.state.linePatterns.length === before) return false;
    this.commit();
    return true;
  }

  /** Create a user line style or record an edit to a built-in. */
  upsertLineStyle(def: LineStyleDef): void {
    const i = this.state.lineStyles.findIndex((s) => s.id === def.id);
    if (i >= 0) this.state.lineStyles[i] = { ...def };
    else this.state.lineStyles.push({ ...def });
    this.commit();
  }

  /** Remove a user style, or drop the edit reverting a built-in. */
  removeLineStyle(id: string): boolean {
    const before = this.state.lineStyles.length;
    this.state.lineStyles = this.state.lineStyles.filter((s) => s.id !== id);
    if (this.state.lineStyles.length === before) return false;
    this.commit();
    return true;
  }

  /* ── Line weights by scale ────────────────────────────────────── */

  setLineWeightMm(weight: number, bandIndex: number, mm: number): boolean {
    const w = Math.min(16, Math.max(1, Math.round(weight)));
    if (!Number.isFinite(mm) || mm <= 0 || mm >= 20) return false;
    const row = this.state.lineWeightTable[w - 1];
    if (!row || bandIndex < 0 || bandIndex >= row.length) return false;
    row[bandIndex] = mm;
    this.commit();
    return true;
  }

  resetLineWeightTable(): void {
    this.state.lineWeightTable = defaultLineWeightTable();
    this.commit();
  }

  /* ── Project persistence (module-state provider) ──────────────── */

  /** Snapshot for the project document; undefined when all-default. */
  serialize(): ObjectStylesState | undefined {
    if (objectStylesStateIsDefault(this.state)) return undefined;
    return JSON.parse(JSON.stringify(this.state)) as ObjectStylesState;
  }

  /** Restore from the project document; malformed data resets. */
  restore(data: unknown): void {
    this.state = normalizeObjectStylesState(data) ?? defaultObjectStylesState();
    this.commit(false);
  }

  /** New / foreign project: back to defaults, nothing leaks. */
  reset(): void {
    this.state = defaultObjectStylesState();
    this.commit(false);
  }
}

export const objectStylesStore = new ObjectStylesStore();
