/**
 * View Templates + Visibility/Graphics – shared types (BIM workflow alignment).
 * Compatible with existing VisibilityFilter category overrides.
 */

export type ViewKind =
  | "plan"
  | "ceiling"
  | "elevation"
  | "section"
  | "3d"
  | "detail"
  | "drafting"
  | "schedule"
  | "sheet";

/** Graphic overrides for a single category (BIM VG row). */
export interface CategoryGraphicOverride {
  visible: boolean;
  halftone: boolean;
  transparent: boolean;
  /** Optional projection line colour (CSS / hex). */
  lineColor?: string | null;
  /** Optional surface colour. */
  surfaceColor?: string | null;
  /** Line weight scale 1–16 (BIM-style). */
  lineWeight?: number | null;
  /** Pattern name or null = default. */
  surfacePattern?: string | null;
  cutPattern?: string | null;
  /** What the view does where the cut plane meets this category: cut it, or
   *  draw it as a projection. Undefined keeps the default (cut). */
  cut?: "cut" | "projection";
}

/** Filter rule applied inside a view or template. */
export interface ViewFilterRule {
  id: string;
  name: string;
  /** Category or "All". */
  category: string;
  parameter: string;
  operator: "equals" | "notEquals" | "contains" | "greater" | "less" | "exists";
  value: string | number | boolean;
  /** If true, elements matching the rule are hidden. */
  hide: boolean;
  /** Optional override applied when rule matches (and hide=false). */
  override?: Partial<CategoryGraphicOverride>;
  enabled: boolean;
}

/** Complete Visibility/Graphics state for one view or template. */
export interface VisibilityGraphicsState {
  categoryOverrides: Record<string, CategoryGraphicOverride>;
  filters: ViewFilterRule[];
  /** Show annotation categories (dimensions, tags, text, grids…). */
  showAnnotations: boolean;
  /** Show analytical / model categories. */
  showModel: boolean;
  /** Detail level: coarse | medium | fine. */
  detailLevel: "coarse" | "medium" | "fine";
  /** Model display: wireframe | hiddenLine | shaded | realistic. */
  modelDisplay: "wireframe" | "hiddenLine" | "shaded" | "realistic";
  /** Underlay / underlay orientation for plans. */
  underlay?: {
    levelId: string | null;
    orientation: "lookDown" | "lookUp" | "none";
  };
}

/**
 * Which VG groups a template controls on the views it is assigned to
 * (Revit "Include" semantics, Batch 1). An included group always follows
 * the template: the view's local value for that group is ignored at
 * resolve time and stripped at commit time, so editing the template
 * propagates to every assigned view no matter what was edited locally
 * before. A group that is not included is controlled by the view itself.
 *
 * Group mapping onto VisibilityGraphicsState:
 *  - modelCategories:      non-annotation categoryOverrides rows + showModel
 *  - annotationCategories: annotation categoryOverrides rows + showAnnotations
 *  - filters:              filters
 *  - detailLevel:          detailLevel
 *  - modelDisplay:         modelDisplay
 *  - underlay:             underlay
 */
export interface ViewTemplateIncludes {
  modelCategories: boolean;
  annotationCategories: boolean;
  filters: boolean;
  detailLevel: boolean;
  modelDisplay: boolean;
  underlay: boolean;
}

export type ViewTemplateIncludeGroup = keyof ViewTemplateIncludes;

export const TEMPLATE_INCLUDE_GROUPS: ViewTemplateIncludeGroup[] = [
  "modelCategories",
  "annotationCategories",
  "filters",
  "detailLevel",
  "modelDisplay",
  "underlay",
];

export const TEMPLATE_INCLUDE_LABELS: Record<ViewTemplateIncludeGroup, string> = {
  modelCategories: "Model Categories",
  annotationCategories: "Annotation Categories",
  filters: "Filters",
  detailLevel: "Detail Level",
  modelDisplay: "Model Display",
  underlay: "Underlay",
};

/** Every group included — the default for a new template. */
export function allTemplateIncludes(): ViewTemplateIncludes {
  return {
    modelCategories: true,
    annotationCategories: true,
    filters: true,
    detailLevel: true,
    modelDisplay: true,
    underlay: true,
  };
}

/**
 * Normalise a stored includes record. A missing key means included: files
 * written before a group existed (underlay joined in Batch 1) keep the
 * behaviour they had, where the template drove that group.
 */
export function normalizeTemplateIncludes(
  raw: Partial<ViewTemplateIncludes> | null | undefined,
): ViewTemplateIncludes {
  const inc = raw ?? {};
  return {
    modelCategories: inc.modelCategories !== false,
    annotationCategories: inc.annotationCategories !== false,
    filters: inc.filters !== false,
    detailLevel: inc.detailLevel !== false,
    modelDisplay: inc.modelDisplay !== false,
    underlay: inc.underlay !== false,
  };
}

export interface ViewTemplate {
  id: string;
  name: string;
  description?: string;
  /** Which view kinds this template may be applied to. */
  appliesTo: ViewKind[];
  vg: VisibilityGraphicsState;
  /**
   * Legacy all-or-nothing lock, kept for file compatibility. A locked
   * template behaves as if every include group were checked (see
   * effectiveTemplateIncludes); editing the includes in the dialog clears
   * the flag, after which the includes alone are the control.
   */
  locked: boolean;
  /** VG groups this template controls on assigned views. */
  includes: ViewTemplateIncludes;
  createdAt: string;
  updatedAt: string;
}

/**
 * The include groups actually in force for a template: a legacy locked
 * template controls every group, whatever its stored includes say.
 */
export function effectiveTemplateIncludes(tmpl: ViewTemplate): ViewTemplateIncludes {
  if (tmpl.locked) return allTemplateIncludes();
  return normalizeTemplateIncludes(tmpl.includes);
}

export interface ViewDefRef {
  id: string;
  name: string;
  kind: ViewKind;
  /** Applied template id or null. */
  templateId: string | null;
  /** Local VG: the groups the assigned template does not include. */
  localVg: VisibilityGraphicsState | null;
  /** True when the view has local overrides that differ from the template. */
  hasLocalOverrides: boolean;
}

/** Default VG used when nothing is set. */
export function createDefaultVg(): VisibilityGraphicsState {
  return {
    categoryOverrides: {},
    filters: [],
    showAnnotations: true,
    showModel: true,
    detailLevel: "medium",
    modelDisplay: "shaded",
    underlay: { levelId: null, orientation: "none" },
  };
}

/** Standard architectural categories used by the VG dialog. */
export const STANDARD_CATEGORIES: { id: string; label: string; group: string }[] = [
  { id: "Walls", label: "Walls", group: "Architecture" },
  { id: "Floors", label: "Floors", group: "Architecture" },
  { id: "Roofs", label: "Roofs", group: "Architecture" },
  { id: "Ceilings", label: "Ceilings", group: "Architecture" },
  { id: "Doors", label: "Doors", group: "Architecture" },
  { id: "Windows", label: "Windows", group: "Architecture" },
  { id: "Stairs", label: "Stairs", group: "Architecture" },
  { id: "Railings", label: "Railings", group: "Architecture" },
  { id: "CurtainWalls", label: "Curtain Walls", group: "Architecture" },
  { id: "Columns", label: "Columns", group: "Structure" },
  { id: "StructuralFraming", label: "Structural Framing", group: "Structure" },
  { id: "Foundations", label: "Foundations", group: "Structure" },
  { id: "Ducts", label: "Ducts", group: "MEP" },
  { id: "Pipes", label: "Pipes", group: "MEP" },
  { id: "CableTrays", label: "Cable Trays", group: "MEP" },
  { id: "Conduits", label: "Conduits", group: "MEP" },
  { id: "MechanicalEquipment", label: "Mechanical Equipment", group: "MEP" },
  { id: "ElectricalEquipment", label: "Electrical Equipment", group: "MEP" },
  { id: "PlumbingFixtures", label: "Plumbing Fixtures", group: "MEP" },
  { id: "Rooms", label: "Rooms", group: "Spatial" },
  { id: "Areas", label: "Areas", group: "Spatial" },
  { id: "Spaces", label: "Spaces", group: "Spatial" },
  { id: "Grids", label: "Grids", group: "Annotation" },
  { id: "Levels", label: "Levels", group: "Annotation" },
  { id: "Dimensions", label: "Dimensions", group: "Annotation" },
  { id: "Tags", label: "Tags", group: "Annotation" },
  { id: "TextNotes", label: "Text Notes", group: "Annotation" },
  { id: "DetailItems", label: "Detail Items", group: "Annotation" },
  { id: "Sections", label: "Sections", group: "Annotation" },
  { id: "Elevations", label: "Elevations", group: "Annotation" },
  { id: "Callouts", label: "Callouts", group: "Annotation" },
  { id: "RevisionClouds", label: "Revision Clouds", group: "Annotation" },
  { id: "Keynotes", label: "Keynotes", group: "Annotation" },
  { id: "Matchlines", label: "Matchlines", group: "Annotation" },
  { id: "GenericModels", label: "Generic Models", group: "Model" },
  { id: "Mass", label: "Mass", group: "Model" },
  { id: "Site", label: "Site", group: "Model" },
  { id: "Topography", label: "Topography", group: "Model" },
];

export function defaultCategoryOverride(): CategoryGraphicOverride {
  return {
    visible: true,
    halftone: false,
    transparent: false,
    lineColor: null,
    surfaceColor: null,
    lineWeight: null,
    surfacePattern: null,
    cutPattern: null,
    cut: "cut",
  };
}

/** Annotation category ids, in dialog order. Visibility for these is the
 *  AND of the view's showAnnotations master switch and the category's own
 *  override — see annotationCategoryVisible in ./vg-apply. Rooms/Areas are
 *  Spatial categories, but their plan graphics (boundaries, colour fill)
 *  follow the same AND rule at their render sites. */
export const ANNOTATION_CATEGORIES: string[] = STANDARD_CATEGORIES
  .filter((c) => c.group === "Annotation")
  .map((c) => c.id);

const ANNOTATION_CATEGORY_SET = new Set(ANNOTATION_CATEGORIES);

/** True for the annotation categories; every other category key (known,
 *  custom or IFC) belongs to the modelCategories include group. */
export function isAnnotationCategoryId(cat: string): boolean {
  return ANNOTATION_CATEGORY_SET.has(cat);
}

function cloneVg(vg: VisibilityGraphicsState): VisibilityGraphicsState {
  return JSON.parse(JSON.stringify(vg)) as VisibilityGraphicsState;
}

/**
 * Copy one include group from `src` onto `dst` (mutates dst). Category
 * groups replace that group's rows wholesale: a row the template does not
 * carry means "default" for a controlled group, not "keep the local row".
 */
export function copyIncludeGroup(
  dst: VisibilityGraphicsState,
  src: VisibilityGraphicsState,
  group: ViewTemplateIncludeGroup,
): void {
  switch (group) {
    case "modelCategories":
    case "annotationCategories": {
      const wantAnnotation = group === "annotationCategories";
      for (const cat of Object.keys(dst.categoryOverrides)) {
        if (isAnnotationCategoryId(cat) === wantAnnotation) {
          delete dst.categoryOverrides[cat];
        }
      }
      for (const [cat, ov] of Object.entries(src.categoryOverrides || {})) {
        if (cat === "__proto__" || cat === "constructor" || cat === "prototype") continue;
        if (isAnnotationCategoryId(cat) !== wantAnnotation) continue;
        dst.categoryOverrides[cat] = { ...ov };
      }
      if (wantAnnotation) dst.showAnnotations = src.showAnnotations;
      else dst.showModel = src.showModel;
      break;
    }
    case "filters":
      dst.filters = JSON.parse(JSON.stringify(src.filters || [])) as ViewFilterRule[];
      break;
    case "detailLevel":
      dst.detailLevel = src.detailLevel;
      break;
    case "modelDisplay":
      dst.modelDisplay = src.modelDisplay;
      break;
    case "underlay":
      dst.underlay = src.underlay
        ? { ...src.underlay }
        : { levelId: null, orientation: "none" };
      break;
  }
}

/**
 * Effective VG for a view: the view's local VG (or the defaults) with every
 * group the template includes overlaid from the template. Included groups
 * therefore always follow the template — a local snapshot taken before a
 * template edit can never freeze propagation. With no template the local
 * VG (or defaults) is the whole state, so a local empty filter list really
 * does clear filters when the filters group is not template-controlled.
 */
export function resolveTemplateVg(
  tmpl: ViewTemplate | null | undefined,
  localVg: VisibilityGraphicsState | null | undefined,
): VisibilityGraphicsState {
  const out = localVg ? cloneVg(localVg) : createDefaultVg();
  // Repair a partial local record (older files, hand-built callers) so
  // renderers always see a complete state.
  const dflt = createDefaultVg();
  out.categoryOverrides = out.categoryOverrides || {};
  out.filters = Array.isArray(out.filters) ? out.filters : [];
  if (typeof out.showAnnotations !== "boolean") out.showAnnotations = dflt.showAnnotations;
  if (typeof out.showModel !== "boolean") out.showModel = dflt.showModel;
  if (!out.detailLevel) out.detailLevel = dflt.detailLevel;
  if (!out.modelDisplay) out.modelDisplay = dflt.modelDisplay;
  if (!out.underlay) out.underlay = { ...dflt.underlay! };
  if (!tmpl) return out;
  const inc = effectiveTemplateIncludes(tmpl);
  for (const group of TEMPLATE_INCLUDE_GROUPS) {
    if (inc[group]) copyIncludeGroup(out, tmpl.vg, group);
  }
  return out;
}

/**
 * The local VG worth storing for a template-assigned view: included groups
 * are removed (category rows and filters deleted; scalar placeholders set
 * to the template's current value so the stored record never disagrees
 * with what the view shows), leaving only what the view itself controls.
 * Returns null when nothing local remains, so "has local overrides" stays
 * honest. Releasing a group later (unchecking Include, unassigning,
 * deleting the template) materialises the then-current template values
 * back into the local record, so the view does not jump.
 */
export function stripIncludedGroups(
  localVg: VisibilityGraphicsState,
  tmpl: ViewTemplate,
): VisibilityGraphicsState | null {
  const inc = effectiveTemplateIncludes(tmpl);
  const out = cloneVg(localVg);
  out.categoryOverrides = out.categoryOverrides || {};
  out.filters = Array.isArray(out.filters) ? out.filters : [];
  if (inc.modelCategories) {
    for (const cat of Object.keys(out.categoryOverrides)) {
      if (!isAnnotationCategoryId(cat)) delete out.categoryOverrides[cat];
    }
    out.showModel = tmpl.vg.showModel;
  }
  if (inc.annotationCategories) {
    for (const cat of Object.keys(out.categoryOverrides)) {
      if (isAnnotationCategoryId(cat)) delete out.categoryOverrides[cat];
    }
    out.showAnnotations = tmpl.vg.showAnnotations;
  }
  if (inc.filters) out.filters = [];
  if (inc.detailLevel) out.detailLevel = tmpl.vg.detailLevel;
  if (inc.modelDisplay) out.modelDisplay = tmpl.vg.modelDisplay;
  if (inc.underlay) {
    out.underlay = tmpl.vg.underlay
      ? { ...tmpl.vg.underlay }
      : { levelId: null, orientation: "none" };
  }
  return hasLocalVgContent(out, inc) ? out : null;
}

/**
 * Does a (stripped) local VG carry anything the view itself controls?
 * Only non-included groups count; included-group placeholders are the
 * template's values, not local state. A non-included scalar equal to the
 * default is not content either — resolving from defaults gives the same
 * view, and releasing/unassigning materialises real values when needed.
 */
export function hasLocalVgContent(
  vg: VisibilityGraphicsState,
  inc: ViewTemplateIncludes,
): boolean {
  const rows = Object.keys(vg.categoryOverrides || {});
  if (!inc.modelCategories) {
    if (rows.some((c) => !isAnnotationCategoryId(c))) return true;
    if (vg.showModel === false) return true;
  }
  if (!inc.annotationCategories) {
    if (rows.some((c) => isAnnotationCategoryId(c))) return true;
    if (vg.showAnnotations === false) return true;
  }
  if (!inc.filters && (vg.filters?.length ?? 0) > 0) return true;
  if (!inc.detailLevel && vg.detailLevel && vg.detailLevel !== "medium") return true;
  if (!inc.modelDisplay && vg.modelDisplay && vg.modelDisplay !== "shaded") return true;
  if (!inc.underlay && vg.underlay &&
      (vg.underlay.levelId !== null || vg.underlay.orientation !== "none")) return true;
  return false;
}
