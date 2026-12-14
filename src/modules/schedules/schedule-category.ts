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
    case "room": out.add("IFCSPACE"); break;
    case "generic":
    case "adaptive-component": out.add("IFCBUILDINGELEMENTPROXY"); break;
    case "equipment": {
      for (const c of PRESET_CATEGORIES[preset] ?? []) out.add(c);
      break;
    }
    default:
      // area, terrain, grid, level, ramp, mline: no catalog category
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
