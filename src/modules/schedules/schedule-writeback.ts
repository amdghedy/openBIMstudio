/**
 * Schedule cell write-back rules (Batch 7 Wave 3, audit 65).
 *
 * Pure module: decides whether a cell may be edited, parses and
 * validates the typed value, and applies it to a plain element /
 * room / area record. The panel owns the undo + dirty + rebuild
 * wiring (authoring.runUndoable for elements, history for rooms) —
 * this module never invents a parallel write path, it only says
 * what the write is. Every refusal carries the reason the panel
 * shows; a read-only cell states why in its tooltip, never silently
 * ignores a double-click.
 *
 * Grouping note: this app's grouping always itemizes (data rows are
 * shown under their group headers — there is no itemize-off mode),
 * so a grouped data row still names exactly one element and stays
 * editable. Group header and subtotal rows aggregate many elements
 * and are read-only. Embedded rows likewise name one element each.
 */
import type {
  ScheduleColumn,
  ScheduleDefinition,
  ScheduleRow,
} from "./schedule-types";
import { isImageColumn, isParamColumnKey, paramNameFromKey, sanitizeImageRef } from "./schedule-fields";
import { definitionKind } from "./schedule-keys";

export interface CellEditability {
  editable: boolean;
  /** Why not, when read-only — shown as the cell tooltip. */
  reason?: string;
  /** Editor the panel should open. */
  editor?: "text" | "key-select";
}

/** Built-in columns that are computed/derived on authored rows. */
const COMPUTED_COLUMNS: Record<string, string> = {
  type: "Type comes from the element type — change the type, not the schedule cell.",
  level: "Level comes from the element's elevation/level assignment.",
  category: "Category comes from the element type.",
  width: "Width is element geometry — edit it in the inspector so the model regenerates.",
  height: "Height is element geometry — edit it in the inspector so the model regenerates.",
  depth: "Depth is element geometry — edit it in the inspector so the model regenerates.",
  thickness: "Thickness is element geometry — edit it in the inspector so the model regenerates.",
  length: "Length is computed from element geometry.",
  area: "Area is a computed quantity.",
  volume: "Volume is a computed quantity.",
  perimeter: "Perimeter is computed from the boundary.",
  elevation: "Elevation is element geometry — edit it in the inspector so the model regenerates.",
  count: "Count is computed (1 per element).",
  panel: "Panel style is element geometry — edit it in the inspector.",
  glazing: "Glazing style is element geometry — edit it in the inspector.",
  classification: "Classification is assigned in the classification tools, not typed here.",
  classificationTitle: "Classification title follows the assigned code.",
  classificationSystem: "Classification system follows the assigned code.",
  costItem: "Cost item is resolved from the cost library.",
  unitRate: "Rate comes from the cost library.",
  lineCost: "Line cost is computed (quantity × rate).",
  categoryBreakdown: "Category breakdown is an aggregate.",
  mass: "Mass is computed (volume × density).",
  density: "Density comes from the material library.",
};

/** Built-in authored columns that write to element properties. */
export const AUTHORED_PROPERTY_COLUMNS = new Set([
  "number", "material", "fireRating", "systemType",
  "department", "occupancy", "areaType", "scheme",
]);

export interface EditabilityContext {
  /** Key parameter names governed by saved key schedules (for the dropdown editor). */
  keyParameters?: string[];
}

export function cellEditability(
  def: ScheduleDefinition,
  row: ScheduleRow,
  col: ScheduleColumn,
  ctx: EditabilityContext = {},
): CellEditability {
  const kind = definitionKind(def);
  if (row.subtotal) {
    return { editable: false, reason: "Group/subtotal row — it aggregates many elements, so there is no single value to edit." };
  }
  if (col.format === "formula") {
    return { editable: false, reason: "Calculated field — its value comes from its formula. Edit the formula in Calculated…" };
  }
  if (kind === "material") {
    return { editable: false, reason: "Material takeoff row — an aggregate over many elements. Edit the elements' material assignment instead." };
  }
  if (kind === "key") {
    if (col.key === "key") return { editable: true, editor: "text" };
    if (isParamColumnKey(col.key)) return { editable: true, editor: "text" };
    return { editable: false, reason: "Computed on a key schedule (referencing-element count)." };
  }
  if (row.source === "ifc") {
    return { editable: false, reason: "Imported IFC element — read-only here; edit it in its source model." };
  }
  const drivenBy = row.drivenKeys?.[col.key];
  if (drivenBy) {
    return {
      editable: false,
      reason: `Driven by key "${drivenBy}" — edit the value on the key schedule, or change this element's key assignment.`,
    };
  }
  if (isImageColumn(col)) return { editable: true, editor: "text" };
  if (isParamColumnKey(col.key)) {
    const name = paramNameFromKey(col.key);
    const isKeyParam = (ctx.keyParameters ?? []).some(
      (p) => p.toLowerCase() === name.toLowerCase(),
    );
    return { editable: true, editor: isKeyParam ? "key-select" : "text" };
  }
  if (col.key === "mark" || col.key === "name") return { editable: true, editor: "text" };
  if (AUTHORED_PROPERTY_COLUMNS.has(col.key)) return { editable: true, editor: "text" };
  const computed = COMPUTED_COLUMNS[col.key];
  if (computed) return { editable: false, reason: computed };
  return {
    editable: false,
    reason: `"${col.header}" is not a writable field — add it as a parameter field (param:<name>) to edit it here.`,
  };
}

/* ════════════════════════════════════════════════════════════════════════
   Input parsing — typed text → stored value, refusing bad input
   ════════════════════════════════════════════════════════════════════════ */

export type ParseResult =
  | { ok: true; value: string | number | boolean | null }
  | { ok: false; reason: string };

/**
 * Parse typed cell text against the value already stored: a numeric
 * parameter refuses non-numeric text (it does not silently become a
 * string the next formula reads as 0), a Yes/No parameter accepts
 * yes/no/true/false, anything else is text. Empty clears the value
 * (null) — except where the caller requires non-empty (mark/name/
 * number), which it checks itself.
 */
export function parseCellInput(existing: unknown, raw: string): ParseResult {
  const text = raw.trim();
  if (typeof existing === "number") {
    if (!text) return { ok: true, value: null };
    const n = Number(text.replace(/,/g, ""));
    if (!Number.isFinite(n)) {
      return { ok: false, reason: `"${raw}" is not a number — this parameter holds a numeric value.` };
    }
    return { ok: true, value: n };
  }
  if (typeof existing === "boolean") {
    if (!text) return { ok: true, value: null };
    const lower = text.toLowerCase();
    if (["yes", "true", "y", "1"].includes(lower)) return { ok: true, value: true };
    if (["no", "false", "n", "0"].includes(lower)) return { ok: true, value: false };
    return { ok: false, reason: `"${raw}" is not Yes or No — this parameter is a yes/no value.` };
  }
  return { ok: true, value: text === "" ? null : text };
}

/* ════════════════════════════════════════════════════════════════════════
   Applying an edit to a record (panel wraps with undo/dirty/rebuild)
   ════════════════════════════════════════════════════════════════════════ */

export interface AuthoredLike {
  id: string;
  name: string;
  properties?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

export type ApplyResult =
  | { ok: true; label: string }
  | { ok: false; reason: string };

/** The mark a tag/schedule reads: properties.Mark, else mark, else name. */
export function elementMark(el: AuthoredLike): string {
  const props = el.properties ?? {};
  const mark = props.Mark ?? props.mark;
  return typeof mark === "string" && mark ? mark : el.name;
}

export interface AuthoredEditOptions {
  /** Resolved marks of every OTHER authored element (duplicate check). */
  otherMarks?: string[];
  /**
   * When the typed material name matches a library material, its id:
   * the assignment is stored as materialId + material name together,
   * exactly how the materials dialog assigns. Null/absent = a plain
   * declared name (any stale materialId is cleared so the name the
   * user typed is the name that reads back).
   */
  materialId?: string | null;
}

/**
 * Apply one cell edit to an authored element record. Mutates the
 * record only on success. Mark writes properties.Mark (what tags
 * read — single source), name writes el.name, built-in property
 * columns write properties, and param:<name> writes where the value
 * already lives (properties first, then params) or properties for a
 * new custom parameter.
 */
export function applyAuthoredCellEdit(
  el: AuthoredLike,
  columnKey: string,
  raw: string,
  opts: AuthoredEditOptions = {},
): ApplyResult {
  const props = (el.properties ??= {});
  const text = raw.trim();

  if (columnKey === "mark") {
    if (!text) return { ok: false, reason: "Mark cannot be empty." };
    const dup = (opts.otherMarks ?? []).some(
      (m) => m.toLowerCase() === text.toLowerCase(),
    );
    if (dup) {
      return { ok: false, reason: `Mark "${text}" is already used by another element — marks must be unique.` };
    }
    props.Mark = text;
    return { ok: true, label: `Mark = ${text}` };
  }
  if (columnKey === "name") {
    if (!text) return { ok: false, reason: "Name cannot be empty." };
    el.name = text;
    return { ok: true, label: `Name = ${text}` };
  }
  if (columnKey === "image") {
    // Image reference (Batch 7 Wave 4): writes properties.image, the
    // first name the generator reads. A non-image reference is
    // refused, not stored to render as a broken picture later.
    if (!text) {
      delete props.image;
      return { ok: true, label: "Image cleared" };
    }
    if (!sanitizeImageRef(text)) {
      return { ok: false, reason: `"${text.slice(0, 60)}" is not an image reference — use an http(s) URL or a data:image URL.` };
    }
    props.image = text;
    return { ok: true, label: "Image set" };
  }
  if (columnKey === "material") {
    if (!text) {
      delete props.material;
      delete props.Material;
      delete props.materialId;
      return { ok: true, label: "Material cleared" };
    }
    props.material = text;
    if (opts.materialId) props.materialId = opts.materialId;
    else delete props.materialId;
    return { ok: true, label: `Material = ${text}` };
  }
  if (AUTHORED_PROPERTY_COLUMNS.has(columnKey)) {
    if (columnKey === "number" && !text) {
      return { ok: false, reason: "Number cannot be empty." };
    }
    if (text) props[columnKey] = text;
    else delete props[columnKey];
    return { ok: true, label: `${columnKey} = ${text || "(cleared)"}` };
  }
  if (isParamColumnKey(columnKey)) {
    const name = paramNameFromKey(columnKey);
    // Key-assignment cells and custom parameters live in properties;
    // a parameter that only exists in params keeps living there so
    // geometry/inspector reads stay single-sourced.
    const inProps = Object.prototype.hasOwnProperty.call(props, name);
    const inParams =
      !!el.params && Object.prototype.hasOwnProperty.call(el.params, name);
    const existing = inProps ? props[name] : inParams ? el.params![name] : undefined;
    const parsed = parseCellInput(existing, raw);
    if (parsed.ok === false) return { ok: false, reason: parsed.reason };
    const target: Record<string, unknown> =
      !inProps && inParams ? (el.params as Record<string, unknown>) : props;
    if (parsed.value === null) delete target[name];
    else target[name] = parsed.value;
    return { ok: true, label: `${name} = ${parsed.value ?? "(cleared)"}` };
  }
  return { ok: false, reason: `"${columnKey}" is not a writable schedule field.` };
}

/* ── Room / area records ─────────────────────────────────────────── */

export interface SpatialLike {
  id: string;
  number: string;
  name: string;
  department?: string;
  occupancy?: string;
  areaType?: string;
  properties?: Record<string, unknown>;
}

const AREA_TYPES = ["gross", "rentable", "net", "custom"];

/**
 * Apply one cell edit to a room/area record. Number/name are record
 * fields; department/occupancy are room fields (area records carry
 * them in properties, where the generator reads them); scheme and
 * param:<name> live in properties. Duplicate numbers within the
 * same record kind are refused.
 */
export function applySpatialCellEdit(
  record: SpatialLike,
  kind: "room" | "area",
  columnKey: string,
  raw: string,
  opts: { otherNumbers?: string[] } = {},
): ApplyResult {
  const props = (record.properties ??= {});
  const text = raw.trim();
  const label = kind === "room" ? "Room" : "Area";

  if (columnKey === "number" || columnKey === "mark") {
    if (!text) return { ok: false, reason: `${label} number cannot be empty.` };
    const dup = (opts.otherNumbers ?? []).some(
      (n) => n.toLowerCase() === text.toLowerCase(),
    );
    if (dup) {
      return { ok: false, reason: `${label} number "${text}" is already used — numbers must be unique.` };
    }
    record.number = text;
    return { ok: true, label: `${label} number = ${text}` };
  }
  if (columnKey === "name") {
    if (!text) return { ok: false, reason: `${label} name cannot be empty.` };
    record.name = text;
    return { ok: true, label: `${label} name = ${text}` };
  }
  if (columnKey === "areaType" || (kind === "area" && columnKey === "type")) {
    const lower = text.toLowerCase();
    if (!AREA_TYPES.includes(lower)) {
      return { ok: false, reason: `Area type must be one of: ${AREA_TYPES.join(", ")}.` };
    }
    record.areaType = lower;
    return { ok: true, label: `Area type = ${lower}` };
  }
  if (columnKey === "department" || columnKey === "occupancy") {
    if (kind === "room") {
      if (text) record[columnKey] = text;
      else delete record[columnKey];
    } else if (text) props[columnKey] = text;
    else delete props[columnKey];
    return { ok: true, label: `${columnKey} = ${text || "(cleared)"}` };
  }
  if (columnKey === "image") {
    if (!text) {
      delete props.image;
      return { ok: true, label: "Image cleared" };
    }
    if (!sanitizeImageRef(text)) {
      return { ok: false, reason: `"${text.slice(0, 60)}" is not an image reference — use an http(s) URL or a data:image URL.` };
    }
    props.image = text;
    return { ok: true, label: "Image set" };
  }
  if (columnKey === "scheme") {
    if (text) props.scheme = text;
    else delete props.scheme;
    return { ok: true, label: `Scheme = ${text || "(cleared)"}` };
  }
  if (isParamColumnKey(columnKey)) {
    const name = paramNameFromKey(columnKey);
    const parsed = parseCellInput(props[name], raw);
    if (parsed.ok === false) return { ok: false, reason: parsed.reason };
    if (parsed.value === null) delete props[name];
    else props[name] = parsed.value;
    return { ok: true, label: `${name} = ${parsed.value ?? "(cleared)"}` };
  }
  return {
    ok: false,
    reason: `"${columnKey}" is computed from the ${kind} boundary or is not a writable field.`,
  };
}
