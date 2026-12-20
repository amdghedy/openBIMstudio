/**
 * Dimension types (Batch 5 Wave 1) — named, project-persisted types.
 *
 * Before this wave there were two disconnected preset lists and neither
 * was a type system: the Plan Workspace had three global presets and
 * every placed dimension restyled when the active preset changed (the
 * record carried no type at all), while the canonical store carried a
 * `styleId` into five hard-coded styles nobody could create, duplicate
 * or edit. This module is the one registry both records now name:
 *
 *  - a plan dimension carries `typeId`, a canonical dimension carries
 *    the same id in its existing `styleId` field;
 *  - the seed types ARE the old presets (same ids, same names, same
 *    values), so a project saved before types existed resolves every
 *    dimension to the type it was drawn with — migration, not reset;
 *  - editing a type restyles only the dimensions that name it, because
 *    rendering resolves the type per dimension at draw time;
 *  - the registry persists in the project document through the
 *    module-state registry (key "dimensionTypes"), so types travel
 *    with the project and never leak into the next one.
 *
 * Colour honesty: `color` is the workspace ink (the blue a dimension
 * stands out in while you work). Published sheets keep printing
 * dimensions in the drawing's annotation ink (DIMENSION_INK, #831) —
 * text size, tick, units format, offset default and line weight are
 * the type properties that print. The dialog labels the colour field
 * accordingly; nothing here pretends a screen colour reaches paper.
 */

import { notifyModuleStateChanged } from "../projects/module-state";

export type DimensionUnit = "mm" | "cm" | "m" | "ft" | "in" | "ft-in";
export type DimensionTick = "diagonal" | "dot" | "arrow";

export interface DimensionType {
  id: string;
  name: string;
  unit: DimensionUnit;
  /** Decimal places in the type's unit (inches for ft-in). */
  precision: number;
  /** Paper text height, mm. */
  textSizePt: number;
  /** Workspace ink. Sheets print DIMENSION_INK (see header). */
  color: string;
  tick: DimensionTick;
  /** Default paper offset of the dimension line from the geometry, mm.
   *  Applied at placement; a placed dimension keeps its own offset. */
  offsetMm: number;
  /** Printed line weight, pt. */
  lineWeightPt: number;
  /** Seed types follow the project length unit until the user picks a
   *  unit explicitly (the pre-type behaviour: ft-in in an Imperial
   *  project, mm otherwise). Editing the unit clears this. */
  unitFollowsProject?: boolean;
  /** True for the migrated presets. Seeds can be edited and renamed;
   *  they cannot be deleted while they are the last type standing. */
  seed?: boolean;
}

/**
 * The migrated presets. Plan Workspace: bim-aligned / bim-engineering /
 * decimal-m. Canonical store: aligned-mm / eng-mm / dot-mm /
 * decimal-m (shared) / imperial-ft. Values are the presets' own.
 */
export const SEED_DIMENSION_TYPES: DimensionType[] = [
  { id: "bim-aligned", name: "Aligned · 2.5 mm", unit: "mm", precision: 0, textSizePt: 2.5, color: "#1d4ed8", tick: "diagonal", offsetMm: 12, lineWeightPt: 0.18, unitFollowsProject: true, seed: true },
  { id: "bim-engineering", name: "Engineering · 3 mm", unit: "mm", precision: 0, textSizePt: 3, color: "#1e40af", tick: "diagonal", offsetMm: 12, lineWeightPt: 0.18, unitFollowsProject: true, seed: true },
  { id: "decimal-m", name: "Decimal Meters", unit: "m", precision: 3, textSizePt: 2.5, color: "#1d4ed8", tick: "arrow", offsetMm: 12, lineWeightPt: 0.18, seed: true },
  { id: "aligned-mm", name: "Aligned 2.5 mm", unit: "mm", precision: 0, textSizePt: 2.5, color: "#1d4ed8", tick: "diagonal", offsetMm: 12, lineWeightPt: 0.2, seed: true },
  { id: "eng-mm", name: "Engineering 3 mm", unit: "mm", precision: 0, textSizePt: 3, color: "#1e40af", tick: "diagonal", offsetMm: 12, lineWeightPt: 0.2, seed: true },
  { id: "dot-mm", name: "Dot 2.5 mm", unit: "mm", precision: 0, textSizePt: 2.5, color: "#1d4ed8", tick: "dot", offsetMm: 12, lineWeightPt: 0.2, seed: true },
  { id: "imperial-ft", name: "Imperial feet", unit: "ft", precision: 2, textSizePt: 2.5, color: "#1d4ed8", tick: "arrow", offsetMm: 12, lineWeightPt: 0.2, seed: true },
];

export const DEFAULT_DIMENSION_TYPE_ID = "bim-aligned";

let types: DimensionType[] = SEED_DIMENSION_TYPES.map((t) => ({ ...t }));
const listeners = new Set<() => void>();
let seq = 0;

function emit(dirty = true): void {
  if (dirty) notifyModuleStateChanged();
  for (const cb of listeners) {
    try { cb(); } catch { /* listener errors never break the store */ }
  }
  if (!dirty) return;
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:dimension-types-changed"));
    }
  } catch { /* */ }
}

export function onDimensionTypesChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function listDimensionTypes(): DimensionType[] {
  return types.map((t) => ({ ...t }));
}

/** The type a dimension names; unknown/absent ids fall back to the
 *  first seed so a dimension from a newer build still draws. */
export function getDimensionType(id: string | null | undefined): DimensionType {
  const found = id ? types.find((t) => t.id === id) : undefined;
  return { ...(found ?? types[0] ?? SEED_DIMENSION_TYPES[0]) };
}

export function hasDimensionType(id: string): boolean {
  return types.some((t) => t.id === id);
}

function uniqueName(base: string, exceptId?: string): string {
  const taken = new Set(
    types.filter((t) => t.id !== exceptId).map((t) => t.name.trim().toLowerCase()),
  );
  const root = base.trim() || "Dimension type";
  if (!taken.has(root.toLowerCase())) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function newTypeId(): string {
  seq += 1;
  return `dimtype-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

const UNITS: DimensionUnit[] = ["mm", "cm", "m", "ft", "in", "ft-in"];
const TICKS: DimensionTick[] = ["diagonal", "dot", "arrow"];

/** Clamp a partial edit into the model's honest ranges. */
export function normalizeDimensionTypePatch(
  patch: Partial<DimensionType>,
): Partial<DimensionType> {
  const out: Partial<DimensionType> = {};
  if (patch.name !== undefined) out.name = String(patch.name);
  if (patch.unit !== undefined && UNITS.includes(patch.unit)) {
    out.unit = patch.unit;
    // Picking a unit is an explicit choice: the type stops following
    // the project unit (unless the caller says otherwise).
    out.unitFollowsProject = patch.unitFollowsProject ?? false;
  } else if (patch.unitFollowsProject !== undefined) {
    out.unitFollowsProject = !!patch.unitFollowsProject;
  }
  if (patch.precision !== undefined && Number.isFinite(patch.precision)) {
    out.precision = Math.min(6, Math.max(0, Math.round(patch.precision)));
  }
  if (patch.textSizePt !== undefined && Number.isFinite(patch.textSizePt)) {
    out.textSizePt = Math.min(12, Math.max(1, patch.textSizePt));
  }
  if (patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))) {
    out.color = String(patch.color);
  }
  if (patch.tick !== undefined && TICKS.includes(patch.tick)) out.tick = patch.tick;
  if (patch.offsetMm !== undefined && Number.isFinite(patch.offsetMm)) {
    out.offsetMm = Math.min(200, Math.max(0, patch.offsetMm));
  }
  if (patch.lineWeightPt !== undefined && Number.isFinite(patch.lineWeightPt)) {
    out.lineWeightPt = Math.min(2, Math.max(0.05, patch.lineWeightPt));
  }
  return out;
}

export function createDimensionType(
  patch: Partial<DimensionType> = {},
): DimensionType {
  const base = getDimensionType(DEFAULT_DIMENSION_TYPE_ID);
  const clean = normalizeDimensionTypePatch(patch);
  const type: DimensionType = {
    ...base,
    ...clean,
    id: newTypeId(),
    name: uniqueName(clean.name ?? "New dimension type"),
    seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

export function duplicateDimensionType(id: string): DimensionType | null {
  const src = types.find((t) => t.id === id);
  if (!src) return null;
  const type: DimensionType = {
    ...src,
    id: newTypeId(),
    name: uniqueName(`${src.name} copy`),
    seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

/** Rename; refuses empty or duplicate names instead of silently
 *  uniquifying what the user typed. Returns an error string or null. */
export function renameDimensionType(id: string, name: string): string | null {
  const type = types.find((t) => t.id === id);
  if (!type) return "That dimension type no longer exists.";
  const trimmed = name.trim();
  if (!trimmed) return "A dimension type needs a name.";
  if (types.some((t) => t.id !== id && t.name.trim().toLowerCase() === trimmed.toLowerCase())) {
    return `A dimension type named "${trimmed}" already exists.`;
  }
  type.name = trimmed;
  emit();
  return null;
}

export function updateDimensionType(
  id: string, patch: Partial<DimensionType>,
): DimensionType | null {
  const type = types.find((t) => t.id === id);
  if (!type) return null;
  const clean = normalizeDimensionTypePatch(patch);
  if (clean.name !== undefined) {
    const err = renameDimensionType(id, clean.name);
    if (err) return null;
    delete clean.name;
  }
  Object.assign(type, clean);
  emit();
  return { ...type };
}

/**
 * Delete a type. The caller (dialog) checks usage first and says how
 * many dimensions name it; dimensions left naming a deleted type draw
 * in the fallback type rather than vanishing. The last type standing
 * cannot be deleted — every dimension needs a type to draw with.
 */
export function deleteDimensionType(id: string): string | null {
  if (types.length <= 1) return "The last dimension type cannot be deleted.";
  const i = types.findIndex((t) => t.id === id);
  if (i < 0) return "That dimension type no longer exists.";
  types.splice(i, 1);
  emit();
  return null;
}

/* ── Project persistence (module-state provider) ──────────────────── */

function typesAreSeed(): boolean {
  if (types.length !== SEED_DIMENSION_TYPES.length) return false;
  return types.every((t, i) => {
    const s = SEED_DIMENSION_TYPES[i];
    return t.id === s.id && t.name === s.name && t.unit === s.unit &&
      t.precision === s.precision && t.textSizePt === s.textSizePt &&
      t.color === s.color && t.tick === s.tick &&
      t.offsetMm === s.offsetMm && t.lineWeightPt === s.lineWeightPt &&
      !!t.unitFollowsProject === !!s.unitFollowsProject;
  });
}

/** Snapshot for the project document; undefined while all-seed, so an
 *  untouched project carries no registry and reseeds on open. */
export function serializeDimensionTypes(): DimensionType[] | undefined {
  if (typesAreSeed()) return undefined;
  return types.map((t) => ({ ...t }));
}

function normalizeType(raw: unknown): DimensionType | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const seed = SEED_DIMENSION_TYPES.find((s) => s.id === r.id);
  const base: DimensionType = seed
    ? { ...seed }
    : { ...SEED_DIMENSION_TYPES[0], id: r.id, seed: false };
  const clean = normalizeDimensionTypePatch(r as Partial<DimensionType>);
  return {
    ...base,
    ...clean,
    id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name : base.name,
    seed: !!seed,
    unitFollowsProject: clean.unitFollowsProject ?? base.unitFollowsProject,
  };
}

export function restoreDimensionTypes(data: unknown): void {
  const arr = Array.isArray(data) ? data : [];
  const restored: DimensionType[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const t = normalizeType(raw);
    if (t && !seen.has(t.id)) { seen.add(t.id); restored.push(t); }
  }
  // A registry that lost a seed (hand-edited file, older build) gets
  // it back: dimensions naming that seed must keep drawing as placed.
  for (const seed of SEED_DIMENSION_TYPES) {
    if (!seen.has(seed.id)) restored.push({ ...seed });
  }
  types = restored.length ? restored : SEED_DIMENSION_TYPES.map((t) => ({ ...t }));
  emit(false);
}

export function resetDimensionTypes(): void {
  types = SEED_DIMENSION_TYPES.map((t) => ({ ...t }));
  emit(false);
}

/* ── Formatting ───────────────────────────────────────────────────── */

/** The unit a type actually formats in, honouring project following. */
export function effectiveDimensionUnit(
  type: DimensionType, projectUnit?: DimensionUnit | null,
): DimensionUnit {
  if (type.unitFollowsProject && projectUnit) return projectUnit;
  return type.unit;
}

/**
 * Format a measured length (metres) in a type's units. mm carries no
 * suffix (the drawing convention every surface already used); cm/m
 * carry theirs; ft/in carry prime marks; ft-in reads 12'-6.50".
 */
export function formatDimensionTypeValue(
  metres: number,
  type: DimensionType,
  projectUnit?: DimensionUnit | null,
): string {
  const unit = effectiveDimensionUnit(type, projectUnit);
  const p = Math.min(6, Math.max(0, Math.round(type.precision)));
  if (unit === "ft-in") {
    const sign = metres < 0 ? "-" : "";
    const totalIn = Math.abs(metres) / 0.0254;
    let ft = Math.floor(totalIn / 12);
    let inch = totalIn - ft * 12;
    // Rounding inches up to 12.00 must carry into feet, not print 11.99"+.
    if (Number(inch.toFixed(p)) >= 12) { ft += 1; inch = 0; }
    return `${sign}${ft}'-${inch.toFixed(p)}"`;
  }
  const factor = unit === "m" ? 1
    : unit === "cm" ? 100
    : unit === "in" ? 1 / 0.0254
    : unit === "ft" ? 1 / 0.3048
    : 1000;
  const suffix = unit === "in" ? '"' : unit === "ft" ? "'"
    : unit === "mm" ? "" : ` ${unit}`;
  return (metres * factor).toFixed(p) + suffix;
}

/** Angle label: a type with 0 length precision still reads tenths. */
export function formatDimensionAngle(deg: number, type: DimensionType): string {
  const p = type.precision === 0 ? 1 : Math.min(3, type.precision);
  return `${deg.toFixed(p)}°`;
}

/**
 * Text override honesty: an overridden label is marked with " *" on
 * every surface, so a typed number can never pass for a measured one
 * on a sheet. Resetting the override removes the marker with it.
 */
export const DIMENSION_OVERRIDE_MARKER = " *";
export function dimensionDisplayText(
  override: string | null | undefined, measured: string,
): string {
  const o = override?.trim();
  return o ? o + DIMENSION_OVERRIDE_MARKER : measured;
}

/* ── Curve geometry ───────────────────────────────────────────────── */

export interface PtLike { x: number; z: number }

/** Minor angle between two direction angles, degrees 0–180. */
export function minorAngleDeg(a1: number, a2: number): number {
  let deg = Math.abs(((a2 - a1) * 180) / Math.PI) % 360;
  if (deg > 180) deg = 360 - deg;
  return deg;
}

/**
 * The minor arc spanning two rays from a vertex: start/end angles
 * chosen so sweeping a0→a1 (counter-clockwise in world XZ) crosses
 * exactly the measured angle, and the mid angle where the label sits.
 * The old canonical engine drew a1→a2 raw (the major arc half the
 * time) and labelled at the naive midpoint (opposite the arc when the
 * rays straddle ±π).
 */
export function angularArcSpan(
  vertex: PtLike, p1: PtLike, p2: PtLike,
): { deg: number; a0: number; a1: number; mid: number } {
  const a1 = Math.atan2(p1.z - vertex.z, p1.x - vertex.x);
  const a2 = Math.atan2(p2.z - vertex.z, p2.x - vertex.x);
  let sweep = a2 - a1;
  while (sweep > Math.PI) sweep -= Math.PI * 2;
  while (sweep < -Math.PI) sweep += Math.PI * 2;
  // Sweep counter-clockwise from a0 to a1 for the scene arc entity.
  const a0 = sweep >= 0 ? a1 : a2;
  const aEnd = a0 + Math.abs(sweep);
  return {
    deg: Math.abs(sweep) * 180 / Math.PI,
    a0,
    a1: aEnd,
    mid: a0 + Math.abs(sweep) / 2,
  };
}

/** Circle through three points, or null when they are collinear. */
export function circleThroughPoints(
  a: PtLike, b: PtLike, c: PtLike,
): { cx: number; cz: number; r: number } | null {
  const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.z * a.z;
  const b2 = b.x * b.x + b.z * b.z;
  const c2 = c.x * c.x + c.z * c.z;
  const cx = (a2 * (b.z - c.z) + b2 * (c.z - a.z) + c2 * (a.z - b.z)) / d;
  const cz = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.z - cz);
  return Number.isFinite(r) && r > 0 ? { cx, cz, r } : null;
}

/**
 * True arc length between two points on a circle of known centre:
 * radius × swept angle — never the chord. `major` selects the reflex
 * arc (the one the on-arc pick lay on); the radius re-resolves from
 * the live endpoints so a resized curve re-measures.
 */
export function arcLengthMetres(
  centre: PtLike, p1: PtLike, p2: PtLike, major = false,
): number | null {
  const r1 = Math.hypot(p1.x - centre.x, p1.z - centre.z);
  const r2 = Math.hypot(p2.x - centre.x, p2.z - centre.z);
  if (!(r1 > 0) || !(r2 > 0)) return null;
  const r = (r1 + r2) / 2;
  const minor = minorAngleDeg(
    Math.atan2(p1.z - centre.z, p1.x - centre.x),
    Math.atan2(p2.z - centre.z, p2.x - centre.x),
  );
  const deg = major ? 360 - minor : minor;
  return r * deg * Math.PI / 180;
}

/** Whether the on-arc point lies on the major arc between the ends. */
export function arcIsMajor(
  centre: PtLike, p1: PtLike, onArc: PtLike, p2: PtLike,
): boolean {
  const ang = (p: PtLike) => Math.atan2(p.z - centre.z, p.x - centre.x);
  const minor = minorAngleDeg(ang(p1), ang(p2));
  // On the minor arc, its angles to both ends sum to the minor angle.
  const sum = minorAngleDeg(ang(p1), ang(onArc)) + minorAngleDeg(ang(onArc), ang(p2));
  return sum > minor + 1e-6;
}

/* ── Chain / ordinate model ───────────────────────────────────────── */

export interface ChainReference<P = PtLike> {
  x: number;
  z: number;
  /** Opaque reference payload (plan boundary ref / canonical Reference). */
  ref?: P;
}

/**
 * Segment pairs of a one-record chain: continuous = consecutive
 * references, baseline = every reference from the first. Indices into
 * the reference list, so labels/overrides stay attached to segments.
 */
export function chainSegmentPairs(
  count: number, kind: "continuous" | "baseline",
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (kind === "baseline") {
    for (let i = 1; i < count; i++) out.push([0, i]);
  } else {
    for (let i = 0; i + 1 < count; i++) out.push([i, i + 1]);
  }
  return out;
}

/** True when every segment length matches within 1 mm (EQ display). */
export function chainSegmentsEqual(lengths: readonly number[]): boolean {
  if (lengths.length < 2) return false;
  return lengths.every((l) => Math.abs(l - lengths[0]) < 0.001);
}

/**
 * Insert a reference into a chain, ordered along the dimension line
 * direction so segments stay in drawing order. Refuses duplicates
 * (within 1 mm along the line) and locked chains — the caller shows
 * the returned reason; nothing is mutated on refusal.
 */
export function insertChainReference<P>(
  refs: Array<ChainReference<P>>,
  next: ChainReference<P>,
  lineDir: PtLike,
  locked: boolean,
): string | null {
  if (locked) return "This dimension is locked — unlock it before changing its references.";
  const along = (p: PtLike) => p.x * lineDir.x + p.z * lineDir.z;
  const t = along(next);
  if (refs.some((r) => Math.abs(along(r) - t) < 0.001)) {
    return "That boundary is already a reference of this chain.";
  }
  let i = refs.findIndex((r) => along(r) > t);
  if (i < 0) i = refs.length;
  refs.splice(i, 0, next);
  return null;
}

/** Remove one reference; a chain keeps at least two. */
export function removeChainReference<P>(
  refs: Array<ChainReference<P>>, index: number, locked: boolean,
): string | null {
  if (locked) return "This dimension is locked — unlock it before changing its references.";
  if (index < 0 || index >= refs.length) return "That reference no longer exists.";
  if (refs.length <= 2) return "A chain needs at least two references — delete the dimension instead.";
  refs.splice(index, 1);
  return null;
}

/**
 * Ordinate value: signed distance of the target from the origin along
 * the ordinate axis ("x" measures east-west, labelled X; "z" measures
 * north-south, labelled Z in plan coordinates).
 */
export function ordinateValue(
  origin: PtLike, target: PtLike, axis: "x" | "z",
): number {
  return axis === "x" ? target.x - origin.x : target.z - origin.z;
}

export function ordinateLabel(
  origin: PtLike, target: PtLike, axis: "x" | "z",
  type: DimensionType, projectUnit?: DimensionUnit | null,
): string {
  const v = ordinateValue(origin, target, axis);
  return `${axis === "x" ? "X" : "Z"} ${formatDimensionTypeValue(v, type, projectUnit)}`;
}
