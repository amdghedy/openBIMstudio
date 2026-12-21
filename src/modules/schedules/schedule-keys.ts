/**
 * Key schedules + embedded/takeoff config validation (Batch 7
 * Wave 3, audit 65/68).
 *
 * Pure module (no DOM, no stores) so it compiles standalone for unit
 * tests, matching schedule-fields.ts. The generator and panel supply
 * the records; this module decides what a key means.
 *
 * Key semantics (also stated in the panel dialog): an element
 * references a key by carrying `properties[keyParameter] = <key
 * name>`. Each driven field is a parameter name; while a key is
 * assigned, the element's scheduled value for that parameter comes
 * from the key row, overriding its own stored value. Clearing the
 * assignment makes the stored value read again — nothing is copied
 * onto the element, so editing a key row updates every referencing
 * element at once and there is no stale copy to drift.
 */
import type {
  EmbeddedScheduleConfig,
  KeyScheduleConfig,
  MaterialTakeoffConfig,
  ScheduleColumn,
  ScheduleDefinition,
  ScheduleKind,
} from "./schedule-types";
import { isParamColumnKey, paramNameFromKey } from "./schedule-fields";

export function definitionKind(def: Pick<ScheduleDefinition, "kind">): ScheduleKind {
  return def.kind === "key" || def.kind === "material" ? def.kind : "standard";
}

/** Columns a key schedule shows: the key itself, then driven fields, then referencing count. */
export function keyScheduleColumns(cfg: KeyScheduleConfig): ScheduleColumn[] {
  return [
    {
      key: "key",
      header: cfg.keyParameter,
      format: "text",
      width: 160,
      help: `Key name — elements reference it via their "${cfg.keyParameter}" parameter`,
    },
    ...cfg.drivenFields.map((f) => ({
      key: `param:${f}`,
      header: f,
      format: "text" as const,
      width: 140,
      help: `Driven parameter "${f}" — referencing elements read this value`,
    })),
    {
      key: "count",
      header: "Elements",
      format: "count",
      width: 80,
      help: "Authored elements currently referencing this key",
    },
  ];
}

/** Columns a material takeoff shows. Mass is blank where no density is known. */
export function materialTakeoffColumns(): ScheduleColumn[] {
  return [
    { key: "material", header: "Material", format: "text", width: 200 },
    {
      key: "categoryBreakdown", header: "Categories", format: "text", width: 180,
      help: "Element categories contributing to this material, with counts",
    },
    { key: "count", header: "Qty", format: "count", width: 65 },
    { key: "area", header: "Area", format: "area", unit: "m²", width: 90 },
    { key: "volume", header: "Volume", format: "volume", unit: "m³", width: 90 },
    {
      key: "mass", header: "Mass", format: "number", unit: "kg", width: 100,
      help: "Volume × the material library density — blank when the material has no known density",
    },
  ];
}

/* ════════════════════════════════════════════════════════════════════════
   Key lookup / driven resolution
   ════════════════════════════════════════════════════════════════════════ */

export interface KeyAssignment {
  /** The key-schedule definition that governs this element. */
  definitionId: string;
  keyParameter: string;
  keyName: string;
  drivenFields: string[];
  values: Record<string, string | number | null>;
}

function scalar(v: unknown): string | number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return null;
}

/**
 * The key assignment an element carries, resolved against the saved
 * key schedules. A key schedule governs an element when the element
 * is in its category scope (caller supplies `inScope`) and carries
 * the key parameter naming one of its keys. An assignment naming a
 * key that no longer exists resolves to null — the element then
 * reads its own values, and the dangling name stays visible in its
 * key-parameter cell so the user can see and fix it.
 */
export function resolveKeyAssignment(
  properties: Record<string, unknown> | null | undefined,
  keyDefs: readonly ScheduleDefinition[],
  inScope: (def: ScheduleDefinition) => boolean,
): KeyAssignment | null {
  if (!properties) return null;
  for (const def of keyDefs) {
    if (definitionKind(def) !== "key" || !def.keySchedule) continue;
    if (!inScope(def)) continue;
    const raw = properties[def.keySchedule.keyParameter];
    if (typeof raw !== "string" || !raw.trim()) continue;
    const entry = def.keySchedule.keys.find(
      (k) => k.name.toLowerCase() === raw.trim().toLowerCase(),
    );
    if (!entry) continue;
    return {
      definitionId: def.id,
      keyParameter: def.keySchedule.keyParameter,
      keyName: entry.name,
      drivenFields: def.keySchedule.drivenFields,
      values: entry.values,
    };
  }
  return null;
}

/**
 * Apply an assignment's driven values onto a row's values. A driven
 * field writes both its "param:<field>" cell and, when the field
 * names a built-in column key (material, fireRating, department…),
 * that cell too — both are the same parameter read two ways.
 * Returns column key → key name for every cell driven, so the panel
 * can mark those cells read-only with the reason.
 */
export function applyKeyDrivenValues(
  values: Record<string, string | number | null>,
  assignment: KeyAssignment | null,
): Record<string, string> {
  const driven: Record<string, string> = {};
  if (!assignment) return driven;
  for (const field of assignment.drivenFields) {
    const v = scalar(assignment.values[field]);
    values[`param:${field}`] = v;
    driven[`param:${field}`] = assignment.keyName;
    if (/^[a-z][a-zA-Z]*$/.test(field) && field in values) {
      values[field] = v;
      driven[field] = assignment.keyName;
    }
  }
  return driven;
}

/** Is this column the key-assignment cell for some key schedule? */
export function keyParameterForColumn(
  columnKey: string,
  keyDefs: readonly ScheduleDefinition[],
): { def: ScheduleDefinition; cfg: KeyScheduleConfig } | null {
  if (!isParamColumnKey(columnKey)) return null;
  const name = paramNameFromKey(columnKey);
  for (const def of keyDefs) {
    if (definitionKind(def) !== "key" || !def.keySchedule) continue;
    if (def.keySchedule.keyParameter.toLowerCase() === name.toLowerCase()) {
      return { def, cfg: def.keySchedule };
    }
  }
  return null;
}

/* ════════════════════════════════════════════════════════════════════════
   Key editing rules — refuse, never silently corrupt references
   ════════════════════════════════════════════════════════════════════════ */

export type KeyEditResult =
  | { ok: true; cfg: KeyScheduleConfig }
  | { ok: false; reason: string };

function cloneCfg(cfg: KeyScheduleConfig): KeyScheduleConfig {
  return JSON.parse(JSON.stringify(cfg)) as KeyScheduleConfig;
}

export function validateKeyName(
  cfg: KeyScheduleConfig,
  name: string,
  exceptName?: string,
): string | null {
  const clean = name.trim();
  if (!clean) return "A key name cannot be empty.";
  const dup = cfg.keys.some(
    (k) =>
      k.name.toLowerCase() === clean.toLowerCase() &&
      k.name.toLowerCase() !== (exceptName ?? "").toLowerCase(),
  );
  if (dup) return `A key named "${clean}" already exists in this key schedule.`;
  return null;
}

export function addKey(cfg: KeyScheduleConfig, name: string): KeyEditResult {
  const err = validateKeyName(cfg, name);
  if (err) return { ok: false, reason: err };
  const next = cloneCfg(cfg);
  const values: Record<string, string | number | null> = {};
  for (const f of next.drivenFields) values[f] = null;
  next.keys.push({ name: name.trim(), values });
  return { ok: true, cfg: next };
}

/**
 * Rename a key. The caller must rewrite element references
 * (properties[keyParameter]) in the same undo step — this helper
 * only validates and returns the new config; the panel performs
 * both writes together or neither.
 */
export function renameKey(
  cfg: KeyScheduleConfig,
  oldName: string,
  newName: string,
): KeyEditResult {
  const err = validateKeyName(cfg, newName, oldName);
  if (err) return { ok: false, reason: err };
  const next = cloneCfg(cfg);
  const entry = next.keys.find((k) => k.name === oldName);
  if (!entry) return { ok: false, reason: `Key "${oldName}" no longer exists.` };
  entry.name = newName.trim();
  return { ok: true, cfg: next };
}

/** Remove a key; refused while elements still reference it. */
export function removeKey(
  cfg: KeyScheduleConfig,
  name: string,
  referencingCount: number,
): KeyEditResult {
  if (referencingCount > 0) {
    return {
      ok: false,
      reason:
        `${referencingCount} element(s) still reference key "${name}" — ` +
        `reassign or clear them first, then remove the key.`,
    };
  }
  const next = cloneCfg(cfg);
  next.keys = next.keys.filter((k) => k.name !== name);
  return { ok: true, cfg: next };
}

/** Set one driven value on one key row. */
export function setKeyDrivenValue(
  cfg: KeyScheduleConfig,
  keyName: string,
  field: string,
  value: string | number | null,
): KeyEditResult {
  if (!cfg.drivenFields.includes(field)) {
    return { ok: false, reason: `"${field}" is not a driven field of this key schedule.` };
  }
  const next = cloneCfg(cfg);
  const entry = next.keys.find((k) => k.name === keyName);
  if (!entry) return { ok: false, reason: `Key "${keyName}" no longer exists.` };
  entry.values[field] = value;
  return { ok: true, cfg: next };
}

/* ════════════════════════════════════════════════════════════════════════
   Sanitizing untrusted definitions (project files / imports)
   ════════════════════════════════════════════════════════════════════════ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function cleanNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== "string" || !v.trim()) continue;
    const name = v.trim();
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
  }
  return out;
}

export function sanitizeKeySchedule(raw: unknown): KeyScheduleConfig | undefined {
  if (!isRecord(raw)) return undefined;
  if (typeof raw.keyParameter !== "string" || !raw.keyParameter.trim()) return undefined;
  const drivenFields = cleanNames(raw.drivenFields);
  if (!drivenFields.length) return undefined;
  const keys: KeyScheduleConfig["keys"] = [];
  const seen = new Set<string>();
  if (Array.isArray(raw.keys)) {
    for (const k of raw.keys) {
      if (!isRecord(k) || typeof k.name !== "string" || !k.name.trim()) continue;
      const name = k.name.trim();
      if (seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const values: Record<string, string | number | null> = {};
      const rawValues = isRecord(k.values) ? k.values : {};
      for (const f of drivenFields) values[f] = scalar(rawValues[f]);
      keys.push({ name, values });
    }
  }
  return { keyParameter: raw.keyParameter.trim(), drivenFields, keys };
}

export function sanitizeEmbedded(raw: unknown): EmbeddedScheduleConfig | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.relation !== "hosted" && raw.relation !== "in-room") return undefined;
  const columns = Array.isArray(raw.columns)
    ? (raw.columns.filter(
        (c) => isRecord(c) && typeof c.key === "string" && !!c.key,
      ) as unknown as ScheduleColumn[])
    : [];
  if (!columns.length) return undefined;
  return {
    relation: raw.relation,
    category:
      typeof raw.category === "string" && raw.category.trim()
        ? raw.category.trim().toUpperCase()
        : null,
    columns,
  };
}

export function sanitizeMaterialTakeoff(
  raw: unknown,
): MaterialTakeoffConfig | undefined {
  if (!isRecord(raw)) return undefined;
  return { includeLayers: raw.includeLayers === true };
}

/**
 * Clean the Wave-3 fields of a definition copy in place: an unknown
 * kind falls back to standard, and a kind whose config is malformed
 * is dropped back to standard rather than half-applying (a "key"
 * schedule with no usable key config would otherwise render rows
 * that mean nothing).
 */
export function sanitizeScheduleKind(def: Record<string, unknown>): void {
  const kind = def.kind;
  if (kind !== "key" && kind !== "material" && kind !== "standard") {
    delete def.kind;
  }
  const keySchedule = sanitizeKeySchedule(def.keySchedule);
  if (keySchedule) def.keySchedule = keySchedule;
  else delete def.keySchedule;
  if (def.kind === "key" && !keySchedule) delete def.kind;

  const embedded = sanitizeEmbedded(def.embedded);
  if (embedded && def.kind !== "key" && def.kind !== "material") {
    def.embedded = embedded;
  } else {
    delete def.embedded;
  }

  const materialTakeoff = sanitizeMaterialTakeoff(def.materialTakeoff);
  if (materialTakeoff && def.kind === "material") {
    def.materialTakeoff = materialTakeoff;
  } else {
    delete def.materialTakeoff;
  }
}
