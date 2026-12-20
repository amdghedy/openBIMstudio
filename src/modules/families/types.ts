// openbim-step1:family-foundation
// Family system foundation - type definitions.
//
// A FamilyDefinition is a data-driven, user-extensible description of a
// parametric BIM family: named parameters, a geometry recipe, and one or
// more named types. Nothing in this file imports runtime code, so it is
// safe to use as a type-only dependency from services.ts.

import type * as THREE from "three";
import type { ConnectorDefinition } from "../object-hierarchy";

export type FamilyCategory =
  | "wall" | "slab" | "column" | "beam" | "brace" | "truss" | "footing"
  | "strip" | "mline" | "door" | "window" | "duct" | "pipe"
  | "cable-tray" | "conduit" | "equipment" | "fitting"
  | "curtain-wall" | "stairs" | "railing" | "ramp" | "roof" | "ceiling"
  | "generic";

export type ParameterType =
  | "length" | "angle" | "number" | "integer" | "text"
  | "area" | "volume"
  | "boolean" | "material" | "colour" | "family-type";

export type ParameterScope = "instance" | "type";

export interface FamilyParameter {
  name: string;
  /** Human-readable label for the UI. Falls back to `name` when absent. */
  label?: string;
  type: ParameterType;
  scope: ParameterScope;
  default: any;
  editable: boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  group?: string;
  description?: string;
  /** Formula referencing other parameter names, evaluated in declaration order. */
  formula?: string;
}

export interface FamilyType {
  id: string;
  name: string;
  /** Type-scope parameter overrides. */
  values: Record<string, any>;
}

export type NumberRef =
  | { ref: string }
  | { const: number }
  /**
   * Safe arithmetic over parameter names, e.g. "thickness / 2" or
   * "(width + height) * 0.5". Evaluated by the same expression engine that
   * powers family parameter formulas -- see modules/families/formula-engine.
   */
  | { expr: string };

export type ProfileSpec =
  | { kind: "rect"; w: NumberRef; h: NumberRef }
  | { kind: "circle"; r: NumberRef; segments?: number }
  | { kind: "polygon"; points: [number, number][] }
  | {
      /** Circular sector (pie slice) centred on the profile origin.
       *  Angles are in DEGREES, measured counter-clockwise from +X;
       *  the sector runs from `startAngle` to `endAngle` (sweep in
       *  (0, 360]). A 360° sweep is a full circle. */
      kind: "arc"; r: NumberRef; startAngle: NumberRef; endAngle: NumberRef; segments?: number
    };

export interface TransformSpec {
  /** Translation in metres, [x, y, z]. */
  translate?: [NumberRef, NumberRef, NumberRef];
  /** Rotation in radians, [x, y, z]. */
  rotate?: [NumberRef, NumberRef, NumberRef];
  /** Scale, [x, y, z]. */
  scale?: [NumberRef, NumberRef, NumberRef];
}

/** Circular or polygon profile swept around a fixed axis. */
export interface RevolveGeometrySpec {
  kind: "revolve";
  profile: ProfileSpec;
  axis: "x" | "y" | "z";
  angle: NumberRef;
  /** Radial offset of the profile before revolution, in metres. */
  radialOffset?: NumberRef;
  segments?: number;
  transform?: TransformSpec;
  visibleWhen?: string;
}

export type FamilyGeometrySpec =
  | RevolveGeometrySpec
  | { kind: "box"; w: NumberRef; d: NumberRef; h: NumberRef; transform?: TransformSpec }
  | { kind: "cylinder"; r: NumberRef; h: NumberRef; segments?: number; transform?: TransformSpec }
  | { kind: "extrusion"; profile: ProfileSpec; depth: NumberRef; holes?: ProfileSpec[]; transform?: TransformSpec }
  | { kind: "composed"; parts: FamilyGeometrySpec[]; transform?: TransformSpec }
  | { kind: "custom"; builder: string };

export interface FamilyDefinition {
  id: string;
  name: string;
  category: FamilyCategory;
  /** IFC entity this family maps to on export. E.g. "IfcWall". */
  ifcEntity: string;
  /** Schema version for future migration. */
  schemaVersion: number;
  /** The element type in the current hardcoded system this family mirrors. */
  sourceElementType?: string;
  /**
   * Where this family came from. Absent = authored in the TS service
   * (Parametric Panel / sketch editor / the seeded sample door).
   * "seed-catalog" = shipped with the app in public/families/*.json
   * (stamped by the library loader); "editor" = bridged in from the
   * legacy Family Creator (public/js/obs-family-editor.js). The bridge
   * (modules/families/family-bridge.ts) exports only non-built-in,
   * non-seed-catalog families into the editor's library, so the shipped
   * catalog never floods it.
   */
  origin?: "seed-catalog" | "editor";
  /**
   * Verbatim legacy-editor family this definition was bridged from
   * (public/js/obs-family-editor.js). Preserved across round-trips so
   * editor-only data — placement, constraints, voids, manufacturer,
   * model, version, description, shared-parameter refs — is never lost
   * when the family is edited in the panel. The bridge starts a
   * TS → editor conversion from this record when present and overlays
   * the current TS name / parameters / types on top.
   */
  editorSource?: Record<string, unknown>;
  /**
   * Optional MEP ports defined in family-local coordinates (metres).
   * Authoring transforms these through the rendered instance world matrix.
   */
  connectorDefs?: ConnectorDefinition[];
  /**
   * Set only for families made by the Family Creator. Holds the product spec
   * (sizes, template, counts and the cut-sheet source lines) so the family can
   * be reopened in the creator with its sourced / edited values intact.
   */
  creatorSpec?: Record<string, unknown>;
  /**
   * Set only for a creator family built from several catalogue sizes: each
   * type's own product spec, keyed by type id. `creatorSpec` then holds the
   * first size, and this map is what lets every type reopen at its own size
   * with its own sheet source lines. Absent on one-size families.
   */
  creatorTypeSpecs?: Record<string, Record<string, unknown>>;
  /** Per-type sheet source lines for the same multi-size family, keyed by type id. */
  creatorTypeProv?: Record<string, Array<{ param: string; valueM: number; source: string }>>;
  parameters: FamilyParameter[];
  geometry: FamilyGeometrySpec;
  types: FamilyType[];
  /** Optional grouping in the browser. */
  group?: string;
  /** Whether this family was shipped with the app. */
  builtIn: boolean;
}

export type CustomGeometryBuilder = (
  params: Record<string, any>,
  resolveNumber: (ref: NumberRef) => number,
  resolveTransform: (t: TransformSpec | undefined) => THREE.Object3D,
) => THREE.Object3D | null;

/** Public family service contract. */
export interface FamilyService {
  list(): FamilyDefinition[];
  get(id: string): FamilyDefinition | null;
  getByElementType(elementType: string): FamilyDefinition | null;

  create(def: Omit<FamilyDefinition, "id" | "schemaVersion" | "builtIn">): FamilyDefinition;
  /** Insert a shipped seed-catalog family under its catalog id (see store.createSeed). */
  createSeed(def: FamilyDefinition): FamilyDefinition;
  update(id: string, patch: Partial<FamilyDefinition>): FamilyDefinition | null;
  remove(id: string): boolean;
  duplicate(id: string, newName: string): FamilyDefinition | null;

  createType(familyId: string, name: string, values?: Record<string, any>): FamilyType | null;
  updateType(familyId: string, typeId: string, patch: Partial<FamilyType>): FamilyType | null;
  removeType(familyId: string, typeId: string): boolean;

  resolveParams(
    familyId: string,
    typeId: string | null,
    overrides?: Record<string, any>,
  ): Record<string, any> | null;

  buildGeometry(
    familyId: string,
    typeId: string | null,
    overrides?: Record<string, any>,
  ): THREE.Object3D | null;

  registerCustomBuilder(name: string, fn: CustomGeometryBuilder): void;

  onChange(cb: () => void): () => void;
  reset(): void;
}
