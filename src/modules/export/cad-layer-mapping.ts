/**
 * CAD layer mapping (Batch 8 Wave 2, audit 71) — the pure core behind
 * Revit's "Export Layers" table: every BIM category, subcategory,
 * annotation category and sheet-furniture kind maps to a CAD layer
 * (name, ACI colour, default lineweight, linetype, plot flag), under a
 * named standard the user can switch or edit. The mapping is persisted
 * in the project document (ProjectDoc.cadLayerMapping); this module is
 * the presets + tolerant normalisation + resolution, with no DOM and
 * no store, so node tests compile it standalone.
 *
 * Resolution contract (no silent drops):
 *   - an exact key ("Walls", "Doors.Panel", "Titleblock") wins;
 *   - a subcategory with no entry of its own inherits its category's
 *     entry (layer name + "-SUB"), so a mapping saved before a
 *     subcategory existed still layers it sensibly;
 *   - a category with no entry at all falls back to the named
 *     "Unmapped" entry (A-UNMAPPED by default) and the caller reports
 *     it — geometry is never silently put on layer 0;
 *   - scene ink with no category at all (legacy generators, schedule
 *     tables) layers by scene band ("band:cut" → A-CUT, …), the
 *     historic view-export scheme, now editable like everything else.
 */
import type {
  CadLayerEntryDef, CadLayerMappingDef, CadLayerStandardId,
} from "../projects/types";
import { STANDARD_CATEGORIES } from "../view-templates/types";
import { SUBCATEGORIES } from "../object-styles/types";

export type { CadLayerEntryDef, CadLayerMappingDef, CadLayerStandardId };

/** Sheet-furniture mapping keys (not VG categories; sheet ink only). */
export const SHEET_FURNITURE_KEYS: Array<{ id: string; label: string }> = [
  { id: "SheetBorder", label: "Sheet Border" },
  { id: "Titleblock", label: "Titleblock" },
  { id: "ViewportTitle", label: "Viewport Title / Scale Bar" },
  { id: "ViewportFrame", label: "Viewport Frame" },
  { id: "RevisionTable", label: "Revision Table" },
  { id: "NorthArrow", label: "North Arrow" },
  { id: "SheetList", label: "Sheet List Table" },
  { id: "Schedule", label: "Schedule Table" },
  { id: "SheetNotes", label: "Sheet Notes" },
  { id: "Placeholder", label: "Placeholder Watermark" },
];

/** Scene-band fallback keys, in scene paint order. */
export const SCENE_BAND_KEYS: Array<{ id: string; label: string }> = [
  { id: "band:cut", label: "Cut geometry (no category)" },
  { id: "band:project", label: "Projected geometry (no category)" },
  { id: "band:overhead", label: "Overhead geometry (no category)" },
  { id: "band:below", label: "Below geometry (no category)" },
  { id: "band:grid", label: "Grid ink (no category)" },
  { id: "band:detail", label: "Detail ink (no category)" },
  { id: "band:annotation", label: "Annotation ink (no category)" },
  { id: "band:symbols", label: "Symbol ink (no category)" },
];

/** The named fallback every unmapped category lands on (and is reported). */
export const UNMAPPED_KEY = "Unmapped";

export interface CadMappingKeyDef {
  key: string;
  label: string;
  group: string;
}

/** Every key the mapping table edits, in dialog order. The class
 *  cross-check in the tests asserts each VG category (and subcategory)
 *  appears here and has an entry in both presets. */
export function cadMappingKeys(): CadMappingKeyDef[] {
  const out: CadMappingKeyDef[] = [];
  for (const c of STANDARD_CATEGORIES) {
    out.push({ key: c.id, label: c.label, group: c.group });
    for (const sub of SUBCATEGORIES[c.id] ?? []) {
      out.push({
        key: `${c.id}.${sub.id}`,
        label: `${c.label} — ${sub.label}`,
        group: c.group,
      });
    }
  }
  for (const f of SHEET_FURNITURE_KEYS) {
    out.push({ key: f.id, label: f.label, group: "Sheet" });
  }
  for (const b of SCENE_BAND_KEYS) {
    out.push({ key: b.id, label: b.label, group: "Scene band fallback" });
  }
  out.push({ key: UNMAPPED_KEY, label: "Unmapped category fallback", group: "Fallback" });
  return out;
}

const E = (
  layer: string, color: number, lineweight?: number, lineType?: string,
): CadLayerEntryDef => ({
  layer, color,
  ...(lineweight !== undefined ? { lineweight } : {}),
  ...(lineType ? { lineType } : {}),
});

/**
 * Category layer names per standard. Colours/weights are shared (the
 * standard changes names, not pen discipline): heavy cut categories
 * 0.35 mm, projected model 0.25, annotation 0.18.
 */
const CATEGORY_LAYERS: Record<"default" | "aia", Record<string, string>> = {
  default: {
    Walls: "A-WALL", Floors: "A-FLOOR", Roofs: "A-ROOF",
    Ceilings: "A-CEILING", Doors: "A-DOOR", Windows: "A-WINDOW",
    Stairs: "A-STAIR", Railings: "A-RAILING",
    CurtainWalls: "A-CURTAIN-WALL", Columns: "S-COLUMN",
    StructuralFraming: "S-FRAMING", Foundations: "S-FOUNDATION",
    Ducts: "M-DUCT", Pipes: "P-PIPE", CableTrays: "E-CABLE-TRAY",
    Conduits: "E-CONDUIT", MechanicalEquipment: "M-EQUIPMENT",
    ElectricalEquipment: "E-EQUIPMENT", PlumbingFixtures: "P-FIXTURE",
    Rooms: "A-ROOM", Areas: "A-AREA", Spaces: "M-SPACE",
    Grids: "A-GRID", Levels: "A-LEVEL", Dimensions: "A-DIMENSION",
    Tags: "A-TAG", TextNotes: "A-TEXT", DetailItems: "A-DETAIL",
    Sections: "A-SECTION", Elevations: "A-ELEVATION",
    Callouts: "A-CALLOUT", RevisionClouds: "A-REVISION-CLOUD",
    Keynotes: "A-KEYNOTE", Matchlines: "A-MATCHLINE",
    ViewReferences: "A-VIEW-REFERENCE", GenericModels: "A-GENERIC",
    Mass: "A-MASS", Site: "C-SITE", Topography: "C-TOPOGRAPHY",
  },
  // AIA / US National CAD Standard style: discipline-major-minor with
  // the standard four-letter minor groups (A-GLAZ, S-COLS, A-ANNO-DIMS…).
  aia: {
    Walls: "A-WALL", Floors: "A-FLOR", Roofs: "A-ROOF",
    Ceilings: "A-CLNG", Doors: "A-DOOR", Windows: "A-GLAZ",
    Stairs: "A-FLOR-STRS", Railings: "A-FLOR-RAIL",
    CurtainWalls: "A-GLAZ-CURT", Columns: "S-COLS",
    StructuralFraming: "S-BEAM", Foundations: "S-FNDN",
    Ducts: "M-HVAC-DUCT", Pipes: "P-PIPE", CableTrays: "E-CABL-TRAY",
    Conduits: "E-COND", MechanicalEquipment: "M-MECH-EQPM",
    ElectricalEquipment: "E-ELEC-EQPM", PlumbingFixtures: "P-FIXT",
    Rooms: "A-AREA-ROOM", Areas: "A-AREA", Spaces: "A-AREA-SPACE",
    Grids: "A-GRID", Levels: "A-ANNO-LEVL", Dimensions: "A-ANNO-DIMS",
    Tags: "A-ANNO-TAGS", TextNotes: "A-ANNO-NOTE",
    DetailItems: "A-ANNO-DETL", Sections: "A-ANNO-SECT",
    Elevations: "A-ANNO-ELEV", Callouts: "A-ANNO-CALL",
    RevisionClouds: "A-ANNO-REVC", Keynotes: "A-ANNO-KEYN",
    Matchlines: "A-ANNO-MTCH", ViewReferences: "A-ANNO-VREF",
    GenericModels: "A-GENR", Mass: "A-MASS", Site: "C-SITE",
    Topography: "C-TOPO",
  },
};

const FURNITURE_LAYERS: Record<"default" | "aia", Record<string, string>> = {
  default: {
    SheetBorder: "A-SHEET-BORDER", Titleblock: "A-TITLEBLOCK",
    ViewportTitle: "A-VIEWPORT-TITLE", ViewportFrame: "A-VIEWPORT-FRAME",
    RevisionTable: "A-REVISION-TABLE", NorthArrow: "A-NORTH-ARROW",
    SheetList: "A-SHEET-LIST", Schedule: "A-SCHEDULE",
    SheetNotes: "A-SHEET-NOTES", Placeholder: "A-PLACEHOLDER",
  },
  aia: {
    SheetBorder: "A-ANNO-BORD", Titleblock: "A-ANNO-TTLB",
    ViewportTitle: "A-ANNO-VTTL", ViewportFrame: "A-ANNO-VFRM",
    RevisionTable: "A-ANNO-REVT", NorthArrow: "A-ANNO-NRTH",
    SheetList: "A-ANNO-SLST", Schedule: "A-ANNO-SCHD",
    SheetNotes: "A-ANNO-NOTE", Placeholder: "A-ANNO-PLCH",
  },
};

/** ACI colour + default lineweight per category (both standards). */
const CATEGORY_STYLE: Record<string, { color: number; lineweight: number }> = {
  Walls: { color: 7, lineweight: 0.35 }, Floors: { color: 8, lineweight: 0.25 },
  Roofs: { color: 8, lineweight: 0.25 }, Ceilings: { color: 9, lineweight: 0.18 },
  Doors: { color: 3, lineweight: 0.25 }, Windows: { color: 4, lineweight: 0.25 },
  Stairs: { color: 2, lineweight: 0.25 }, Railings: { color: 2, lineweight: 0.18 },
  CurtainWalls: { color: 4, lineweight: 0.25 },
  Columns: { color: 1, lineweight: 0.35 },
  StructuralFraming: { color: 1, lineweight: 0.35 },
  Foundations: { color: 1, lineweight: 0.35 },
  Ducts: { color: 5, lineweight: 0.25 }, Pipes: { color: 5, lineweight: 0.25 },
  CableTrays: { color: 6, lineweight: 0.18 },
  Conduits: { color: 6, lineweight: 0.18 },
  MechanicalEquipment: { color: 5, lineweight: 0.25 },
  ElectricalEquipment: { color: 6, lineweight: 0.25 },
  PlumbingFixtures: { color: 4, lineweight: 0.18 },
  Rooms: { color: 9, lineweight: 0.18 }, Areas: { color: 9, lineweight: 0.18 },
  Spaces: { color: 9, lineweight: 0.18 },
  Grids: { color: 1, lineweight: 0.18 }, Levels: { color: 1, lineweight: 0.18 },
  Dimensions: { color: 3, lineweight: 0.18 }, Tags: { color: 3, lineweight: 0.18 },
  TextNotes: { color: 7, lineweight: 0.18 },
  DetailItems: { color: 2, lineweight: 0.25 },
  Sections: { color: 6, lineweight: 0.25 },
  Elevations: { color: 6, lineweight: 0.25 },
  Callouts: { color: 6, lineweight: 0.25 },
  RevisionClouds: { color: 1, lineweight: 0.35 },
  Keynotes: { color: 3, lineweight: 0.18 },
  Matchlines: { color: 6, lineweight: 0.35 },
  ViewReferences: { color: 6, lineweight: 0.25 },
  GenericModels: { color: 8, lineweight: 0.25 },
  Mass: { color: 9, lineweight: 0.18 }, Site: { color: 3, lineweight: 0.18 },
  Topography: { color: 3, lineweight: 0.18 },
};

const BAND_ENTRIES: Record<string, CadLayerEntryDef> = {
  "band:cut": E("A-CUT", 7, 0.35),
  "band:project": E("A-PROJ", 8, 0.25),
  "band:overhead": E("A-OVHD", 4, 0.18, "DASHED"),
  "band:below": E("A-BELW", 9, 0.18),
  "band:grid": E("A-GRID", 1, 0.18),
  "band:detail": E("A-DETL", 2, 0.25),
  "band:annotation": E("A-ANNO", 3, 0.18),
  "band:symbols": E("A-SYMB", 6, 0.18),
};

function subSuffix(subId: string): string {
  return subId.replace(/([a-z])([A-Z])/g, "$1-$2").toUpperCase();
}

/** A fresh mapping from a named standard (deep copy; safe to edit). */
export function cadLayerPreset(
  standardId: "default" | "aia",
): CadLayerMappingDef {
  const entries: Record<string, CadLayerEntryDef> = {};
  for (const c of STANDARD_CATEGORIES) {
    const style = CATEGORY_STYLE[c.id] ?? { color: 7, lineweight: 0.25 };
    const layer = CATEGORY_LAYERS[standardId][c.id]
      ?? `A-${c.id.toUpperCase()}`;
    entries[c.id] = E(layer, style.color, style.lineweight);
    for (const sub of SUBCATEGORIES[c.id] ?? []) {
      entries[`${c.id}.${sub.id}`] = E(
        `${layer}-${subSuffix(sub.id)}`, style.color, style.lineweight,
      );
    }
  }
  for (const f of SHEET_FURNITURE_KEYS) {
    entries[f.id] = E(
      FURNITURE_LAYERS[standardId][f.id] ?? `A-${f.id.toUpperCase()}`,
      f.id === "Placeholder" ? 8 : 7,
      f.id === "SheetBorder" || f.id === "Titleblock" ? 0.35 : 0.18,
    );
  }
  for (const [k, v] of Object.entries(BAND_ENTRIES)) entries[k] = { ...v };
  entries[UNMAPPED_KEY] = E("A-UNMAPPED", 6, 0.25);
  return { standardId, entries };
}

export const CAD_LAYER_STANDARDS: Array<{
  id: "default" | "aia"; label: string; hint: string;
}> = [
  {
    id: "default", label: "OpenBIMStudio Default",
    hint: "Readable discipline-prefixed names (A-WALL, S-COLUMN, A-DIMENSION)",
  },
  {
    id: "aia", label: "AIA / US National CAD Standard style",
    hint: "Discipline-major-minor names (A-GLAZ, S-COLS, A-ANNO-DIMS)",
  },
];

/** Characters DXF layer names may not contain (plus control chars). */
const BAD_LAYER_CHARS = /[<>/\\":;?*|=`,]/g;

export function sanitizeCadLayerName(raw: string): string {
  const clean = String(raw ?? "")
    .replace(BAD_LAYER_CHARS, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 255);
  return clean || "A-UNMAPPED";
}

/** Why a layer name is unusable, or null when it is fine as typed. */
export function cadLayerNameError(raw: string): string | null {
  const name = String(raw ?? "").trim();
  if (!name) return "Layer name is empty.";
  if (name.length > 255) return "Layer name is longer than 255 characters.";
  if (/[<>/\\":;?*|=`,]/.test(name)) {
    return 'Layer names cannot contain < > / \\ " : ; ? * | = ` ,';
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return "Layer name contains control characters.";
  }
  return null;
}

function normalizeEntry(
  raw: unknown, fallback: CadLayerEntryDef,
): CadLayerEntryDef {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const r = raw as Record<string, unknown>;
  const layer = typeof r.layer === "string" && r.layer.trim()
    ? sanitizeCadLayerName(r.layer) : fallback.layer;
  const color = typeof r.color === "number" && Number.isFinite(r.color)
    ? Math.min(255, Math.max(1, Math.round(r.color))) : fallback.color;
  const lineweight = typeof r.lineweight === "number"
    && Number.isFinite(r.lineweight) && r.lineweight > 0
    ? Math.min(2.11, Math.round(r.lineweight * 100) / 100)
    : fallback.lineweight;
  const lineType = typeof r.lineType === "string" && r.lineType.trim()
    ? sanitizeCadLayerName(r.lineType).toUpperCase() : fallback.lineType;
  return {
    layer, color,
    ...(lineweight !== undefined ? { lineweight } : {}),
    ...(lineType && lineType !== "CONTINUOUS" ? { lineType } : {}),
    ...(r.plot === false ? { plot: false } : {}),
  };
}

/**
 * Tolerant normalisation of a stored/foreign mapping: unknown keys are
 * kept only when they look like category keys (custom/IFC categories
 * the user mapped by hand), missing standard keys are filled from the
 * default preset (a mapping saved before a category existed must not
 * leave it unmapped), bad values default. Never throws.
 */
export function normalizeCadLayerMapping(raw: unknown): CadLayerMappingDef {
  const base = cadLayerPreset("default");
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const standardId: CadLayerStandardId =
    r.standardId === "aia" || r.standardId === "custom"
      ? r.standardId : "default";
  const rawEntries = (r.entries && typeof r.entries === "object")
    ? r.entries as Record<string, unknown> : {};
  const entries: Record<string, CadLayerEntryDef> = {};
  for (const [key, fallback] of Object.entries(base.entries)) {
    entries[key] = normalizeEntry(rawEntries[key], fallback);
  }
  for (const [key, value] of Object.entries(rawEntries)) {
    if (key in entries) continue;
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(key)) continue;
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    entries[key] = normalizeEntry(value, base.entries[UNMAPPED_KEY]);
  }
  return { standardId, entries };
}

export function cloneCadLayerMapping(
  m: CadLayerMappingDef,
): CadLayerMappingDef {
  return normalizeCadLayerMapping(JSON.parse(JSON.stringify(m)));
}

/** True when the entries still equal the named standard exactly. */
export function cadMappingMatchesStandard(
  m: CadLayerMappingDef, standardId: "default" | "aia",
): boolean {
  const preset = cadLayerPreset(standardId);
  const keys = Object.keys(preset.entries);
  if (Object.keys(m.entries).length !== keys.length) return false;
  return keys.every((k) => {
    const a = m.entries[k], b = preset.entries[k];
    return a && a.layer === b.layer && a.color === b.color
      && a.lineweight === b.lineweight && a.lineType === b.lineType
      && (a.plot !== false) === (b.plot !== false);
  });
}

export interface CadLayerResolution {
  entry: CadLayerEntryDef;
  /** The key that supplied the entry. */
  key: string;
  /** True when the category had no entry and fell back to Unmapped. */
  unmapped: boolean;
}

/**
 * Resolve one mapping key to its layer entry. `key` is a category id,
 * "Category.Subcategory", a furniture key or a "band:*" fallback key.
 */
export function resolveCadLayer(
  mapping: CadLayerMappingDef, key: string,
): CadLayerResolution {
  const direct = mapping.entries[key];
  if (direct) return { entry: direct, key, unmapped: false };
  const dot = key.indexOf(".");
  if (dot > 0) {
    const parent = mapping.entries[key.slice(0, dot)];
    if (parent) {
      return {
        entry: {
          ...parent,
          layer: sanitizeCadLayerName(
            `${parent.layer}-${subSuffix(key.slice(dot + 1))}`,
          ),
        },
        key, unmapped: false,
      };
    }
  }
  const fallback = mapping.entries[UNMAPPED_KEY]
    ?? { layer: "A-UNMAPPED", color: 6, lineweight: 0.25 };
  return { entry: fallback, key: UNMAPPED_KEY, unmapped: true };
}
