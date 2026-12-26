/**
 * View definitions — the single source of truth for every 2D projection.
 *
 * A ViewDef is a *configuration*. It contains no geometry; it describes how
 * to project the element model onto a plane. The generator produces a
 * Scene2D from a ViewDef + the element model. The renderer draws the Scene2D.
 *
 * This separation is what lets plan / section / elevation share the same
 * renderer, annotation engine, and selection system.
 */

export type ViewKind =
  | "plan"
  | "rcp"
  | "section"
  | "elevation"
  | "detail"
  | "drafting"
  | "3d"
  | "schedule"
  | "legend";

export type Discipline = "ARC" | "STR" | "MEP" | "COORD";

/**
 * A view's discipline, or "" when unassigned (Batch 8 Wave 3): the
 * Project Browser groups unassigned views under "Unassigned" rather
 * than inventing a discipline for them. Full discipline semantics
 * (structural-plan behaviour) remain Batch 1b.
 */
export type ViewDiscipline = Discipline | "";

export interface PlanConfig {
  levelId: string;
  levelElevation: number;
  cutHeight: number;
  topHeight: number;
  bottomDepth: number;
  viewDepth: number;
}

export interface SectionConfig {
  cutLine: { x1: number; z1: number; x2: number; z2: number };
  lookDir: "left" | "right";
  top: number;
  bottom: number;
  farClip: number;
}

export interface ElevationConfig {
  direction: "north" | "south" | "east" | "west";
  origin: [number, number, number];
  farClip: number;
}

export interface DetailConfig {
  parentViewId: string;
  region: { x: number; y: number; w: number; h: number };
  zoom: number;
}

/**
 * Per-view plan display options (Batch 1b). The shape mirrors the
 * global PlanOptions (modules/bim-gaps/m3-plan.ts) field for field;
 * it is declared here so ViewDef carries no import cycle, and
 * m3-plan's PlanOptions is structurally identical. A view stores
 * only the fields it overrides: absent field = the global switch
 * decides, exactly like colorScheme's absent state. A dependent
 * view's own fields win over its primary's, field by field.
 */
export interface PlanDisplayOptions {
  poche: boolean;
  pocheColor: string;
  roomTags: boolean;
  roomBoundaries: boolean;
  doorTags: boolean;
  stairSymbols: boolean;
  railingsAndRamps: boolean;
  curtainWalls: boolean;
  roofOutline: boolean;
  hatch: boolean;
  hatchScale: number;
  colorFill: boolean;
  colorFillScheme: string;
}

/**
 * Per-view phase (Batch 1b): the phase this view shows and the phase
 * filter it applies, Revit's Phase + Phase Filter view properties.
 * Absent = the global current phase/filter (phases store) decides,
 * so every view saved before this field renders as before. A
 * dependent with no field of its own inherits its primary's.
 */
export interface ViewPhaseConfig {
  phaseId: string;
  filter:
    | "show-all"
    | "show-complete"
    | "show-new"
    | "show-previous"
    | "show-previous-and-new"
    | "show-demo";
}

/**
 * Saved 3D camera (Batch 1b): the camera a kind-"3d" view restores
 * when opened. Same shape the saved-views panel used in
 * localStorage, now carried in the project document with the view.
 */
export interface CameraViewConfig {
  pos: [number, number, number];
  target: [number, number, number];
  up?: [number, number, number];
  projection: "perspective" | "orthographic";
  orthoZoom?: number;
  fov?: number;
}

export interface ViewDef {
  id: string;
  kind: ViewKind;
  name: string;
  scale: number;
  discipline: ViewDiscipline;
  templateId?: string;
  /**
   * Dependent view (Batch 2 Wave 3): the primary view this view depends
   * on. A dependent shares its primary's annotation (canonical, plan
   * workspace, regions, clouds, keynotes, matchlines) and VG/template
   * binding — resolved from the primary at render time, never copied —
   * while keeping its own crop, annotation crop, scale, name and sheet
   * placement. Absent = an independent (primary) view. The primary
   * cannot be deleted while dependents exist (store.deleteView refuses).
   * Persists with the ViewDef in the project snapshot.
   */
  primaryViewId?: string;
  /**
   * Model crop rect, persisted: x = minX (world m), y = minZ (world m),
   * w/h in metres. Null = no crop (the whole model). This is the stored
   * form of the live crop region (R14): the plan panel adopts it on open
   * and writes it back whenever the live region changes, so stored and
   * live are the same crop. The canonical plan generator reads it.
   */
  crop: { x: number; y: number; w: number; h: number } | null;
  /**
   * Annotation crop boundary (R14), same {x, y, w, h} convention as crop.
   * Null (or absent) = Annotation Crop off: annotation is not clipped by
   * the crop region. Non-null = annotation is clipped to this boundary
   * only — a separate, usually larger boundary than the model crop.
   */
  annotationCrop?: { x: number; y: number; w: number; h: number } | null;
  /**
   * Per-view colour-fill scheme (Batch 3 Wave 3). Absent = inherit the
   * global PlanOptions colour fill (back-compat for views saved before
   * schemes were per-view); explicit null = colour fill OFF for this
   * view even when the global switch is on; { schemeId } = this view's
   * own scheme, beating the global one. A dependent view carries no
   * field of its own and resolves its primary's (store
   * resolveViewColorScheme), like VG/annotation. Travels in the
   * project document with the view.
   */
  colorScheme?: { schemeId: string } | null;
  /**
   * Per-view hidden markers (Batch 5 Wave 4): marker keys
   * (annotation-visibility.ts — `section-view:<id>`,
   * `elevation:<viewId>`, `callout:<id>`, …) hidden in THIS view
   * only. The marker record / derived view is untouched, so the
   * same marker still draws on every other plan and sheet. A
   * dependent view carries its own list, which is what makes
   * per-dependent marker hiding work while annotation itself is
   * shared with the primary. Absent = nothing hidden.
   */
  hiddenMarkers?: string[];
  /**
   * Per-view hidden annotation (Batch 5 Wave 4): annotation record
   * ids hidden in THIS view only (canonical dims/tags/notes, plan
   * workspace records, detail items, regions, clouds). The record
   * stays in the shared set — on a dependent view this hides the
   * primary's annotation here without deleting it there. Absent =
   * nothing hidden. "Unhide all" clears both lists.
   */
  hiddenAnnotationIds?: string[];
  /**
   * Per-view plan display overrides (Batch 1b): only the fields this
   * view sets. Absent = every field follows the global PlanOptions
   * switches. Travels in the project document with the view.
   */
  planOptions?: Partial<PlanDisplayOptions>;
  /** Per-view phase + filter (Batch 1b). Absent = global phase. */
  phase?: ViewPhaseConfig;
  /**
   * Per-view plan orientation (Batch 1b): which north points up in
   * this view. Absent = the project planOrientation decides. A
   * dependent with no field inherits its primary's.
   */
  orientation?: "project" | "true";
  /**
   * Per-view grid-bubble visibility (Batch 2b): bubble keys
   * (`<gridId>:start` / `<gridId>:end`) whose bubble is hidden in
   * THIS view only; the grid line still draws. A dependent carries
   * its own list, like hiddenMarkers. Absent = all bubbles show.
   */
  hiddenGridBubbles?: string[];
  /** Saved camera for kind "3d" (Batch 1b). */
  camera?: CameraViewConfig;
  plan?: PlanConfig;
  section?: SectionConfig;
  elevation?: ElevationConfig;
  detail?: DetailConfig;
  /** For kind: "schedule" — the saved schedule definition placed on the sheet. */
  schedule?: ScheduleViewConfig;
  /** For kind: "legend" — which keynotes the table lists. */
  legend?: LegendViewConfig;
  createdAt: number;
  updatedAt: number;
}

export interface ScheduleViewConfig {
  /** StoredSchedule id in the schedule store. */
  scheduleId: string;
  /**
   * Split part (Batch 7 Wave 4): this view shows data rows
   * [start, start + rowsPerPart) of the schedule run, titled
   * "Name (index of count)". The slice is taken from the CURRENT
   * run at render time, so editing the definition or the model
   * reflows every part; if the run shrinks past `start` the part
   * prints an honest "no rows" placeholder instead of stale rows.
   * Grand totals print on the last part only. Absent = whole
   * schedule (every pre-Wave-4 view).
   */
  part?: { index: number; count: number; start: number; rowsPerPart: number };
}

export interface LegendViewConfig {
  /**
   * Which keynotes the table lists: the ones tagged on the views placed on the
   * sheet this legend sits on (the default, and what a sheet legend is for), or
   * every keynote in the project.
   */
  scope: "sheet" | "project";
  /**
   * What the table lists (Batch 3 Wave 3). Absent = "keynote" (every
   * legend saved before colour schemes had legends). "color-scheme"
   * lists the colour-fill values of a plan view: sheet scope resolves
   * the scheme of a plan view placed on the same sheet; project scope
   * uses schemeId below over every room/area in the project.
   */
  kind?: "keynote" | "color-scheme";
  /** Project-scope colour legend: the scheme it lists. */
  schemeId?: string;
  /** Sheet-scope colour legend: prefer this plan view's scheme when it
   *  is placed on the same sheet (else the first plan view there with
   *  an effective scheme). */
  sourceViewId?: string;
}