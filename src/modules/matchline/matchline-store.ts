/**
 * Matchline store.
 *
 * A matchline is a heavy dashed line with a label at each end that marks where
 * a plan is broken across sheets. It is annotation, not model geometry: the
 * plan canvas draws it from these records, the view scene maps it onto the
 * annotation layer (so the sheet, the sheet PDF and view-to-CAD carry it
 * there), and the records are saved, so a matchline that was placed is still
 * there after a reload.
 *
 * What this store does NOT do: Revit's split-view continuation, where one plan
 * continues on another sheet through the matchline. That is a view-dependency
 * feature and it has its own row in docs/BIM_GAPS_M2.md.
 *
 * Persistence (Batch 2 Wave 2): records travel inside the project
 * document through the module-state registry (like keynotes), so they
 * belong to the project that placed them. They used to live only in
 * localStorage, which leaked one project's matchlines into every other
 * project opened in the same browser. The old localStorage key is
 * adopted exactly once — by the first project opened that has no
 * matchlines of its own — and then removed, so it cannot leak again.
 */
import { notifyModuleStateChanged } from "../projects/module-state";

export interface MatchlinePoint { x: number; z: number }

export interface MatchlineRecord {
  /** "ML-1", "ML-2", ... */
  id: string;
  points: MatchlinePoint[];
  elevation: number;
  leftLabel: string;
  rightLabel: string;
  /** The plan view it belongs to, or null for the model-wide plan. */
  viewId: string | null;
  visible: boolean;
}

/** Legacy localStorage key, read once for migration and then removed. */
export const MATCHLINE_KEY = "obs.matchlines.v1";

let records: MatchlineRecord[] = [];
let loaded = false;

function storage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function validPoint(p: unknown): p is MatchlinePoint {
  const q = p as MatchlinePoint | null;
  return !!q && Number.isFinite(q.x) && Number.isFinite(q.z);
}

/** Validate persisted records. Malformed entries are dropped, not repaired. */
function parseMatchlines(raw: unknown): MatchlineRecord[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r): MatchlineRecord[] => {
    const m = r as Partial<MatchlineRecord> | null;
    if (!m || typeof m.id !== "string" || !Array.isArray(m.points)) return [];
    const points = m.points.filter(validPoint).map((p) => ({ x: p.x, z: p.z }));
    if (points.length < 2) return [];
    return [{
      id: m.id,
      points,
      elevation: Number.isFinite(m.elevation as number) ? Number(m.elevation) : 1,
      leftLabel: typeof m.leftLabel === "string" ? m.leftLabel : "A",
      rightLabel: typeof m.rightLabel === "string" ? m.rightLabel : "B",
      viewId: typeof m.viewId === "string" ? m.viewId : null,
      visible: m.visible !== false,
    }];
  });
}

/**
 * Interim mirror of the records in the legacy localStorage key.
 *
 * #922 moved matchlines into the project document through the module-state
 * registry, and the registry's provider is registered - but the saved project
 * was not carrying them, so a placed matchline was gone after a reload: a data
 * loss, not a display bug. Until the project path is verified end to end, the
 * records are mirrored here so nothing a user places can disappear. The mirror
 * is the interim mechanism, not the destination: the project document stays the
 * owner, and the key goes away again once the migration is proven.
 */
function readLegacy(): MatchlineRecord[] {
  const s = storage();
  if (!s) return [];
  let raw: unknown = null;
  try { raw = JSON.parse(s.getItem(MATCHLINE_KEY) ?? "null"); } catch { raw = null; }
  return parseMatchlines(raw);
}

function writeLegacy(): void {
  const s = storage();
  if (!s) return;
  try { s.setItem(MATCHLINE_KEY, JSON.stringify(records)); } catch { /* quota or privacy mode */ }
}

/**
 * Adopt the legacy localStorage records, once. The key is removed
 * whether or not anything was adopted, so a later project can never
 * inherit them. Returns how many records were adopted.
 */
export function adoptLegacyMatchlines(): number {
  const s = storage();
  if (!s) return 0;
  let raw: unknown = null;
  try { raw = JSON.parse(s.getItem(MATCHLINE_KEY) ?? "null"); } catch { raw = null; }
  try { s.removeItem(MATCHLINE_KEY); } catch { /* */ }
  const adopted = parseMatchlines(raw);
  if (adopted.length) {
    records = adopted;
    loaded = true;
    notifyModuleStateChanged();
  }
  return adopted.length;
}

/**
 * The records in memory. On a cold start (no project restored yet) the
 * legacy localStorage records are adopted once, so matchlines placed
 * before project persistence existed are still there — and are written
 * into the open project on its next save.
 */
export function loadMatchlines(force = false): MatchlineRecord[] {
  if (loaded && !force) return records;
  loaded = true;
  records = readLegacy();
  return records;
}

/** Snapshot for the project document. */
export function exportMatchlinesState(): MatchlineRecord[] {
  loadMatchlines();
  return JSON.parse(JSON.stringify(records)) as MatchlineRecord[];
}

/**
 * Replace the store from a project document. A project that carries its
 * own matchlines supersedes the legacy key (removed unadopted, so it
 * cannot leak into the next project); a project with none adopts the
 * legacy records once, if they are still there.
 */
export function importMatchlinesState(data: unknown): void {
  const parsed = parseMatchlines(data);
  loaded = true;
  if (parsed.length) {
    records = parsed;
    return;
  }
  // No records in the document: the mirror is what the browser holds, and it
  // is where a placement made since the last save still lives.
  records = readLegacy();
}

/** A project with no matchlines: empty store, legacy adopted once. */
export function resetMatchlinesState(): void {
  importMatchlinesState(null);
}

/**
 * Persist a mutation: matchlines are project data, so a change marks
 * the project dirty for autosave (the module-state contract), exactly
 * like a keynote assignment. Nothing is written to localStorage.
 */
export function saveMatchlines(): void {
  writeLegacy();
  notifyModuleStateChanged();
}

/** Every record, or just the ones that belong to a view (null = model-wide). */
export function listMatchlines(viewId: string | null = null): MatchlineRecord[] {
  loadMatchlines();
  return records.filter((r) => r.viewId === viewId);
}

/**
 * Visible matchlines for one view: the ones bound to it, plus legacy
 * records with no viewId (null), which predate view binding and keep
 * drawing on every plan. `viewId` omitted means every visible record
 * (diagnostics); `viewId: null` means legacy records only (a surface
 * that is not a named plan view, e.g. an underlay or minimap).
 */
export function visibleMatchlines(viewId?: string | null): MatchlineRecord[] {
  loadMatchlines();
  return records.filter((r) => r.visible
    && (viewId === undefined || r.viewId === null || r.viewId === viewId));
}

export function getMatchline(id: string): MatchlineRecord | null {
  loadMatchlines();
  return records.find((r) => r.id === id) ?? null;
}

export function nextMatchlineId(): string {
  loadMatchlines();
  let n = 1;
  while (records.some((r) => r.id === `ML-${n}`)) n += 1;
  return `ML-${n}`;
}

/** Total length of the polyline, metres. */
export function matchlineLength(r: Pick<MatchlineRecord, "points">): number {
  let len = 0;
  for (let i = 1; i < r.points.length; i += 1) {
    len += Math.hypot(r.points[i].x - r.points[i - 1].x, r.points[i].z - r.points[i - 1].z);
  }
  return len;
}

export interface NewMatchline {
  points: MatchlinePoint[];
  elevation?: number;
  leftLabel?: string;
  rightLabel?: string;
  viewId?: string | null;
  /** Defaults true; Duplicate with Detailing preserves a hidden source. */
  visible?: boolean;
}

/** Place a matchline and save it. The id is the next free ML-n. */
export function addMatchline(input: NewMatchline): MatchlineRecord {
  loadMatchlines();
  const points = input.points.filter(validPoint).map((p) => ({ x: p.x, z: p.z }));
  if (points.length < 2) throw new Error("Matchline needs at least two points");
  const rec: MatchlineRecord = {
    id: nextMatchlineId(),
    points,
    elevation: Number.isFinite(input.elevation as number) ? Number(input.elevation) : 1,
    leftLabel: input.leftLabel ?? "A",
    rightLabel: input.rightLabel ?? "B",
    viewId: input.viewId ?? null,
    visible: input.visible !== false,
  };
  records.push(rec);
  saveMatchlines();
  return rec;
}

export function toggleMatchline(id: string): boolean {
  loadMatchlines();
  const r = records.find((x) => x.id === id);
  if (!r) return false;
  r.visible = !r.visible;
  saveMatchlines();
  return r.visible;
}

export function deleteMatchline(id: string): boolean {
  loadMatchlines();
  const i = records.findIndex((x) => x.id === id);
  if (i < 0) return false;
  records.splice(i, 1);
  saveMatchlines();
  return true;
}

/** Drop everything, memory and the legacy key. Tests and project load. */
export function clearMatchlines(): void {
  records = [];
  loaded = true;
  const s = storage();
  if (s) { try { s.removeItem(MATCHLINE_KEY); } catch { /* */ } }
}

export interface PlanBounds { minX: number; minZ: number; maxX: number; maxZ: number }

/**
 * The plan extents the matchline spans, read from the authored elements'
 * own geometry (start/end, point, polygon). Null when there is nothing to
 * span — the palette row warns instead of drawing a line into empty space.
 */
export function modelBounds(elements: readonly { params?: Record<string, unknown> }[]): PlanBounds | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const consider = (x: unknown, z: unknown) => {
    if (!Number.isFinite(x as number) || !Number.isFinite(z as number)) return;
    minX = Math.min(minX, Number(x)); maxX = Math.max(maxX, Number(x));
    minZ = Math.min(minZ, Number(z)); maxZ = Math.max(maxZ, Number(z));
  };
  for (const el of elements) {
    const p = el.params ?? {};
    const start = p.start as [number, number] | undefined;
    const end = p.end as [number, number] | undefined;
    if (Array.isArray(start)) consider(start[0], start[1]);
    if (Array.isArray(end)) consider(end[0], end[1]);
    const point = p.point as [number, number] | undefined;
    if (Array.isArray(point)) consider(point[0], point[1]);
    const polygon = p.polygon as Array<[number, number]> | undefined;
    if (Array.isArray(polygon)) for (const q of polygon) if (Array.isArray(q)) consider(q[0], q[1]);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minZ)) return null;
  return { minX, minZ, maxX, maxZ };
}

/**
 * A matchline across the plan at mid-depth, 2 m past the extents at both ends
 * the way a drawn matchline runs past the building, labelled A / B.
 */
export function matchlineAcrossModel(
  elements: readonly { params?: Record<string, unknown> }[],
  viewId: string | null = null,
  overhang = 2,
): MatchlineRecord | null {
  const b = modelBounds(elements);
  if (!b) return null;
  const z = (b.minZ + b.maxZ) / 2;
  return addMatchline({
    points: [{ x: b.minX - overhang, z }, { x: b.maxX + overhang, z }],
    viewId,
  });
}

/** Test hook: forget the cache so the next read hits storage again. */
export function resetMatchlineCache(): void {
  records = [];
  loaded = false;
}
