/**
 * Phasing - BIM-style construction phases.
 *
 * Every authored element / room can carry phaseCreated + phaseDemolished.
 * Views filter by phase + phase filter (Show Complete / Show New / Show Previous + New).
 */

import { ctx } from "../../core/context";
import { notifyModuleStateChanged } from "../projects/module-state";
import {
  cleanGraphicOverride,
  type GraphicOverride,
} from "../view-templates/types";

export type PhaseId = string;

export interface Phase {
  id: PhaseId;
  name: string;
  /** Sort order (lower = earlier). */
  order: number;
  description?: string;
}

export type PhaseFilter =
  | "show-all"
  | "show-complete"
  | "show-new"
  | "show-previous"
  | "show-previous-and-new"
  | "show-demo";

/** A view's own phase + filter (Batch 1b); absent = global current. */
export interface ViewPhaseOverride {
  phaseId: PhaseId;
  filter: PhaseFilter;
}

export interface PhaseAssignment {
  phaseCreated: PhaseId | null;
  phaseDemolished: PhaseId | null;
}

/**
 * An element's phase status in the current view phase (Wave 4):
 * created in it (new), created before it and still standing
 * (existing), demolished in it (demolished), or created and
 * demolished in it (temporary). "none" = no phase assignment, or
 * the element does not exist in the view phase at all.
 */
export type PhaseStatus = "new" | "existing" | "demolished" | "temporary" | "none";

/** Per-status graphic overrides, edited in Manage ▸ Phase Graphics. */
export type PhaseGraphicsSettings = Record<
  Exclude<PhaseStatus, "none">, GraphicOverride
>;

/**
 * Default phase graphics, translating the 3D role intent to 2D the
 * Revit way: existing work halftones, demolished work dashes.
 * Applying these in 2D is a deliberate default appearance change
 * (Wave 4): before, phase status painted only in 3D and a plan drew
 * existing and new work identically. The change is bounded — it
 * reaches only elements carrying a phase assignment, and only while
 * the phase filter distinguishes statuses (not Show All) — and every
 * field is editable back to nothing in Phase Graphics.
 */
export function defaultPhaseGraphics(): PhaseGraphicsSettings {
  return {
    new: {},
    existing: { halftone: true },
    demolished: { linePattern: "dash", cutLinePattern: "dash" },
    temporary: {},
  };
}

function cleanPhaseGraphics(raw: unknown): PhaseGraphicsSettings {
  const out = defaultPhaseGraphics();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const status of ["new", "existing", "demolished", "temporary"] as const) {
    if (status in r) out[status] = cleanGraphicOverride(r[status]) ?? {};
  }
  return out;
}

const STORAGE = "obs.phases.v1";

type Listener = () => void;

function uid(): string {
  return `phase-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

class PhasesStore {
  private phases: Phase[] = [];
  private currentPhaseId: PhaseId | null = null;
  private currentFilter: PhaseFilter = "show-complete";
  private graphics: PhaseGraphicsSettings = defaultPhaseGraphics();
  private listeners = new Set<Listener>();
  private booted = false;

  boot(): void {
    if (this.booted) return;
    this.booted = true;
    try {
      const raw = localStorage.getItem(STORAGE);
      if (raw) {
        const data = JSON.parse(raw);
        this.phases = data.phases ?? [];
        this.currentPhaseId = data.currentPhaseId ?? null;
        this.currentFilter = data.currentFilter ?? "show-complete";
        this.graphics = cleanPhaseGraphics(data.graphics);
      }
    } catch { /* */ }
    if (!this.phases.length) {
      this.phases = [
        { id: uid(), name: "Existing", order: 0 },
        { id: uid(), name: "New Construction", order: 1 },
      ];
      this.currentPhaseId = this.phases[1].id;
      this.persist();
    }
  }

  private restoring = false;

  /** Snapshot for the project document. */
  exportState(): {
    phases: Phase[]; currentPhaseId: PhaseId | null;
    currentFilter: PhaseFilter; graphics: PhaseGraphicsSettings;
  } {
    this.boot();
    return JSON.parse(JSON.stringify({
      phases: this.phases, currentPhaseId: this.currentPhaseId,
      currentFilter: this.currentFilter, graphics: this.graphics,
    }));
  }

  /** Replace phases from a saved snapshot; null/invalid restores the two default phases. */
  importState(data: unknown): void {
    this.boot();
    const d = data as { phases?: unknown; currentPhaseId?: unknown; currentFilter?: unknown; graphics?: unknown } | null;
    this.graphics = cleanPhaseGraphics(d?.graphics);
    const list = Array.isArray(d?.phases)
      ? (d!.phases as Partial<Phase>[]).filter((p) => p && typeof p.id === "string" && typeof p.name === "string")
          .map((p, i) => ({ ...p, id: p.id as string, name: p.name as string, order: typeof p.order === "number" ? p.order : i }) as Phase)
      : [];
    if (list.length) {
      this.phases = list;
      this.currentPhaseId = list.some((p) => p.id === d!.currentPhaseId) ? (d!.currentPhaseId as string) : list[list.length - 1].id;
      this.currentFilter = typeof d!.currentFilter === "string" ? (d!.currentFilter as PhaseFilter) : "show-complete";
    } else {
      this.phases = [
        { id: uid(), name: "Existing", order: 0 },
        { id: uid(), name: "New Construction", order: 1 },
      ];
      this.currentPhaseId = this.phases[1].id;
      this.currentFilter = "show-complete";
    }
    this.restoring = true;
    try { this.persist(); } finally { this.restoring = false; }
  }

  private persist(): void {
    if (!this.restoring) notifyModuleStateChanged();
    try {
      localStorage.setItem(
        STORAGE,
        JSON.stringify({
          phases: this.phases,
          currentPhaseId: this.currentPhaseId,
          currentFilter: this.currentFilter,
          graphics: this.graphics,
        }),
      );
    } catch { /* */ }
    for (const cb of this.listeners) {
      try { cb(); } catch { /* */ }
    }
  }

  onChange(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  list(): Phase[] {
    return [...this.phases].sort((a, b) => a.order - b.order);
  }

  get(id: PhaseId): Phase | null {
    return this.phases.find((p) => p.id === id) ?? null;
  }

  create(name: string): Phase {
    const order = this.phases.reduce((m, p) => Math.max(m, p.order), -1) + 1;
    const phase: Phase = { id: uid(), name, order };
    this.phases.push(phase);
    this.persist();
    return phase;
  }

  rename(id: PhaseId, name: string): boolean {
    const p = this.get(id);
    if (!p) return false;
    p.name = name;
    this.persist();
    return true;
  }

  remove(id: PhaseId): boolean {
    if (this.phases.length <= 1) return false;
    const idx = this.phases.findIndex((p) => p.id === id);
    if (idx < 0) return false;
    this.phases.splice(idx, 1);
    if (this.currentPhaseId === id) {
      this.currentPhaseId = this.phases[0]?.id ?? null;
    }
    this.persist();
    return true;
  }

  getCurrent(): Phase | null {
    return this.currentPhaseId ? this.get(this.currentPhaseId) : null;
  }

  setCurrent(id: PhaseId): void {
    if (!this.get(id)) return;
    this.currentPhaseId = id;
    this.persist();
  }

  getFilter(): PhaseFilter {
    return this.currentFilter;
  }

  setFilter(f: PhaseFilter): void {
    this.currentFilter = f;
    this.persist();
  }

  /**
   * Should an element with the given phase assignment be visible
   * given the active view phase + filter?
   */
  isVisible(
    assignment: PhaseAssignment | null | undefined,
    override?: ViewPhaseOverride | null,
  ): boolean {
    if (!assignment) return true;
    const viewPhase = (override && this.get(override.phaseId))
      || this.getCurrent();
    if (!viewPhase) return true;
    const filter = override && this.get(override.phaseId)
      ? override.filter : this.currentFilter;

    const created = assignment.phaseCreated
      ? this.get(assignment.phaseCreated)
      : null;
    const demo = assignment.phaseDemolished
      ? this.get(assignment.phaseDemolished)
      : null;

    const createdOrder = created?.order ?? -Infinity;
    const demoOrder = demo?.order ?? Infinity;
    const viewOrder = viewPhase.order;

    switch (filter) {
      case "show-all":
        return true;
      case "show-complete":
        // Exists at view phase: created <= view and (not demolished or demo > view)
        return createdOrder <= viewOrder && demoOrder > viewOrder;
      case "show-new":
        return createdOrder === viewOrder && demoOrder > viewOrder;
      case "show-previous":
        return createdOrder < viewOrder && demoOrder > viewOrder;
      case "show-previous-and-new":
        return createdOrder <= viewOrder && demoOrder > viewOrder;
      case "show-demo":
        return demoOrder === viewOrder;
      default:
        return true;
    }
  }

  /** The phase graphic override settings (a copy). */
  getGraphics(): PhaseGraphicsSettings {
    this.boot();
    return JSON.parse(JSON.stringify(this.graphics)) as PhaseGraphicsSettings;
  }

  /** Replace one status's graphic override (empty = no override). */
  setGraphics(status: Exclude<PhaseStatus, "none">, ov: GraphicOverride): void {
    this.boot();
    this.graphics[status] = cleanGraphicOverride(ov) ?? {};
    this.persist();
    this.broadcastGraphics();
  }

  /** Restore the default phase graphics. */
  resetGraphics(): void {
    this.boot();
    this.graphics = defaultPhaseGraphics();
    this.persist();
    this.broadcastGraphics();
  }

  private broadcastGraphics(): void {
    try {
      if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
        window.dispatchEvent(new CustomEvent("obs:vg-changed", { detail: {} }));
      }
    } catch { /* non-browser runtime */ }
  }

  /**
   * An element's phase status against the current view phase.
   * Unassigned elements are "none", not "existing": treating a null
   * phaseCreated as created-before-everything ghosted every freshly
   * authored element the first time visibility re-applied.
   */
  statusOf(
    assignment: PhaseAssignment | null | undefined,
    override?: ViewPhaseOverride | null,
  ): PhaseStatus {
    if (!assignment || (!assignment.phaseCreated && !assignment.phaseDemolished)) {
      return "none";
    }
    const viewPhase = (override && this.get(override.phaseId))
      || this.getCurrent();
    if (!viewPhase) return "none";
    const created = assignment.phaseCreated ? this.get(assignment.phaseCreated) : null;
    const demo = assignment.phaseDemolished ? this.get(assignment.phaseDemolished) : null;
    const createdOrder = created?.order ?? -Infinity;
    const demoOrder = demo?.order ?? Infinity;
    if (createdOrder === viewPhase.order && demoOrder === viewPhase.order) {
      return "temporary";
    }
    if (demoOrder === viewPhase.order) return "demolished";
    if (createdOrder === viewPhase.order) return "new";
    if (createdOrder < viewPhase.order && demoOrder > viewPhase.order) {
      return "existing";
    }
    return "none";
  }

  /**
   * The graphic override phase status gives an element in 2D, or
   * null. Applied only where the phase filter already distinguishes
   * statuses: under Show All the view makes no status distinction,
   * so phase graphics stand down rather than inventing one (the
   * Phase Graphics dialog says so). Visibility itself is isVisible's
   * job. Batch 1b: a view's own phase/filter override replaces the
   * global current pair for that view only.
   */
  phaseGraphicsFor(
    assignment: PhaseAssignment | null | undefined,
    override?: ViewPhaseOverride | null,
  ): GraphicOverride | null {
    const filter = override && this.get(override.phaseId)
      ? override.filter : this.currentFilter;
    if (filter === "show-all") return null;
    const status = this.statusOf(assignment, override);
    if (status === "none") return null;
    const ov = this.graphics[status];
    return ov && Object.keys(ov).length ? ov : null;
  }

  /** Graphic override style for phase display (New / Existing / Demo). */
  graphicOverride(assignment: PhaseAssignment | null | undefined): {
    role: "new" | "existing" | "demo" | "none";
    opacity: number;
    dashed: boolean;
  } {
    const status = this.statusOf(assignment);
    if (status === "none") return { role: "none", opacity: 1, dashed: false };
    const role = status === "demolished" || status === "temporary"
      ? "demo" as const : status;
    // With the default settings the 3D role numbers are exactly what
    // they always were; once the user edits Phase Graphics, 3D reads
    // the same settings 2D does (halftone/transparency fade, a line
    // pattern dashes) instead of keeping a second hardcoded truth.
    const isDefault = JSON.stringify(this.graphics)
      === JSON.stringify(defaultPhaseGraphics());
    if (isDefault) {
      if (status === "demolished" || status === "temporary") {
        return { role, opacity: 0.45, dashed: true };
      }
      if (status === "existing") return { role, opacity: 0.7, dashed: false };
      return { role, opacity: 1, dashed: false };
    }
    const ov = this.graphics[status];
    const opacity = ov.transparency != null
      ? 1 - ov.transparency / 100
      : ov.transparent ? 0.35 : ov.halftone ? 0.5 : 1;
    const dashed = !!ov.linePattern && ov.linePattern !== "solid";
    return { role, opacity, dashed };
  }
}

export const phasesStore = new PhasesStore();

export function setupPhases(): typeof phasesStore {
  phasesStore.boot();
  (ctx.features as any).phases = phasesStore;
  console.log("[phases] ready -", phasesStore.list().map((p) => p.name).join(", "));
  return phasesStore;
}
