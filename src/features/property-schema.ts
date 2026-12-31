/**
 * Property schema per authored element type.
 *
 * Each element declares its editable fields. The palette renders from this
 * — no UI code per element type, no duplicated field lists. Add a field
 * here and it appears in the panel automatically.
 *
 * Field targets:
 *   "params"     → element.params[key]        (dimensions, constraints)
 *   "properties" → element.properties[key]    (user metadata: fire rating, type mark)
 *   "root"       → element[key]               (name, color — top-level fields)
 */
import type { ElementType } from "../modules/projects/types";
import { fmtLength } from "../core/units";

/** A plan point plus its elevation, as the read-only Properties rows print it. */
export function pointText(point: unknown, elevation: unknown): string | null {
  if (!Array.isArray(point) || point.length < 2) return null;
  const x = Number(point[0]), z = Number(point[1]);
  const y = Number(elevation);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  const n = (v: number) => (Number.isFinite(v) ? v.toFixed(3) : "—");
  return `${n(x)}, ${n(y)}, ${n(z)}`;
}

export type FieldType = "number" | "text" | "select" | "color" | "boolean";
export type FieldTarget = "params" | "properties" | "root";

export interface PropertyField {
  key: string;
  label: string;
  group: string;
  type: FieldType;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  options?: { value: string; label: string }[];
  /** Dynamic options (e.g. project levels); wins over `options`. */
  optionsFn?: () => { value: string; label: string }[];
  target: FieldTarget;
  default?: string | number | boolean;
  helpText?: string;
  readOnly?: boolean;
  /** Computed value. Null means the inputs are not available, and the panel
   *  says "not computed" rather than printing a 0 nobody measured. */
  compute?: (el: any) => string | number | boolean | null;
}

export interface ElementSchema {
  type: ElementType;
  label: string;
  icon: string;
  groups: string[];
  fields: PropertyField[];
}

const DIMENSIONS = "Dimensions";
const CONSTRAINTS = "Constraints";
const IDENTITY = "Identity Data";
const MATERIALS = "Materials";
const STRUCTURAL = "Structural";
const PHASING = "Phasing";
const CONSTRUCTION = "Construction";

const num = (
  key: string,
  label: string,
  group: string,
  step = 0.05,
  min?: number,
  max?: number,
): PropertyField => ({
  key,
  label,
  group,
  type: "number",
  unit: "m",
  step,
  min,
  max,
  target: "params",
});

const elev = (): PropertyField => num("elevation", "Base elevation", CONSTRAINTS, 0.1);

const nameField = (): PropertyField => ({
  key: "name",
  label: "Name",
  group: IDENTITY,
  type: "text",
  target: "root",
});

const typeMarkField = (): PropertyField => ({
  key: "typeMark",
  label: "Type mark",
  group: IDENTITY,
  type: "text",
  target: "properties",
  helpText: "e.g. W-01, D-02",
});

const fireField = (): PropertyField => ({
  key: "fireRating",
  label: "Fire rating",
  group: IDENTITY,
  type: "text",
  target: "properties",
  helpText: "e.g. 60 min, 2 hr",
});

const colorField = (): PropertyField => ({
  key: "color",
  label: "Color",
  group: MATERIALS,
  type: "color",
  target: "root",
});

const commentsField = (): PropertyField => ({
  key: "comments",
  label: "Comments",
  group: IDENTITY,
  type: "text",
  target: "properties",
});

/** Plan length of a run: the distance between its two ends, seen from above. */
export function runPlanLength(el: any): number {
  const a = el?.params?.start, b = el?.params?.end;
  if (!a || !b) return 0;
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/** The length the run actually has along its own axis. A sloped run is longer than the shadow it
 *  casts in plan, and the quantity rows have to follow the run, not the shadow. */
export function runLength(el: any): number {
  const rise = Math.abs(
    Number(el?.params?.endElevation ?? el?.params?.elevation ?? 0) - Number(el?.params?.elevation ?? 0),
  );
  return Math.hypot(runPlanLength(el), rise);
}

/** A round run keeps one diameter in both thickness and height; take whichever is set. */
export function runDiameter(el: any): number {
  const t = Number(el?.params?.thickness), h = Number(el?.params?.height);
  const d = Math.max(Number.isFinite(t) ? t : 0, Number.isFinite(h) ? h : 0);
  return d > 0 ? d : 0;
}

export const SCHEMAS: Partial<Record<ElementType, ElementSchema>> = {
  wall: {
    type: "wall",
    label: "Basic Wall",
    icon: "wall",
    groups: [STRUCTURAL, DIMENSIONS, IDENTITY, PHASING],
    fields: [
      { key: "layers", label: "Layers (name:thick)", group: STRUCTURAL, type: "text", target: "properties",
        helpText: "e.g. Brick:0.1, Insulation:0.05, Gypsum:0.015" },
      { key: "structural", label: "Structural", group: STRUCTURAL, type: "boolean", target: "properties", default: false },
      { key: "enableAnalytical", label: "Enable Analytical Model", group: STRUCTURAL, type: "boolean", target: "properties", default: false },
      { key: "structuralUsage", label: "Structural Usage", group: STRUCTURAL, type: "select", target: "properties",
        options: [
          { value: "bearing", label: "Bearing" },
          { value: "non-bearing", label: "Non-bearing" },
          { value: "shear", label: "Shear" },
          { value: "combined", label: "Combined" },
          { value: "cantilever", label: "Cantilever" },
        ], default: "non-bearing" },
      { key: "rebarCoverExterior", label: "Rebar Cover - Exterior", group: STRUCTURAL, type: "select", target: "properties",
        options: [
          { value: "none", label: "None" },
          { value: "25", label: "Rebar Cover 1 <25 mm>" },
          { value: "40", label: "Rebar Cover 2 <40 mm>" },
          { value: "50", label: "Rebar Cover 3 <50 mm>" },
        ], default: "25" },
      { key: "rebarCoverInterior", label: "Rebar Cover - Interior", group: STRUCTURAL, type: "select", target: "properties",
        options: [
          { value: "none", label: "None" },
          { value: "25", label: "Rebar Cover 1 <25 mm>" },
          { value: "40", label: "Rebar Cover 2 <40 mm>" },
          { value: "50", label: "Rebar Cover 3 <50 mm>" },
        ], default: "25" },
      { key: "rebarCoverOther", label: "Rebar Cover - Other", group: STRUCTURAL, type: "select", target: "properties",
        options: [
          { value: "none", label: "None" },
          { value: "25", label: "Rebar Cover 1 <25 mm>" },
          { value: "40", label: "Rebar Cover 2 <40 mm>" },
          { value: "50", label: "Rebar Cover 3 <50 mm>" },
        ], default: "25" },

      // Editable dimensions
      { key: "thickness", label: "Width", group: DIMENSIONS, type: "number", unit: "m", step: 0.05, min: 0.01, target: "params" },
      { key: "height",    label: "Height", group: DIMENSIONS, type: "number", unit: "m", step: 0.1,  min: 0.01, target: "params" },

      // Read-only computed
      { key: "length", label: "Length", group: DIMENSIONS, type: "number", unit: "m", step: 0.001, target: "params", min: 0.01,
        compute: (el: any) => { const a = el?.params?.start, b = el?.params?.end; if (!a || !b) return 0; return Math.hypot(b[0]-a[0], b[1]-a[1]); } },
      // Null, not 0, when the inputs are not there: a plan piece of a linked
      // model carries no height, and "0 m2" reads as a broken wall where "not
      // computed" reads as an answer the app does not have.
      { key: "surfaceArea", label: "Surface Area", group: DIMENSIONS, type: "number", unit: "m2", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const a = el?.params?.start, b = el?.params?.end; const h = Number(el?.params?.height); if (!a || !b || !(h > 0)) return null; return Math.hypot(b[0]-a[0], b[1]-a[1]) * h; } },
      { key: "volume", label: "Volume", group: DIMENSIONS, type: "number", unit: "m3", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const a = el?.params?.start, b = el?.params?.end; const h = Number(el?.params?.height), t = Number(el?.params?.thickness); if (!a || !b || !(h > 0) || !(t > 0)) return null; return Math.hypot(b[0]-a[0], b[1]-a[1]) * h * t; } },
      // Where the wall runs. The panel showed thickness, height, length, face
      // area and volume but never the ends themselves, so a check that depends
      // on a coordinate - is this wall face 0.1275 m into that one? - had no
      // way to be read from the UI at all. World axes: X and Z in plan, Y is
      // elevation.
      { key: "startPoint", label: "Start (X, Y, Z)", group: DIMENSIONS, type: "text", target: "params", readOnly: true,
        helpText: "The location line's start in metres: X, elevation (Y), Z.",
        compute: (el: any) => pointText(el?.params?.start, el?.params?.elevation) },
      { key: "endPoint", label: "End (X, Y, Z)", group: DIMENSIONS, type: "text", target: "params", readOnly: true,
        helpText: "The location line's end in metres: X, elevation (Y), Z.",
        compute: (el: any) => pointText(el?.params?.end, el?.params?.endElevation ?? el?.params?.elevation) },

      // Identity Data
      { key: "image",    label: "Image",    group: IDENTITY, type: "text", target: "properties" },
      { key: "comments", label: "Comments", group: IDENTITY, type: "text", target: "properties" },
      { key: "mark",     label: "Mark",     group: IDENTITY, type: "text", target: "properties" },

      // Phasing
      { key: "phaseCreated", label: "Phase Created", group: PHASING, type: "select", target: "properties",
        options: [
          { value: "new", label: "New Construction" },
          { value: "existing", label: "Existing" },
          { value: "demo", label: "Demolition" },
        ], default: "new" },
      { key: "phaseDemolished", label: "Phase Demolished", group: PHASING, type: "select", target: "properties",
        options: [
          { value: "none", label: "None" },
          { value: "new", label: "New Construction" },
          { value: "existing", label: "Existing" },
        ], default: "none" },
    ],
  },
  slab: {
    type: "slab",
    label: "Slab",
    icon: "slab",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Thickness", DIMENSIONS, 0.05, 0.01),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  column: {
    type: "column",
    label: "Column",
    icon: "column",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Height", DIMENSIONS, 0.1, 0.01),
      num("thickness", "Width", DIMENSIONS, 0.05, 0.01),
      num("depth", "Depth", DIMENSIONS, 0.05, 0.01),
      elev(),
      nameField(),
      typeMarkField(),
      fireField(),
      commentsField(),
      colorField(),
    ],
  },

  beam: {
    type: "beam",
    label: "Beam",
    icon: "beam",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Section depth", DIMENSIONS, 0.05, 0.01),
      num("thickness", "Section width", DIMENSIONS, 0.05, 0.01),
      elev(),
      nameField(),
      typeMarkField(),
      fireField(),
      commentsField(),
      colorField(),
    ],
  },

  brace: {
    type: "brace",
    label: "Brace",
    icon: "brace",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Rise", DIMENSIONS, 0.1, 0.01),
      num("thickness", "Member size", DIMENSIONS, 0.05, 0.01),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  truss: {
    type: "truss",
    label: "Truss",
    icon: "truss",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Truss height", DIMENSIONS, 0.1, 0.1),
      num("thickness", "Member size", DIMENSIONS, 0.01, 0.01),
      {
        key: "panels",
        label: "Panels",
        group: DIMENSIONS,
        type: "number",
        step: 1,
        min: 2,
        max: 20,
        target: "properties",
      },
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  footing: {
    type: "footing",
    label: "Isolated footing",
    icon: "footing",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Pad thickness", DIMENSIONS, 0.05, 0.05),
      num("thickness", "Width", DIMENSIONS, 0.05, 0.1),
      num("depth", "Depth", DIMENSIONS, 0.05, 0.1),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  strip: {
    type: "strip",
    label: "Strip footing",
    icon: "strip",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Thickness", DIMENSIONS, 0.05, 0.05),
      num("thickness", "Width", DIMENSIONS, 0.05, 0.05),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  mline: {
    type: "mline",
    label: "Model line",
    icon: "detail-line",
    groups: [CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [elev(), nameField(), commentsField(), colorField()],
  },

  duct: {
    type: "duct",
    label: "Duct",
    icon: "duct",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      // The router records the run's system in properties.system, and that is the
      // field the CSD rules read. This row used to key on properties.systemType,
      // which nothing wrote, so a routed duct showed "—" while its system was
      // recorded. One field, code as the value, label only for display.
      { key: "system", label: "System Type", group: DIMENSIONS, type: "select", target: "properties",
        options: [
          { value: "supply-air", label: "Supply Air" },
          { value: "return-air", label: "Return Air" },
          { value: "exhaust-air", label: "Exhaust Air" },
          { value: "fresh-air", label: "Fresh Air" },
        ] },
      { key: "section", label: "Section", group: DIMENSIONS, type: "select", target: "properties",
        options: [
          { value: "rectangular", label: "Rectangular" },
          { value: "round", label: "Round" },
          { value: "oval", label: "Oval" },
        ], default: "rectangular" },
      { key: "thickness", label: "Width", group: DIMENSIONS, type: "number", unit: "m", step: 0.05, min: 0.05, target: "params" },
      { key: "height", label: "Height", group: DIMENSIONS, type: "number", unit: "m", step: 0.05, min: 0.05, target: "params" },
      { key: "length", label: "Length", group: DIMENSIONS, type: "number", unit: "m", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => runLength(el) },
      { key: "surfaceArea", label: "Surface Area", group: DIMENSIONS, type: "number", unit: "m2", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const w = Number(el?.params?.thickness ?? 0), h = Number(el?.params?.height ?? 0); return 2 * (w + h) * runLength(el); } },
      { key: "volume", label: "Volume", group: DIMENSIONS, type: "number", unit: "m3", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const w = Number(el?.params?.thickness ?? 0), h = Number(el?.params?.height ?? 0); return runLength(el) * w * h; } },
      elev(),
      { key: "slope", label: "Slope", group: CONSTRAINTS, type: "number", unit: "deg", step: 0.1, target: "params" },
      { key: "image", label: "Image", group: IDENTITY, type: "text", target: "properties" },
      { key: "comments", label: "Comments", group: IDENTITY, type: "text", target: "properties" },
      { key: "mark", label: "Mark", group: IDENTITY, type: "text", target: "properties" },
      { key: "systemName", label: "System Name", group: IDENTITY, type: "text", target: "properties" },
    ],
  },
  pipe: {
    type: "pipe",
    label: "Pipe",
    icon: "pipe",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      // One diameter, not two rows carrying the same measurement. A round run stores it in both
      // thickness and height; editing either carries the other (applyElementParamChange).
      num("thickness", "Diameter", DIMENSIONS, 0.01, 0.005),
      { key: "length", label: "Length", group: DIMENSIONS, type: "number", unit: "m", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => runLength(el) },
      { key: "surfaceArea", label: "Surface Area", group: DIMENSIONS, type: "number", unit: "m2", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const d = runDiameter(el); return d > 0 ? Math.PI * d * runLength(el) : null; } },
      { key: "volume", label: "Volume", group: DIMENSIONS, type: "number", unit: "m3", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const d = runDiameter(el); return d > 0 ? (Math.PI / 4) * d * d * runLength(el) : null; } },
      elev(),
      nameField(),
      {
        key: "systemType",
        label: "System",
        group: IDENTITY,
        type: "select",
        target: "properties",
        options: [
          { value: "cold-water", label: "Cold water" },
          { value: "hot-water", label: "Hot water" },
          { value: "chilled-water", label: "Chilled water" },
          { value: "heating", label: "Heating" },
          { value: "drainage", label: "Drainage" },
          { value: "gas", label: "Gas" },
        ],
        default: "cold-water",
      },
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  "cable-tray": {
    type: "cable-tray",
    label: "Cable Tray",
    icon: "cable-tray",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      { key: "thickness", label: "Width", group: DIMENSIONS, type: "number", unit: "m", step: 0.05, min: 0.05, target: "params" },
      { key: "height", label: "Height", group: DIMENSIONS, type: "number", unit: "m", step: 0.01, min: 0.01, target: "params" },
      { key: "length", label: "Length", group: DIMENSIONS, type: "number", unit: "m", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => runLength(el) },
      { key: "surfaceArea", label: "Surface Area", group: DIMENSIONS, type: "number", unit: "m2", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const w = Number(el?.params?.thickness ?? 0), h = Number(el?.params?.height ?? 0); return (2 * h + w) * runLength(el); } },
      { key: "volume", label: "Volume", group: DIMENSIONS, type: "number", unit: "m3", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const w = Number(el?.params?.thickness ?? 0), h = Number(el?.params?.height ?? 0); return runLength(el) * w * h; } },
      { key: "trayType", label: "Tray Type", group: DIMENSIONS, type: "select", target: "properties",
        options: [
          { value: "ladder", label: "Ladder" },
          { value: "solid", label: "Solid Bottom" },
          { value: "perforated", label: "Perforated" },
          { value: "wire-mesh", label: "Wire Mesh" },
        ], default: "perforated" },
      elev(),
      { key: "serviceType", label: "Service Type", group: IDENTITY, type: "text", target: "properties" },
      { key: "image", label: "Image", group: IDENTITY, type: "text", target: "properties" },
      { key: "comments", label: "Comments", group: IDENTITY, type: "text", target: "properties" },
      { key: "mark", label: "Mark", group: IDENTITY, type: "text", target: "properties" },
    ],
  },
  conduit: {
    type: "conduit",
    label: "Conduit",
    icon: "conduit",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("thickness", "Diameter", DIMENSIONS, 0.005, 0.005),
      { key: "length", label: "Length", group: DIMENSIONS, type: "number", unit: "m", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => runLength(el) },
      { key: "surfaceArea", label: "Surface Area", group: DIMENSIONS, type: "number", unit: "m2", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const d = runDiameter(el); return d > 0 ? Math.PI * d * runLength(el) : null; } },
      { key: "volume", label: "Volume", group: DIMENSIONS, type: "number", unit: "m3", step: 0.001, target: "params", readOnly: true,
        compute: (el: any) => { const d = runDiameter(el); return d > 0 ? (Math.PI / 4) * d * d * runLength(el) : null; } },
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  equipment: {
    type: "equipment",
    label: "Equipment",
    icon: "equipment",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Height", DIMENSIONS, 0.1, 0.05),
      num("thickness", "Width", DIMENSIONS, 0.05, 0.05),
      num("depth", "Depth", DIMENSIONS, 0.05, 0.05),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  door: {
    type: "door",
    label: "Door",
    icon: "door",
    groups: [DIMENSIONS, CONSTRUCTION, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("width", "Width", DIMENSIONS, 0.05, 0.3),
      num("height", "Height", DIMENSIONS, 0.05, 0.5),
      num("sillHeight", "Sill height", CONSTRAINTS, 0.05, 0),
      num("offsetAlongHost", "Offset along wall", CONSTRAINTS, 0.05, 0),
      num("frameThickness", "Frame thickness", CONSTRUCTION, 0.005, 0.02),
      {
        key: "doorPanel",
        label: "Panel type",
        group: CONSTRUCTION,
        type: "select",
        target: "params",
        options: [
          { value: "swing", label: "Swing" },
          { value: "double", label: "Double" },
          { value: "sliding", label: "Sliding" },
          { value: "folding", label: "Folding" },
          { value: "pocket", label: "Pocket" },
        ],
        default: "swing",
      },
      nameField(),
      typeMarkField(),
      fireField(),
      commentsField(),
      colorField(),
    ],
  },

  // A plain wall opening: a hole with no frame and no panel. It is authored by
  // the Hosted Opening dialog and by the Floor Plan Opening tool, so it needs
  // its own schema or its properties panel says "No schema for opening" and
  // the size cannot be edited after placement.
  opening: {
    type: "opening",
    label: "Opening",
    icon: "opening",
    groups: [DIMENSIONS, CONSTRUCTION, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("width", "Width", DIMENSIONS, 0.05, 0.9),
      num("height", "Height", DIMENSIONS, 0.05, 2.1),
      num("sillHeight", "Sill height", CONSTRAINTS, 0.05, 0),
      num("offsetAlongHost", "Offset along wall", CONSTRAINTS, 0.05, 0),
      {
        key: "openingKind",
        label: "Opening use",
        group: CONSTRUCTION,
        type: "select",
        target: "properties",
        options: [
          { value: "generic", label: "Generic" },
          { value: "penetration", label: "MEP penetration" },
          { value: "passage", label: "Passage / cased opening" },
        ],
        default: "generic",
      },
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  window: {
    type: "window",
    label: "Window",
    icon: "window",
    groups: [DIMENSIONS, CONSTRUCTION, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("width", "Width", DIMENSIONS, 0.05, 0.3),
      num("height", "Height", DIMENSIONS, 0.05, 0.3),
      num("sillHeight", "Sill height", CONSTRAINTS, 0.05, 0),
      num("offsetAlongHost", "Offset along wall", CONSTRAINTS, 0.05, 0),
      num("frameThickness", "Frame thickness", CONSTRUCTION, 0.005, 0.02),
      {
        key: "windowPanel",
        label: "Panel type",
        group: CONSTRUCTION,
        type: "select",
        target: "params",
        options: [
          { value: "fixed", label: "Fixed" },
          { value: "casement", label: "Casement" },
          { value: "sliding", label: "Sliding" },
          { value: "awning", label: "Awning" },
          { value: "double", label: "Double" },
        ],
        default: "casement",
      },
      {
        key: "mullion",
        label: "Horizontal mullion",
        group: CONSTRUCTION,
        type: "boolean",
        target: "params",
        default: false,
      },
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  fitting: {
    type: "fitting",
    label: "Fitting",
    icon: "duct-fitting",
    groups: [DIMENSIONS, CONSTRAINTS, IDENTITY, MATERIALS],
    fields: [
      num("height", "Height", DIMENSIONS, 0.05, 0.01),
      num("thickness", "Width / diameter", DIMENSIONS, 0.05, 0.01),
      elev(),
      nameField(),
      typeMarkField(),
      commentsField(),
      colorField(),
    ],
  },

  grid: {
    type: "grid",
    label: "Grid",
    icon: "grid",
    groups: [IDENTITY],
    fields: [{ key: "label", label: "Label", group: IDENTITY, type: "text", target: "root" }],
  },
  level: {
    type: "level",
    label: "Level",
    icon: "level",
    groups: [DIMENSIONS, IDENTITY],
    fields: [
      num("elevation", "Elevation", DIMENSIONS, 0.1),
      { key: "name", label: "Name", group: IDENTITY, type: "text", target: "root" },
    ],
  },
};


// ── Auto-injected MEP & Structural Fields ─────────────────────────────
if (SCHEMAS.beam) {
  SCHEMAS.beam.fields.push(
    { key: "height", label: "Beam Depth", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.05 },
    { key: "thickness", label: "Beam Width", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.05 }
  );
}

// ── Auto-injected Curved Wall field ─────────────────────────────────
if (SCHEMAS.wall) {
  SCHEMAS.wall.fields.push(
    { key: "arcHeight", label: "Arc Height (0=straight)", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.1, default: 0 }
  );
}

// ── Terrain Schema ────────────────────────────────────────────────────
if (!SCHEMAS.terrain) {
  SCHEMAS.terrain = {
    type: "terrain" as any,
    label: "Topography",
    icon: "site-component",
    groups: ["Dimensions", "Constraints"],
    fields: [
      { key: "thickness", label: "Thickness", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.1, default: 1.0 },
      { key: "elevation", label: "Elevation", group: "Constraints", type: "number", target: "params", unit: "m", step: 0.1, default: 0 },
      { key: "slope", label: "Slope", group: "Dimensions", type: "number", target: "properties", unit: "deg", step: 1, default: 0 },
      { key: "slopeDirection", label: "Slope Direction", group: "Dimensions", type: "number", target: "properties", unit: "deg", step: 15, default: 0 }
    ]
  };
}

// ── Slab slope fields (sloped-floor engine) ───────────────────────────
// properties.slope is in PERCENT for slabs (drainage convention, 0.5–15%)
// and properties.slopeDirection in degrees (0 = +X). The lowest polygon
// edge stays at the slab elevation — the slope-arrow tail convention.
// Terrain keeps its own degree-based slope; the two are intentionally
// separate because the engines differ.
if (SCHEMAS.slab) {
  SCHEMAS.slab.fields.push(
    { key: "slope", label: "Slope", group: "Dimensions", type: "number", target: "properties", unit: "%", step: 0.5, default: 0 },
    { key: "slopeDirection", label: "Slope Direction", group: "Dimensions", type: "number", target: "properties", unit: "deg", step: 15, default: 0 }
  );
}

// ── Ramp Schema ───────────────────────────────────────────────────────
// Rendered by features/ramp-builder.ts from modules/ramps. rise/width/
// thickness are params (draw defaults); slope/run/angle/sideRails live in
// properties. Default slope 8.333% = the 1:12 accessible maximum.
if (!SCHEMAS.ramp) {
  SCHEMAS.ramp = {
    type: "ramp" as any,
    label: "Ramp",
    icon: "equipment",
    groups: ["Dimensions", "Constraints", "Identity", "Materials"],
    fields: [
      { key: "height", label: "Rise", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.05, default: 1.5 },
      { key: "width", label: "Width", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.1, default: 1.5 },
      { key: "thickness", label: "Slab Thickness", group: "Dimensions", type: "number", target: "params", unit: "m", step: 0.02, default: 0.2 },
      { key: "slope", label: "Slope", group: "Constraints", type: "number", target: "properties", unit: "%", step: 0.5, default: 8.333 },
      { key: "run", label: "Run (0 = from slope)", group: "Constraints", type: "number", target: "properties", unit: "m", step: 0.25, default: 0 },
      { key: "angle", label: "Plan Rotation", group: "Constraints", type: "number", target: "properties", unit: "deg", step: 15, default: 0 },
      { key: "sideRails", label: "Side Rails", group: "Constraints", type: "boolean", target: "properties", default: false }
    ]
  };
}

export function hasSchema(type: ElementType | string | null | undefined): boolean {
  if (!type) return false;
  return !!SCHEMAS[type as ElementType];
}

export function getSchema(type: ElementType | string): ElementSchema | null {
  return SCHEMAS[type as ElementType] ?? null;
}

/* ══════════════════════════════════════════════════════════════════════
   RVT-style full parameter set
   Every element schema gets the standard instance parameters (Constraints /
   Identity Data / Phasing / IFC Parameters / Other), and fittings get the
   mechanical + dimension parameters (angle, bend radius, tangent, arc length).
   Fields already declared by a schema are never duplicated.
   ══════════════════════════════════════════════════════════════════════ */
const IFC_GROUP = "IFC Parameters";
const OTHER_GROUP = "Other";
const MECHANICAL = "Mechanical";

type LevelRow = { id: string; name: string; elevation: number };
let levelsProvider: () => LevelRow[] = () => [];
/** Wired by the palette so computed Level / Offset fields can resolve datums. */
export function setLevelsProvider(fn: () => LevelRow[]) { levelsProvider = fn; }
function levelsList(): LevelRow[] {
  try { return levelsProvider() ?? []; } catch { return []; }
}

function levelOptions(unconnected: boolean): { value: string; label: string }[] {
  const rows = [...levelsList()].sort((a, b) => a.elevation - b.elevation)
    .map((l) => ({ value: l.id, label: `${l.name} (${fmtLength(l.elevation)})` }));
  return unconnected ? [{ value: "", label: "Unconnected" }, ...rows] : rows;
}

/** RVT-style Base / Top constraints for vertical elements. */
function levelConstraintFields(): PropertyField[] {
  const G = CONSTRAINTS;
  return [
    { key: "baseLevelId", label: "Base Constraint", group: G, type: "select", target: "params", optionsFn: () => levelOptions(false),
      helpText: "Level the element's base is tied to. Moving the level moves the element.",
      compute: (el: any) => String(el?.params?.baseLevelId ?? "") },
    { key: "baseOffset", label: "Base Offset", group: G, type: "number", unit: "m", step: 0.05, target: "params",
      compute: (el: any) => {
        const id = el?.params?.baseLevelId;
        const lv = levelsList().find((l) => l.id === id);
        return +(lv ? Number(el?.params?.baseOffset ?? Number(el?.params?.elevation ?? 0) - lv.elevation) : Number(el?.params?.elevation ?? 0)).toFixed(4);
      } },
    { key: "topLevelId", label: "Top Constraint", group: G, type: "select", target: "params", optionsFn: () => levelOptions(true),
      helpText: "Up to level: the height follows the level. Unconnected: the height is a free value.",
      compute: (el: any) => String(el?.params?.topLevelId ?? "") },
    { key: "topOffset", label: "Top Offset", group: G, type: "number", unit: "m", step: 0.05, target: "params",
      compute: (el: any) => +Number(el?.params?.topOffset ?? 0).toFixed(4) },
  ];
}

function turnDeg(el: any): number {
  const p = el?.params ?? {};
  let d = (Number(p.angleOut ?? Math.PI / 2) - Number(p.angleIn ?? 0));
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}
function fittingRadius(el: any): number {
  const p = el?.params ?? {};
  const w = Math.max(Number(p.thickness ?? 0.3), 0.05);
  const r = Number(p.bendRadius);
  return r > 0 ? r : 1.5 * w;
}

const ro = (key: string, label: string, group: string, compute: (el: any) => string | number, unit?: string): PropertyField => ({
  key, label, group, type: unit ? "number" : "text", unit, target: "params", readOnly: true, compute, step: 0.001,
});
const txt = (key: string, label: string, group: string, target: FieldTarget = "properties", helpText?: string): PropertyField => ({
  key, label, group, type: "text", target, helpText,
});

function commonFields(schema: ElementSchema): PropertyField[] {
  const has = (k: string) => schema.fields.some((f) => f.key === k);
  const out: PropertyField[] = [];
  const add = (f: PropertyField) => { if (!has(f.key) && !out.some((o) => o.key === f.key)) out.push(f); };

  // Constraints
  add(ro("levelName", "Level", CONSTRAINTS, (el) => {
    const lv = levelsList();
    const byId = lv.find((l) => l.id === el?.levelId);
    if (byId) return byId.name;
    const e = Number(el?.params?.elevation ?? 0);
    const near = [...lv].filter((l) => l.elevation <= e + 0.01).sort((a, b) => b.elevation - a.elevation)[0];
    return near ? near.name : "—";
  }));
  add(ro("offsetFromLevel", "Offset from Level", CONSTRAINTS, (el) => {
    const lv = levelsList();
    const e = Number(el?.params?.elevation ?? 0);
    const byId = lv.find((l) => l.id === el?.levelId) ??
      [...lv].filter((l) => l.elevation <= e + 0.01).sort((a, b) => b.elevation - a.elevation)[0];
    return +(e - (byId?.elevation ?? 0)).toFixed(4);
  }, "m"));

  // Rotation (about the element's vertical axis) — Native Twins behave like IFC objects
  add({ key: "rotation", label: "Rotation", group: DIMENSIONS, type: "number", unit: "°", step: 1, target: "params", default: 0,
    compute: (el: any) => +Number(el?.params?.rotation ?? 0).toFixed(3) });
  // Native Twin / source IFC identity
  const NT = "Native Twin (IFC Source)";
  const nt = (key: string, label: string, get: (el: any) => string | number) =>
    add(ro(key, label, NT, (el) => (el?.nativeGeometry || el?.ifc) ? get(el) : "—"));
  nt("ntSourceClass", "IFC Class", (el) => String(el?.ifc?.ifcClass ?? el?.ifc?.type ?? el?.properties?.ifcType ?? ""));
  nt("ntSourceGuid", "Source GlobalId", (el) => String(el?.ifc?.sourceGlobalId ?? el?.ifc?.globalId ?? ""));
  nt("ntSourceModel", "Source Model", (el) => String(el?.ifc?.sourceModelId ?? ""));
  nt("ntSourceLocalId", "Source Local ID", (el) => String(el?.ifc?.sourceLocalId ?? ""));
  nt("ntEditMode", "Edit Mode", (el) => String(el?.properties?.editMode ?? ""));
  nt("ntVertices", "Source Vertices", (el) => Math.floor((el?.nativeGeometry?.positions?.length ?? 0) / 3));

  // Identity Data
  add(txt("mark", "Mark", IDENTITY));
  add(txt("description", "Description", IDENTITY));
  add(txt("manufacturer", "Manufacturer", IDENTITY));
  add(txt("model", "Model", IDENTITY));
  add(txt("url", "URL", IDENTITY));
  add(txt("keynote", "Keynote", IDENTITY));
  add(txt("assemblyCode", "Assembly Code", IDENTITY));
  add(txt("typeComments", "Type Comments", IDENTITY));
  add(commentsField());
  add(typeMarkField());

  // Phasing
  add(txt("phaseCreated", "Phase Created", PHASING));
  add(txt("phaseDemolished", "Phase Demolished", PHASING));

  // IFC Parameters
  add({ key: "exportToIfc", label: "Export to IFC", group: IFC_GROUP, type: "boolean", target: "properties", default: true });
  add(txt("ifcPredefinedType", "IFC Predefined Type", IFC_GROUP));
  add({ key: "ifcType", label: "IFC Entity", group: IFC_GROUP, type: "text", target: "properties", readOnly: true });
  add({ key: "globalId", label: "IfcGUID", group: IFC_GROUP, type: "text", target: "properties", readOnly: true,
    compute: (el: any) => String(el?.properties?.globalId ?? el?.id ?? "") });

  // Other
  add(txt("workset", "Workset", OTHER_GROUP));
  add(txt("designOption", "Design Option", OTHER_GROUP));
  add({ key: "elementId", label: "Element ID", group: OTHER_GROUP, type: "text", target: "root", readOnly: true,
    compute: (el: any) => String(el?.id ?? "") });
  return out;
}

function ensureGroups(schema: ElementSchema, fields: PropertyField[]) {
  for (const f of fields) if (!schema.groups.includes(f.group)) schema.groups.push(f.group);
}

// Fitting-specific (elbow / tee / cross / transition / cap / union) parameters.
if (SCHEMAS.fitting) {
  const f = SCHEMAS.fitting;
  const fkind = (el: any) => String(el?.params?.fittingKind ?? el?.properties?.fittingKind ?? "elbow");
  const parent = (el: any) => String(el?.params?.parentType ?? "duct");
  const round = (el: any) => parent(el) === "pipe" || parent(el) === "conduit";
  f.groups = [CONSTRAINTS, MECHANICAL, DIMENSIONS, IDENTITY, MATERIALS];
  f.fields.push(
    // Mechanical
    { key: "system", label: "System Type", group: MECHANICAL, type: "select", target: "properties",
      options: [
        { value: "supply-air", label: "Supply Air" }, { value: "return-air", label: "Return Air" },
        { value: "exhaust-air", label: "Exhaust Air" }, { value: "fresh-air", label: "Fresh Air" },
        { value: "domestic-cold", label: "Domestic Cold Water" }, { value: "domestic-hot", label: "Domestic Hot Water" },
        { value: "sanitary", label: "Sanitary" }, { value: "hydronic-supply", label: "Hydronic Supply" },
        { value: "hydronic-return", label: "Hydronic Return" }, { value: "fire-protection", label: "Fire Protection" },
        { value: "power", label: "Power" }, { value: "data", label: "Data / Communications" },
      ] },
    { key: "systemName", label: "System Name", group: MECHANICAL, type: "text", target: "properties" },
    ro("classification", "Part Type", MECHANICAL, (el) => {
      const k = fkind(el);
      return ({ elbow: "Elbow", tee: "Tee", cross: "Cross", transition: "Transition", cap: "Cap", union: "Union", wye: "Junction" } as any)[k] ?? k;
    }),
    ro("parentSystem", "Fitting Of", MECHANICAL, (el) => ({ duct: "Duct", pipe: "Pipe", "cable-tray": "Cable Tray", conduit: "Conduit" } as any)[parent(el)] ?? parent(el)),
    ro("size", "Size", MECHANICAL, (el) => {
      const w = Number(el?.params?.thickness ?? 0), h = Number(el?.params?.height ?? w);
      return round(el) ? `\u00d8 ${(w * 1000).toFixed(0)} mm` : `${(w * 1000).toFixed(0)} x ${(h * 1000).toFixed(0)} mm`;
    }),
    // Dimensions
    ro("bendAngle", "Angle", DIMENSIONS, (el) => +(Math.abs(turnDeg(el)) * 180 / Math.PI).toFixed(2), "deg"),
    { key: "bendRadius", label: "Bend Radius (centreline)", group: DIMENSIONS, type: "number", unit: "m", step: 0.01, min: 0.02, target: "params",
      compute: (el: any) => +fittingRadius(el).toFixed(4),
      helpText: "Default 1.5 x width. Connected runs are re-trimmed." },
    ro("tangentLength", "Tangent Length", DIMENSIONS, (el) => +(fittingRadius(el) * Math.tan(Math.abs(turnDeg(el)) / 2)).toFixed(4), "m"),
    ro("arcLength", "Arc Length", DIMENSIONS, (el) => +(fittingRadius(el) * Math.abs(turnDeg(el))).toFixed(4), "m"),
    ro("outerRadius", "Outer Radius", DIMENSIONS, (el) => +(fittingRadius(el) + Number(el?.params?.thickness ?? 0) / 2).toFixed(4), "m"),
    ro("innerRadius", "Inner Radius", DIMENSIONS, (el) => +Math.max(0, fittingRadius(el) - Number(el?.params?.thickness ?? 0) / 2).toFixed(4), "m"),
  );
}

for (const key of Object.keys(SCHEMAS)) {
  const schema = (SCHEMAS as any)[key] as ElementSchema | undefined;
  if (!schema || key === "grid" || key === "level") continue;
  const extra = commonFields(schema);
  if (key === "wall" || key === "column") {
    const lc = levelConstraintFields().filter((f) => !schema.fields.some((x) => x.key === f.key));
    // Replace the read-only computed Level / Offset rows with the editable constraint set.
    const drop = new Set(["levelName", "offsetFromLevel"]);
    for (let i = extra.length - 1; i >= 0; i--) if (drop.has(extra[i].key)) extra.splice(i, 1);
    extra.unshift(...lc);
  }
  schema.fields.push(...extra);
  ensureGroups(schema, extra);
}
