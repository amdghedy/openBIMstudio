/**
 * Transfer Project Standards + documentation templates — pure core
 * (Batch 8 Wave 4, audit 76).
 *
 * Revit's Manage ▸ Transfer Project Standards, for the standards this
 * app actually persists in the project document. A "standards bag" is
 * extracted from a project-document-shaped snapshot (the sections a
 * save writes: `moduleState`, `documentation`, and the sheet-family
 * fields), validated as a whole, and merged into another snapshot
 * under one conflict policy. Nothing here touches live stores: the
 * caller applies the merged snapshot through the existing restore
 * paths (see ./apply-standards), so a refused or invalid transfer
 * changes nothing — validation runs before any merge, and the merge
 * itself is computed on a clone.
 *
 * Identity is by NAME (case-insensitive), as in Revit: a "Concrete"
 * material or an "Aligned · 2.5 mm" dimension type in the source is
 * the same standard as the one of that name in the target, whatever
 * ids the two projects minted. Overwrite keeps the TARGET's id, so
 * elements/views/sheets referencing the standard keep resolving.
 * Rename keeps both, suffixing the incoming name ("Concrete (2)").
 * Keynotes identify by code; object styles by category key.
 *
 * Honest scope, named rather than implied:
 *  - Sections a project never customised serialise to nothing (all-seed
 *    dimension/text/tag types, default object styles, …), so they
 *    extract as empty: there is nothing custom to transfer, and the
 *    target keeps its own seeds. The dialog says so per category.
 *  - Per-view/per-element bindings do not travel: view-template
 *    bindings, filter applications, keynote assignments and the
 *    active browser scheme stay with their project. Definitions only.
 *  - Print sets travel without their sheet selection (sheet ids mean
 *    nothing in another project) unless the whole documentation
 *    template carries the sheets too; the report notes the clearing.
 *  - Colour schemes are built-in only in this app (no user scheme
 *    store exists yet — Batch 3 deferral), so there is no colour
 *    scheme category to transfer. Inventing one would be a dead
 *    control; it joins when user schemes exist.
 *
 * Pure and dependency-free so node tests compile it standalone.
 */

export const STANDARDS_FILE_FORMAT = "openbimstudio-standards";
export const STANDARDS_FILE_VERSION = 1;
export const TEMPLATE_FORMAT = "openbimstudio-documentation-template";
export const TEMPLATE_VERSION = 1;

/** Hard caps: a standards file is definitions, not a model. */
export const MAX_ENTRIES_PER_CATEGORY = 5000;
export const MAX_STANDARDS_JSON_CHARS = 12_000_000;

export type ConflictPolicy = "overwrite" | "keep" | "rename";
export type CategoryKind = "named" | "keyed" | "singleton";

export interface StandardsCategory {
  id: string;
  label: string;
  kind: CategoryKind;
  /** Identity field for named lists ("name", or "code" for keynotes). */
  identityField: string;
  /** Names that already exist in every project (built-ins not in the
   *  persisted list); an incoming entry with one of these names is a
   *  conflict even when the target list does not carry it. */
  reservedNames?: readonly string[];
  /** Shown in the dialog when the source carries none of this. */
  emptyNote: string;
}

export const STANDARDS_CATEGORIES: readonly StandardsCategory[] = [
  { id: "objectStyles", label: "Object styles", kind: "keyed", identityField: "name", emptyNote: "no customised category rows (defaults only)" },
  { id: "linePatterns", label: "Line patterns", kind: "named", identityField: "name", emptyNote: "no user line patterns (built-ins only)" },
  { id: "lineStyles", label: "Line styles", kind: "named", identityField: "name", emptyNote: "no user line styles or built-in edits" },
  { id: "lineWeights", label: "Line weights by scale", kind: "singleton", identityField: "name", emptyNote: "default line-weight table" },
  { id: "fillPatterns", label: "Fill patterns", kind: "named", identityField: "name", emptyNote: "no user fill patterns (built-ins only)" },
  { id: "materials", label: "Materials (incl. graphics)", kind: "named", identityField: "name", emptyNote: "no materials recorded" },
  { id: "viewTemplates", label: "View templates", kind: "named", identityField: "name", emptyNote: "no view templates recorded" },
  { id: "viewFilters", label: "View filters", kind: "named", identityField: "name", emptyNote: "no named filters" },
  { id: "dimensionTypes", label: "Dimension types", kind: "named", identityField: "name", emptyNote: "seed dimension types only, unmodified" },
  { id: "textTypes", label: "Text types", kind: "named", identityField: "name", emptyNote: "seed text types only, unmodified" },
  { id: "tagTypes", label: "Tag types", kind: "named", identityField: "name", emptyNote: "seed tag types only, unmodified" },
  { id: "titleblocks", label: "Titleblock types", kind: "named", identityField: "name", emptyNote: "no titleblock types recorded" },
  { id: "viewportTypes", label: "Viewport types", kind: "named", identityField: "name", emptyNote: "no viewport types recorded" },
  { id: "sheetLists", label: "Sheet lists", kind: "named", identityField: "name", emptyNote: "no saved sheet lists recorded" },
  { id: "printSets", label: "Print sets", kind: "named", identityField: "name", emptyNote: "no saved print sets" },
  { id: "printSetup", label: "Print setup (last used + file naming)", kind: "singleton", identityField: "name", emptyNote: "default print setup" },
  { id: "cadLayerMapping", label: "CAD layer mapping", kind: "singleton", identityField: "name", emptyNote: "default CAD layer standard" },
  {
    id: "browserSchemes", label: "Browser organisation schemes", kind: "named", identityField: "name",
    reservedNames: ["Default (by view type)", "By discipline", "By sheet placement", "By level"],
    emptyNote: "built-in schemes only",
  },
  { id: "schedules", label: "Schedule definitions", kind: "named", identityField: "name", emptyNote: "no saved schedule definitions" },
  { id: "keynoteTable", label: "Keynote table", kind: "named", identityField: "code", emptyNote: "no keynote table loaded" },
  { id: "revisionScheme", label: "Revision numbering scheme", kind: "singleton", identityField: "name", emptyNote: "default revision numbering" },
];

export const categoryById = (id: string): StandardsCategory | null =>
  STANDARDS_CATEGORIES.find((c) => c.id === id) ?? null;

/** The project-document sections standards live in. All optional: a
 *  legacy document simply carries less. Values are untrusted. */
export interface StandardsSnapshot {
  moduleState?: Record<string, unknown>;
  documentation?: Record<string, unknown>;
  titleblocks?: unknown;
  viewportTypes?: unknown;
  sheetLists?: unknown;
  printSets?: unknown;
  printSettings?: unknown;
  cadLayerMapping?: unknown;
  sheets?: unknown;
  levels?: unknown;
}

/** categoryId → entries (named), rows (keyed) or value (singleton). */
export type StandardsBag = Record<string, unknown>;

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec =>
  !!v && typeof v === "object" && !Array.isArray(v);
const clone = <T,>(v: T): T =>
  v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
const normName = (v: unknown): string =>
  typeof v === "string" ? v.trim().toLowerCase() : "";

/* ── Extraction: snapshot → bag ──────────────────────────────────── */

function moduleSection(snap: StandardsSnapshot, key: string): unknown {
  return isRecord(snap.moduleState) ? snap.moduleState[key] : undefined;
}
function docSection(snap: StandardsSnapshot, key: string): Rec | undefined {
  const d = isRecord(snap.documentation) ? snap.documentation[key] : undefined;
  return isRecord(d) ? d : undefined;
}

/** Raw (unvalidated) category value from a snapshot, or undefined. */
function rawCategory(snap: StandardsSnapshot, id: string): unknown {
  const os = moduleSection(snap, "objectStyles");
  switch (id) {
    case "objectStyles": return isRecord(os) ? os.objectStyles : undefined;
    case "linePatterns": return isRecord(os) ? os.linePatterns : undefined;
    case "lineStyles": return isRecord(os) ? os.lineStyles : undefined;
    case "lineWeights": return isRecord(os) ? os.lineWeightTable : undefined;
    case "fillPatterns": return moduleSection(snap, "fillPatterns");
    case "materials": return moduleSection(snap, "materials");
    case "viewTemplates": return docSection(snap, "viewTemplates")?.templates;
    case "viewFilters": {
      const vf = moduleSection(snap, "viewFilters");
      return isRecord(vf) ? vf.filters : undefined;
    }
    case "dimensionTypes": return moduleSection(snap, "dimensionTypes");
    case "textTypes": return moduleSection(snap, "textTypes");
    case "tagTypes": return moduleSection(snap, "tagTypes");
    case "titleblocks": return snap.titleblocks;
    case "viewportTypes": return snap.viewportTypes;
    case "sheetLists": return snap.sheetLists;
    case "printSets": return snap.printSets;
    case "printSetup": return snap.printSettings;
    case "cadLayerMapping": return snap.cadLayerMapping;
    case "browserSchemes": {
      const bs = moduleSection(snap, "browserSchemes");
      return isRecord(bs) ? bs.schemes : undefined;
    }
    case "schedules": return docSection(snap, "schedules")?.definitions;
    case "keynoteTable": {
      const kn = moduleSection(snap, "keynotes");
      return isRecord(kn) ? kn.keynotes : undefined;
    }
    case "revisionScheme": return docSection(snap, "revisions")?.settings;
    default: return undefined;
  }
}

/** Count of standards a bag value carries (0 = nothing to transfer). */
export function categoryCount(cat: StandardsCategory, value: unknown): number {
  if (value === undefined || value === null) return 0;
  if (cat.kind === "named") return Array.isArray(value) ? value.length : 0;
  if (cat.kind === "keyed") return isRecord(value) ? Object.keys(value).length : 0;
  return 1;
}

/**
 * Extract the standards bag from a project snapshot. Only categories
 * that actually carry something are included; `only` restricts to the
 * selected categories (export). Values are deep-cloned.
 */
export function extractStandards(
  snap: StandardsSnapshot,
  only?: readonly string[],
): StandardsBag {
  const bag: StandardsBag = {};
  for (const cat of STANDARDS_CATEGORIES) {
    if (only && !only.includes(cat.id)) continue;
    const raw = rawCategory(snap, cat.id);
    if (categoryCount(cat, raw) > 0) bag[cat.id] = clone(raw);
  }
  return bag;
}

export interface CategorySummary {
  id: string;
  label: string;
  count: number;
  emptyNote: string;
}

/** Per-category counts for the checklist, in registry order. */
export function summarizeBag(bag: StandardsBag): CategorySummary[] {
  return STANDARDS_CATEGORIES.map((cat) => ({
    id: cat.id,
    label: cat.label,
    count: categoryCount(cat, bag[cat.id]),
    emptyNote: cat.emptyNote,
  }));
}

/* ── Validation ──────────────────────────────────────────────────── */

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function scanForbidden(value: unknown, path: string, issues: string[], depth = 0): void {
  if (depth > 40) { issues.push(`${path}: nested too deeply`); return; }
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanForbidden(v, `${path}[${i}]`, issues, depth + 1));
    return;
  }
  if (!isRecord(value)) return;
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(k)) issues.push(`${path}: forbidden key "${k}"`);
    else scanForbidden(v, `${path}.${k}`, issues, depth + 1);
  }
}

export interface BagValidation {
  ok: boolean;
  issues: string[];
}

/**
 * Validate a standards bag as a whole. Any issue refuses the entire
 * transfer/export — a half-valid file is never half-applied. Entry
 * content beyond identity is validated by each store's own restore
 * normaliser on apply; what is checked here is the shape the merge
 * itself relies on, plus prototype-pollution keys at every level.
 */
export function validateBag(bag: unknown): BagValidation {
  const issues: string[] = [];
  if (!isRecord(bag)) return { ok: false, issues: ["standards data is not an object"] };
  for (const [id, value] of Object.entries(bag)) {
    const cat = categoryById(id);
    if (!cat) { issues.push(`unknown standards category "${id}"`); continue; }
    if (value === undefined || value === null) continue;
    scanForbidden(value, cat.label, issues);
    if (cat.kind === "named") {
      if (!Array.isArray(value)) { issues.push(`${cat.label}: expected a list`); continue; }
      if (value.length > MAX_ENTRIES_PER_CATEGORY) {
        issues.push(`${cat.label}: ${value.length} entries exceeds the ${MAX_ENTRIES_PER_CATEGORY} limit`);
      }
      value.forEach((entry, i) => {
        if (!isRecord(entry)) {
          issues.push(`${cat.label} entry ${i + 1}: not an object`);
          return;
        }
        if (!normName(entry[cat.identityField])) {
          issues.push(`${cat.label} entry ${i + 1}: missing ${cat.identityField}`);
        }
      });
    } else if (cat.kind === "keyed") {
      if (!isRecord(value)) { issues.push(`${cat.label}: expected an object of rows`); continue; }
      const keys = Object.keys(value);
      if (keys.length > MAX_ENTRIES_PER_CATEGORY) {
        issues.push(`${cat.label}: ${keys.length} rows exceeds the ${MAX_ENTRIES_PER_CATEGORY} limit`);
      }
      for (const k of keys) {
        if (!isRecord(value[k])) issues.push(`${cat.label} row "${k}": not an object`);
      }
    } else if (id === "lineWeights") {
      const okTable = Array.isArray(value)
        && value.every((row) => Array.isArray(row)
          && row.every((n) => typeof n === "number" && Number.isFinite(n) && n > 0));
      if (!okTable) issues.push(`${cat.label}: expected a table of positive numbers`);
    } else if (!isRecord(value)) {
      issues.push(`${cat.label}: expected an object`);
    }
  }
  return { ok: issues.length === 0, issues };
}

/* ── Merge ───────────────────────────────────────────────────────── */

export interface CategoryReport {
  id: string;
  label: string;
  added: number;
  updated: number;
  skipped: number;
  renamed: number;
  notes: string[];
}

export interface TransferReport {
  policy: ConflictPolicy;
  categories: CategoryReport[];
  totals: { added: number; updated: number; skipped: number; renamed: number };
}

export interface MergeResult {
  /** Merged snapshot (clone; the target passed in is untouched). */
  snapshot: StandardsSnapshot;
  report: TransferReport;
  /** Live-store groups the caller must re-apply. */
  touched: {
    moduleStateKeys: string[];
    viewTemplates: boolean;
    schedules: boolean;
    revisionScheme: boolean;
    sheetsFamily: boolean;
  };
}

const MODULE_STATE_KEY: Record<string, string> = {
  objectStyles: "objectStyles", linePatterns: "objectStyles",
  lineStyles: "objectStyles", lineWeights: "objectStyles",
  fillPatterns: "fillPatterns", materials: "materials",
  viewFilters: "viewFilters", dimensionTypes: "dimensionTypes",
  textTypes: "textTypes", tagTypes: "tagTypes",
  browserSchemes: "browserSchemes", keynoteTable: "keynotes",
};
const SHEETS_FAMILY = new Set([
  "titleblocks", "viewportTypes", "sheetLists", "printSets",
  "printSetup", "cadLayerMapping",
]);

function freshId(cat: StandardsCategory, taken: Set<string>): string {
  let n = taken.size + 1;
  let id = `transferred-${cat.id}-${n}`;
  while (taken.has(id)) id = `transferred-${cat.id}-${++n}`;
  return id;
}

function mergeNamed(
  cat: StandardsCategory,
  incoming: Rec[],
  existing: Rec[],
  policy: ConflictPolicy,
  report: CategoryReport,
): Rec[] {
  const out = existing.map((e) => clone(e));
  const byName = new Map<string, number>();
  out.forEach((e, i) => {
    const key = normName(e[cat.identityField]);
    if (key && !byName.has(key)) byName.set(key, i);
  });
  for (const name of cat.reservedNames ?? []) {
    const key = normName(name);
    if (!byName.has(key)) byName.set(key, -1); // built-in: conflict, no row
  }
  const takenIds = new Set(
    out.map((e) => (typeof e.id === "string" ? e.id : "")).filter(Boolean),
  );
  const seenIncoming = new Set<string>();

  for (const rawEntry of incoming) {
    const entry = clone(rawEntry);
    const key = normName(entry[cat.identityField]);
    if (seenIncoming.has(key)) {
      report.skipped++;
      report.notes.push(`duplicate "${String(entry[cat.identityField])}" in the source — kept the first`);
      continue;
    }
    seenIncoming.add(key);
    const at = byName.get(key);
    if (at === undefined) {
      // New standard. Keep its id unless another standard already
      // holds it under a different name.
      if (typeof entry.id !== "string" || !entry.id || takenIds.has(entry.id)) {
        entry.id = freshId(cat, takenIds);
      }
      takenIds.add(entry.id as string);
      byName.set(key, out.length);
      out.push(entry);
      report.added++;
      continue;
    }
    if (policy === "keep") { report.skipped++; continue; }
    if (policy === "overwrite") {
      if (at < 0) {
        report.skipped++;
        report.notes.push(`"${String(entry[cat.identityField])}" is a built-in and cannot be overwritten — skipped`);
        continue;
      }
      // Keep the target id so references to this standard survive.
      const keepId = out[at].id;
      out[at] = { ...entry, ...(typeof keepId === "string" ? { id: keepId } : {}) };
      report.updated++;
      continue;
    }
    // rename: keep both, suffix the incoming identity.
    const base = String(entry[cat.identityField]).trim();
    let n = 2;
    let candidate = `${base} (${n})`;
    while (byName.has(normName(candidate))) candidate = `${base} (${++n})`;
    entry[cat.identityField] = candidate;
    if (typeof entry.id !== "string" || !entry.id || takenIds.has(entry.id)) {
      entry.id = freshId(cat, takenIds);
    }
    takenIds.add(entry.id as string);
    byName.set(normName(candidate), out.length);
    out.push(entry);
    report.renamed++;
    report.added++;
  }
  return out;
}

function mergeKeyed(
  incoming: Rec,
  existing: Rec,
  policy: ConflictPolicy,
  report: CategoryReport,
): Rec {
  const out: Rec = clone(existing);
  for (const [key, row] of Object.entries(incoming)) {
    if (!(key in out)) { out[key] = clone(row); report.added++; }
    else if (policy === "keep") report.skipped++;
    else if (policy === "overwrite") { out[key] = clone(row); report.updated++; }
    // Category keys cannot be renamed — there is one row per category.
    else {
      report.skipped++;
      report.notes.push(`"${key}" already has a row and category rows cannot be renamed — kept existing`);
    }
  }
  return out;
}

/** Write a merged category value back into the snapshot clone. */
function writeCategory(snap: StandardsSnapshot, id: string, value: unknown): void {
  const ms = (): Rec => {
    if (!isRecord(snap.moduleState)) snap.moduleState = {};
    return snap.moduleState;
  };
  const doc = (): Rec => {
    if (!isRecord(snap.documentation)) snap.documentation = { version: 1 };
    return snap.documentation;
  };
  const objectStylesSection = (): Rec => {
    const m = ms();
    if (!isRecord(m.objectStyles)) {
      m.objectStyles = { objectStyles: {}, linePatterns: [], lineStyles: [], lineWeightTable: [] };
    }
    return m.objectStyles as Rec;
  };
  switch (id) {
    case "objectStyles": objectStylesSection().objectStyles = value; break;
    case "linePatterns": objectStylesSection().linePatterns = value; break;
    case "lineStyles": objectStylesSection().lineStyles = value; break;
    case "lineWeights": objectStylesSection().lineWeightTable = value; break;
    case "fillPatterns": ms().fillPatterns = value; break;
    case "materials": ms().materials = value; break;
    case "dimensionTypes": ms().dimensionTypes = value; break;
    case "textTypes": ms().textTypes = value; break;
    case "tagTypes": ms().tagTypes = value; break;
    case "viewFilters": {
      const m = ms();
      const prev = isRecord(m.viewFilters) ? m.viewFilters : {};
      m.viewFilters = { ...prev, filters: value };
      break;
    }
    case "browserSchemes": {
      const m = ms();
      const prev = isRecord(m.browserSchemes) ? m.browserSchemes : {};
      m.browserSchemes = { ...prev, schemes: value };
      break;
    }
    case "keynoteTable": {
      const m = ms();
      const prev = isRecord(m.keynotes) ? m.keynotes : {};
      // Assignments and tag mode are the target project's own.
      m.keynotes = { ...prev, keynotes: value };
      break;
    }
    case "viewTemplates": {
      const d = doc();
      const prev = isRecord(d.viewTemplates) ? d.viewTemplates : {};
      d.viewTemplates = { ...prev, templates: value };
      break;
    }
    case "schedules": {
      const d = doc();
      const prev = isRecord(d.schedules) ? d.schedules : {};
      d.schedules = { ...prev, definitions: value };
      break;
    }
    case "revisionScheme": {
      const d = doc();
      const prev = isRecord(d.revisions) ? d.revisions : {};
      d.revisions = { ...prev, settings: value };
      break;
    }
    case "titleblocks": snap.titleblocks = value; break;
    case "viewportTypes": snap.viewportTypes = value; break;
    case "sheetLists": snap.sheetLists = value; break;
    case "printSets": snap.printSets = value; break;
    case "printSetup": snap.printSettings = value; break;
    case "cadLayerMapping": snap.cadLayerMapping = value; break;
    default: break;
  }
}

/**
 * Merge selected categories of `bag` into a clone of `target`.
 * The bag must have passed validateBag; this function still refuses
 * (throws) on an invalid bag rather than merging part of it.
 * `keepPrintSetSheets` is for documentation templates that carry the
 * sheets the print sets select; a plain transfer clears the selection.
 */
export function mergeStandards(
  bag: StandardsBag,
  target: StandardsSnapshot,
  selected: readonly string[],
  policy: ConflictPolicy,
  opts: { keepPrintSetSheets?: boolean } = {},
): MergeResult {
  const validation = validateBag(bag);
  if (!validation.ok) {
    throw new Error(`invalid standards data: ${validation.issues.join("; ")}`);
  }
  const snapshot = clone(target);
  const report: TransferReport = {
    policy, categories: [],
    totals: { added: 0, updated: 0, skipped: 0, renamed: 0 },
  };
  const touched: MergeResult["touched"] = {
    moduleStateKeys: [], viewTemplates: false, schedules: false,
    revisionScheme: false, sheetsFamily: false,
  };

  for (const cat of STANDARDS_CATEGORIES) {
    if (!selected.includes(cat.id)) continue;
    const incoming = bag[cat.id];
    if (categoryCount(cat, incoming) === 0) continue;
    const catReport: CategoryReport = {
      id: cat.id, label: cat.label,
      added: 0, updated: 0, skipped: 0, renamed: 0, notes: [],
    };
    const existingRaw = rawCategory(snapshot, cat.id);

    if (cat.kind === "named") {
      let entries = clone(incoming) as Rec[];
      if (cat.id === "printSets" && !opts.keepPrintSetSheets) {
        let cleared = 0;
        entries = entries.map((e) => {
          if (Array.isArray(e.sheetIds) && e.sheetIds.length) cleared++;
          return { ...e, sheetIds: [] };
        });
        if (cleared) {
          catReport.notes.push(
            `sheet selection cleared on ${cleared} print set(s) — sheet ids do not travel between projects; re-select sheets after transfer`);
        }
      }
      const existing = Array.isArray(existingRaw)
        ? (existingRaw.filter(isRecord) as Rec[]) : [];
      writeCategory(snapshot, cat.id,
        mergeNamed(cat, entries, existing, policy, catReport));
    } else if (cat.kind === "keyed") {
      const existing = isRecord(existingRaw) ? existingRaw : {};
      writeCategory(snapshot, cat.id,
        mergeKeyed(incoming as Rec, existing, policy, catReport));
    } else {
      // Singleton: overwrite replaces, keep/rename leave the target's.
      // An empty table is absence (a sibling object-styles write seeds
      // lineWeightTable: []), not a setting to conflict with.
      if (existingRaw === undefined || existingRaw === null
        || (Array.isArray(existingRaw) && existingRaw.length === 0)) {
        writeCategory(snapshot, cat.id, clone(incoming));
        catReport.added++;
      } else if (policy === "overwrite") {
        writeCategory(snapshot, cat.id, clone(incoming));
        catReport.updated++;
      } else {
        catReport.skipped++;
        if (policy === "rename") {
          catReport.notes.push("a single project-wide setting cannot be renamed — kept existing");
        }
      }
    }

    report.categories.push(catReport);
    report.totals.added += catReport.added;
    report.totals.updated += catReport.updated;
    report.totals.skipped += catReport.skipped;
    report.totals.renamed += catReport.renamed;
    const msKey = MODULE_STATE_KEY[cat.id];
    if (msKey && !touched.moduleStateKeys.includes(msKey)) {
      touched.moduleStateKeys.push(msKey);
    }
    if (cat.id === "viewTemplates") touched.viewTemplates = true;
    if (cat.id === "schedules") touched.schedules = true;
    if (cat.id === "revisionScheme") touched.revisionScheme = true;
    if (SHEETS_FAMILY.has(cat.id)) touched.sheetsFamily = true;
  }
  return { snapshot, report, touched };
}

/** One-line-per-category human report, for the dialog and toasts. */
export function formatTransferReport(report: TransferReport): string[] {
  const lines = report.categories.map((c) => {
    const parts: string[] = [];
    if (c.added) parts.push(`${c.added} added`);
    if (c.updated) parts.push(`${c.updated} updated`);
    if (c.renamed) parts.push(`${c.renamed} renamed`);
    if (c.skipped) parts.push(`${c.skipped} skipped`);
    return `${c.label}: ${parts.length ? parts.join(", ") : "no change"}`;
  });
  for (const c of report.categories) {
    for (const note of c.notes) lines.push(`  ${c.label} — ${note}`);
  }
  return lines;
}

/* ── Standards file ──────────────────────────────────────────────── */

export interface StandardsFile {
  format: typeof STANDARDS_FILE_FORMAT;
  version: number;
  app: string;
  exportedAt: string;
  sourceProject: string;
  standards: StandardsBag;
}

export function buildStandardsFile(
  bag: StandardsBag,
  sourceProject: string,
  appVersion: string,
  now = new Date(),
): StandardsFile {
  const validation = validateBag(bag);
  if (!validation.ok) {
    throw new Error(`cannot export invalid standards: ${validation.issues.join("; ")}`);
  }
  return {
    format: STANDARDS_FILE_FORMAT,
    version: STANDARDS_FILE_VERSION,
    app: `Open BIM Studio ${appVersion}`,
    exportedAt: now.toISOString(),
    sourceProject,
    standards: clone(bag),
  };
}

export type ParseStandardsResult =
  | { ok: true; file: StandardsFile }
  | { ok: false; error: string };

/** Parse + validate a standards file. Refuses, with the reason, rather
 *  than importing part of a file it does not understand. */
export function parseStandardsFile(text: string): ParseStandardsResult {
  if (text.length > MAX_STANDARDS_JSON_CHARS) {
    return { ok: false, error: `file is too large (${text.length} characters; limit ${MAX_STANDARDS_JSON_CHARS})` };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch {
    return { ok: false, error: "file is not valid JSON" };
  }
  if (!isRecord(parsed)) return { ok: false, error: "file does not contain a standards object" };
  if (parsed.format !== STANDARDS_FILE_FORMAT) {
    return { ok: false, error: `not an Open BIM Studio standards file (format: ${String(parsed.format ?? "missing")})` };
  }
  if (typeof parsed.version !== "number" || parsed.version > STANDARDS_FILE_VERSION) {
    return {
      ok: false,
      error: `standards file version ${String(parsed.version ?? "missing")} is newer than this app supports (${STANDARDS_FILE_VERSION}) — update the app, nothing was imported`,
    };
  }
  const validation = validateBag(parsed.standards);
  if (!validation.ok) {
    return { ok: false, error: `invalid standards file: ${validation.issues.join("; ")}` };
  }
  return { ok: true, file: parsed as unknown as StandardsFile };
}

/* ── Documentation templates ─────────────────────────────────────── */

/**
 * A documentation template: the standards bag plus, optionally, the
 * datum/views/sheets a new project starts with. Model geometry,
 * elements, linked models, annotations and revision history are
 * NEVER carried — a template seeds documentation, not a model.
 */
export interface DocumentationTemplate {
  format: typeof TEMPLATE_FORMAT;
  version: number;
  id: string;
  name: string;
  description: string;
  builtIn?: boolean;
  createdAt: number;
  standards: StandardsBag;
  /** Optional starting levels [{id,name,elevation}]. */
  levels?: Rec[];
  /** Optional starting views (ViewDef records). */
  views?: Rec[];
  /** Optional starting sheets (SheetDef records, viewports included). */
  sheets?: Rec[];
}

export interface TemplateContents {
  standards: CategorySummary[];
  levels: number;
  views: number;
  sheets: number;
}

/** What a template carries, for honest labelling in the UI. */
export function describeTemplate(t: DocumentationTemplate): TemplateContents {
  return {
    standards: summarizeBag(t.standards).filter((s) => s.count > 0),
    levels: t.levels?.length ?? 0,
    views: t.views?.length ?? 0,
    sheets: t.sheets?.length ?? 0,
  };
}

export function templateSummaryLine(t: DocumentationTemplate): string {
  const c = describeTemplate(t);
  const parts = c.standards.map((s) => `${s.count} ${s.label.toLowerCase()}`);
  if (c.levels) parts.push(`${c.levels} levels`);
  if (c.views) parts.push(`${c.views} views`);
  if (c.sheets) parts.push(`${c.sheets} sheets`);
  return parts.length
    ? `Seeds ${parts.join(", ")}. No model geometry.`
    : "Seeds nothing (empty template). No model geometry.";
}

export type ValidateTemplateResult =
  | { ok: true; template: DocumentationTemplate }
  | { ok: false; error: string };

export function validateTemplate(raw: unknown): ValidateTemplateResult {
  if (!isRecord(raw)) return { ok: false, error: "template is not an object" };
  if (raw.format !== TEMPLATE_FORMAT) {
    return { ok: false, error: `not a documentation template (format: ${String(raw.format ?? "missing")})` };
  }
  if (typeof raw.version !== "number" || raw.version > TEMPLATE_VERSION) {
    return { ok: false, error: `template version ${String(raw.version ?? "missing")} is newer than this app supports (${TEMPLATE_VERSION})` };
  }
  if (typeof raw.id !== "string" || !raw.id) return { ok: false, error: "template has no id" };
  if (typeof raw.name !== "string" || !raw.name.trim()) return { ok: false, error: "template has no name" };
  const bag = validateBag(raw.standards ?? {});
  if (!bag.ok) return { ok: false, error: `invalid template standards: ${bag.issues.join("; ")}` };
  for (const field of ["levels", "views", "sheets"] as const) {
    const v = raw[field];
    if (v === undefined) continue;
    if (!Array.isArray(v) || v.some((e) => !isRecord(e))) {
      return { ok: false, error: `template ${field} is not a list of records` };
    }
    const issues: string[] = [];
    scanForbidden(v, field, issues);
    if (issues.length) return { ok: false, error: issues.join("; ") };
  }
  return { ok: true, template: raw as unknown as DocumentationTemplate };
}

/**
 * Build a template from a project snapshot. Standards always travel;
 * levels/views/sheets only when chosen. Sheet viewports keep their
 * view ids, so sheets without views would point at views the new
 * project does not have — choosing sheets therefore also carries the
 * views (and levels they sit on), and the caller is told via the
 * returned flags rather than discovering dangling viewports later.
 */
export function buildTemplateFromSnapshot(
  snap: StandardsSnapshot & { views?: unknown },
  opts: {
    id: string;
    name: string;
    description?: string;
    includeLevelsViews: boolean;
    includeSheets: boolean;
    now?: number;
  },
): DocumentationTemplate {
  const includeViews = opts.includeLevelsViews || opts.includeSheets;
  const template: DocumentationTemplate = {
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    id: opts.id,
    name: opts.name.trim(),
    description: opts.description?.trim() ?? "",
    createdAt: opts.now ?? Date.now(),
    standards: extractStandards(snap),
  };
  if (includeViews) {
    const views = isRecord(snap.documentation)
      && isRecord(snap.documentation.views)
      ? snap.documentation.views.views : snap.views;
    if (Array.isArray(views)) template.views = clone(views.filter(isRecord)) as Rec[];
    if (Array.isArray(snap.levels)) {
      template.levels = clone(snap.levels.filter(isRecord)) as Rec[];
    }
  }
  if (opts.includeSheets && Array.isArray(snap.sheets)) {
    template.sheets = clone(snap.sheets.filter(isRecord)) as Rec[];
  }
  return template;
}

/**
 * The built-in documentation starter. Until now the home screen's
 * "Documentation" template was a label that seeded nothing (audit
 * 76); this is the real seed: two levels with plan views, a section
 * and an elevation, three sheets on the Standard titleblock with
 * placed viewports, a print set over those sheets, a browser scheme,
 * and the default print setup / revision scheme. View and level ids
 * match the app's seed views so nothing dangles.
 */
export function builtInDocumentationTemplate(): DocumentationTemplate {
  const now = 0; // deterministic seed; createdAt is display-only
  const titleblock = {
    id: "tb-standard-a1",
    name: "Standard A1 Titleblock",
    family: "Standard",
    layout: "bottom-band",
    size: "A1",
    fields: [
      { key: "project", label: "Project", value: "", source: "project.name" },
      { key: "sheetNumber", label: "Sheet", value: "", source: "sheet.number" },
      { key: "sheetName", label: "Title", value: "", source: "sheet.name" },
      { key: "scale", label: "Scale", value: "As noted", source: "scale" },
      { key: "rev", label: "Rev", value: "0", source: "revision.current" },
    ],
  };
  const sheet = (
    id: string, number: string, name: string,
    viewId: string, viewType: string, scale: string,
  ): Rec => ({
    id, number, name, size: "A1", orientation: "landscape",
    titleblockId: titleblock.id,
    viewports: [{
      id: `${id}-vp1`, viewId, viewType,
      x: 20, y: 20, width: 780, height: 500, scale,
      detailNumber: 1,
    }],
    parameters: { status: "For review" },
    createdAt: now, updatedAt: now,
  });
  return {
    format: TEMPLATE_FORMAT,
    version: TEMPLATE_VERSION,
    id: "builtin-documentation",
    name: "Documentation starter",
    description:
      "Levels, plan/section/elevation views, three sheets on the Standard A1 titleblock, a print set and a browser scheme. No model geometry.",
    builtIn: true,
    createdAt: now,
    standards: {
      titleblocks: [titleblock],
      viewportTypes: [{
        id: "vpt-standard", name: "Standard",
        titleStyle: "standard", showScaleBar: true, borderStyle: "solid",
      }],
      sheetLists: [{
        id: "sheet-list-default", name: "Default Sheet List",
        fields: ["number", "name", "scale", "revision", "status"],
        filter: { placeholder: "include" },
        sort: { field: "number", dir: "asc" },
        groupBy: "none",
      }],
      printSets: [{
        id: "print-set-issue", name: "Issue set",
        sheetIds: ["sheet-a101", "sheet-a102", "sheet-a201"],
        settings: {
          outputMode: "combined", range: "selected", colourMode: "colour",
          fitMode: "sheet", zoomPercent: 100, paperSize: "A1",
          paperOrientation: "auto",
          fileNamePattern: "{sheetNumber} - {sheetName}",
        },
        createdAt: now, updatedAt: now,
      }],
      printSetup: {
        outputMode: "combined", range: "all", colourMode: "colour",
        fitMode: "sheet", zoomPercent: 100, paperSize: "A1",
        paperOrientation: "auto",
        fileNamePattern: "{sheetNumber} - {sheetName}",
      },
      browserSchemes: [{
        id: "scheme-by-sheet", name: "Documentation (by sheet)",
        groupBy: ["sheetPlacement", "viewType"],
        sortBy: "sheet", sortDir: "asc",
      }],
      revisionScheme: { scheme: "numeric", prefix: "", startAt: 1, pad: 2 },
    },
    levels: [
      { id: "level-0", name: "Level 0", elevation: 0 },
      { id: "level-1", name: "Level 1", elevation: 3 },
    ],
    views: [
      {
        id: "plan-level-0", kind: "plan", name: "Level 0 Plan", scale: 100,
        discipline: "ARC", crop: null,
        plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
        createdAt: now, updatedAt: now,
      },
      {
        id: "plan-level-1", kind: "plan", name: "Level 1 Plan", scale: 100,
        discipline: "ARC", crop: null,
        plan: { levelId: "level-1", levelElevation: 3, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
        createdAt: now, updatedAt: now,
      },
      {
        id: "elev-north", kind: "elevation", name: "North Elevation", scale: 100,
        discipline: "ARC", crop: null,
        elevation: { direction: "north", origin: [0, 3, -15], farClip: 60 },
        createdAt: now, updatedAt: now,
      },
      {
        id: "section-a", kind: "section", name: "Section A-A", scale: 50,
        discipline: "ARC", crop: null,
        section: { cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right", top: 6, bottom: -1, farClip: 30 },
        createdAt: now, updatedAt: now,
      },
    ],
    sheets: [
      sheet("sheet-a101", "A-101", "Level 0 Plan", "plan-level-0", "plan", "1:100"),
      sheet("sheet-a102", "A-102", "Level 1 Plan", "plan-level-1", "plan", "1:100"),
      sheet("sheet-a201", "A-201", "Section and Elevation", "section-a", "section", "1:50"),
    ],
  };
}
