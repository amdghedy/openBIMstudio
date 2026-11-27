/**
 * R5 — plan modify verbs (Copy, Mirror, Rotate, Align, Trim, Extend,
 * Split, Offset, Array) over the authored model.
 *
 * The audit (REVIT_FLOORPLAN_PARITY_AUDIT.md §R5) found the plan had Move,
 * Delete and undo but no Copy / Mirror / Rotate / Align / Trim / Extend /
 * Split / Offset / Array mode, command or handler — while the v68 model
 * classes in src/modules/modify/ already implement every one of those
 * verbs as pure, node-testable commands. This module is the bridge: a
 * PlanModifySession drives the v68 commands over a LOCAL-frame store
 * adapter (the frame the commands are written for — position = element
 * origin, rotationZ = element angle, curve = [0,0]→[length,0]) and returns
 * an outcome the UI applies to the authored model in one undoable step.
 *
 * The session never mutates the live model: it works on deep clones in a
 * scratch store, validates the candidate model with validateNativeModel,
 * and hands back before/after params snapshots + created elements. The
 * caller applies the outcome (applyPlanModifyOutcome) and rebuilds.
 *
 * Verbs with a complete v68 model: all ten. Copy / Mirror / Rotate /
 * Align / Trim / Extend / Split / Offset / Array-linear / Array-radial
 * each map to a v68 command (CopyCommand, MirrorCommand, RotateCommand,
 * AlignCommand, TrimExtendCommand, SplitCommand, OffsetCommand,
 * ArrayLinearCommand, ArrayRadialCommand) — verified against
 * src/modules/modify/{command,transform,duplicate,edit}.ts. No verb is
 * stubbed: a verb whose input cannot be built (no curve, no pick, a
 * pinned or hosted element) comes back blocked with a diagnostic.
 *
 * Honest limits (kept, not faked):
 * - Hosted elements (door/window on a wall) are rejected: they move with
 *   their host wall, and a copy without a host has no placement. Select
 *   the wall instead. Copying a wall does NOT copy its hosted openings —
 *   they stay on the original wall.
 * - Align is one-time: no persistent alignment lock is created (that
 *   needs a relationship registry, which the plan does not wire).
 * - Offset / Trim / Extend / Split work on linear elements only (they
 *   need a plan curve). Polygons (floors/slabs) support the transform
 *   verbs (Copy / Mirror / Rotate / Align / Array) only.
 * - Rotate uses the signed smallest angle between the two reference rays
 *   (the two-point input is wrapped to (-180°, 180°]).
 * - Offset is copy semantics (Revit): the original stays, the offset
 *   geometry is a new element.
 *
 * Pure module: no DOM — safe to unit-test in Node.
 */

import {
  CopyCommand,
  ArrayLinearCommand,
  ArrayRadialCommand,
  MirrorCommand,
  mirrorTransform,
} from "../modify/duplicate";
import { OffsetCommand, TrimExtendCommand, SplitCommand } from "../modify/edit";
import { RotateCommand, AlignCommand } from "../modify/transform";
import type {
  ModifyElement,
  ElementStore,
  ModifyContext,
  ModifyDiagnostic,
  IModifyCommand,
  CommandInput,
} from "../modify/command";
import type { AuthoredElement, LevelDatum, GridDatum } from "../projects/types";
import { validateNativeModel } from "../native-bim/model-validation";

export type PlanModifyVerb =
  | "copy"
  | "mirror"
  | "rotate"
  | "align"
  | "trim"
  | "extend"
  | "split"
  | "offset"
  | "array-linear"
  | "array-radial";

/** One click feeding the session: a world point, plus the element under it. */
export interface PlanModifyPick {
  point: [number, number];
  elementId?: string;
}

export interface PlanModifyOptions {
  distance?: number;
  count?: number;
  spacing?: number;
  totalAngleDeg?: number;
}

export type PlanModifyNeedsOptions =
  | null
  | "offset-distance"
  | "array-linear"
  | "array-radial";

export interface PlanModifyChanged {
  id: string;
  before: AuthoredElement["params"];
  after: AuthoredElement["params"];
}

export type PlanModifyOutcome =
  | {
      ok: true;
      label: string;
      changed: PlanModifyChanged[];
      created: AuthoredElement[];
      removed: string[];
      diagnostics: ModifyDiagnostic[];
    }
  | {
      ok: false;
      label: string;
      diagnostics: Array<{ code: string; message: string; elementIds?: string[] }>;
    };

export interface PlanModifySessionOpts {
  /** Full authored element list (validation context; never mutated). */
  elements: AuthoredElement[];
  /** Ids the verb works on (copy/mirror/rotate/array). Pick-driven verbs
   *  (align/trim/extend/split/offset) take their element from the pick. */
  selectionIds: string[];
  allocateId?: () => string;
  levels?: readonly LevelDatum[];
  grids?: readonly GridDatum[];
}

const EPS = 1e-9;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const dist = (a: [number, number], b: [number, number]): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Wrap an angle to (-π, π] — the signed smallest rotation. */
const wrapAngle = (a: number): number => {
  let w = a;
  while (w <= -Math.PI) w += 2 * Math.PI;
  while (w > Math.PI) w -= 2 * Math.PI;
  return w;
};

function numericParams(p: AuthoredElement["params"]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of ["width", "depth", "height", "thickness", "elevation"] as const) {
    const v = p[k];
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/**
 * LOCAL-frame adapter (the contract the v68 commands are written for —
 * see the v71 RotateTool test: world curve endpoints rotate with
 * rotationZ, the store interprets the frame). Linear elements: position =
 * world start, rotationZ = wall angle, curve = [0,0]→[length,0]. Point
 * elements: position = the point, no curve. Polygons: position = first
 * vertex, polygon kept in WORLD coordinates for the converter.
 * Returns null when the element cannot be driven (hosted, degenerate).
 */
export function toModifyElement(el: AuthoredElement): ModifyElement | null {
  const p = el.params;
  const pinned = !!el.properties?.pinned;
  if (el.hostId || el.hostAttachment) return null;
  const base = {
    id: el.id,
    categoryId: el.type,
    pinned,
    editable: !pinned,
    params: numericParams(p),
  };
  if (p.start && p.end) {
    const dx = p.end[0] - p.start[0];
    const dz = p.end[1] - p.start[1];
    const len = Math.hypot(dx, dz);
    if (len < EPS) return null;
    return {
      ...base,
      position: [p.start[0], p.start[1]],
      rotationZ: Math.atan2(dz, dx),
      curve: { start: [0, 0], end: [len, 0] },
    };
  }
  if (p.point) {
    return { ...base, position: [p.point[0], p.point[1]], rotationZ: 0 };
  }
  if (p.polygon && p.polygon.length >= 3) {
    return {
      ...base,
      position: [p.polygon[0][0], p.polygon[0][1]],
      rotationZ: 0,
      polygon: p.polygon.map((q) => [q[0], q[1]] as [number, number]),
    };
  }
  return null;
}

const toWorld = (el: ModifyElement, p: [number, number]): [number, number] => {
  const c = Math.cos(el.rotationZ);
  const s = Math.sin(el.rotationZ);
  return [el.position[0] + p[0] * c - p[1] * s, el.position[1] + p[0] * s + p[1] * c];
};

/** How a polygon's world vertices follow a ModifyElement result. */
type PolygonFollow =
  | { kind: "translate" }
  | { kind: "rotate-about"; pivot: [number, number]; angle: number }
  | { kind: "mirror"; point: [number, number]; dir: [number, number] };

function followPolygon(
  sourcePolygon: Array<[number, number]>,
  sourcePosition: [number, number],
  result: ModifyElement,
  follow: PolygonFollow,
): Array<[number, number]> {
  if (follow.kind === "translate") {
    const dx = result.position[0] - sourcePosition[0];
    const dy = result.position[1] - sourcePosition[1];
    return sourcePolygon.map(([x, z]) => [x + dx, z + dy] as [number, number]);
  }
  if (follow.kind === "mirror") {
    return sourcePolygon.map((p) => mirrorTransform(p, follow.point, follow.dir));
  }
  const c = Math.cos(follow.angle);
  const s = Math.sin(follow.angle);
  const [px, pz] = follow.pivot;
  return sourcePolygon.map(([x, z]) => {
    const dx = x - px;
    const dz = z - pz;
    return [px + dx * c - dz * s, pz + dx * s + dz * c] as [number, number];
  });
}

/**
 * Convert a ModifyElement result back to authored params. Linear: world
 * start/end from (position, rotationZ, curve). Point: params.point =
 * position. Polygon: vertices follow the result per `follow`.
 */
function modifyElementToParams(
  source: AuthoredElement,
  result: ModifyElement,
  follow: PolygonFollow,
): AuthoredElement["params"] {
  const params = clone(source.params);
  const p = source.params;
  if (p.start && p.end && result.curve) {
    const [sx, sz] = toWorld(result, result.curve.start);
    const [ex, ez] = toWorld(result, result.curve.end);
    params.start = [sx, sz];
    params.end = [ex, ez];
  } else if (p.point) {
    params.point = [result.position[0], result.position[1]];
  } else if (p.polygon && result.polygon) {
    params.polygon = followPolygon(p.polygon, [p.polygon[0][0], p.polygon[0][1]], result, follow);
  }
  return params;
}

/** Build a full authored element for a command-created ModifyElement. */
function modifyElementToCreated(
  source: AuthoredElement,
  result: ModifyElement,
  follow: PolygonFollow,
): AuthoredElement {
  const el = clone(source);
  el.id = result.id;
  // A copy is a disconnected instance: no host, no host attachment.
  delete el.hostId;
  delete el.hostAttachment;
  el.params = modifyElementToParams(source, result, follow);
  return el;
}

function makeScratchStore(els: ModifyElement[]): ElementStore {
  const map = new Map(els.map((e) => [e.id, e]));
  return {
    get: (id) => map.get(id),
    apply: (id, patch) => {
      const el = map.get(id);
      if (!el) return false;
      if (patch.position) el.position = [...patch.position] as [number, number];
      if (patch.rotationZ !== undefined) el.rotationZ = patch.rotationZ;
      if (patch.curve) {
        el.curve = {
          start: [...patch.curve.start] as [number, number],
          end: [...patch.curve.end] as [number, number],
        };
      }
      if (patch.params) el.params = { ...(el.params ?? {}), ...patch.params };
      return true;
    },
    insert: (el) => {
      map.set(el.id, el);
    },
    all: () => [...map.values()],
    remove: (id) => map.delete(id),
  };
}

const VERB_LABELS: Record<PlanModifyVerb, string> = {
  copy: "Copy",
  mirror: "Mirror",
  rotate: "Rotate",
  align: "Align",
  trim: "Trim",
  extend: "Extend",
  split: "Split",
  offset: "Offset",
  "array-linear": "Array",
  "array-radial": "Array radial",
};

/** Picks each verb needs before it can commit (options aside). */
const VERB_PICKS: Record<PlanModifyVerb, number> = {
  copy: 2,
  mirror: 2,
  rotate: 3,
  align: 2,
  trim: 2,
  extend: 2,
  split: 1,
  offset: 2,
  "array-linear": 2,
  "array-radial": 1,
};

/** Verbs that work on the selection (the rest take their element from a pick). */
const SELECTION_VERBS = new Set<PlanModifyVerb>([
  "copy",
  "mirror",
  "rotate",
  "array-linear",
  "array-radial",
]);

export class PlanModifySession {
  readonly verb: PlanModifyVerb;
  private elements: AuthoredElement[];
  private selectionIds: string[];
  private allocateId: () => string;
  private levels?: readonly LevelDatum[];
  private grids?: readonly GridDatum[];
  private picks: PlanModifyPick[] = [];
  private options: PlanModifyOptions = {};

  constructor(verb: PlanModifyVerb, opts: PlanModifySessionOpts) {
    this.verb = verb;
    this.elements = opts.elements;
    this.selectionIds = [...opts.selectionIds];
    this.allocateId =
      opts.allocateId ?? (() => `el_${Math.random().toString(36).slice(2, 10)}`);
    this.levels = opts.levels;
    this.grids = opts.grids;
  }

  get selection(): string[] {
    return [...this.selectionIds];
  }

  needsOptions(): PlanModifyNeedsOptions {
    if (this.verb === "offset") {
      return this.picks.length >= 1 && this.options.distance === undefined
        ? "offset-distance"
        : null;
    }
    if (this.verb === "array-linear") {
      return this.picks.length >= 1 &&
        (this.options.count === undefined || this.options.spacing === undefined)
        ? "array-linear"
        : null;
    }
    if (this.verb === "array-radial") {
      return this.picks.length >= 1 &&
        (this.options.count === undefined || this.options.totalAngleDeg === undefined)
        ? "array-radial"
        : null;
    }
    return null;
  }

  setOptions(opts: Partial<PlanModifyOptions>): void {
    this.options = { ...this.options, ...opts };
  }

  nextPrompt(): string {
    const n = this.picks.length;
    const need = this.needsOptions();
    if (need === "offset-distance") return "Offset: enter the distance in metres.";
    if (need === "array-linear") return "Array: enter the count and the spacing in metres.";
    if (need === "array-radial") return "Array: enter the count and the total angle in degrees.";
    switch (this.verb) {
      case "copy":
        return n === 0
          ? "Copy: click the base point."
          : "Copy: click where the copy goes (click again to place another).";
      case "mirror":
        return n === 0 ? "Mirror: click the first point of the mirror axis." : "Mirror: click the second point of the mirror axis.";
      case "rotate":
        return n === 0
          ? "Rotate: click the pivot point."
          : n === 1
            ? "Rotate: click a point on the reference ray."
            : "Rotate: click a point on the target ray.";
      case "align":
        return n === 0 ? "Align: click ON the element to move." : "Align: click the target point.";
      case "trim":
        return n === 0 ? "Trim: click the boundary element." : "Trim: click the element to trim, on the side to keep.";
      case "extend":
        return n === 0 ? "Extend: click the boundary element." : "Extend: click the element to extend.";
      case "split":
        return "Split: click ON the element at the split point.";
      case "offset":
        return n === 0 ? "Offset: click the element to offset." : "Offset: click on the side to offset to.";
      case "array-linear":
        return n === 0 ? "Array: click the base point." : "Array: click a point in the array direction.";
      case "array-radial":
        return "Array: click the centre point.";
      default:
        return "Ready.";
    }
  }

  /**
   * Feed one click. Returns whether the pick was accepted and the feedback
   * for the footer. A rejected pick is not recorded.
   */
  feedPick(pick: PlanModifyPick): { accepted: boolean; feedback: string } {
    const n = this.picks.length;
    const needsElement =
      (this.verb === "align" && n === 0) ||
      ((this.verb === "trim" || this.verb === "extend") && n <= 1) ||
      (this.verb === "split" && n === 0) ||
      (this.verb === "offset" && n === 0);
    if (needsElement && !pick.elementId) {
      return { accepted: false, feedback: "Click ON an element — no element under the cursor." };
    }
    if (this.verb === "mirror" && n === 1 && dist(pick.point, this.picks[0].point) < EPS) {
      return { accepted: false, feedback: "Mirror axis needs two different points." };
    }
    if (this.verb === "rotate" && n >= 1 && dist(pick.point, this.picks[0].point) < EPS) {
      return { accepted: false, feedback: "Pick a point away from the pivot." };
    }
    if (this.verb === "array-linear" && n === 1 && dist(pick.point, this.picks[0].point) < EPS) {
      return { accepted: false, feedback: "Pick a direction point away from the base point." };
    }
    this.picks.push({ point: [...pick.point] as [number, number], elementId: pick.elementId });
    return { accepted: true, feedback: this.nextPrompt() };
  }

  isReady(): boolean {
    return this.picks.length >= VERB_PICKS[this.verb] && this.needsOptions() === null;
  }

  private blocked(
    code: string,
    message: string,
    elementIds?: string[],
  ): PlanModifyOutcome {
    return { ok: false, label: VERB_LABELS[this.verb], diagnostics: [{ code, message, elementIds }] };
  }

  private byId(id: string): AuthoredElement | undefined {
    return this.elements.find((e) => e.id === id);
  }

  /** Validate the selection verbs' working set (found, drivable, editable). */
  private selectionElements(): { els: AuthoredElement[]; blocked: PlanModifyOutcome | null } {
    if (!this.selectionIds.length) {
      return { els: [], blocked: this.blocked("no-selection", "Select elements first, then start the tool.") };
    }
    const els: AuthoredElement[] = [];
    for (const id of this.selectionIds) {
      const el = this.byId(id);
      if (!el) return { els: [], blocked: this.blocked("element-missing", `Selected element '${id}' is no longer in the model.`, [id]) };
      if (el.hostId || el.hostAttachment) {
        return {
          els: [],
          blocked: this.blocked(
            "hosted-element",
            `Element '${el.id}' is hosted on a wall — it moves with its host. Select the wall instead.`,
            [id],
          ),
        };
      }
      if (el.properties?.pinned) {
        return { els: [], blocked: this.blocked("pinned", `Element '${id}' is pinned — unpin it first.`, [id]) };
      }
      if (!toModifyElement(el)) {
        return { els: [], blocked: this.blocked("unsupported-shape", `Element '${id}' has no plan geometry this tool can move.`, [id]) };
      }
      els.push(el);
    }
    return { els, blocked: null };
  }

  /** The single picked element for the pick-driven verbs. */
  private pickedElement(pickIndex: number): { el: AuthoredElement; mod: ModifyElement; blocked: PlanModifyOutcome | null } {
    const pick = this.picks[pickIndex];
    const el = pick?.elementId ? this.byId(pick.elementId) : undefined;
    if (!el) {
      return { el: undefined as never, mod: undefined as never, blocked: this.blocked("element-missing", "No element under that click.") };
    }
    if (el.hostId || el.hostAttachment) {
      return {
        el,
        mod: undefined as never,
        blocked: this.blocked("hosted-element", `Element '${el.id}' is hosted on a wall — it moves with its host. Select the wall instead.`, [el.id]),
      };
    }
    if (el.properties?.pinned) {
      return { el, mod: undefined as never, blocked: this.blocked("pinned", `Element '${el.id}' is pinned — unpin it first.`, [el.id]) };
    }
    const mod = toModifyElement(el);
    if (!mod) {
      return { el, mod: undefined as never, blocked: this.blocked("unsupported-shape", `Element '${el.id}' has no plan geometry this tool can move.`, [el.id]) };
    }
    return { el, mod, blocked: null };
  }

  private linearOrBlocked(
    el: AuthoredElement,
    mod: ModifyElement,
  ): PlanModifyOutcome | null {
    if (!el.params.start || !el.params.end || !mod.curve) {
      return this.blocked(
        "not-linear",
        `${VERB_LABELS[this.verb]} needs a linear element (wall, beam, duct, pipe, line). '${el.id}' is a ${el.type}.`,
        [el.id],
      );
    }
    return null;
  }

  commit(): PlanModifyOutcome {
    if (!this.isReady()) {
      return this.blocked("incomplete", "More picks are needed before this tool can run.");
    }
    const label = VERB_LABELS[this.verb];
    try {
      switch (this.verb) {
        case "copy":
        case "mirror":
        case "rotate":
        case "array-linear":
        case "array-radial": {
          const { els, blocked } = this.selectionElements();
          if (blocked) return blocked;
          return this.runSelectionVerb(els, label);
        }
        case "align": {
          const { el, mod, blocked } = this.pickedElement(0);
          if (blocked) return blocked;
          return this.runAlign(el, mod, label);
        }
        case "trim":
        case "extend": {
          const boundary = this.pickedElement(0);
          if (boundary.blocked) return boundary.blocked;
          const target = this.pickedElement(1);
          if (target.blocked) return target.blocked;
          const bad = this.linearOrBlocked(boundary.el, boundary.mod) ?? this.linearOrBlocked(target.el, target.mod);
          if (bad) return bad;
          return this.runTrimExtend(boundary.el, boundary.mod, target.el, target.mod, label);
        }
        case "split": {
          const { el, mod, blocked } = this.pickedElement(0);
          if (blocked) return blocked;
          const bad = this.linearOrBlocked(el, mod);
          if (bad) return bad;
          return this.runSplit(el, mod, label);
        }
        case "offset": {
          const { el, mod, blocked } = this.pickedElement(0);
          if (blocked) return blocked;
          const bad = this.linearOrBlocked(el, mod);
          if (bad) return bad;
          return this.runOffset(el, mod, label);
        }
        default:
          return this.blocked("unknown-verb", `Unknown modify verb '${this.verb}'.`);
      }
    } catch (err) {
      return this.blocked("command-failed", `${label} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Run a v68 command on a scratch store of clones and translate its
   * pending changes into an outcome. `followFor` tells the converter how
   * a created element's polygon vertices follow its new transform.
   * Created elements come from the command's pending changes (the
   * newElement each duplicating command returns, with its source id);
   * the offset clone — an in-place command run against a fresh clone —
   * is recognised by the __r5Origin marker the session stamps on it.
   */
  private runCommand(
    cmd: IModifyCommand,
    ids: string[],
    input: CommandInput,
    scratch: ElementStore,
    sources: Map<string, AuthoredElement>,
    followFor: (source: AuthoredElement, result: ModifyElement) => PolygonFollow,
    label: string,
  ): PlanModifyOutcome {
    const gate = cmd.CanExecute(ids);
    if (!gate.can) return this.blocked("cannot-execute", gate.reason ?? "The command cannot run on this selection.", ids);
    cmd.Begin(ids);
    const pending = cmd.UpdatePreview(input);
    const v = cmd.Validate();
    if (!v.ok) {
      return {
        ok: false,
        label,
        diagnostics: v.diagnostics
          .filter((d) => d.severity === "error")
          .map((d) => ({ code: d.code, message: d.message, elementIds: d.elementIds })),
      };
    }
    const commit = cmd.Commit();
    if (!commit.ok) {
      return {
        ok: false,
        label,
        diagnostics: commit.diagnostics
          .filter((d) => d.severity === "error")
          .map((d) => ({ code: d.code, message: d.message, elementIds: d.elementIds })),
      };
    }
    const changed: PlanModifyChanged[] = [];
    const created: AuthoredElement[] = [];
    // Changed: source rows whose scratch clone differs from the original.
    for (const after of scratch.all()) {
      const source = sources.get(after.id);
      if (!source) continue;
      const before = clone(source.params);
      const afterParams = modifyElementToParams(source, after, followFor(source, after));
      if (JSON.stringify(before) !== JSON.stringify(afterParams)) {
        changed.push({ id: after.id, before, after: afterParams });
      }
    }
    // Created: pending newElements, traced to their source element.
    for (const change of pending) {
      if (!change.newElement) continue;
      const origin = sources.get(change.elementId);
      const after = scratch.get(change.newElement.id);
      if (!origin || !after) continue;
      created.push(modifyElementToCreated(origin, after, followFor(origin, after)));
    }
    // Created by the offset path: the scratch clone (no pending newElement).
    for (const after of scratch.all()) {
      if (sources.has(after.id)) continue;
      if (created.some((c) => c.id === after.id)) continue;
      const origin = this.createdOrigin(after, sources);
      if (!origin) continue;
      created.push(modifyElementToCreated(origin, after, followFor(origin, after)));
    }
    const diagnostics = cmd.GetDiagnostics().filter((d) => d.severity !== "error");
    return this.validateOutcome(label, changed, created, diagnostics);
  }

  /** Which source element an offset scratch clone was cloned from
   *  (the __r5Origin marker runOffset stamps on it). */
  private createdOrigin(
    created: ModifyElement,
    sources: Map<string, AuthoredElement>,
  ): AuthoredElement | undefined {
    // Clone ids are fresh allocations; the origin is the element whose
    // category and params the clone carries. The session records it in
    // the scratch store wrapper instead — see runSelectionVerb/runOffset.
    return (created as ModifyElement & { __r5Origin?: string }).__r5Origin
      ? sources.get((created as ModifyElement & { __r5Origin?: string }).__r5Origin!)
      : undefined;
  }

  private validateOutcome(
    label: string,
    changed: PlanModifyChanged[],
    created: AuthoredElement[],
    diagnostics: ModifyDiagnostic[],
  ): PlanModifyOutcome {
    if (!changed.length && !created.length) {
      return this.blocked("no-change", `${label} produced no change — the picks describe a zero-length operation.`);
    }
    const candidates: AuthoredElement[] = this.elements.map((e) => {
      const c = changed.find((x) => x.id === e.id);
      if (!c) return e;
      const copy = clone(e);
      copy.params = clone(c.after);
      return copy;
    });
    candidates.push(...created.map((e) => clone(e)));
    const modelDiags = validateNativeModel({
      elements: candidates,
      levels: this.levels,
      grids: this.grids,
    });
    const affected = new Set([...changed.map((c) => c.id), ...created.map((c) => c.id)]);
    const errors = modelDiags.filter(
      (d) => d.severity === "error" && d.elementId && affected.has(d.elementId),
    );
    if (errors.length) {
      return {
        ok: false,
        label,
        diagnostics: errors.map((d) => ({ code: d.code, message: d.message, elementIds: d.elementId ? [d.elementId] : undefined })),
      };
    }
    return { ok: true, label, changed, created, removed: [], diagnostics };
  }

  private runSelectionVerb(els: AuthoredElement[], label: string): PlanModifyOutcome {
    const mods = els.map((el) => toModifyElement(el)!);
    const modsById = new Map(mods.map((m) => [m.id, m]));
    const scratch = makeScratchStore(mods.map((m) => clone(m)));
    const sources = new Map(els.map((e) => [e.id, e]));
    const ctx: ModifyContext = { store: scratch, allocateId: this.allocateId };
    const ids = els.map((e) => e.id);
    const [p0, p1, p2] = this.picks;
    let outcome: PlanModifyOutcome;
    if (this.verb === "copy") {
      const cmd = new CopyCommand(ctx);
      const t: [number, number] = [p1.point[0] - p0.point[0], p1.point[1] - p0.point[1]];
      outcome = this.runCommand(cmd, ids, { type: "copy", translation: t }, scratch, sources,
        () => ({ kind: "translate" }), label);
      // Repeat placement: the base point stays armed for the next target.
      if (outcome.ok) this.picks = [this.picks[0]];
      return outcome;
    }
    if (this.verb === "mirror") {
      const cmd = new MirrorCommand(ctx);
      const dir: [number, number] = [p1.point[0] - p0.point[0], p1.point[1] - p0.point[1]];
      const axis = { point: p0.point, dir };
      return this.runCommand(cmd, ids, { type: "mirror-axis", point: p0.point, dir, copy: true }, scratch, sources,
        () => ({ kind: "mirror", point: axis.point, dir: axis.dir }), label);
    }
    if (this.verb === "rotate") {
      const cmd = new RotateCommand(ctx);
      const pivot = p0.point;
      const angle = wrapAngle(
        Math.atan2(p2.point[1] - p0.point[1], p2.point[0] - p0.point[0]) -
        Math.atan2(p1.point[1] - p0.point[1], p1.point[0] - p0.point[0]),
      );
      return this.runCommand(cmd, ids, { type: "rotation-two-point", pivot, start: p1.point, end: p2.point }, scratch, sources,
        () => ({ kind: "rotate-about", pivot, angle }), label);
    }
    if (this.verb === "array-linear") {
      const cmd = new ArrayLinearCommand(ctx);
      const dx = p1.point[0] - p0.point[0];
      const dz = p1.point[1] - p0.point[1];
      const len = Math.hypot(dx, dz) || 1;
      const spacing = this.options.spacing ?? 0;
      const step: [number, number] = [(dx / len) * spacing, (dz / len) * spacing];
      return this.runCommand(cmd, ids, { type: "array-linear", count: this.options.count ?? 2, step }, scratch, sources,
        () => ({ kind: "translate" }), label);
    }
    // array-radial
    const cmd = new ArrayRadialCommand(ctx);
    const totalAngle = ((this.options.totalAngleDeg ?? 90) * Math.PI) / 180;
    const center = p0.point;
    return this.runCommand(cmd, ids, { type: "array-radial", count: this.options.count ?? 2, center, totalAngle, rotateInstances: true }, scratch, sources,
      (source, result) => ({ kind: "rotate-about", pivot: center, angle: result.rotationZ - modsById.get(source.id)!.rotationZ }), label);
  }

  private runAlign(el: AuthoredElement, mod: ModifyElement, label: string): PlanModifyOutcome {
    const scratch = makeScratchStore([clone(mod)]);
    const sources = new Map([[el.id, el]]);
    const ctx: ModifyContext = { store: scratch, allocateId: this.allocateId };
    const cmd = new AlignCommand(ctx);
    cmd.setReferences({
      source: { elementId: el.id, position: this.picks[0].point },
      target: { elementId: this.picks[1].elementId ?? el.id, position: this.picks[1].point },
    });
    // AlignCommand ignores the input; a translation input keeps the call honest.
    return this.runCommand(cmd, [el.id], { type: "translation", from: this.picks[0].point, to: this.picks[1].point }, scratch, sources,
      () => ({ kind: "translate" }), label);
  }

  private runTrimExtend(
    boundaryEl: AuthoredElement,
    boundaryMod: ModifyElement,
    targetEl: AuthoredElement,
    targetMod: ModifyElement,
    label: string,
  ): PlanModifyOutcome {
    const scratch = makeScratchStore([clone(targetMod)]);
    const sources = new Map([[targetEl.id, targetEl]]);
    const ctx: ModifyContext = { store: scratch, allocateId: this.allocateId };
    const cmd = new TrimExtendCommand(ctx, this.verb as "trim" | "extend");
    const b0 = toWorld(boundaryMod, boundaryMod.curve!.start);
    const b1 = toWorld(boundaryMod, boundaryMod.curve!.end);
    const dir: [number, number] = [b1[0] - b0[0], b1[1] - b0[1]];
    return this.runCommand(cmd, [targetEl.id], { type: "trim", boundary: { point: b0, dir }, pick: this.picks[1].point }, scratch, sources,
      () => ({ kind: "translate" }), label);
  }

  private runSplit(el: AuthoredElement, mod: ModifyElement, label: string): PlanModifyOutcome {
    const a = toWorld(mod, mod.curve!.start);
    const b = toWorld(mod, mod.curve!.end);
    const p = this.picks[0].point;
    const ab: [number, number] = [b[0] - a[0], b[1] - a[1]];
    const len2 = ab[0] * ab[0] + ab[1] * ab[1];
    const t = len2 > 0 ? ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / len2 : 0;
    if (!(t > 0.001 && t < 0.999)) {
      return this.blocked("split-at-endpoint", "Split needs a point between the element's endpoints — not on an endpoint.", [el.id]);
    }
    const scratch = makeScratchStore([clone(mod)]);
    const sources = new Map([[el.id, el]]);
    const ctx: ModifyContext = { store: scratch, allocateId: this.allocateId };
    const cmd = new SplitCommand(ctx);
    return this.runCommand(cmd, [el.id], { type: "split", parameter: t }, scratch, sources,
      () => ({ kind: "translate" }), label);
  }

  private runOffset(el: AuthoredElement, mod: ModifyElement, label: string): PlanModifyOutcome {
    const distance = this.options.distance ?? 0;
    if (!(Math.abs(distance) > EPS)) {
      return this.blocked("offset-zero", "Offset needs a non-zero distance.", [el.id]);
    }
    // Copy semantics: run the in-place OffsetCommand against a FRESH clone
    // (the offset result), so the original element is untouched.
    const cloneMod = clone(mod);
    cloneMod.id = this.allocateId();
    (cloneMod as ModifyElement & { __r5Origin?: string }).__r5Origin = el.id;
    const a = toWorld(mod, mod.curve!.start);
    const b = toWorld(mod, mod.curve!.end);
    const dir: [number, number] = [b[0] - a[0], b[1] - a[1]];
    const side = this.picks[1].point;
    const vx = side[0] - a[0];
    const vz = side[1] - a[1];
    const cross = dir[0] * vz - dir[1] * vx;
    if (Math.abs(cross) < 1e-12) {
      return this.blocked("offset-no-side", "Offset needs a side point off the element — the pick is on the line.", [el.id]);
    }
    // offsetPolyline's normal is the RIGHT normal: positive distance moves
    // to the right of the direction, so a side point on the right (cross
    // < 0) keeps the sign, a point on the left flips it.
    const signed = cross < 0 ? distance : -distance;
    const scratch = makeScratchStore([cloneMod]);
    const sources = new Map([[el.id, el]]);
    const ctx: ModifyContext = { store: scratch, allocateId: this.allocateId };
    const cmd = new OffsetCommand(ctx);
    return this.runCommand(cmd, [cloneMod.id], { type: "offset", distance: signed }, scratch, sources,
      () => ({ kind: "translate" }), label);
  }
}

/** Create a session for one verb over the current model. */
export function createPlanModifySession(
  verb: PlanModifyVerb,
  opts: PlanModifySessionOpts,
): PlanModifySession {
  return new PlanModifySession(verb, opts);
}

/** Metadata the UIs use for tool buttons and hints. */
export const PLAN_MODIFY_VERBS: Array<{
  verb: PlanModifyVerb;
  label: string;
  tool: string;
  needsSelection: boolean;
}> = [
  { verb: "copy", label: "Copy", tool: "copy", needsSelection: true },
  { verb: "mirror", label: "Mirror", tool: "mirror", needsSelection: true },
  { verb: "rotate", label: "Rotate", tool: "rotate", needsSelection: true },
  { verb: "align", label: "Align", tool: "align", needsSelection: false },
  { verb: "trim", label: "Trim", tool: "trim", needsSelection: false },
  { verb: "extend", label: "Extend", tool: "extend", needsSelection: false },
  { verb: "split", label: "Split", tool: "split", needsSelection: false },
  { verb: "offset", label: "Offset", tool: "offset", needsSelection: false },
  { verb: "array-linear", label: "Array", tool: "array", needsSelection: true },
  { verb: "array-radial", label: "Array Radial", tool: "array-radial", needsSelection: true },
];

/** Map a tool name (ribbon / command line / Views panel) to its verb. */
export function verbForTool(tool: string): PlanModifyVerb | null {
  return PLAN_MODIFY_VERBS.find((v) => v.tool === tool)?.verb ?? null;
}

// ── Applying an outcome to the live model ────────────────────────────────

export interface PlanModifyApplyDeps {
  /** Live element lookup (authoring.getElements). */
  getElementById(id: string): AuthoredElement | undefined;
  /** Insert a created element into the live model. */
  insertElement(el: AuthoredElement): void;
  /** Remove an element from the live model by id. */
  removeElementById(id: string): void;
  /** Record one undoable history entry. */
  pushHistory(label: string, apply: () => void, revert: () => void): void;
  /** Rebuild the 3D scene / plan from the model and mark it dirty. */
  rebuild(): void;
}

/**
 * Apply a successful outcome to the live model and record ONE history
 * entry (the moveSelectedInPlan pattern: apply/revert closures over
 * before/after params snapshots, created elements re-inserted on apply
 * and removed on revert). Does not rebuild — the caller does that after
 * applying, so both surfaces refresh from the same state.
 */
export function applyPlanModifyOutcome(
  outcome: Extract<PlanModifyOutcome, { ok: true }>,
  deps: PlanModifyApplyDeps,
): void {
  const apply = (): void => {
    for (const c of outcome.changed) {
      const el = deps.getElementById(c.id);
      if (el) el.params = clone(c.after);
    }
    for (const created of outcome.created) {
      if (!deps.getElementById(created.id)) deps.insertElement(clone(created));
    }
    for (const id of outcome.removed) deps.removeElementById(id);
  };
  const revert = (): void => {
    for (const c of outcome.changed) {
      const el = deps.getElementById(c.id);
      if (el) el.params = clone(c.before);
    }
    for (const created of outcome.created) deps.removeElementById(created.id);
    for (const id of outcome.removed) {
      // Removed elements are not produced by any R5 verb; the slot stays
      // for completeness — nothing to restore without the element itself.
      void id;
    }
  };
  apply();
  const count = outcome.changed.length + outcome.created.length;
  deps.pushHistory(
    `${outcome.label} ${count} element(s) in plan`,
    apply,
    revert,
  );
}
