import type { WorkPlaneSnapshot } from "../work-planes/types";
import type { Issue } from "../issues/types";
import type { CostData } from "../cost/types";
import type { MepModelSnapshot } from "../mep/model-lifecycle";
import type { KbCsdRuleProfile } from "../mep/kb-csd-rules";
import type { DocumentationSnapshot } from "../documentation/documentation-persistence";
import type { FamilyDefinition } from "../families/types";
import type { ProjectUnitsConfig } from "../../core/units-config";

// ── Geometry / authored element types ─────────────────────────────────────
export type Vec2 = [number, number];

export type ElementType =
  | "wall"
  | "slab"
  | "column"
  | "beam"
  | "brace"
  | "truss"
  | "footing"
  | "strip"
  | "mline"
  | "duct"
  | "pipe"
  | "cable-tray"
  | "conduit"
  | "equipment"
  | "fitting"
  | "door"
  | "window"
  | "opening"
  | "vertical-opening"
  | "roof"
  | "stairs"
  | "railing"
  | "ramp"
  | "room"
  | "area"
  | "ceiling" | "terrain"
  | "curtain-wall"
  | "adaptive-component"
  | "grid"
  | "level"
  | "generic";

/** Door / window panel variants used by authoring + property palette. */
export type DoorPanelType = "swing" | "double" | "sliding" | "folding" | "pocket";
export type WindowPanelType = "fixed" | "casement" | "sliding" | "awning" | "double";

export interface AuthoredElement {
  id: string;
  type: ElementType;
  name: string;
  color?: string;
  /** For hosted elements (door/window) — the id of the host wall. */
  hostId?: string;
  /** Generic family host attachment (Slice 9): the parametric host
   *  relationship for an arbitrary family instance — wall (curve
   *  parameter s) or face (u, v) — from which its placement is
   *  re-derived. Serialised with the element, so it travels with
   *  the project document. */
  hostAttachment?: import("../families/family-hosting").FamilyHostAttachment;
  /** BIM-style: the level this element was placed on. */
  levelId?: string;
  /** BIM-style: the family this element instantiates (optional). */
  familyId?: string;
  /** BIM-style: the family type this element instantiates (optional). */
  familyTypeId?: string;
  /**
   * Per-instance family parameter overrides (FU5 completion): the
   * GEOMETRY_KEYS this instance deliberately deviates from its type on,
   * any scope — including type-scope keys. Recorded at write time by
   * placement.editFamilyParameter / placement.overrideInstanceParameter /
   * placement.swapFamilyType, and read by
   * placement.captureManualSyncOverrides so a manual sync preserves
   * genuine overrides while still refreshing stale inherited values
   * (unrecorded deviations). A key is recorded only while its stored
   * value actually differs from the type resolution; writing the type
   * value clears it. Serialised with the element, so it travels with
   * the project document like hostAttachment.
   */
  familyOverrides?: string[];
  params: {
    start?: Vec2;
    end?: Vec2;
    polygon?: Vec2[];
    point?: Vec2;
    width?: number;
    depth?: number;
    /** Vertical-opening plan rotation, degrees (0 = axis-aligned). */
    rotation?: number;
    height: number;
    thickness: number;
    elevation: number;
    /** Level constraints (walls, columns): base level id, offset from it (m). */
    baseLevelId?: string;
    baseOffset?: number;
    /** Top constraint level id ("" / absent = Unconnected) and offset from it (m). */
    topLevelId?: string;
    topOffset?: number;
    /** Optional end elevation for sloped MEP runs (absolute, m). Absent = flat. */
    endElevation?: number;

    // ── Hosted element (door/window) ──────────────────────────────────
    /** Distance in metres from the host wall's start to the element's centre. */
    offsetAlongHost?: number;
    /** Sill height above the wall's elevation, in metres. */
    sillHeight?: number;
    /** Frame thickness (m). */
    frameThickness?: number;
    /** Door panel type. */
    doorPanel?: "swing" | "double" | "sliding" | "folding" | "pocket";
    /** Window panel type. */
    windowPanel?: "fixed" | "casement" | "sliding" | "awning" | "double";
    /** Whether a window has a horizontal mullion (transom). */
    mullion?: boolean;

    // ── Fitting (auto-generated at chain bends) ───────────────────────
    /** Incoming direction angle in the XZ plane (radians). */
    angleIn?: number;
    /** Outgoing direction angle in the XZ plane (radians). */
    angleOut?: number;
    /** Bend radius for fitting reconstruction (m). */
    bendRadius?: number;
    /** Inlet elevation (m) for sloped runs; set at spawn. */
    elevIn?: number;
    /** Outlet elevation (m) for sloped runs; set at spawn. */
    elevOut?: number;

    /** Fitting kind (elbow, tee, cross, ...). */
    fittingKind?: string;

    /** Parent element type that generated this fitting. */
    parentType?: "duct" | "pipe" | "cable-tray" | "conduit";
  };
  properties?: Record<string, unknown>;

  /** Optional exact geometry captured from an imported IFC/FRAG object.
   * Stored as non-indexed triangle positions in the authored project so the
   * reconstructed element becomes a real project object rather than a
   * transient viewport clone.
   */
  nativeGeometry?: { positions: number[] };

  /**
   * Lossless source-information archive (Layer 2).
   * Original IFC/FRAG item payload, property sets, quantities, field map,
   * and geometry provenance. Native parametric edits must not erase this.
   */
  sourceArchive?: import("../native-twin/source-archive").SourceArchive;

  /** IFC semantic identity retained for reconstructed/native elements. */
  ifc?: {
    entity: string;
    globalId?: string;
    sourceGlobalId?: string;
    predefinedType?: string;
    tag?: string;
    description?: string;
    sourceModelId?: string;
    sourceLocalId?: number;
    sourceModelName?: string;
    propertySets?: Record<string, unknown>;
    quantities?: Record<string, unknown>;
  };

  /** World transform of a reconstructed/imported native project object. */
  transform?: {
    position: [number, number, number];
    quaternion: [number, number, number, number];
    scale: [number, number, number];
  };
}

// ── Datum ─────────────────────────────────────────────────────────────────
export interface GridDatum {
  id: string;
  label: string;
  start: Vec2;
  end: Vec2;
}

export interface LevelDatum {
  id: string;
  name: string;
  elevation: number;
  /** Optional display colour for datum visibility in the plan / 3D. */
  color?: string;
}

// ── Model metadata ────────────────────────────────────────────────────────
export interface ProjectModelMeta {
  id: string;
  /** Rotation about the vertical axis in degrees (linked-model rotation). */
  rotationY?: number;
  name: string;
  bytes: number;
  /** Set when the model's blob was not found during project open. */
  missing?: boolean;

  /**
   * World-space position of the model's root object at save time.
   *
   * Persisting this allows re-opens to reproduce the exact same shared-
   * coordinate placement the user had on screen when they saved.
   *
   * Why: the Fragments autoCoordinator assigns each model a different
   * world position to avoid overlaps. For IFC in shared coordinates that
   * shift is wrong — geometry is authored to sit at the correct relative
   * position. This field + the enforcement guard in projects.ts keep
   * models where the user put them.
   */
  position?: [number, number, number];
}

// ── Positioning (BIM-style linking modes) ───────────────────────────────
export type PositioningMode =
  | "origin-to-origin"
  | "shared-coordinates"
  | "center-to-center"
  | "project-base-to-project-base"
  | "manual";

// ── Element Types / Parameters (BIM-style type system foundation) ───────
export type ParamDataType = "text" | "number" | "integer" | "yesno" | "length" | "area" | "volume" | "angle" | "material";

export interface ParameterDef {
  id: string;
  name: string;
  group: string;
  dataType: ParamDataType;
  unit?: string;
  shared?: boolean;
  defaultValue?: string | number | boolean;
}

export interface ElementTypeDef {
  id: string;
  category: ElementType;
  name: string;
  description?: string;
  /** Type parameters (shared across instances of this type). */
  parameters: Record<string, string | number | boolean>;
  materialId?: string;
  color?: string;
}

// ── Materials ─────────────────────────────────────────────────────────────
/**
 * One pattern layer of a material's graphics (Batch 4 Wave 3, Revit's
 * Graphics tab): a fill pattern (registry id, modules/fill-patterns)
 * plus its colour. Both fields optional and independent: an absent
 * field inherits the heuristic/default for that layer, an explicit
 * `pattern: null` means "no pattern" (solid colour / nothing), an
 * explicit `color: null` means "no colour" (transparent layer).
 */
export interface MaterialPatternLayer {
  pattern?: string | null;
  color?: string | null;
}

/**
 * Material graphics: surface foreground/background and cut
 * foreground/background, exactly Revit's four layers. All optional;
 * a material with no graphics defined renders exactly as before
 * (the name heuristic in drawings/plan-poche), so shipped defaults
 * are visually identical until the user edits a layer.
 */
export interface MaterialGraphics {
  surfaceForeground?: MaterialPatternLayer;
  surfaceBackground?: MaterialPatternLayer;
  cutForeground?: MaterialPatternLayer;
  cutBackground?: MaterialPatternLayer;
}

export interface MaterialDef {
  id: string;
  name: string;
  category: "concrete" | "steel" | "timber" | "glass" | "insulation" | "finish" | "mep" | "other";
  color: string;
  density?: number; // kg/m³
  thermalConductivity?: number;
  costPerUnit?: number;
  unit?: string;
  /** 2D graphics (surface/cut FG/BG pattern + colour). Absent = heuristic. */
  graphics?: MaterialGraphics;
}

// ── Sheets / Production documentation ─────────────────────────────────────

/** How a viewport's caption reads (Batch 6 Wave 2, audit 56). */
export type ViewportTitleStyle =
  | "standard"     // historic: detail/drafting numbered, Name · scale
  | "none"         // no caption
  | "name"         // Name only
  | "number-name"  // DetailNumber · Name (every view kind)
  | "name-scale";  // Name · scale (never numbered)

/** Viewport frame style on the sheet (Batch 6 Wave 2). */
export type ViewportBorderStyle = "solid" | "none" | "dashed";

/**
 * A viewport type (Batch 6 Wave 2, audit 56): the Revit-style type that
 * controls caption style, graphic scale bar and frame for every viewport
 * assigned to it. A viewport may override each property individually;
 * resolution is override → type → standard (see sheets/viewport-types).
 */
export interface ViewportTypeDef {
  id: string;
  name: string;
  titleStyle: ViewportTitleStyle;
  showScaleBar: boolean;
  borderStyle: ViewportBorderStyle;
  /** Applied to a viewport when the type is assigned; absent = leave fit. */
  fitMode?: "content" | "scale";
}

/** Fields a saved Sheet List can show (Batch 6 Wave 3, audit 59). */
export type SheetListField =
  | "number" | "name" | "discipline" | "scale" | "size" | "revision"
  | "revisionDate" | "status" | "drawnBy" | "checkedBy" | "placeholder"
  | "currency";

/**
 * A saved Sheet List definition (Batch 6 Wave 3, audit 59): the Revit
 * sheet-list schedule — chosen fields in order, a filter, a sort and an
 * optional grouping — persisted with the project and rendered live
 * wherever it is placed on a sheet (kind "sheet-list" annotation).
 */
export interface SheetListDef {
  id: string;
  name: string;
  fields: SheetListField[];
  filter: {
    discipline?: string;
    status?: string;
    placeholder: "include" | "exclude" | "only";
    search?: string;
  };
  sort: { field: SheetListField; dir: "asc" | "desc" };
  groupBy: "discipline" | "status" | "none";
}

/**
 * Print setup (Batch 8 Wave 1, audit 70/72): how sheets leave the
 * project as PDF — combined vs separate files, range, fit/zoom,
 * colour conversion and the file-name token pattern. Persisted in the
 * project document (ProjectDoc.printSettings = last used,
 * ProjectDoc.printSets = named saved sets), never only in the browser.
 * Pure logic lives in modules/sheets/print-setup.ts.
 */
export type PrintColourMode = "colour" | "greyscale" | "black-and-white";
export type PrintOutputMode = "combined" | "separate";
export type PrintRange = "all" | "selected" | "current";
/** sheet = the sheet's own paper at 100%; fit = fit to a target paper;
 *  zoom = scale the sheet content by zoomPercent on its own paper. */
export type PrintFitMode = "sheet" | "fit" | "zoom";

export interface PrintSettingsDef {
  outputMode: PrintOutputMode;
  range: PrintRange;
  colourMode: PrintColourMode;
  fitMode: PrintFitMode;
  /** Zoom % for fitMode "zoom" (10–400). */
  zoomPercent: number;
  /** Target paper for fitMode "fit" (a PaperId). */
  paperSize: string;
  /** Target orientation for "fit"; "auto" follows each sheet. */
  paperOrientation: "auto" | "portrait" | "landscape";
  /** File-name token pattern, e.g. "{sheetNumber} - {sheetName}". */
  fileNamePattern: string;
  /** Batch plotter only: cover/register page in the output. */
  includeCoverSheet?: boolean;
  /** Batch plotter only: diagonal issue stamp ("" = none). */
  watermarkText?: string;
}

/** A named, project-persisted print set: sheet selection + settings. */
export interface PrintSetDef {
  id: string;
  name: string;
  sheetIds: string[];
  settings: PrintSettingsDef;
  createdAt: number;
  updatedAt: number;
}

/**
 * CAD layer mapping (Batch 8 Wave 2, audit 71): how BIM categories,
 * subcategories, annotation categories and sheet furniture map onto
 * CAD layers when a sheet or view is exported to DXF/DWG — Revit's
 * "Export Layers" table. Persisted in the project document
 * (ProjectDoc.cadLayerMapping), never only in the browser. Pure logic
 * (presets, normalisation, resolution) lives in
 * modules/export/cad-layer-mapping.ts.
 */
export type CadLayerStandardId = "default" | "aia" | "custom";

export interface CadLayerEntryDef {
  /** CAD layer name (DXF-safe; validated/sanitised on normalise). */
  layer: string;
  /** ACI colour index 1–255 for the layer table. */
  color: number;
  /** Layer default lineweight in mm; absent = CAD default. */
  lineweight?: number;
  /** Layer linetype name; absent/"Continuous" = solid. */
  lineType?: string;
  /** Layer plots? Absent = plots. */
  plot?: boolean;
}

export interface CadLayerMappingDef {
  /** Which named standard the entries came from ("custom" once edited). */
  standardId: CadLayerStandardId;
  /**
   * Entries keyed by category id ("Walls"), subcategory key
   * ("Doors.Panel"), sheet-furniture key ("Titleblock") or scene-band
   * fallback key ("band:cut"). A category with no entry falls back to
   * the "Unmapped" entry and is reported at export, never silently
   * dropped onto layer 0.
   */
  entries: Record<string, CadLayerEntryDef>;
}

export interface SheetViewport {
  id: string;
  viewId: string;       // plan view id or saved view id
  viewType: "plan" | "3d" | "elevation" | "section" | "schedule" | "legend" | "detail" | "drafting";
  x: number;            // mm on sheet
  y: number;
  width: number;        // mm
  height: number;
  scale: string;        // e.g. "1:100"
  /** content = fill viewport from scene bounds (default); scale = fixed paper scale */
  fitMode?: "content" | "scale";
  title?: string;
  /**
   * Detail number on this sheet (Batch 3 Wave 1): assigned next-free
   * by sheets.addViewport, printed in the viewport caption and read
   * back by detail callouts as "N / SHEETNO". Absent on viewports
   * placed before numbering existed (callouts then read 1).
   */
  detailNumber?: number;
  /** Viewport type (Batch 6 Wave 2); absent = Standard behaviour. */
  viewportTypeId?: string;
  /** Per-viewport overrides of the type's caption/bar/frame. */
  titleStyle?: ViewportTitleStyle;
  showScaleBar?: boolean;
  borderStyle?: ViewportBorderStyle;
  /**
   * Content rotation on the sheet, degrees CLOCKWISE (Batch 6 Wave 2).
   * Arbitrary angles are allowed so a plan can align to true north
   * (rotation = -trueNorthAngle); caption and scale bar stay horizontal.
   * Absent/0 = unrotated (the historic behaviour).
   */
  rotation?: number;
}

export interface SheetDef {
  id: string;
  number: string;       // e.g. "A-101" — unique across the set (case-insensitive)
  name: string;
  size: import("../../core/paper-sizes").PaperId;
  orientation: "portrait" | "landscape";
  titleblockId?: string;
  viewports: SheetViewport[];
  annotations?: {
    id: string; kind: string; text: string; x: number; y: number;
    /** Sheet-list table (Batch 6 Wave 3): kind "sheet-list" renders the
     *  named SheetListDef live at render time; `text` is only the list
     *  name snapshot for search/fallback, never the printed rows. */
    listId?: string;
    /** Table width in sheet mm for kind "sheet-list". */
    width?: number;
  }[];
  /**
   * Placeholder sheet (Batch 6 Wave 1, audit 55): reserves a number/name
   * in the sheet list and register before any view exists. It may carry
   * no viewports; clearing the flag converts it to a real sheet. Unique
   * numbering applies to placeholders exactly as to real sheets.
   */
  placeholder?: boolean;
  /**
   * Per-sheet parameters (Batch 6 Wave 1, audit 54): drawnBy, checkedBy,
   * approvedBy, date, discipline, status, plus any custom keys. Titleblock
   * fields bound to `sheet.parameter.<key>` (and the legacy drawn/checked/
   * date rows) print these values for this sheet only.
   */
  parameters?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

/** Titleblock placement family (Batch 6 Wave 1, audit 53). */
export type TitleblockLayout = "bottom-band" | "right-strip" | "compact" | "studio-strip";

export interface TitleblockFieldDef {
  key: string;
  label: string;
  value: string;
  /**
   * Optional binding (Batch 6 Wave 1): "project.name" | "project.number" |
   * "project.client" | "project.phase" | "project.owner" | "sheet.number" |
   * "sheet.name" | "sheet.parameter.<key>" | "revision.current" | "scale" |
   * "date". A bound field prints the bound value when it is non-empty and
   * falls back to the stored `value` otherwise. Absent = legacy field,
   * resolved by key/label (project/drawn/checked/date/…).
   */
  source?: string;
}

export interface TitleblockDef {
  id: string;
  name: string;
  size: SheetDef["size"];
  fields: TitleblockFieldDef[];
  /** Titleblock family this type belongs to (e.g. "Standard", "Consultant"). */
  family?: string;
  /** Placement on the sheet; absent = "bottom-band" (the historic layout). */
  layout?: TitleblockLayout;
  /** Logo image as a data URL (PNG/JPEG from the upload UI; SVG prints in SVG/live). */
  logoDataUrl?: string;
  /** Original logo file name, shown when the image cannot be embedded (PDF). */
  logoName?: string;
}

/** What kind of project event an activity entry records. */
export type ActivityKind =
  | "project-open"
  | "project-save"
  | "model-change"
  | "revision-recorded"
  | "sheet-issued"
  | "share-link";

/** One line in the project activity log: a summary written when it happened. */
export interface ActivityEntry {
  id: string;
  at: string; // ISO timestamp
  actor: string;
  kind: ActivityKind;
  summary: string;
}


/**
 * One issued drawing transmittal. The sheet rows are snapshots taken when the
 * set went out, so a later renumber or revision never rewrites the history.
 */
/** Disciplines a project roster can assign. */
export type TeamRole =
  | "Architect"
  | "Structural"
  | "MEP engineer"
  | "Contractor"
  | "Reviewer"
  | "Client";

/** One person on the project team, with the discipline they answer for. */
export interface TeamMember {
  id: string;
  name: string;
  role: TeamRole;
}

export interface TransmittalRecord {
  id: string;
  issuedAt: string; // ISO timestamp
  issuedTo: string;
  issuedBy: string;
  note: string;
  format: "csv" | "html";
  sheetCount: number;
  /** Sheets that were not at a recorded revision when this one went out. */
  outstanding: number;
  sheets: { sheetId: string; number: string; name: string; revision: string }[];
}

// ── Automation rules ──────────────────────────────────────────────────────
export interface AutomationRule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: "on-selection" | "on-save" | "on-clash" | "manual" | "on-import";
  /** Simple condition expression, e.g. category=IfcWall AND height>3 */
  condition?: string;
  actions: { type: string; params: Record<string, unknown> }[];
}

// ── Project document ──────────────────────────────────────────────────────
export type ProjectStatus = "active" | "on-hold" | "complete" | "archived";
export type ProjectTemplate = "blank" | "coordination" | "mep-delivery" | "documentation" | "construction";
export type ProjectUnits = "metric" | "imperial";

// ── Stored save checksum (P0-02 residual) ─────────────────────────────────
/**
 * SHA-256 of the canonical serialization of the owning document
 * (this field excluded), stamped at save time. Lets a re-read prove the
 * stored bytes are the bytes that were saved — same-size byte corruption
 * is otherwise invisible. See ./project-integrity.ts for the hashing
 * invariants. Absent on projects saved before integrity checks existed.
 */
export interface ProjectIntegrity {
  algorithm: "SHA-256";
  /** Lowercase hex SHA-256 of the canonical doc serialization. */
  docSha256: string;
  /** updatedAt of the save that stamped this checksum. */
  savedAt: number;
}

export interface ProjectDoc {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;

  /**
   * Stored save checksum (P0-02 residual). Absent on legacy projects:
   * they open with a warning and are stamped on first save.
   */
  integrity?: ProjectIntegrity;

  /** Optional enterprise/project-control metadata. */
  projectNumber?: string;
  client?: string;
  phase?: string;
  description?: string;
  status?: ProjectStatus;
  units?: ProjectUnits;
  /**
   * Detailed per-project display units (Batch 1b): system bundle +
   * per-kind overrides, applied on open/create and written whenever
   * units change while the project is open. Absent on legacy
   * projects — the coarse `units` family above is the fallback and
   * the detailed config is recorded on the next save. Validated on
   * load (project-schema.ts); an invalid value is dropped with an
   * issue, never guessed. localStorage (`obs.units.*`) remains the
   * no-project default only.
   */
  unitsConfig?: ProjectUnitsConfig;
  template?: ProjectTemplate;
  owner?: string;

  elements: AuthoredElement[];
  models: ProjectModelMeta[];

  issues?: Issue[];
  cost?: CostData;
  grids?: GridDatum[];
  levels?: LevelDatum[];
  /** Saved named/active 3D sketch work planes, including picked-face references. */
  workPlanes?: WorkPlaneSnapshot;

  /** Persisted parametric constraint store (locked dims, equality, alignment, parallel, perpendicular). */
  parametricConstraints?: Array<{
    id: string;
    type: string;
    elementIds: string[];
    value?: number;
    dimensionLabel?: string;
    active: boolean;
    createdAt: number;
  }>;
  /** Persisted editable-dimension locks (element + param + value) from the temp-dimension editor. */
  dimLocks?: Array<{ elementId: string; param: string; value: number }>;

  /** Element type catalog (families / types). */
  elementTypes?: ElementTypeDef[];
  /** Project + shared parameters. */
  parameters?: ParameterDef[];
  /** Material library. */
  materials?: MaterialDef[];
  /** Production sheets. */
  sheets?: SheetDef[];
  titleblocks?: TitleblockDef[];
  /** Viewport types (Batch 6 Wave 2); absent on older projects (seeded). */
  viewportTypes?: ViewportTypeDef[];
  /** Saved Sheet List definitions (Batch 6 Wave 3); absent = seeded default. */
  sheetLists?: SheetListDef[];
  /** Saved print sets (Batch 8 Wave 1); absent on older projects. */
  printSets?: PrintSetDef[];
  /** Last-used print setup (Batch 8 Wave 1); absent = defaults. */
  printSettings?: PrintSettingsDef;
  /** CAD export layer mapping (Batch 8 Wave 2); absent = default standard. */
  cadLayerMapping?: CadLayerMappingDef;
  /** Project activity log — what happened to this project, in order. */
  activity?: ActivityEntry[];

  /** Issued transmittals — what went out, to whom, with which revisions. */
  transmittals?: TransmittalRecord[];
  /** Project team: who works on this project and in what role. Travels with
   *  the project so a project opened elsewhere keeps its roster (tolerantly
   *  parsed on restore — see src/modules/projects/team.ts). */
  team?: TeamMember[];
  /** In-memory module stores (model groups, scope boxes, view filters, keynotes), keyed by module. */
  moduleState?: Record<string, unknown>;
  /** View templates + bindings, revisions + clouds (documentation system). */
  documentation?: DocumentationSnapshot;
  /** Automation rules. */
  automationRules?: AutomationRule[];

  appState?: {
    cam?: [number, number, number];
    target?: [number, number, number];
  };

  /** Project North / True North setting (see modules/north). */
  north?: { trueNorthAngle: number; planOrientation: "project" | "true" };

  /** Persisted positioning mode used when linking IFC / FRAG files. */
  positioningMode?: PositioningMode;

  /** BIM-style: the level that was active when the project was saved. */
  activeLevelId?: string | null;

  /** Persisted FRAG/native twin edits (move / rotate / scale + copied BIM data). */
  fragEdits?: FragEditLite[];
  /** Native openBIM reconstructions created from linked IFC/FRAG objects. */
  nativeTwins?: NativeTwinLite[];

  /** Persisted clash review statuses and comments (keyed by clash pair). */
  clashStates?: Array<{
    key: string;
    status: string;
    comments: Array<{ id?: string; author?: string; text: string; at?: number }>;
    assignee?: string;
    updatedAt?: number;
  }>;

  /** Saved clash scenarios (named tests): A/B selections, method, tolerances,
   *  per-clash review snapshot and last-run summary. Tolerantly parsed on
   *  restore (see src/modules/clash/scenario-io.ts). */
  clashScenarios?: unknown[];

  /** Classification assignments (UniFormat II / Uniclass 2015 EF / OmniClass
   *  Table 21): {elementId, systemId, code} rows. Tolerantly parsed on
   *  restore (see src/modules/classification/index.ts restoreAssignments) —
   *  unknown systems or codes are dropped, legacy documents keep their
   *  working copy. */
  classificationAssignments?: unknown[];

  /** User (non-built-in) family definitions: they travel with the
   *  project so a project opened on another machine keeps its custom
   *  families instead of losing them while its instances keep dangling
   *  `familyId`s. Tolerantly parsed on restore (see
   *  src/modules/families/project-families.ts) — invalid entries are
   *  skipped and reported, legacy documents without the field keep
   *  their working copy. Built-ins are re-seeded on boot and are never
   *  stored here. */
  userFamilies?: FamilyDefinition[];

  /** Plan-view dimensions (aligned / linear / chains) drawn in the 2D floor plan. */
  planDimensions?: unknown[];
  /** Plan-view tags, text notes and section callouts (callouts
   *  absent in files saved before they were persisted). */
  planAnnotations?: { tags: unknown[]; notes: unknown[]; callouts?: unknown[] };
  /** Filled / masking regions drawn in 2D plan views (Region2D records). */
  planRegions2d?: unknown[];

  /** Native MEP connector graph, electrical assignments and lifecycle revision. */
  mepLifecycle?: MepModelSnapshot;

  /** The project's CSD rule profile — clearances the engineer approved, with provenance. */
  kbCsdProfile?: KbCsdRuleProfile;

  /** Persisted 2D annotations (dimensions, tags, notes) keyed per view. */
  annotations?: {
    dimensions: unknown[];
    tags: unknown[];
    notes: unknown[];
    updatedAt: number;
  };
}


/** A persisted editable twin reconstructed from a linked openBIM element. */
export interface NativeTwinLite extends FragEditLite {
  sourceType: "IFC" | "FRAG" | "openBIM";
  /** New project identity for the editable twin; never reuses the source IFC GlobalId. */
  nativeId?: string;
  nativeEntity?: string;
  sourceGlobalId?: string;
  sourceEntity?: string;
  sourceModelName?: string;
  sourceTag?: string;
  predefinedType?: string;
  description?: string;
  objectPlacement?: number[];
  dimensions: {
    width: number;
    height: number;
    depth: number;
    min: [number, number, number];
    max: [number, number, number];
    center: [number, number, number];
  };
  /** Exact non-indexed triangle positions in twin-local coordinates. */
  geometry?: { positions: number[] };
  /** Full IFC/FRAG attributes and psets copied at reconstruction time. */
  sourceData?: Record<string, unknown>;
  propertySets?: Record<string, unknown>;
  quantities?: Record<string, unknown>;
  /** Native overrides edited by the user after reconstruction. */
  overrides?: Record<string, unknown>;
}

/**
 * Lightweight mirror of `features/frag-edit.ts::FragEdit`.
 * Kept here so this file has no imports from the features layer (avoids
 * circular dependencies), while remaining structurally compatible.
 */
export interface FragEditLite {
  id: string;
  modelId: string;
  localId: number;
  name: string;
  category: string;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  createdAt: number;
  updatedAt: number;
}

// ── Project summary (list views) ──────────────────────────────────────────
export interface ProjectSummary {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  elementCount: number;
  modelCount: number;
  issueCount: number;
  projectNumber?: string;
  client?: string;
  phase?: string;
  status?: ProjectStatus;
  units?: ProjectUnits;
  template?: ProjectTemplate;
}
