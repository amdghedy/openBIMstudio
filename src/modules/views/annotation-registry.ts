/**
 * Annotation canonical registry — Batch 2b item (8), bounded step.
 *
 * The map (verified in code, 2026-12-22 tree):
 *
 * Two record populations draw additively in buildAnnotationLayer
 * (annotation-layer.ts); they are NOT two copies of one record:
 *
 *  - Canonical store (views/annotations.ts + detail-items.ts), written
 *    by the Views-panel tools (views/tools.ts): dimensions (Reference-
 *    based), tags (Reference + offsetMm), text notes, section callouts,
 *    detail callouts, detail items. Persisted as
 *    ProjectDoc.annotations (SerializedAnnotations, annotation-store.ts)
 *    — NOT inside DocumentationSnapshot, which carries views /
 *    templates / revisions / schedules only.
 *  - Plan Workspace store (features/plan-view-panel.ts module arrays
 *    planDims / planTags / planNotes / planCallouts), written only by
 *    that panel (~31 push sites, selection/drag hold object identity,
 *    undo is JSON snapshots of the arrays): dimensions incl. spot
 *    elevation/coordinate/slope styles, chains, ordinate, angular/arc
 *    (boundary refs + stored points), tags (x/z + elementId + mode),
 *    notes, section callouts. Persisted as ProjectDoc.planDimensions +
 *    ProjectDoc.planAnnotations, exposed to sheets/PDF through
 *    plan-annotation-source's provider.
 *
 * Already single-record (no second copy anywhere): detail callouts,
 * detail items (incl. drafting dimensions, view references, north
 * arrows, break lines, repeating detail), elevation markers (derived
 * from ViewDefs), regions, keynote assignments, revision clouds,
 * matchlines. The Plan Workspace draws the canonical detail callouts /
 * detail items directly.
 *
 * Still dual-population: dimensions (incl. spots), tags, text notes,
 * section callouts. A full record conversion is NOT safe in one batch:
 * the shapes are incompatible (canonical Reference vs plan boundary
 * ref + stored geometry + spot bindings; canonical tag offset vs plan
 * x/z+mode), and the Plan Workspace canvas does not draw canonical
 * dimensions/notes/callouts at all — moving plan records into the
 * canonical store would make them vanish from the canvas they were
 * placed on. That conversion needs the panel rewired onto the
 * canonical store (or taught to draw it), which is the named remainder.
 *
 * What this module does instead — the foundation that conversion will
 * stand on, live-wired at save / load / duplicate:
 *  1. One registry view over both populations (collectAnnotationRegistry)
 *     with per-origin/per-kind counts and a divergence report:
 *     missing ids, duplicate ids in one store, the same kind+id in
 *     both stores, the same section cut recorded in both stores
 *     (drawn twice), records bound to unknown views.
 *  2. Lossless migration (migrateAnnotationCollections): every input
 *     record comes out exactly once, verbatim except identity repair —
 *     missing ids stamped deterministically from content (stable
 *     across save/load, unlike a random stamp), duplicate ids rekeyed
 *     deterministically from the second occurrence on, cross-store
 *     id collisions rekeyed on the plan side. Counts in = counts out;
 *     every repair is reported. Idempotent.
 *
 * Pure: no DOM, no store access. Callers pass plain collections.
 */

export type AnnotationOrigin = "canonical" | "plan-workspace";

export type RegistryAnnotationKind =
  | "dimension" | "tag" | "note"
  | "section-callout" | "detail-callout" | "detail-item";

export interface CanonicalAnnotationCollections {
  dimensions?: readonly unknown[];
  tags?: readonly unknown[];
  notes?: readonly unknown[];
  callouts?: readonly unknown[];
  detailCallouts?: readonly unknown[];
  detailItems?: readonly unknown[];
}

export interface PlanAnnotationCollections {
  /** Plan Workspace dims; `dimensions` accepted as an alias. */
  dims?: readonly unknown[];
  dimensions?: readonly unknown[];
  tags?: readonly unknown[];
  notes?: readonly unknown[];
  callouts?: readonly unknown[];
}

export interface AnnotationCollectionsInput {
  canonical?: CanonicalAnnotationCollections | null;
  plan?: PlanAnnotationCollections | null;
}

export interface UnifiedAnnotationRecord {
  /** `${origin}:${kind}:${id}` — unique once migration has run. */
  registryId: string;
  origin: AnnotationOrigin;
  kind: RegistryAnnotationKind;
  id: string | null;
  /** Bound view, or null for legacy unbound plan records. */
  viewId: string | null;
  record: unknown;
}

export type DivergenceIssueKind =
  | "missing-id"
  | "duplicate-id"
  | "cross-store-id"
  | "duplicate-section-marker"
  | "unknown-view"
  | "malformed-record";

export interface DivergenceIssue {
  kind: DivergenceIssueKind;
  origin?: AnnotationOrigin;
  annotationKind?: RegistryAnnotationKind;
  id?: string;
  viewId?: string | null;
  count: number;
  detail: string;
}

export interface AnnotationCounts {
  total: number;
  canonical: number;
  planWorkspace: number;
  byKind: Record<RegistryAnnotationKind, number>;
  /** Legacy plan records with no viewId (draw in every plan). */
  unboundPlan: number;
}

export interface AnnotationRegistry {
  records: UnifiedAnnotationRecord[];
  counts: AnnotationCounts;
  issues: DivergenceIssue[];
}

const KIND_KEYS: Array<{
  kind: RegistryAnnotationKind;
  canonicalKey: keyof CanonicalAnnotationCollections;
  planKey?: keyof PlanAnnotationCollections;
}> = [
  { kind: "dimension", canonicalKey: "dimensions", planKey: "dims" },
  { kind: "tag", canonicalKey: "tags", planKey: "tags" },
  { kind: "note", canonicalKey: "notes", planKey: "notes" },
  { kind: "section-callout", canonicalKey: "callouts", planKey: "callouts" },
  { kind: "detail-callout", canonicalKey: "detailCallouts" },
  { kind: "detail-item", canonicalKey: "detailItems" },
];

/** Id prefixes, matching each store's existing stamping convention. */
const ID_PREFIX: Record<AnnotationOrigin, Record<RegistryAnnotationKind, string>> = {
  canonical: {
    dimension: "dim", tag: "tag", note: "note",
    "section-callout": "callout", "detail-callout": "detail-callout",
    "detail-item": "detail-item",
  },
  "plan-workspace": {
    dimension: "plan-dim", tag: "plan-tag", note: "plan-note",
    "section-callout": "plan-callout", "detail-callout": "plan-detail-callout",
    "detail-item": "plan-detail-item",
  },
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function recordId(rec: unknown): string | null {
  return isRecord(rec) && typeof rec.id === "string" && rec.id ? rec.id : null;
}

function recordViewId(rec: unknown): string | null {
  return isRecord(rec) && typeof rec.viewId === "string" && rec.viewId
    ? rec.viewId : null;
}

function planDims(plan: PlanAnnotationCollections): readonly unknown[] {
  return plan.dims ?? plan.dimensions ?? [];
}

function emptyCounts(): AnnotationCounts {
  return {
    total: 0, canonical: 0, planWorkspace: 0, unboundPlan: 0,
    byKind: {
      dimension: 0, tag: 0, note: 0,
      "section-callout": 0, "detail-callout": 0, "detail-item": 0,
    },
  };
}

/**
 * One registry over both populations + the divergence report. The
 * guard contract: after migrateAnnotationCollections, `issues` must
 * be empty (except unknown-view, which migration deliberately keeps —
 * an orphaned record is project data, never dropped to make the
 * report clean).
 */
export function collectAnnotationRegistry(
  input: AnnotationCollectionsInput,
  options: { knownViewIds?: ReadonlySet<string> } = {},
): AnnotationRegistry {
  const records: UnifiedAnnotationRecord[] = [];
  const counts = emptyCounts();
  const issues: DivergenceIssue[] = [];

  const push = (
    origin: AnnotationOrigin,
    kind: RegistryAnnotationKind,
    list: readonly unknown[],
  ): void => {
    for (const record of list) {
      const id = recordId(record);
      const viewId = recordViewId(record);
      records.push({
        registryId: `${origin}:${kind}:${id ?? "(missing-id)"}`,
        origin, kind, id, viewId, record,
      });
      counts.total += 1;
      counts.byKind[kind] += 1;
      if (origin === "canonical") counts.canonical += 1;
      else {
        counts.planWorkspace += 1;
        if (!viewId) counts.unboundPlan += 1;
      }
      if (!isRecord(record)) {
        issues.push({
          kind: "malformed-record", origin, annotationKind: kind,
          viewId, count: 1,
          detail: `${origin} ${kind} entry is not an object — kept verbatim, never dropped`,
        });
      } else if (!id) {
        issues.push({
          kind: "missing-id", origin, annotationKind: kind,
          viewId, count: 1,
          detail: `${origin} ${kind} record has no id — per-view hiding and duplicate cloning cannot key on it`,
        });
      }
      if (viewId && options.knownViewIds && !options.knownViewIds.has(viewId)) {
        issues.push({
          kind: "unknown-view", origin, annotationKind: kind,
          id: id ?? undefined, viewId, count: 1,
          detail: `${origin} ${kind} ${id ?? "(no id)"} is bound to unknown view ${viewId} — kept, not dropped`,
        });
      }
    }
  };

  const canonical = input.canonical ?? {};
  const plan = input.plan ?? {};
  for (const { kind, canonicalKey, planKey } of KIND_KEYS) {
    push("canonical", kind, canonical[canonicalKey] ?? []);
    if (planKey) {
      push("plan-workspace", kind, planKey === "dims" ? planDims(plan) : plan[planKey] ?? []);
    }
  }

  // Duplicate id inside one store+kind: hiding/cloning key on the id,
  // so two records sharing one act as one (the duplicate-with-
  // detailing clone used to create exactly this on the plan side).
  const byOriginKindId = new Map<string, UnifiedAnnotationRecord[]>();
  const byKindId = new Map<string, UnifiedAnnotationRecord[]>();
  for (const r of records) {
    if (!r.id) continue;
    const a = `${r.origin}:${r.kind}:${r.id}`;
    byOriginKindId.set(a, [...(byOriginKindId.get(a) ?? []), r]);
    const b = `${r.kind}:${r.id}`;
    byKindId.set(b, [...(byKindId.get(b) ?? []), r]);
  }
  for (const group of byOriginKindId.values()) {
    if (group.length < 2) continue;
    const r = group[0];
    issues.push({
      kind: "duplicate-id", origin: r.origin, annotationKind: r.kind,
      id: r.id ?? undefined, count: group.length,
      detail: `${group.length} ${r.origin} ${r.kind} records share id ${r.id}`,
    });
  }
  for (const group of byKindId.values()) {
    const origins = new Set(group.map((r) => r.origin));
    if (origins.size < 2) continue;
    const r = group[0];
    issues.push({
      kind: "cross-store-id", annotationKind: r.kind,
      id: r.id ?? undefined, count: group.length,
      detail: `${r.kind} id ${r.id} exists in both the canonical and plan-workspace stores`,
    });
  }

  // The same section cut recorded in both stores draws twice (the
  // canonical "Section A" plus the plan "A"). Identity of a cut is
  // its linked section view on the same parent view; unlinked legacy
  // markers cannot be proven the same cut and are not flagged.
  const markers = new Map<string, UnifiedAnnotationRecord[]>();
  for (const r of records) {
    if (r.kind !== "section-callout" || !isRecord(r.record)) continue;
    const linked = r.record.linkedViewId;
    if (typeof linked !== "string" || !linked) continue;
    const key = `${r.viewId ?? ""}:${linked}`;
    markers.set(key, [...(markers.get(key) ?? []), r]);
  }
  for (const [key, group] of markers) {
    if (new Set(group.map((r) => r.origin)).size < 2) continue;
    issues.push({
      kind: "duplicate-section-marker", annotationKind: "section-callout",
      viewId: group[0].viewId, count: group.length,
      detail: `section cut ${key} is recorded in both stores and draws twice`,
    });
  }

  return { records, counts, issues };
}

/** Stable JSON (sorted keys) so a content hash survives key reordering. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "undefined";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

/** FNV-1a 32-bit, hex. Identity repair only — not a security hash. */
function contentHash(value: unknown): string {
  const s = stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

let cloneSeq = 0;
/** Fresh id for a cloned record, in the origin store's convention. */
export function freshAnnotationCloneId(
  origin: AnnotationOrigin,
  kind: RegistryAnnotationKind,
): string {
  cloneSeq += 1;
  return `${ID_PREFIX[origin][kind]}-${Date.now().toString(36)}-`
    + `${cloneSeq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export interface AnnotationMigrationReport {
  input: AnnotationCounts;
  output: AnnotationCounts;
  /** Records that had no id and were stamped deterministically. */
  stamped: number;
  /** Records whose id collided and were rekeyed (2nd occurrence on). */
  rekeyed: number;
  /** One line per repair / kept anomaly. Nothing is dropped silently. */
  issues: string[];
}

export interface MigratedAnnotationCollections {
  canonical: Required<{ [K in keyof CanonicalAnnotationCollections]: unknown[] }>;
  plan: { dims: unknown[]; tags: unknown[]; notes: unknown[]; callouts: unknown[] };
  report: AnnotationMigrationReport;
}

function deepClone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Lossless identity migration over both populations. Every input
 * record appears exactly once in the output, verbatim except:
 *  - missing id  -> deterministic content-derived stamp
 *    (`<prefix>-legacy-<hash>`, `-2`, `-3`… for identical records);
 *  - duplicate id in one store+kind -> occurrences after the first
 *    rekeyed `<id>-dup-<hash>` (the first keeps the id, so existing
 *    per-view hidden keys still name it);
 *  - same kind+id in both stores -> the plan record rekeyed
 *    `<id>-pw-<hash>` (canonical keeps the id: its hidden keys and
 *    selection refs are the older contract).
 * Malformed (non-object) entries are kept verbatim and reported.
 * Idempotent: migrating the output stamps/rekeys nothing.
 */
export function migrateAnnotationCollections(
  input: AnnotationCollectionsInput,
): MigratedAnnotationCollections {
  const before = collectAnnotationRegistry(input);
  const issues: string[] = [];
  let stamped = 0;
  let rekeyed = 0;

  const canonicalIn = input.canonical ?? {};
  const planIn = input.plan ?? {};
  const canonical: MigratedAnnotationCollections["canonical"] = {
    dimensions: deepClone([...(canonicalIn.dimensions ?? [])]),
    tags: deepClone([...(canonicalIn.tags ?? [])]),
    notes: deepClone([...(canonicalIn.notes ?? [])]),
    callouts: deepClone([...(canonicalIn.callouts ?? [])]),
    detailCallouts: deepClone([...(canonicalIn.detailCallouts ?? [])]),
    detailItems: deepClone([...(canonicalIn.detailItems ?? [])]),
  };
  const plan: MigratedAnnotationCollections["plan"] = {
    dims: deepClone([...planDims(planIn)]),
    tags: deepClone([...(planIn.tags ?? [])]),
    notes: deepClone([...(planIn.notes ?? [])]),
    callouts: deepClone([...(planIn.callouts ?? [])]),
  };

  const lists: Array<{
    origin: AnnotationOrigin;
    kind: RegistryAnnotationKind;
    list: unknown[];
  }> = [
    { origin: "canonical", kind: "dimension", list: canonical.dimensions },
    { origin: "canonical", kind: "tag", list: canonical.tags },
    { origin: "canonical", kind: "note", list: canonical.notes },
    { origin: "canonical", kind: "section-callout", list: canonical.callouts },
    { origin: "canonical", kind: "detail-callout", list: canonical.detailCallouts },
    { origin: "canonical", kind: "detail-item", list: canonical.detailItems },
    { origin: "plan-workspace", kind: "dimension", list: plan.dims },
    { origin: "plan-workspace", kind: "tag", list: plan.tags },
    { origin: "plan-workspace", kind: "note", list: plan.notes },
    { origin: "plan-workspace", kind: "section-callout", list: plan.callouts },
  ];

  // Pass 1: stamp missing ids deterministically. Identical records
  // hash alike; the occurrence suffix keeps them distinct, and the
  // same input always stamps the same ids (save/load stable).
  const usedByOriginKind = new Map<string, Set<string>>();
  const usedFor = (origin: AnnotationOrigin, kind: RegistryAnnotationKind): Set<string> => {
    const key = `${origin}:${kind}`;
    let set = usedByOriginKind.get(key);
    if (!set) { set = new Set(); usedByOriginKind.set(key, set); }
    return set;
  };
  for (const { origin, kind, list } of lists) {
    for (const rec of list) {
      const id = recordId(rec);
      if (id) usedFor(origin, kind).add(id);
    }
  }
  for (const { origin, kind, list } of lists) {
    const used = usedFor(origin, kind);
    for (const rec of list) {
      if (!isRecord(rec)) {
        issues.push(`kept a malformed ${origin} ${kind} entry verbatim (not an object)`);
        continue;
      }
      if (recordId(rec)) continue;
      const base = `${ID_PREFIX[origin][kind]}-legacy-${contentHash(rec)}`;
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      rec.id = id;
      used.add(id);
      stamped += 1;
      issues.push(`stamped missing id on ${origin} ${kind}: ${id}`);
    }
  }

  // Pass 2: duplicate ids within one store+kind — first keeps it.
  for (const { origin, kind, list } of lists) {
    const seen = new Set<string>();
    const used = usedFor(origin, kind);
    for (const rec of list) {
      const id = recordId(rec);
      if (!id || !isRecord(rec)) continue;
      if (!seen.has(id)) { seen.add(id); continue; }
      const base = `${id}-dup-${contentHash(rec)}`;
      let next = base;
      for (let n = 2; used.has(next); n++) next = `${base}-${n}`;
      rec.id = next;
      used.add(next);
      seen.add(next);
      rekeyed += 1;
      issues.push(`rekeyed duplicate ${origin} ${kind} id ${id} -> ${next}`);
    }
  }

  // Pass 3: same kind+id in both stores — plan side rekeys.
  const canonicalIds = new Map<RegistryAnnotationKind, Set<string>>();
  for (const { origin, kind, list } of lists) {
    if (origin !== "canonical") continue;
    canonicalIds.set(kind, new Set(list.map(recordId).filter((x): x is string => !!x)));
  }
  for (const { origin, kind, list } of lists) {
    if (origin !== "plan-workspace") continue;
    const canon = canonicalIds.get(kind);
    if (!canon) continue;
    const used = usedFor(origin, kind);
    for (const rec of list) {
      const id = recordId(rec);
      if (!id || !isRecord(rec) || !canon.has(id)) continue;
      const base = `${id}-pw-${contentHash(rec)}`;
      let next = base;
      for (let n = 2; used.has(next) || canon.has(next); n++) next = `${base}-${n}`;
      rec.id = next;
      used.add(next);
      rekeyed += 1;
      issues.push(`rekeyed cross-store ${kind} id ${id} on the plan side -> ${next}`);
    }
  }

  const after = collectAnnotationRegistry({ canonical, plan });
  return {
    canonical,
    plan,
    report: {
      input: before.counts,
      output: after.counts,
      stamped,
      rekeyed,
      issues,
    },
  };
}
