/**
 * Fill patterns project store (Batch 4 Wave 3).
 *
 * Holds the project's user fill patterns. Persistence follows the
 * module-state pattern: registered in
 * projects/module-state-providers.ts, so the patterns travel in the
 * project document and a document without the key resets them (no
 * leak between projects). localStorage is only a session mirror,
 * like the object-styles store. Every mutator marks the project
 * dirty and broadcasts obs:vg-changed so open views repaint.
 */

import {
  normalizeUserFillPatterns,
  validateUserFillPattern,
  type UserFillPattern,
} from "./types";
import { notifyModuleStateChanged } from "../projects/module-state";

const STORAGE_KEY = "obs.fillPatterns.v1";

type Listener = () => void;

class FillPatternsStore {
  private patterns: UserFillPattern[] = [];
  private listeners = new Set<Listener>();

  constructor() {
    this.loadMirror();
  }

  list(): UserFillPattern[] {
    return this.patterns.map((p) => ({ ...p, lines: p.lines.map((l) => ({ ...l })) }));
  }

  get(id: string): UserFillPattern | null {
    return this.patterns.find((p) => p.id === id) ?? null;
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
      this.patterns = normalizeUserFillPatterns(JSON.parse(raw));
    } catch {
      /* mirror is best-effort; empty stands */
    }
  }

  /** dirty=false on restore/reset: loading a document must not flag
   *  it modified (module-state contract). */
  private commit(dirty = true): void {
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.patterns));
      }
    } catch {
      /* mirror only */
    }
    if (dirty) notifyModuleStateChanged();
    for (const cb of this.listeners) {
      try { cb(); } catch { /* swallow listener errors */ }
    }
    // Restore/reset stay silent: the document load repaints, and a
    // broadcast here would read as an edit (dirty) to listeners.
    if (!dirty) return;
    try {
      if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
        window.dispatchEvent(new CustomEvent("obs:vg-changed", {
          detail: { viewId: null, viewIds: [], fillPatterns: true },
        }));
      }
    } catch { /* */ }
  }

  /** Add a pattern; returns validation errors (empty = added). */
  add(raw: unknown): string[] {
    const v = validateUserFillPattern(raw, this.patterns);
    if (!v.ok || !v.pattern) return v.errors;
    this.patterns.push(v.pattern);
    this.commit();
    return [];
  }

  /** Replace the pattern with id `selfId`; errors named, nothing
   *  changes on failure. The id itself may change (rename) — stored
   *  references to the old id then resolve to no pattern, which the
   *  editor warns about before saving a rename. */
  update(selfId: string, raw: unknown): string[] {
    const i = this.patterns.findIndex((p) => p.id === selfId);
    if (i < 0) return [`Pattern "${selfId}" no longer exists`];
    const v = validateUserFillPattern(raw, this.patterns, selfId);
    if (!v.ok || !v.pattern) return v.errors;
    this.patterns[i] = v.pattern;
    this.commit();
    return [];
  }

  remove(id: string): boolean {
    const before = this.patterns.length;
    this.patterns = this.patterns.filter((p) => p.id !== id);
    if (this.patterns.length === before) return false;
    this.commit();
    return true;
  }

  /* ── Project persistence (module-state provider) ──────────────── */

  /** Snapshot for the project document; undefined when none defined. */
  serialize(): UserFillPattern[] | undefined {
    if (!this.patterns.length) return undefined;
    return JSON.parse(JSON.stringify(this.patterns)) as UserFillPattern[];
  }

  /** Restore from the project document; malformed entries drop. */
  restore(data: unknown): void {
    this.patterns = normalizeUserFillPatterns(data);
    this.commit(false);
  }

  /** New / foreign project: back to built-ins only, nothing leaks. */
  reset(): void {
    this.patterns = [];
    this.commit(false);
  }
}

export const fillPatternsStore = new FillPatternsStore();
