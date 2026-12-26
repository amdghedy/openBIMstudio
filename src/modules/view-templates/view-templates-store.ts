/**
 * View Templates store – persistent in-memory + localStorage.
 */

import {
  type ViewTemplate,
  type ViewDefRef,
  type VisibilityGraphicsState,
  type ViewKind,
  type ViewTemplateIncludes,
  type ViewTemplateIncludeGroup,
  createDefaultVg,
  defaultCategoryOverride,
  ANNOTATION_CATEGORIES,
  TEMPLATE_INCLUDE_GROUPS,
  allTemplateIncludes,
  normalizeTemplateIncludes,
  effectiveTemplateIncludes,
  resolveTemplateVg,
  stripIncludedGroups,
  copyIncludeGroup,
} from "./types";
import { annotationCategoryVisible } from "./vg-apply";
import {
  migrateLegacyFilterRules, registerFilterApplicationSink,
} from "../view-filters/view-filters";
import {
  cleanGraphicOverride,
  type AppliedViewFilter,
  type GraphicOverride,
} from "./types";
import { ctx } from "../../core/context";
import { notifyModuleStateChanged } from "../projects/module-state";

type Listener = () => void;

const STORAGE_KEY = "obs.viewTemplates.v1";
const VIEW_BINDINGS_KEY = "obs.viewTemplateBindings.v1";

function uid(prefix = "vt"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * ViewDef synchronisation hooks, registered by ./assign (which may import
 * the views store; this module may not — views/store already imports this
 * store for duplicateView, so a direct import back would be a cycle).
 * Until assign is loaded the hooks are absent and the store behaves as a
 * standalone binding store, which is how the node tests exercise it.
 */
export interface ViewDefTemplateHooks {
  /** The template id recorded on the ViewDef itself, or null. */
  templateIdForView(viewId: string): string | null;
  /** Clear ViewDef.templateId on every view pointing at a deleted template. */
  clearTemplateId(templateId: string): void;
  /** The primary view id when this view is a dependent view, else null. */
  primaryViewIdForView?: (viewId: string) => string | null;
}

let viewDefHooks: ViewDefTemplateHooks | null = null;

export function registerViewDefTemplateHooks(hooks: ViewDefTemplateHooks): void {
  viewDefHooks = hooks;
}

/**
 * Validate a VG state read back from a project file. Returns a repaired
 * copy, or null when the value is not a VG-shaped object at all. Never
 * throws; hostile keys (e.g. `__proto__`) are copied as plain data via the
 * JSON round-trip in deepClone, never assigned onto a live object.
 */
function normalizeVg(raw: unknown): VisibilityGraphicsState | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  const out = createDefaultVg();
  if (v.categoryOverrides && typeof v.categoryOverrides === "object" && !Array.isArray(v.categoryOverrides)) {
    for (const [cat, ov] of Object.entries(v.categoryOverrides as Record<string, unknown>)) {
      // A project file is untrusted input: never let a category key rewrite
      // the object prototype.
      if (cat === "__proto__" || cat === "constructor" || cat === "prototype") continue;
      if (!ov || typeof ov !== "object" || Array.isArray(ov)) continue;
      const o = ov as Record<string, unknown>;
      out.categoryOverrides[cat] = {
        visible: typeof o.visible === "boolean" ? o.visible : true,
        halftone: o.halftone === true,
        transparent: o.transparent === true,
        lineColor: typeof o.lineColor === "string" ? o.lineColor : null,
        surfaceColor: typeof o.surfaceColor === "string" ? o.surfaceColor : null,
        lineWeight: typeof o.lineWeight === "number" ? o.lineWeight : null,
        linePattern: typeof o.linePattern === "string" ? o.linePattern : null,
        cutLineColor: typeof o.cutLineColor === "string" ? o.cutLineColor : null,
        cutLineWeight: typeof o.cutLineWeight === "number" ? o.cutLineWeight : null,
        cutLinePattern: typeof o.cutLinePattern === "string" ? o.cutLinePattern : null,
        surfacePattern: typeof o.surfacePattern === "string" ? o.surfacePattern : null,
        cutPattern: typeof o.cutPattern === "string" ? o.cutPattern : null,
        transparency: typeof o.transparency === "number" && Number.isFinite(o.transparency)
          ? Math.min(100, Math.max(0, o.transparency)) : null,
        // Per-category cut behaviour round-trips too; absent stays absent
        // (undefined means the default: cut).
        ...(o.cut === "cut" || o.cut === "projection" ? { cut: o.cut } : {}),
      };
    }
  }
  if (typeof v.showAnnotations === "boolean") out.showAnnotations = v.showAnnotations;
  if (typeof v.showModel === "boolean") out.showModel = v.showModel;
  if (v.detailLevel === "coarse" || v.detailLevel === "medium" || v.detailLevel === "fine") out.detailLevel = v.detailLevel;
  if (v.modelDisplay === "wireframe" || v.modelDisplay === "hiddenLine" || v.modelDisplay === "shaded" || v.modelDisplay === "realistic") out.modelDisplay = v.modelDisplay;
  // Wave 4 fields. Applied filters validate entry by entry; element
  // and linked overrides validate through cleanGraphicOverride with
  // hostile keys dropped, like category rows above.
  if (Array.isArray(v.appliedFilters)) {
    out.appliedFilters = (v.appliedFilters as unknown[])
      .map((raw): AppliedViewFilter | null => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const a = raw as Record<string, unknown>;
        if (typeof a.filterId !== "string" || !a.filterId) return null;
        return {
          filterId: a.filterId,
          enabled: a.enabled !== false,
          visible: a.visible !== false,
          override: cleanGraphicOverride(a.override) ?? null,
        };
      })
      .filter((a): a is AppliedViewFilter => a !== null);
  }
  const cleanOverrideRecord = (raw: unknown): Record<string, GraphicOverride> => {
    const rec: Record<string, GraphicOverride> = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return rec;
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      const ov = cleanGraphicOverride(value);
      if (ov) rec[key] = ov;
    }
    return rec;
  };
  out.elementOverrides = cleanOverrideRecord(v.elementOverrides);
  out.linkedOverrides = cleanOverrideRecord(v.linkedOverrides);
  // Workset visibility (Batch 8 Wave 3): boolean record, hostile keys
  // dropped like the override records above.
  out.worksetVisibility = {};
  if (v.worksetVisibility && typeof v.worksetVisibility === "object"
    && !Array.isArray(v.worksetVisibility)) {
    for (const [key, value] of Object.entries(v.worksetVisibility as Record<string, unknown>)) {
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (typeof value === "boolean") out.worksetVisibility[key] = value;
    }
  }
  // Legacy per-view filter rules migrate into named filters +
  // applied entries (lossless; see migrateLegacyFilterRules), ahead
  // of any stored applications so relative priority is preserved.
  // The stored form after the next save is named-only.
  if (Array.isArray(v.filters) && v.filters.length) {
    const migrated = migrateLegacyFilterRules(deepClone(v.filters as never[]));
    const seen = new Set(migrated.map((a) => a.filterId));
    out.appliedFilters = [
      ...migrated,
      ...out.appliedFilters.filter((a) => !seen.has(a.filterId)),
    ];
  }
  out.filters = [];
  // Underlay round-trips: dropping it here silently reset a plan's
  // underlay level/orientation on every project reopen.
  if (v.underlay && typeof v.underlay === "object" && !Array.isArray(v.underlay)) {
    const u = v.underlay as Record<string, unknown>;
    out.underlay = {
      levelId: typeof u.levelId === "string" ? u.levelId : null,
      orientation:
        u.orientation === "lookDown" || u.orientation === "lookUp" || u.orientation === "none"
          ? u.orientation
          : "none",
    };
  }
  return out;
}

/** Validate a view template read back from a project file; null if unusable. */
function normalizeTemplate(raw: unknown): ViewTemplate | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const t = raw as Record<string, unknown>;
  if (typeof t.id !== "string" || !t.id) return null;
  if (typeof t.name !== "string" || !t.name) return null;
  const vg = normalizeVg(t.vg);
  if (!vg) return null;
  // Element/linked overrides are view-local; a template record
  // carrying them (hand-edited file, save-as from a view) drops them
  // rather than applying one view's element overrides to every
  // assigned view.
  vg.elementOverrides = {};
  vg.linkedOverrides = {};
  vg.worksetVisibility = {};
  const appliesTo = Array.isArray(t.appliesTo)
    ? (t.appliesTo as unknown[]).filter((k): k is ViewKind => typeof k === "string")
    : ["plan", "section", "elevation", "3d"] as ViewKind[];
  const includes = (t.includes && typeof t.includes === "object" && !Array.isArray(t.includes))
    ? t.includes as Partial<ViewTemplateIncludes>
    : {};
  const locked = t.locked === true;
  return {
    id: t.id,
    name: t.name,
    description: typeof t.description === "string" ? t.description : "",
    appliesTo: appliesTo.length ? appliesTo : (["plan"] as ViewKind[]),
    vg,
    locked,
    // Locked migration: a legacy locked template controlled every group,
    // so its stored includes normalise to all-true (the flag itself is
    // kept for file compatibility until the includes are edited).
    // A missing group key (underlay in older files) means included.
    includes: locked ? allTemplateIncludes() : normalizeTemplateIncludes(includes),
    createdAt: typeof t.createdAt === "string" ? t.createdAt : nowIso(),
    updatedAt: typeof t.updatedAt === "string" ? t.updatedAt : nowIso(),
  };
}

/** A template's VG with view-local overrides removed (see normalizeTemplate). */
function sanitizeTemplateVg(vg: VisibilityGraphicsState): VisibilityGraphicsState {
  vg.elementOverrides = {};
  vg.linkedOverrides = {};
  vg.worksetVisibility = {};
  vg.appliedFilters = Array.isArray(vg.appliedFilters) ? vg.appliedFilters : [];
  vg.filters = Array.isArray(vg.filters) ? vg.filters : [];
  return vg;
}

class ViewTemplatesStore {
  private templates = new Map<string, ViewTemplate>();
  /** viewId → { templateId, localVg } */
  private bindings = new Map<
    string,
    { templateId: string | null; localVg: VisibilityGraphicsState | null }
  >();
  private listeners = new Set<Listener>();
  private seeded = false;

  constructor() {
    this.load();
    this.ensureSeedTemplates();
  }

  onChange(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private emit(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        /* swallow listener errors */
      }
    }
  }

  private persist(): void {
    try {
      const t = Array.from(this.templates.values());
      localStorage.setItem(STORAGE_KEY, JSON.stringify(t));
      const b: Record<string, unknown> = {};
      for (const [k, v] of this.bindings) b[k] = v;
      localStorage.setItem(VIEW_BINDINGS_KEY, JSON.stringify(b));
    } catch (e) {
      console.warn("[view-templates] persist failed", e);
    }
    // Templates/bindings are project data: mark dirty so autosave writes
    // template-only edits (suppressed during open/create hydration).
    notifyModuleStateChanged();
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw) as unknown[];
        // Normalise on the way in, exactly like a project-file restore:
        // older session caches may lack newer include groups (underlay)
        // or carry a legacy locked template with partial includes.
        if (Array.isArray(arr)) {
          for (const entry of arr) {
            const t = normalizeTemplate(entry);
            if (t) this.templates.set(t.id, t);
          }
        }
      }
      const bRaw = localStorage.getItem(VIEW_BINDINGS_KEY);
      if (bRaw) {
        const obj = JSON.parse(bRaw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(obj)) {
          if (!v || typeof v !== "object" || Array.isArray(v)) continue;
          const b = v as Record<string, unknown>;
          this.bindings.set(k, {
            templateId: typeof b.templateId === "string" ? b.templateId : null,
            localVg: b.localVg == null ? null : normalizeVg(b.localVg),
          });
        }
      }
    } catch (e) {
      console.warn("[view-templates] load failed", e);
    }
  }

  private ensureSeedTemplates(): void {
    if (this.seeded || this.templates.size > 0) {
      this.seeded = true;
      return;
    }
    this.seeded = true;

    const architectural = this.createTemplate({
      name: "Architectural Plan",
      description: "Default architectural floor plan – walls, doors, windows, rooms, dimensions.",
      appliesTo: ["plan", "ceiling"],
      locked: false,
    });
    const vgA = architectural.vg;
    for (const cat of ["StructuralFraming", "Foundations", "Ducts", "Pipes", "CableTrays", "Conduits"]) {
      vgA.categoryOverrides[cat] = { ...defaultCategoryOverride(), visible: false };
    }
    vgA.detailLevel = "medium";
    this.updateTemplate(architectural.id, { vg: vgA });

    const structural = this.createTemplate({
      name: "Structural Plan",
      description: "Structural framing, columns, foundations; architecture lightly shown.",
      appliesTo: ["plan", "section", "elevation"],
      locked: false,
    });
    const vgS = structural.vg;
    for (const cat of ["Ducts", "Pipes", "CableTrays", "Conduits", "MechanicalEquipment", "PlumbingFixtures"]) {
      vgS.categoryOverrides[cat] = { ...defaultCategoryOverride(), visible: false };
    }
    for (const cat of ["Walls", "Doors", "Windows", "Rooms"]) {
      vgS.categoryOverrides[cat] = { ...defaultCategoryOverride(), visible: true, halftone: true };
    }
    this.updateTemplate(structural.id, { vg: vgS });

    const coordination = this.createTemplate({
      name: "Coordination",
      description: "All disciplines visible for clash / coordination views.",
      appliesTo: ["plan", "section", "elevation", "3d"],
      locked: false,
    });
    // leave defaults – everything visible

    const presentation = this.createTemplate({
      name: "Presentation 3D",
      description: "Shaded realistic 3D with annotations off.",
      appliesTo: ["3d"],
      locked: false,
    });
    const vgP = presentation.vg;
    vgP.showAnnotations = false;
    vgP.modelDisplay = "realistic";
    vgP.detailLevel = "fine";
    this.updateTemplate(presentation.id, { vg: vgP });

    void coordination; // used via create
  }

  // ---------- Templates CRUD ----------

  listTemplates(): ViewTemplate[] {
    return Array.from(this.templates.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
  }

  getTemplate(id: string): ViewTemplate | null {
    return this.templates.get(id) ?? null;
  }

  createTemplate(opts: {
    name: string;
    description?: string;
    appliesTo?: ViewKind[];
    locked?: boolean;
    includes?: Partial<ViewTemplateIncludes>;
    vg?: VisibilityGraphicsState;
  }): ViewTemplate {
    const id = uid("vt");
    const locked = opts.locked ?? false;
    const t: ViewTemplate = {
      id,
      name: opts.name,
      description: opts.description ?? "",
      appliesTo: opts.appliesTo ?? ["plan", "section", "elevation", "3d"],
      vg: opts.vg ? sanitizeTemplateVg(deepClone(opts.vg)) : createDefaultVg(),
      locked,
      // A locked template controls every group, whatever includes were
      // passed; otherwise the caller's includes merge over all-true.
      includes: locked
        ? allTemplateIncludes()
        : { ...allTemplateIncludes(), ...(opts.includes ?? {}) },
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.templates.set(id, t);
    this.persist();
    this.emit();
    return t;
  }

  updateTemplate(
    id: string,
    patch: Partial<Omit<ViewTemplate, "id" | "createdAt">>
  ): ViewTemplate | null {
    const cur = this.templates.get(id);
    if (!cur) return null;
    // Include/lock transitions: explicitly editing the includes ends the
    // legacy lock (the includes become the control); setting locked
    // forces every group included again.
    let locked = patch.locked ?? cur.locked;
    let includes = patch.includes
      ? normalizeTemplateIncludes({ ...effectiveTemplateIncludes(cur), ...patch.includes })
      : normalizeTemplateIncludes(cur.includes);
    if (patch.includes && patch.locked === undefined) locked = false;
    if (locked) includes = allTemplateIncludes();
    const next: ViewTemplate = {
      ...cur,
      ...patch,
      id: cur.id,
      createdAt: cur.createdAt,
      updatedAt: nowIso(),
      vg: patch.vg ? sanitizeTemplateVg(deepClone(patch.vg)) : cur.vg,
      locked,
      includes,
    };
    // Groups this edit releases (included → not included): materialise
    // the values the assigned views are currently showing (the old
    // template's group values) into each view's local VG, so releasing a
    // group makes it locally editable without the view jumping. Groups
    // that stay included need no writes — resolve overlays the new
    // template values, which is what makes template edits propagate.
    const before = effectiveTemplateIncludes(cur);
    const after = effectiveTemplateIncludes(next);
    const released = TEMPLATE_INCLUDE_GROUPS.filter((g) => before[g] && !after[g]);
    if (released.length) {
      for (const [viewId, b] of this.bindings) {
        if (b.templateId !== id) continue;
        const local = b.localVg ? deepClone(b.localVg) : createDefaultVg();
        for (const group of released) copyIncludeGroup(local, cur.vg, group);
        this.bindings.set(viewId, {
          templateId: id,
          localVg: stripIncludedGroups(local, next),
        });
      }
    }
    this.templates.set(id, next);
    this.persist();
    this.emit();
    return next;
  }

  deleteTemplate(id: string): boolean {
    if (!this.templates.has(id)) return false;
    // Views keep the appearance the template was giving them: the
    // effective VG materialises into the local record before the binding
    // is cleared (explicit null, so no fallback can resurrect it).
    for (const [viewId, b] of this.bindings) {
      if (b.templateId === id) {
        this.bindings.set(viewId, {
          templateId: null,
          localVg: this.getEffectiveVg(viewId),
        });
      }
    }
    this.templates.delete(id);
    // ViewDefs that named the deleted template are cleared too (via the
    // assign module's hook; views whose only record was the ViewDef keep
    // their local VG but lose the template groups — assign's
    // deleteTemplateEverywhere materialises those as well).
    try { viewDefHooks?.clearTemplateId(id); } catch { /* hook must not break delete */ }
    this.persist();
    this.emit();
    return true;
  }

  duplicateTemplate(id: string, newName?: string): ViewTemplate | null {
    const src = this.templates.get(id);
    if (!src) return null;
    return this.createTemplate({
      name: newName ?? `${src.name} (Copy)`,
      description: src.description,
      appliesTo: [...src.appliesTo],
      // The copy controls the same groups as the original (a locked
      // original duplicates as locked/all-included, not silently unlocked).
      locked: src.locked,
      includes: effectiveTemplateIncludes(src),
      vg: deepClone(src.vg),
    });
  }

  // ---------- View bindings ----------

  /**
   * The view whose binding actually governs `viewId`: itself, except a
   * dependent view with no binding of its own, which inherits its
   * primary's binding (Batch 2 Wave 3 — resolved, never copied). A VG
   * or template write on the dependent creates its own binding and ends
   * the inheritance. Renderers that can import the views store resolve
   * the same rule via vgSourceViewId; this hook keeps every other
   * caller (VG dialog, palette) consistent once ./assign is loaded.
   */
  resolveBindingViewId(viewId: string): string {
    if (this.bindings.has(viewId)) return viewId;
    try {
      const primary = viewDefHooks?.primaryViewIdForView?.(viewId);
      if (primary && primary !== viewId) return primary;
    } catch { /* hooks unavailable: standalone binding store */ }
    return viewId;
  }

  getViewBinding(viewId: string): {
    templateId: string | null;
    localVg: VisibilityGraphicsState | null;
  } {
    return (
      this.bindings.get(viewId) ?? { templateId: null, localVg: null }
    );
  }

  /**
   * Whether a binding record exists at all. This is the distinction that
   * stops unassign resurrecting a template: an existing binding with
   * templateId null is an explicit "no template" and wins over the
   * ViewDef fallback; only a view with NO binding falls back to the
   * templateId recorded on its ViewDef.
   */
  hasViewBinding(viewId: string): boolean {
    return this.bindings.has(viewId);
  }

  /**
   * The template assigned to a view, or null. An existing binding decides
   * (including its explicit null); without one, `fallbackTemplateId`
   * (the ViewDef's record, passed by renderers) or the assign module's
   * ViewDef hook supplies it.
   */
  getAssignedTemplateId(
    viewId: string,
    fallbackTemplateId?: string | null,
  ): string | null {
    const bindingViewId = this.resolveBindingViewId(viewId);
    const b = this.bindings.get(bindingViewId);
    if (b) return b.templateId;
    if (bindingViewId !== viewId) {
      // Inherited binding with no record yet: the primary's ViewDef
      // templateId is the fallback, not the dependent's (it has none).
      try { return viewDefHooks?.templateIdForView(bindingViewId) ?? null; }
      catch { return null; }
    }
    if (fallbackTemplateId !== undefined) return fallbackTemplateId;
    try { return viewDefHooks?.templateIdForView(viewId) ?? null; }
    catch { return null; }
  }

  /** The template object controlling a view, or null when unassigned/gone. */
  getAssignedTemplate(
    viewId: string,
    fallbackTemplateId?: string | null,
  ): ViewTemplate | null {
    const id = this.getAssignedTemplateId(viewId, fallbackTemplateId);
    return id ? this.templates.get(id) ?? null : null;
  }

  /**
   * Is one VG group controlled by the view's assigned template? Callers
   * that write a single group locally (e.g. a detail-level select) must
   * refuse when this is true — the commit strip would discard the write
   * and the control would claim a change no renderer shows.
   */
  isIncludeGroupControlled(
    viewId: string,
    group: ViewTemplateIncludeGroup,
    fallbackTemplateId?: string | null,
  ): boolean {
    const tmpl = this.getAssignedTemplate(viewId, fallbackTemplateId);
    return tmpl ? effectiveTemplateIncludes(tmpl)[group] : false;
  }

  /**
   * Write a binding atomically. A template-assigned view's local VG is
   * stripped of the template's included groups before storage, so stored
   * local state can never shadow the template. Returns what was stored.
   */
  setViewBinding(
    viewId: string,
    templateId: string | null,
    localVg: VisibilityGraphicsState | null,
  ): { templateId: string | null; localVg: VisibilityGraphicsState | null } {
    const tmpl = templateId ? this.templates.get(templateId) : null;
    const storedLocal = !localVg
      ? null
      : tmpl
        ? stripIncludedGroups(deepClone(localVg), tmpl)
        : deepClone(localVg);
    const binding = { templateId, localVg: storedLocal };
    this.bindings.set(viewId, binding);
    this.persist();
    this.emit();
    return binding;
  }

  setViewTemplate(viewId: string, templateId: string | null): void {
    const cur = this.getViewBinding(viewId);
    this.setViewBinding(viewId, templateId, cur.localVg);
  }

  /**
   * Store a view's local VG (commit-strip: included groups are removed
   * for template-assigned views). A view with no binding yet adopts the
   * template recorded on its ViewDef (fallback argument, else the assign
   * hook) into the new binding — writing local state must never silently
   * detach a fallback-only template by creating an explicit-null binding.
   * Returns the local VG actually stored (null when nothing local remains).
   */
  setViewLocalVg(
    viewId: string,
    localVg: VisibilityGraphicsState | null,
    fallbackTemplateId?: string | null,
  ): VisibilityGraphicsState | null {
    const templateId = this.getAssignedTemplateId(viewId, fallbackTemplateId);
    return this.setViewBinding(viewId, templateId, localVg).localVg;
  }

  /**
   * Effective VG for a view: local VG with the assigned template's
   * included groups overlaid (see resolveTemplateVg).
   * `fallbackTemplateId` covers views whose ViewDef carries a templateId
   * but which have no store binding yet (e.g. views created before the
   * binding was written, or restored from a project file before the
   * documentation section is applied). An existing binding — including an
   * explicit null from unassigning — always wins over the fallback.
   */
  getEffectiveVg(viewId: string, fallbackTemplateId?: string | null): VisibilityGraphicsState {
    const b = this.bindings.get(this.resolveBindingViewId(viewId));
    const tmpl = this.getAssignedTemplate(viewId, fallbackTemplateId);
    return resolveTemplateVg(tmpl, b?.localVg ?? null);
  }

  /**
   * Apply a template to one or more views (binding write only; the
   * assign module's assignTemplateToViews also writes each ViewDef and
   * enforces appliesTo — UI entry points go through that helper).
   * When `overwriteLocal` is true, local VG is cleared; otherwise it is
   * kept, stripped of the template's included groups.
   */
  applyTemplateToViews(
    templateId: string,
    viewIds: string[],
    overwriteLocal = true
  ): number {
    const tmpl = this.templates.get(templateId);
    if (!tmpl) return 0;
    let n = 0;
    for (const viewId of viewIds) {
      const cur = this.getViewBinding(viewId);
      this.bindings.set(viewId, {
        templateId,
        localVg: overwriteLocal || !cur.localVg
          ? null
          : stripIncludedGroups(deepClone(cur.localVg), tmpl),
      });
      n++;
    }
    this.persist();
    this.emit();
    return n;
  }

  /** Build a ViewDefRef list for UI (caller supplies current views). */
  mapViews(views: { id: string; name: string; kind: ViewKind }[]): ViewDefRef[] {
    return views.map((v) => {
      const b = this.getViewBinding(v.id);
      return {
        id: v.id,
        name: v.name,
        kind: v.kind,
        templateId: b.templateId,
        localVg: b.localVg,
        hasLocalOverrides: !!b.localVg,
      };
    });
  }

  // ---------- Project persistence ----------
  //
  // Templates and bindings travel with the project file (ProjectDoc.
  // documentation) so a project moved to another machine keeps its view
  // templates. localStorage remains the session cache; the project doc is
  // the portable copy and wins on open.

  /** Plain-data snapshot for the project file. */
  serialize(): {
    templates: ViewTemplate[];
    bindings: Record<string, { templateId: string | null; localVg: VisibilityGraphicsState | null }>;
  } {
    return {
      templates: deepClone(this.listTemplates()),
      bindings: deepClone(Object.fromEntries(this.bindings)),
    };
  }

  /**
   * Replace store contents from a project-file snapshot. Validates every
   * entry, drops what is malformed, and never throws. Returns human-
   * readable issues for the dropped entries (empty when clean).
   */
  restoreSnapshot(data: unknown): string[] {
    const issues: string[] = [];
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return ["view templates snapshot is not an object — kept current templates"];
    }
    const snap = data as Record<string, unknown>;
    const templates: ViewTemplate[] = [];
    if (Array.isArray(snap.templates)) {
      for (const raw of snap.templates) {
        const t = normalizeTemplate(raw);
        if (t) templates.push(t);
        else issues.push("dropped a malformed view template entry");
      }
    } else if (snap.templates !== undefined) {
      issues.push("view templates list is not an array — kept current templates");
    }
    const bindings = new Map<string, { templateId: string | null; localVg: VisibilityGraphicsState | null }>();
    if (snap.bindings && typeof snap.bindings === "object" && !Array.isArray(snap.bindings)) {
      for (const [viewId, raw] of Object.entries(snap.bindings as Record<string, unknown>)) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
          issues.push(`dropped malformed view binding for "${viewId}"`);
          continue;
        }
        const b = raw as Record<string, unknown>;
        const rawTemplateId: unknown = b.templateId;
        const templateId: string | null =
          typeof rawTemplateId === "string" ? rawTemplateId : null;
        if (rawTemplateId !== undefined && rawTemplateId !== null && typeof rawTemplateId !== "string") {
          issues.push(`dropped non-string template id in view binding for "${viewId}"`);
        }
        const localVg = b.localVg === null || b.localVg === undefined ? null : normalizeVg(b.localVg);
        if ((b.localVg !== null && b.localVg !== undefined) && !localVg) {
          issues.push(`dropped malformed local VG in view binding for "${viewId}"`);
        }
        bindings.set(viewId, { templateId, localVg });
      }
    } else if (snap.bindings !== undefined) {
      issues.push("view bindings are not an object — kept current bindings");
    }
    this.templates = new Map(templates.map((t) => [t.id, t]));
    this.bindings = bindings;
    this.seeded = true;
    this.persist();
    this.emit();
    return issues;
  }

  /**
   * Reset to the seed templates with no bindings (new project /
   * foreign-owner reset), so the previous project's templates cannot
   * leak into a document that does not own them.
   */
  resetToSeeds(): void {
    this.templates = new Map();
    this.bindings = new Map();
    this.seeded = false;
    this.ensureSeedTemplates();
    this.persist();
    this.emit();
  }

  /**
   * Drop a deleted named filter from every template and view binding
   * applying it (the registry calls this through the sink). Dangling
   * entries would be skipped at resolve anyway; removing them keeps
   * the VG dialog honest about what the view applies.
   */
  /** Every filter id applied by a template or a view's local VG. */
  referencedFilterIds(): string[] {
    const ids = new Set<string>();
    for (const tmpl of this.templates.values()) {
      for (const a of tmpl.vg.appliedFilters ?? []) ids.add(a.filterId);
    }
    for (const b of this.bindings.values()) {
      for (const a of b.localVg?.appliedFilters ?? []) ids.add(a.filterId);
    }
    return [...ids];
  }

  removeAppliedFilterEverywhere(filterId: string): void {
    let touched = false;
    for (const tmpl of this.templates.values()) {
      const before = tmpl.vg.appliedFilters?.length ?? 0;
      tmpl.vg.appliedFilters = (tmpl.vg.appliedFilters ?? [])
        .filter((a) => a.filterId !== filterId);
      if (tmpl.vg.appliedFilters.length !== before) touched = true;
    }
    for (const b of this.bindings.values()) {
      if (!b.localVg) continue;
      const before = b.localVg.appliedFilters?.length ?? 0;
      b.localVg.appliedFilters = (b.localVg.appliedFilters ?? [])
        .filter((a) => a.filterId !== filterId);
      if (b.localVg.appliedFilters.length !== before) touched = true;
    }
    if (touched) {
      this.persist();
      this.emit();
    }
  }

  /** Push effective category overrides into the existing VisibilityFilter if present. */
  syncToVisibilityFilter(viewId: string): void {
    try {
      const vf = (ctx.features as any).visibility;
      if (!vf || typeof vf.setCategoryOverride !== "function") return;
      const vg = this.getEffectiveVg(viewId);
      for (const [cat, ov] of Object.entries(vg.categoryOverrides)) {
        if (ANNOTATION_CATEGORIES.includes(cat)) continue; // derived below
        // Subcategory rows ("Doors.Swing") are 2D symbol parts; the 3D
        // visibility filter has no sub-parts to apply them to.
        if (cat.includes(".")) continue;
        vf.setCategoryOverride(cat, {
          visible: ov.visible,
          halftone: ov.halftone,
          transparent: ov.transparent,
        });
      }
      // View filters — legacy rules, named applications and element
      // overrides, evaluated per element by the 3D filter through
      // the same vg-apply resolution the 2D generators use.
      vf.setFilterRules?.(vg.filters ?? []);
      vf.setAppliedFilters?.(vg.appliedFilters ?? []);
      vf.setElementOverrides?.(vg.elementOverrides ?? {});
      // Annotation categories always get their derived visibility written
      // (master switch AND the category override), for every category —
      // Levels, Sections and RevisionClouds included. Writing only
      // `visible: false` while the master was off left a stale false in
      // the filter after the master came back on, so the category stayed
      // hidden in 3D with nothing in the dialog saying why.
      for (const cat of ANNOTATION_CATEGORIES) {
        const ov = vg.categoryOverrides[cat];
        vf.setCategoryOverride(cat, {
          visible: annotationCategoryVisible(vg, cat),
          halftone: ov?.halftone ?? false,
          transparent: ov?.transparent ?? false,
        });
      }
      if (!vg.showModel) {
        // leave individual categories; caller can decide
      }
    } catch (e) {
      console.warn("[view-templates] syncToVisibilityFilter failed", e);
    }
  }
}

export const viewTemplatesStore = new ViewTemplatesStore();

// The named-filter registry writes applications into view bindings
// through this sink (see view-filters/view-filters). Applying to a
// view whose template controls filters is refused, not silently
// stripped — the caller reports it.
registerFilterApplicationSink({
  apply(viewId, applied) {
    if (viewTemplatesStore.isIncludeGroupControlled(viewId, "filters")) {
      return false;
    }
    const binding = viewTemplatesStore.getViewBinding(viewId);
    const local = binding.localVg
      ? deepClone(binding.localVg) : createDefaultVg();
    local.appliedFilters = deepClone(applied);
    local.filters = [];
    viewTemplatesStore.setViewLocalVg(viewId, local);
    return true;
  },
  read(viewId) {
    return deepClone(viewTemplatesStore.getEffectiveVg(viewId).appliedFilters ?? []);
  },
  removeEverywhere(filterId) {
    viewTemplatesStore.removeAppliedFilterEverywhere(filterId);
  },
  referencedIds() {
    return viewTemplatesStore.referencedFilterIds();
  },
});
