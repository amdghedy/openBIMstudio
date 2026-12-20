/**
 * Tag types (Batch 5 Wave 3) — named, project-persisted tag types.
 *
 * Before this wave a tag had no type at all: the Plan Workspace drew
 * every tag as plain 2.5 mm teal text whose label mode (Mark / size /
 * material…) was hard-coded per tool, the sheet projection printed
 * the text frozen at placement (renaming an element updated the
 * canvas but not the sheet), and the Views panel's canonical tag was
 * a fixed 3 mm box showing the element name. Material tags read only
 * properties.material/Material, so a wall assigned a material by id
 * (properties.materialId — how the materials dialog assigns) tagged
 * as the literal word "Material".
 *
 * This module is the one registry both tag records now name:
 *
 *  - a plan tag and a canonical tag both carry `typeId`;
 *  - a type belongs to a category (wall, door, room, material…) and
 *    chooses the label parameter it reads (Mark, Type Name, Name,
 *    Level, Material, Keynote, Size, a named parameter…), with
 *    prefix/suffix, paper text size, bubble shape
 *    (none/box/circle/hexagon), leader default and orientation;
 *  - the seed types reproduce the labels the hard-coded modes drew
 *    (Mark falling back to name, "Room N Name", "Area N Name — A m²",
 *    "Category: Mark"), at the size and ink both surfaces used, so a
 *    project saved before types existed keeps its tags — legacy
 *    records resolve through their stored mode/kind until a type is
 *    assigned, they are never silently restyled;
 *  - labels resolve LIVE from the element at draw time on every
 *    surface (canvas, Views panel, sheet, SVG, PDF, batch), so a
 *    rename/retype/material change updates the tag everywhere, and a
 *    deleted element orphans honestly ("?" in orphan ink, no leader)
 *    instead of printing its frozen placement text;
 *  - the registry persists in the project document through the
 *    module-state registry (key "tagTypes"), so types travel with
 *    the project and never leak into the next one.
 */

import { notifyModuleStateChanged } from "../projects/module-state";
import { tagLabel, TAG_CATEGORY_NAMES, type TagMode } from "./plan-tags";
import { findMaterial, ensureDefaultMaterials } from "../materials/materials";
import { getAssignments } from "../keynotes/types";
import { paperToWorld, type SceneEntity } from "./scene";
import { textWidthMm } from "./text-types";

export type TagShape = "none" | "box" | "circle" | "hexagon";
export type TagOrientation = "horizontal" | "vertical";
export type TagLabelParam =
  | "mark" | "name" | "type-name" | "category" | "category-mark"
  | "level" | "material" | "keynote" | "size" | "elevation"
  | "room" | "area" | "parameter";

export const TAG_LABEL_PARAMS: Array<{ id: TagLabelParam; label: string }> = [
  { id: "mark", label: "Mark (falls back to Name)" },
  { id: "name", label: "Name" },
  { id: "type-name", label: "Type Name" },
  { id: "category", label: "Category" },
  { id: "category-mark", label: "Category: Mark" },
  { id: "level", label: "Level" },
  { id: "material", label: "Material" },
  { id: "keynote", label: "Keynote" },
  { id: "size", label: "Size" },
  { id: "elevation", label: "Elevation" },
  { id: "room", label: "Room Number + Name" },
  { id: "area", label: "Area Number + Name + Area" },
  { id: "parameter", label: "Named parameter…" },
];

/** Categories a tag type can belong to (element types + the two
 *  non-element tag families the tools place). */
export const TAG_TYPE_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "generic", label: "Generic (any element)" },
  { id: "wall", label: "Wall" },
  { id: "door", label: "Door" },
  { id: "window", label: "Window" },
  { id: "room", label: "Room" },
  { id: "area", label: "Area" },
  { id: "slab", label: "Floor" },
  { id: "column", label: "Column" },
  { id: "beam", label: "Beam" },
  { id: "equipment", label: "Equipment" },
  { id: "duct", label: "Duct" },
  { id: "pipe", label: "Pipe" },
  { id: "roof", label: "Roof" },
  { id: "ceiling", label: "Ceiling" },
  { id: "stairs", label: "Stairs" },
  { id: "material", label: "Material" },
  { id: "multi", label: "Multi-Category" },
];

export interface TagType {
  id: string;
  name: string;
  /** Element category this type tags ("generic" = any). */
  category: string;
  labelParam: TagLabelParam;
  /** Parameter name read when labelParam is "parameter". */
  labelField?: string;
  prefix: string;
  suffix: string;
  /** Paper text height, mm. */
  textSizeMm: number;
  shape: TagShape;
  /** Leader drawn by default when a tag of this type is placed. */
  leader: boolean;
  orientation: TagOrientation;
  color: string;
  seed?: boolean;
}

/** The ink both tag surfaces drew before types existed. */
export const TAG_INK = "#0f766e";
/** Orphan ink, shared with orphaned dimensions (plan-annotation-geometry). */
export const ORPHAN_TAG_COLOR = "#b45309";
export const ORPHAN_TAG_TEXT = "?";

function seed(
  id: string, name: string, category: string, labelParam: TagLabelParam,
  extra: Partial<TagType> = {},
): TagType {
  return {
    id, name, category, labelParam, prefix: "", suffix: "",
    textSizeMm: 2.5, shape: "none", leader: true,
    orientation: "horizontal", color: TAG_INK, seed: true, ...extra,
  };
}

/**
 * The migrated defaults: one per category the tag tools place, each
 * reading the label its hard-coded mode read. Plain text, no bubble,
 * leader on — exactly what the Plan Workspace and the sheet drew.
 */
export const SEED_TAG_TYPES: TagType[] = [
  seed("tag-generic", "Generic Tag", "generic", "mark"),
  seed("tag-wall", "Wall Tag", "wall", "mark"),
  seed("tag-door", "Door Tag", "door", "mark"),
  seed("tag-window", "Window Tag", "window", "mark"),
  seed("tag-room", "Room Tag", "room", "room", { prefix: "Room " }),
  seed("tag-area", "Area Tag", "area", "area", { prefix: "Area " }),
  seed("tag-floor", "Floor Tag", "slab", "mark"),
  seed("tag-column", "Column Tag", "column", "mark"),
  seed("tag-beam", "Beam Tag", "beam", "mark"),
  seed("tag-equipment", "Equipment Tag", "equipment", "mark"),
  seed("tag-material", "Material Tag", "material", "material"),
  seed("tag-multi", "Multi-Category Tag", "multi", "category-mark"),
  seed("tag-size", "Size Tag", "generic", "size"),
  seed("tag-elevation", "Elevation Tag", "generic", "elevation"),
];

export const DEFAULT_TAG_TYPE_ID = "tag-generic";

let types: TagType[] = SEED_TAG_TYPES.map((t) => ({ ...t }));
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
      window.dispatchEvent(new CustomEvent("obs:tag-types-changed"));
    }
  } catch { /* */ }
}

export function onTagTypesChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function listTagTypes(): TagType[] {
  return types.map((t) => ({ ...t }));
}

/** The type a tag names; unknown/absent ids fall back to the generic
 *  seed so a tag from a newer build still draws. */
export function getTagType(id: string | null | undefined): TagType {
  const found = id ? types.find((t) => t.id === id) : undefined;
  return { ...(found ?? types.find((t) => t.id === DEFAULT_TAG_TYPE_ID) ?? types[0] ?? SEED_TAG_TYPES[0]) };
}

export function hasTagType(id: string): boolean {
  return types.some((t) => t.id === id);
}

/**
 * The type a newly placed tag gets: the user's chosen type when it
 * can tag this category (its own category, generic, or the
 * material/multi families which tag any element), else the seed for
 * the element's category, else generic. "auto"/absent = by category.
 */
export function tagTypeForPlacement(
  category: string,
  chosenTypeId?: string | null,
): TagType {
  if (chosenTypeId && chosenTypeId !== "auto" && hasTagType(chosenTypeId)) {
    const chosen = getTagType(chosenTypeId);
    if (
      chosen.category === category || chosen.category === "generic"
      || chosen.category === "material" || chosen.category === "multi"
      || category === "material" || category === "multi"
    ) return chosen;
  }
  const byCategory = types.find((t) => t.category === category && t.seed)
    ?? types.find((t) => t.category === category);
  return { ...(byCategory ?? getTagType(DEFAULT_TAG_TYPE_ID)) };
}

/** Seed type id for a legacy plan-tag mode (migration on assignment). */
export function tagTypeIdForMode(mode: TagMode | undefined, elementType?: string): string {
  switch (mode) {
    case "material": return "tag-material";
    case "room": return "tag-room";
    case "area": return "tag-area";
    case "multi": return "tag-multi";
    case "size": return "tag-size";
    case "elevation": return "tag-elevation";
    default: return tagTypeForPlacement(elementType ?? "generic").id;
  }
}

function uniqueName(base: string, exceptId?: string): string {
  const taken = new Set(
    types.filter((t) => t.id !== exceptId).map((t) => t.name.trim().toLowerCase()),
  );
  const root = base.trim() || "Tag type";
  if (!taken.has(root.toLowerCase())) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function newTypeId(): string {
  seq += 1;
  return `tagtype-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

const SHAPES: TagShape[] = ["none", "box", "circle", "hexagon"];
const ORIENTATIONS: TagOrientation[] = ["horizontal", "vertical"];
const LABEL_PARAMS = TAG_LABEL_PARAMS.map((p) => p.id);

/** Clamp a partial edit into the model's honest ranges. */
export function normalizeTagTypePatch(patch: Partial<TagType>): Partial<TagType> {
  const out: Partial<TagType> = {};
  if (patch.name !== undefined) out.name = String(patch.name);
  if (patch.category !== undefined && TAG_TYPE_CATEGORIES.some((c) => c.id === patch.category)) {
    out.category = patch.category;
  }
  if (patch.labelParam !== undefined && LABEL_PARAMS.includes(patch.labelParam)) {
    out.labelParam = patch.labelParam;
  }
  if (patch.labelField !== undefined) out.labelField = String(patch.labelField).slice(0, 80);
  if (patch.prefix !== undefined) out.prefix = String(patch.prefix).slice(0, 40);
  if (patch.suffix !== undefined) out.suffix = String(patch.suffix).slice(0, 40);
  if (patch.textSizeMm !== undefined && Number.isFinite(patch.textSizeMm)) {
    out.textSizeMm = Math.min(12, Math.max(1, patch.textSizeMm));
  }
  if (patch.shape !== undefined && SHAPES.includes(patch.shape)) out.shape = patch.shape;
  if (patch.leader !== undefined) out.leader = !!patch.leader;
  if (patch.orientation !== undefined && ORIENTATIONS.includes(patch.orientation)) {
    out.orientation = patch.orientation;
  }
  if (patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))) {
    out.color = String(patch.color);
  }
  return out;
}

export function createTagType(patch: Partial<TagType> = {}): TagType {
  const base = getTagType(DEFAULT_TAG_TYPE_ID);
  const clean = normalizeTagTypePatch(patch);
  const type: TagType = {
    ...base, ...clean,
    id: newTypeId(),
    name: uniqueName(clean.name ?? "New tag type"),
    seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

export function duplicateTagType(id: string): TagType | null {
  const src = types.find((t) => t.id === id);
  if (!src) return null;
  const type: TagType = {
    ...src, id: newTypeId(),
    name: uniqueName(`${src.name} copy`), seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

/** Rename; refuses empty or duplicate names instead of silently
 *  uniquifying what the user typed. Returns an error string or null. */
export function renameTagType(id: string, name: string): string | null {
  const type = types.find((t) => t.id === id);
  if (!type) return "That tag type no longer exists.";
  const trimmed = name.trim();
  if (!trimmed) return "A tag type needs a name.";
  if (types.some((t) => t.id !== id && t.name.trim().toLowerCase() === trimmed.toLowerCase())) {
    return `A tag type named "${trimmed}" already exists.`;
  }
  type.name = trimmed;
  emit();
  return null;
}

export function updateTagType(id: string, patch: Partial<TagType>): TagType | null {
  const type = types.find((t) => t.id === id);
  if (!type) return null;
  const clean = normalizeTagTypePatch(patch);
  if (clean.name !== undefined) {
    const err = renameTagType(id, clean.name);
    if (err) return null;
    delete clean.name;
  }
  Object.assign(type, clean);
  emit();
  return { ...type };
}

/**
 * Delete a type. The caller (dialog) checks usage first and says how
 * many tags name it; tags left naming a deleted type draw in the
 * generic fallback rather than vanishing. The last type standing
 * cannot be deleted — every tag needs a type to draw with.
 */
export function deleteTagType(id: string): string | null {
  if (types.length <= 1) return "The last tag type cannot be deleted.";
  const i = types.findIndex((t) => t.id === id);
  if (i < 0) return "That tag type no longer exists.";
  types.splice(i, 1);
  emit();
  return null;
}

/* ── Project persistence (module-state provider) ──────────────────── */

function typesAreSeed(): boolean {
  if (types.length !== SEED_TAG_TYPES.length) return false;
  return types.every((t, i) => {
    const s = SEED_TAG_TYPES[i];
    return t.id === s.id && t.name === s.name && t.category === s.category
      && t.labelParam === s.labelParam && (t.labelField ?? "") === (s.labelField ?? "")
      && t.prefix === s.prefix && t.suffix === s.suffix
      && t.textSizeMm === s.textSizeMm && t.shape === s.shape
      && t.leader === s.leader && t.orientation === s.orientation
      && t.color === s.color;
  });
}

/** Snapshot for the project document; undefined while all-seed, so an
 *  untouched project carries no registry and reseeds on open. */
export function serializeTagTypes(): TagType[] | undefined {
  if (typesAreSeed()) return undefined;
  return types.map((t) => ({ ...t }));
}

function normalizeType(raw: unknown): TagType | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const seedType = SEED_TAG_TYPES.find((s) => s.id === r.id);
  const base: TagType = seedType
    ? { ...seedType }
    : { ...SEED_TAG_TYPES[0], id: r.id, seed: false };
  const clean = normalizeTagTypePatch(r as Partial<TagType>);
  return {
    ...base, ...clean, id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name : base.name,
    seed: !!seedType,
  };
}

export function restoreTagTypes(data: unknown): void {
  const arr = Array.isArray(data) ? data : [];
  const restored: TagType[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const t = normalizeType(raw);
    if (t && !seen.has(t.id)) { seen.add(t.id); restored.push(t); }
  }
  // A registry that lost a seed (hand-edited file, older build) gets
  // it back: tags naming that seed must keep drawing as placed.
  for (const s of SEED_TAG_TYPES) {
    if (!seen.has(s.id)) restored.push({ ...s });
  }
  types = restored.length ? restored : SEED_TAG_TYPES.map((t) => ({ ...t }));
  emit(false);
}

export function resetTagTypes(): void {
  types = SEED_TAG_TYPES.map((t) => ({ ...t }));
  emit(false);
}

/* ── Live label resolution ────────────────────────────────────────── */

export interface TagLabelContext {
  /** Levels for the Level label parameter (id → name). */
  levels?: readonly { id: string; name?: string }[];
  /** View the tag belongs to (keynote assignment lookup). */
  viewId?: string | null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

/**
 * The actual material name an element carries, or "" when it carries
 * none. Assignment signals in the same order material graphics use
 * (properties.materialId, properties.material, properties.Material,
 * params.materialId, params.material): an id resolves through the
 * material library to its NAME — the pre-type tag printed the raw
 * name field or the literal word "Material", never the assigned
 * material. A name that matches no library material still reads as
 * the name it declares; an id that matches nothing reads "?" rather
 * than a raw uuid.
 */
export function elementMaterialName(el: any): string {
  const props = el?.properties ?? {};
  const params = el?.params ?? {};
  const byId = str(props.materialId) || str(params.materialId);
  const byName = str(props.material) || str(props.Material) || str(params.material);
  const ref = byId || byName;
  if (!ref) return "";
  ensureDefaultMaterials();
  const found = findMaterial(ref);
  if (found?.name) return found.name;
  return byName || ORPHAN_TAG_TEXT;
}

/** Type Name: the family/type the element instantiates, as declared. */
export function elementTypeName(el: any): string {
  const props = el?.properties ?? {};
  return str(props.typeName) || str(props.familyType) || str(props.wallType)
    || str(props.family) || str(el?.name)
    || TAG_CATEGORY_NAMES[el?.type] || str(el?.type);
}

function levelName(el: any, ctx: TagLabelContext): string {
  const props = el?.properties ?? {};
  const declared = str(props.level) || str(props.Level) || str(props.levelName);
  if (declared) return declared;
  const id = str(el?.levelId) || str(el?.params?.baseLevelId);
  if (id && ctx.levels) {
    const found = ctx.levels.find((l) => l.id === id);
    if (found?.name) return found.name;
  }
  return id ? ORPHAN_TAG_TEXT : "";
}

function keynoteCode(el: any, ctx: TagLabelContext): string {
  const props = el?.properties ?? {};
  const declared = str(props.keynote) || str(props.Keynote);
  if (declared) return declared;
  if (el?.id == null) return "";
  const assignments = getAssignments(ctx.viewId ?? null)
    .filter((a) => String(a.elementId) === String(el.id));
  return assignments[0]?.code ?? "";
}

/**
 * The label a tag type reads off an element, live. `el` is an
 * authored element, or a room/area store record for room/area types
 * (number/name/area fields). An empty parameter reads "—" rather
 * than a blank tag that looks like a rendering failure.
 */
export function tagTypeLabel(
  type: TagType, el: any, ctx: TagLabelContext = {},
): string {
  if (!el) return ORPHAN_TAG_TEXT;
  const props = el.properties ?? {};
  let value = "";
  switch (type.labelParam) {
    case "mark": value = tagLabel(el, "category"); break;
    case "name": value = str(el.name) || tagLabel(el, "category"); break;
    case "type-name": value = elementTypeName(el); break;
    case "category": value = TAG_CATEGORY_NAMES[el.type] ?? str(el.type); break;
    case "category-mark": value = tagLabel(el, "multi"); break;
    case "level": value = levelName(el, ctx); break;
    case "material": value = elementMaterialName(el); break;
    case "keynote": value = keynoteCode(el, ctx); break;
    case "size": value = tagLabel(el, "size"); break;
    case "elevation": value = tagLabel(el, "elevation"); break;
    case "room": {
      const number = str(el.number) || str(props.roomNumber) || str(props.number);
      const name = str(el.name) || str(props.roomName);
      value = [number, name].filter(Boolean).join(" ");
      break;
    }
    case "area": {
      const number = str(el.number) || str(props.number);
      const name = str(el.name);
      const area = Number(el.area);
      value = [number, name].filter(Boolean).join(" ")
        + (Number.isFinite(area) ? ` — ${area.toFixed(1)} m²` : "");
      break;
    }
    case "parameter": {
      const field = (type.labelField ?? "").trim();
      value = field
        ? str(props[field] ?? el.params?.[field] ?? el[field])
        : "";
      break;
    }
  }
  if (!value) value = "—";
  return `${type.prefix}${value}${type.suffix}`;
}

/** Legacy plan-tag label for a stored mode, with the material fix:
 *  a material tag reads the assigned material's actual name. */
export function legacyPlanTagLabel(el: any, mode: TagMode): string {
  if (mode === "material") return elementMaterialName(el) || "—";
  // Room/area records carry number/name/area, not element params:
  // the labels roomTagLabel/areaTagLabel placed, now read live.
  if (mode === "room" && el?.number !== undefined) {
    return `Room ${el.number} ${el.name ?? ""}`.trim();
  }
  if (mode === "area" && el?.number !== undefined) {
    const area = Number(el.area);
    return `Area ${el.number} ${el.name ?? ""}`
      + (Number.isFinite(area) ? ` — ${area.toFixed(1)} m²` : "");
  }
  return tagLabel(el, mode);
}

/* ── Tag style resolution + bubble geometry ───────────────────────── */

export interface TagStyle {
  typeId: string;
  textSizeMm: number;
  shape: TagShape;
  color: string;
  /** Text rotation in degrees (vertical = 90). */
  rotation: number;
  leaderDefault: boolean;
}

export interface TagStyleFields {
  typeId?: string;
  /** Per-tag orientation override (else the type's). */
  orientation?: TagOrientation;
  /** Canonical legacy rotation (0/90/180/270), pre-type records. */
  rotation?: number;
}

/**
 * Resolve a tag's style. A tag naming a type draws in that type (its
 * own orientation override wins). A pre-type plan tag resolves to
 * the 2.5 mm plain seed — exactly what it printed. A pre-type
 * canonical tag keeps its box bubble at 3 mm (`legacyCanonical`),
 * so migration never restyles an existing drawing.
 */
export function resolveTagStyle(
  tag: TagStyleFields, legacyCanonical = false,
): TagStyle {
  if (tag.typeId) {
    const t = getTagType(tag.typeId);
    const orientation = tag.orientation ?? t.orientation;
    return {
      typeId: t.id, textSizeMm: t.textSizeMm, shape: t.shape,
      color: t.color, rotation: orientation === "vertical" ? 90 : 0,
      leaderDefault: t.leader,
    };
  }
  if (legacyCanonical) {
    return {
      typeId: DEFAULT_TAG_TYPE_ID, textSizeMm: 3, shape: "box",
      color: TAG_INK, rotation: tag.rotation ?? 0, leaderDefault: true,
    };
  }
  const t = getTagType(DEFAULT_TAG_TYPE_ID);
  return {
    typeId: t.id, textSizeMm: t.textSizeMm, shape: t.shape, color: t.color,
    rotation: tag.orientation === "vertical" ? 90 : 0,
    leaderDefault: t.leader,
  };
}

/** Paper-mm box a tag's text + bubble occupy (for hit tests/leaders). */
export function tagBoxMm(
  text: string, style: Pick<TagStyle, "textSizeMm" | "shape">,
): { wMm: number; hMm: number } {
  const lines = String(text).split("\n");
  const textW = Math.max(...lines.map((l) => textWidthMm(l, style.textSizeMm)), style.textSizeMm);
  const textH = style.textSizeMm * 1.2 * lines.length;
  if (style.shape === "none") return { wMm: textW, hMm: textH };
  const pad = style.textSizeMm * 0.55;
  if (style.shape === "circle") {
    const d = Math.max(textW, textH) + pad * 2;
    return { wMm: d, hMm: d };
  }
  return { wMm: textW + pad * 2, hMm: textH + pad * 1.2 };
}

/**
 * Bubble + text entities for one tag, centred on (cx, cz). Shared by
 * the sheet projection and the canonical tag engine so a tag cannot
 * draw one shape on the canvas and another on the sheet. `anchor`
 * start keeps the plan tag's baseline-left placement for shape none
 * (its stored x/z is the text origin); shaped bubbles centre on the
 * stored point, which is where the leader ends.
 */
export function tagEntities(
  cx: number, cz: number, text: string, style: TagStyle,
  viewScale: number, opts: { orphan?: boolean; anchorStart?: boolean } = {},
): SceneEntity[] {
  const color = opts.orphan ? ORPHAN_TAG_COLOR : style.color;
  const dash = opts.orphan ? [2, 1] : null;
  const out: SceneEntity[] = [];
  const { wMm, hMm } = tagBoxMm(text, style);
  const w = paperToWorld(wMm, viewScale);
  const h = paperToWorld(hMm, viewScale);
  const vertical = style.rotation % 180 !== 0;
  // A vertical tag's bubble turns with its text.
  const bw = vertical ? h : w;
  const bh = vertical ? w : h;
  // Plan tags store the text origin (baseline-left); a shaped bubble
  // centres on the text run so switching shape does not shift the
  // tag half a bubble sideways. Vertical text runs south of its
  // origin on paper (SVG rotate(+90)), hence centre below it.
  if (opts.anchorStart && style.shape !== "none") {
    if (vertical) cz = cz - bh / 2;
    else cx = cx + bw / 2;
  }
  if (style.shape === "box") {
    out.push({
      kind: "polyline", closed: true,
      points: [
        [cx - bw / 2, cz - bh / 2], [cx + bw / 2, cz - bh / 2],
        [cx + bw / 2, cz + bh / 2], [cx - bw / 2, cz + bh / 2],
      ],
      stroke: { color, widthPt: 0.18, dash },
      fill: { color: "#ffffff", opacity: 0.85 },
      subcategory: "Bubble",
    });
  } else if (style.shape === "circle") {
    out.push({
      kind: "circle", cx, cz, r: Math.max(bw, bh) / 2,
      stroke: { color, widthPt: 0.18, dash },
      fill: { color: "#ffffff", opacity: 0.85 },
      subcategory: "Bubble",
    });
  } else if (style.shape === "hexagon") {
    const hw = bw / 2, hh = bh / 2, cut = Math.min(hh, hw * 0.45);
    out.push({
      kind: "polyline", closed: true,
      points: [
        [cx - hw + cut, cz - hh], [cx + hw - cut, cz - hh],
        [cx + hw, cz], [cx + hw - cut, cz + hh],
        [cx - hw + cut, cz + hh], [cx - hw, cz],
      ],
      stroke: { color, widthPt: 0.18, dash },
      fill: { color: "#ffffff", opacity: 0.85 },
      subcategory: "Bubble",
    });
  }
  out.push({
    kind: "text", x: cx, z: cz, text,
    anchor: opts.anchorStart && style.shape === "none" ? "start" : "middle",
    sizePt: style.textSizeMm, rotation: style.rotation, color,
    subcategory: "Bubble",
  });
  return out;
}
