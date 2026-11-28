/**
 * Unified Visibility Filter - combines phasing, design options, and
 * temporary hide/isolate (BIM VG / Temporary Hide-Isolate).
 */

import { ctx } from "../../core/context";
import { phasesStore, type PhaseAssignment } from "../phases/phases";
import { designOptionsStore } from "../design-options/design-options";
import { toVgCategory } from "../view-templates/category-map";
import { resolveFilterEffects } from "../view-templates/vg-apply";
import type { ViewFilterRule } from "../view-templates/types";

// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsVisibility: any;

export interface VisibilityElement {
  id: string;
  category?: string;
  phaseCreated?: string | null;
  phaseDemolished?: string | null;
  designOptionId?: string | null;
  /** Explicit temporary hide. */
  tempHidden?: boolean;
  /** Parameters searched by view-filter rules (properties + params + scalar fields). */
  params?: Record<string, unknown>;
  properties?: Record<string, unknown>;
  name?: string;
}

export interface CategoryOverride {
  visible: boolean;
  halftone: boolean;
  transparent: boolean;
}

type Listener = () => void;

class VisibilityFilter {
  private tempHidden = new Set<string>();
  private tempIsolated: Set<string> | null = null; // null = no isolate
  private categoryOverrides = new Map<string, CategoryOverride>();
  private filterRules: ViewFilterRule[] = [];
  private listeners = new Set<Listener>();

  onChange(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) {
      try { cb(); } catch { /* */ }
    }
  }

  // -- Temporary Hide / Isolate --------------------------------------

  hideElement(id: string): void {
    this.tempHidden.add(id);
    this.emit();
  }

  hideElements(ids: string[]): void {
    for (const id of ids) this.tempHidden.add(id);
    this.emit();
  }

  isolateElements(ids: string[]): void {
    // Isolating nothing must not hide the whole model (RVT: no-op).
    if (!ids || ids.length === 0) return;
    this.tempIsolated = new Set(ids);
    this.emit();
  }

  resetTemporary(): void {
    this.tempHidden.clear();
    this.tempIsolated = null;
    this.emit();
  }

  isTemporarilyHidden(id: string): boolean {
    // Hide still works inside an isolated view: an element is hidden if it is
    // outside the isolated set OR explicitly hidden.
    if (this.tempIsolated && !this.tempIsolated.has(id)) return true;
    return this.tempHidden.has(id);
  }

  // -- Category overrides --------------------------------------------
  //
  // Keys are canonical VG category ids ("Walls", "Ducts"). Callers pass
  // either a category id or an authored element type ("wall", "duct");
  // both normalize to the same key, so a template that hides "Walls"
  // actually hides wall elements. Before this, setCategoryOverride("Walls")
  // and getCategoryOverride("wall") addressed different map entries and
  // template category overrides never hid anything.

  setCategoryOverride(category: string, override: Partial<CategoryOverride>): void {
    const key = toVgCategory(category);
    const cur = this.categoryOverrides.get(key) ?? {
      visible: true,
      halftone: false,
      transparent: false,
    };
    this.categoryOverrides.set(key, { ...cur, ...override });
    this.emit();
  }

  getCategoryOverride(category: string): CategoryOverride {
    return (
      this.categoryOverrides.get(toVgCategory(category)) ?? {
        visible: true,
        halftone: false,
        transparent: false,
      }
    );
  }

  /** View-filter rules of the active view (hide / halftone / transparent by parameter value). */
  setFilterRules(rules: ViewFilterRule[] | null | undefined): void {
    this.filterRules = Array.isArray(rules) ? rules.filter((r) => r && r.enabled !== false) : [];
    this.emit();
  }
  getFilterRules(): ViewFilterRule[] { return [...this.filterRules]; }
  hasFilterRules(): boolean { return this.filterRules.length > 0; }

  clearCategoryOverrides(): void {
    this.categoryOverrides.clear();
    this.emit();
  }

  // -- Combined test -------------------------------------------------

  /**
   * Full visibility test for an element under current view settings.
   */
  isVisible(el: VisibilityElement): boolean {
    // Temporary hide/isolate
    if (this.isTemporarilyHidden(el.id)) return false;

    // Category
    if (el.category) {
      const cat = this.getCategoryOverride(el.category);
      if (!cat.visible) return false;
    }

    // View-filter rules (hide)
    if (this.filterRules.length && resolveFilterEffects(el, this.filterRules).hide) return false;

    // Phasing
    const phaseAssign: PhaseAssignment = {
      phaseCreated: el.phaseCreated ?? null,
      phaseDemolished: el.phaseDemolished ?? null,
    };
    if (!phasesStore.isVisible(phaseAssign)) return false;

    // Design options
    if (!designOptionsStore.isVisible(el.designOptionId)) return false;

    return true;
  }

  /**
   * Graphic style hint combining phase role + category overrides.
   */
  graphicStyle(el: VisibilityElement): {
    opacity: number;
    dashed: boolean;
    halftone: boolean;
    role: string;
  } {
    const phase = phasesStore.graphicOverride({
      phaseCreated: el.phaseCreated ?? null,
      phaseDemolished: el.phaseDemolished ?? null,
    });
    const cat = el.category
      ? this.getCategoryOverride(el.category)
      : { visible: true, halftone: false, transparent: false };

    const fx = this.filterRules.length ? resolveFilterEffects(el, this.filterRules) : { hide: false, halftone: false, transparent: false };
    let opacity = phase.opacity;
    if (cat.halftone || fx.halftone) opacity = Math.min(opacity, 0.4);
    if (cat.transparent || fx.transparent) opacity = Math.min(opacity, 0.3);

    return {
      opacity,
      dashed: phase.dashed,
      halftone: cat.halftone || fx.halftone || phase.role === "existing",
      role: phase.role,
    };
  }

  /** Filter a list of elements down to those visible. */
  filter<T extends VisibilityElement>(elements: T[]): T[] {
    return elements.filter((e) => this.isVisible(e));
  }
}

export const visibilityFilter = new VisibilityFilter();

export function setupVisibilityFilter(): typeof visibilityFilter {
  // Ensure dependent stores are booted (safe if already booted)
  try {
    if (typeof (phasesStore as any).boot === "function") (phasesStore as any).boot();
  } catch { /* */ }
  try {
    if (typeof (designOptionsStore as any).boot === "function") (designOptionsStore as any).boot();
  } catch { /* */ }

  try {
    (ctx.features as any).visibility = visibilityFilter;
  } catch { /* */ }
  obsVisibility = visibilityFilter;
  console.log("[visibility-filter] ready");
  return visibilityFilter;
}
