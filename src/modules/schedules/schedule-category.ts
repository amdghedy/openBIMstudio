/**
 * Which authored elements belong to a schedule category.
 *
 * A schedule category is an IFC class (IFCWALL, IFCSPACE, ...). Authored
 * elements carry a coarse internal type ("wall", "equipment", ...), an
 * optional retained IFC identity (`ifc.entity`) and, for equipment placed
 * from a ribbon preset, the preset name in properties.category/family.
 *
 * The rule that matters: a category we cannot honestly map matches
 * NOTHING. The previous implementation returned true for every unmapped
 * category, so 44 of the 56 catalog categories — including the built-in
 * Room Schedule (IFCSPACE) — listed the whole authored model as if every
 * wall and door were a room. An empty schedule is honest; a full one
 * with the wrong elements is wrong data on a drawing.
 *
 * A null category is the deliberate "all elements" schedule and still
 * matches everything.
 */

export interface ScheduleCategoryElement {
  type: string;
  params?: { parentType?: string } | null;
  properties?: Record<string, unknown> | null;
  ifc?: { entity?: string } | null;
}

function norm(s: unknown): string {
  return String(s ?? "").trim().toUpperCase();
}

/**
 * Internal pseudo-category for Revit-style Areas (Batch 7 Wave 1).
 * Areas (gross/rentable regions in the rooms store, plus authored
 * "area" elements) have no IFC class of their own — IfcZone is a
 * different thing (a grouping of spaces) and stays reserved for
 * imported zone rows, so area rows must not be faked into it.
 * "AREAS" is deliberately not IFC-prefixed so nobody mistakes it
 * for an IFC class in a saved definition or an export.
 */
export const AREA_SCHEDULE_CATEGORY = "AREAS";

/** Category whose rows come from the rooms store (plus authored rooms). */
export const ROOM_SCHEDULE_CATEGORY = "IFCSPACE";

/**
 * The categories a definition actually schedules, or null for the
 * all-elements schedule. Precedence (the one rule every reader must
 * share): a non-empty `categories` list wins; otherwise the legacy
 * single `category`; otherwise all elements. Entries are trimmed,
 * upper-cased and de-duplicated; blank entries are dropped, so a
 * hand-edited saved file cannot turn into a match-nothing schedule
 * by accident — nor into a match-everything one, because a list of
 * real categories never widens beyond itself.
 */
export function definitionCategories(def: {
  category?: string | null;
  categories?: string[] | null;
}): string[] | null {
  const list = (def.categories ?? []).map(norm).filter(Boolean);
  if (list.length) return [...new Set(list)];
  const single = norm(def.category);
  return single ? [single] : null;
}

/** Ribbon preset that placed an equipment element, if recorded. */
function presetOf(el: ScheduleCategoryElement): string {
  const p = el.properties ?? {};
  return String(p.category ?? p.family ?? p.preset ?? "").trim().toLowerCase();
}

/**
 * Equipment presets whose IFC class is known. Only presets that name a
 * real class are listed; a generic "equipment" element with no preset
 * matches no specific category.
 */
const PRESET_CATEGORIES: Record<string, string[]> = {
  "air-terminal": ["IFCAIRTERMINAL", "IFCFLOWTERMINAL"],
  diffuser: ["IFCAIRTERMINAL", "IFCFLOWTERMINAL"],
  grille: ["IFCAIRTERMINAL", "IFCFLOWTERMINAL"],
  vav: ["IFCAIRTERMINALBOX"],
  pump: ["IFCPUMP", "IFCFLOWMOVINGDEVICE"],
  "fire-pump": ["IFCPUMP", "IFCFLOWMOVINGDEVICE"],
  fan: ["IFCFAN", "IFCFLOWMOVINGDEVICE"],
  "exhaust-fan": ["IFCFAN", "IFCFLOWMOVINGDEVICE"],
  tank: ["IFCTANK"],
  valve: ["IFCVALVE"],
  toilet: ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  washbasin: ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  sink: ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  shower: ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  "floor-drain": ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  "plumbing-fixture": ["IFCSANITARYTERMINAL", "IFCFLOWTERMINAL"],
  sprinkler: ["IFCFIRESUPPRESSIONTERMINAL", "IFCFLOWTERMINAL"],
  "lighting-fixture": ["IFCLIGHTFIXTURE"],
  luminaire: ["IFCLIGHTFIXTURE"],
  outlet: ["IFCOUTLET"],
  "data-outlet": ["IFCOUTLET"],
  "telephone-outlet": ["IFCOUTLET"],
  switch: ["IFCSWITCHINGDEVICE"],
  "lighting-switch": ["IFCSWITCHINGDEVICE"],
  generator: ["IFCELECTRICGENERATOR"],
  transformer: ["IFCTRANSFORMER"],
  panel: ["IFCELECTRICDISTRIBUTIONBOARD"],
  "distribution-board": ["IFCELECTRICDISTRIBUTIONBOARD"],
  switchgear: ["IFCELECTRICDISTRIBUTIONBOARD"],
  furniture: ["IFCFURNISHINGELEMENT"],
  "generic-model": ["IFCBUILDINGELEMENTPROXY"],
  "air-handler": ["IFCUNITARYEQUIPMENT"],
  "fan-coil": ["IFCUNITARYEQUIPMENT"],
  chiller: ["IFCENERGYCONVERSIONDEVICE"],
  boiler: ["IFCENERGYCONVERSIONDEVICE"],
  "cooling-tower": ["IFCENERGYCONVERSIONDEVICE"],
  "heat-exchanger": ["IFCENERGYCONVERSIONDEVICE"],
  "water-heater": ["IFCENERGYCONVERSIONDEVICE"],
  stairs: ["IFCSTAIR"],
  railing: ["IFCRAILING"],
};

/** Fitting parent run type → fitting categories it honestly belongs to. */
const FITTING_CATEGORIES: Record<string, string[]> = {
  duct: ["IFCDUCTFITTING", "IFCFLOWFITTING"],
  pipe: ["IFCPIPEFITTING", "IFCFLOWFITTING"],
  "cable-tray": ["IFCCABLECARRIERFITTING", "IFCFLOWFITTING"],
  // A conduit fitting is an IfcCableCarrierFitting in IFC; the catalog
  // also offers a conduit-fitting schedule, and the element belongs to
  // both readings.
  conduit: ["IFCCONDUITFITTING", "IFCCABLECARRIERFITTING", "IFCFLOWFITTING"],
};

/**
 * The IFC categories an authored element honestly belongs to, from its
 * internal type, fitting parent, ribbon preset and retained IFC
 * identity. Empty when nothing is known — such an element appears only
 * in an all-elements schedule.
 */
export function authoredCategories(el: ScheduleCategoryElement): string[] {
  const out = new Set<string>();
  const t = String(el.type ?? "").toLowerCase();
  const preset = presetOf(el);

  switch (t) {
    case "wall": out.add("IFCWALL"); out.add("IFCWALLSTANDARDCASE"); break;
    case "door": out.add("IFCDOOR"); break;
    case "window": out.add("IFCWINDOW"); break;
    case "slab":
      // Roof and ceiling tools place slabs with the preset recorded.
      if (preset === "roof") out.add("IFCROOF");
      else if (preset === "ceiling") { out.add("IFCCEILING"); out.add("IFCCOVERING"); }
      else out.add("IFCSLAB");
      break;
    case "roof": out.add("IFCROOF"); break;
    case "ceiling": out.add("IFCCEILING"); out.add("IFCCOVERING"); break;
    case "column": out.add("IFCCOLUMN"); break;
    case "beam": out.add("IFCBEAM"); break;
    case "brace":
    case "truss": out.add("IFCMEMBER"); break;
    case "footing":
      // The pile tool places footings with the preset recorded.
      if (preset === "pile") out.add("IFCPILE");
      else out.add("IFCFOOTING");
      break;
    case "strip": out.add("IFCFOOTING"); break;
    case "duct": out.add("IFCDUCTSEGMENT"); out.add("IFCFLOWSEGMENT"); break;
    case "pipe": out.add("IFCPIPESEGMENT"); out.add("IFCFLOWSEGMENT"); break;
    case "cable-tray": out.add("IFCCABLECARRIERSEGMENT"); out.add("IFCFLOWSEGMENT"); break;
    case "conduit": out.add("IFCCONDUITSEGMENT"); out.add("IFCFLOWSEGMENT"); break;
    case "fitting": {
      const parent = String(el.params?.parentType ?? "").toLowerCase();
      for (const c of FITTING_CATEGORIES[parent] ?? ["IFCFLOWFITTING"]) out.add(c);
      break;
    }
    case "stairs": out.add("IFCSTAIR"); break;
    case "railing": out.add("IFCRAILING"); break;
    case "curtain-wall": out.add("IFCCURTAINWALL"); break;
    case "opening":
    case "vertical-opening": out.add("IFCOPENINGELEMENT"); break;
    case "room": out.add(ROOM_SCHEDULE_CATEGORY); break;
    // Authored area elements schedule with the store's Area records
    // under the AREAS pseudo-category (see AREA_SCHEDULE_CATEGORY).
    case "area": out.add(AREA_SCHEDULE_CATEGORY); break;
    case "generic":
    case "adaptive-component": out.add("IFCBUILDINGELEMENTPROXY"); break;
    case "equipment": {
      for (const c of PRESET_CATEGORIES[preset] ?? []) out.add(c);
      break;
    }
    default:
      // terrain, grid, level, ramp, mline: no catalog category
      // honestly describes them, so they match no specific schedule.
      break;
  }

  // Retained IFC identity from reconstruction/import is authoritative:
  // an element that knows it is an IfcPump belongs in a pump schedule
  // whatever its coarse internal type says.
  const entity = norm(el.ifc?.entity);
  if (entity) out.add(entity);

  return [...out];
}

/**
 * Does an authored element belong in a schedule of `category`?
 * Null category = all-elements schedule (matches everything).
 * Otherwise the element must honestly belong to that category: either
 * the category is one of its known categories, or its retained IFC
 * entity is a subclass of it (IfcWallStandardCase in an IfcWall
 * schedule, mirroring how imported IFC rows are matched).
 */
export function authoredMatchesCategory(
  el: ScheduleCategoryElement,
  category: string | null,
): boolean {
  if (!category) return true;
  const wanted = norm(category);
  if (!wanted) return true;
  const cats = authoredCategories(el);
  if (cats.includes(wanted)) return true;
  const entity = norm(el.ifc?.entity);
  return !!entity && entity.startsWith(wanted);
}

/**
 * Multi-category membership (Batch 7 Wave 1): an element belongs if
 * it matches ANY listed category. Null/empty list = all-elements.
 * Each entry keeps the single-category honesty rule — an unmapped
 * entry matches nothing, it does not widen the schedule.
 */
export function authoredMatchesCategories(
  el: ScheduleCategoryElement,
  categories: string[] | null,
): boolean {
  if (!categories || !categories.length) return true;
  return categories.some((c) => authoredMatchesCategory(el, c));
}

/**
 * Imported IFC rows match their category exactly, plus the alias
 * sets where the catalog name and the IFC class differ. (Moved here
 * from the generator in Batch 7 Wave 1 so authored and IFC matching
 * share one module and one cross-check test; the old generator-local
 * prefix rule leaked — an IFCBUILDING schedule matched storeys and
 * proxies because their class names start with the wanted string.)
 */
const IFC_CATEGORY_ALIASES: Record<string, string[]> = {
  IFCWALL: ["IFCWALL", "IFCWALLSTANDARDCASE"],
  IFCWALLSTANDARDCASE: ["IFCWALL", "IFCWALLSTANDARDCASE"],
  IFCCEILING: ["IFCCEILING", "IFCCOVERING"],
  IFCFLOWSEGMENT: ["IFCFLOWSEGMENT", "IFCDUCTSEGMENT", "IFCPIPESEGMENT", "IFCCABLECARRIERSEGMENT", "IFCCONDUITSEGMENT"],
  IFCFLOWFITTING: ["IFCFLOWFITTING", "IFCDUCTFITTING", "IFCPIPEFITTING", "IFCCABLECARRIERFITTING", "IFCCONDUITFITTING"],
  IFCFLOWTERMINAL: ["IFCFLOWTERMINAL", "IFCAIRTERMINAL", "IFCSANITARYTERMINAL", "IFCFIRESUPPRESSIONTERMINAL"],
  IFCFLOWMOVINGDEVICE: ["IFCFLOWMOVINGDEVICE", "IFCPUMP", "IFCFAN"],
};

export function ifcMatchesCategory(rawCat: string, wanted: string | null): boolean {
  if (!wanted) return true;
  const w = norm(wanted);
  if (!w) return true;
  const c = norm(rawCat);
  const aliases = IFC_CATEGORY_ALIASES[w];
  return aliases ? aliases.includes(c) : c === w;
}

/** Multi-category form of ifcMatchesCategory: ANY listed category. */
export function ifcMatchesCategories(
  rawCat: string,
  categories: string[] | null,
): boolean {
  if (!categories || !categories.length) return true;
  return categories.some((c) => ifcMatchesCategory(rawCat, c));
}

/**
 * Where rows for a catalog category can honestly come from. Every
 * catalog entry must classify into at least one source; a category
 * with no authored/room/area source still matches imported IFC rows
 * of exactly that class, and yields an honestly empty schedule when
 * the model has none (e.g. Zones without an imported IfcZone).
 * The Batch 7 Wave 1 cross-check test asserts this for the whole
 * catalog so a future entry cannot silently return the whole model
 * or nothing-at-all-with-no-explanation.
 */
export type ScheduleCategorySource = "authored" | "rooms" | "areas" | "ifc";

/**
 * Categories at least one authored element can belong to, probed
 * from the mapping tables above (every internal type, every
 * equipment preset, every fitting parent, slab/footing presets).
 * Probing the real mapping — instead of a hand-kept list — means a
 * new preset mapping is picked up automatically; a new internal
 * type must be added to the probe list, and the catalog cross-check
 * test fails until its source classification is reviewed.
 */
let authoredCategoryCache: Set<string> | null = null;
export function authoredScheduleCategories(): Set<string> {
  if (authoredCategoryCache) return authoredCategoryCache;
  const types = [
    "wall", "door", "window", "slab", "roof", "ceiling", "column",
    "beam", "brace", "truss", "footing", "strip", "duct", "pipe",
    "cable-tray", "conduit", "stairs", "railing", "curtain-wall",
    "opening", "vertical-opening", "room", "area", "generic",
    "adaptive-component",
  ];
  const probes: ScheduleCategoryElement[] = types.map((type) => ({ type }));
  for (const preset of Object.keys(PRESET_CATEGORIES)) {
    probes.push({ type: "equipment", properties: { category: preset } });
  }
  for (const parentType of Object.keys(FITTING_CATEGORIES)) {
    probes.push({ type: "fitting", params: { parentType } });
  }
  probes.push({ type: "slab", properties: { category: "roof" } });
  probes.push({ type: "slab", properties: { category: "ceiling" } });
  probes.push({ type: "footing", properties: { category: "pile" } });
  const out = new Set<string>();
  for (const probe of probes) {
    for (const c of authoredCategories(probe)) out.add(c);
  }
  authoredCategoryCache = out;
  return out;
}

export function scheduleCategorySources(category: string): ScheduleCategorySource[] {
  const c = norm(category);
  const out: ScheduleCategorySource[] = [];
  if (c === AREA_SCHEDULE_CATEGORY) out.push("areas");
  if (c === ROOM_SCHEDULE_CATEGORY) out.push("rooms");
  if (authoredScheduleCategories().has(c)) out.push("authored");
  // AREAS is internal: no imported IFC class ever matches it.
  if (c !== AREA_SCHEDULE_CATEGORY) out.push("ifc");
  return out;
}
