/**
 * Schedule generator v2.
 *
 * New in this revision:
 *   • Formula columns (evaluated per row via schedule-formula.ts)
 *   • Live quantities — Area/Volume/Length pulled from getElementTriangles
 *   • Live cost — Cost item, unit rate, and line cost resolved per row
 *   • Multi-level grouping with subtotals
 *   • Conditional formatting rule application (returns hints to the panel)
 *   • Aggregate formulas via [SUM], [AVG], [COUNT] over group scope
 */
import * as THREE from "three";
import { ctx } from "../../core/context";
import { getElements, getLevels } from "../../features/authoring";
import { getElementTriangles } from "../clash/geometry";
import { measureWallRun, type WallRunOpening } from "../cost/wall-quantity";
import { computeTakeoff, getRows as getTakeoffRows } from "../cost/quantities";
import { computeLine } from "../cost/cost";
import type { AuthoredElement } from "../projects/types";
import type {
  ScheduleColumn,
  ScheduleDefinition,
  ScheduleRow,
  ScheduleRun,
  GroupLevel,
} from "./schedule-types";
import { compileFormula, validateFormula } from "./schedule-formula";
import { summableColumnKeys } from "./schedule-totals";
import {
  resolveSortKeys,
  sortGroupKeys,
  sortScheduleRows,
  type ScheduleSortKey,
} from "./schedule-sort";
import {
  classificationRowValues,
  classificationGroup,
  UNCODED_LABEL,
} from "./schedule-classification";
import { getAssignments, listSystems } from "../classification";
import {
  AREA_SCHEDULE_CATEGORY,
  ROOM_SCHEDULE_CATEGORY,
  authoredCategories,
  authoredMatchesCategories,
  definitionCategories,
  ifcMatchesCategories,
} from "./schedule-category";
import {
  areaRowValues,
  attachImageColumns,
  attachParamColumns,
  collectParameterNames,
  isParamColumnKey,
  roomRowValues,
  type ParamSource,
} from "./schedule-fields";
import { applyScheduleFilters } from "./schedule-editor";
import { roomsStore } from "../rooms/rooms";
import {
  applyKeyDrivenValues,
  definitionKind,
  resolveKeyAssignment,
} from "./schedule-keys";
import {
  aggregateLayerRows,
  aggregateMaterialRows,
  elementPlanCentre,
  pointInPolygon,
  resolveElementMaterial,
  type LayerWallInput,
  type TakeoffElementInput,
} from "./schedule-takeoff";
import { elementMark } from "./schedule-writeback";
import { listSavedSchedules } from "./schedule-store";
import { ensureDefaultMaterials, listMaterials } from "../materials/materials";
import { getWallTypePreset } from "../architecture-depth/wall-types";

/* ═════════════════════════════════════════════════════════════════════════
   Geometry math (shared with quantities.ts)
   ═════════════════════════════════════════════════════════════════════════ */
function signedVolume(tris: Float32Array[]): number {
  let v = 0;
  for (const t of tris) {
    const ax = t[0], ay = t[1], az = t[2];
    const bx = t[3], by = t[4], bz = t[5];
    const cx = t[6], cy = t[7], cz = t[8];
    v += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(v);
}

function surfaceArea(tris: Float32Array[]): number {
  let s = 0;
  for (const t of tris) {
    const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
    const vx = t[6] - t[0], vy = t[7] - t[1], vz = t[8] - t[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    s += 0.5 * Math.hypot(nx, ny, nz);
  }
  return s;
}

function bboxSize(b: THREE.Box3): THREE.Vector3 {
  const v = new THREE.Vector3();
  b.getSize(v);
  return v;
}

/* ═════════════════════════════════════════════════════════════════════════
   Helpers
   ═════════════════════════════════════════════════════════════════════════ */
function shortCat(cat: string): string {
  return cat.replace(/^IFC/i, "").replace(/STANDARDCASE$/i, "") || cat;
}

function r3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

function levelNameForElevation(elevation: number): string {
  return `Level ${Math.max(0, Math.round(elevation / 3))}`;
}

/* ═════════════════════════════════════════════════════════════════════════
   Takeoff integration
   ═════════════════════════════════════════════════════════════════════════ */
let takeoffCache: Awaited<ReturnType<typeof computeTakeoff>> | null = null;
let takeoffCacheAt = 0;

async function ensureTakeoff(): Promise<void> {
  const now = Date.now();
  if (takeoffCache && now - takeoffCacheAt < 30_000) return;
  takeoffCache = await computeTakeoff();
  takeoffCacheAt = now;
}

function lookupTakeoff(key: string) {
  if (!takeoffCache) return null;
  return takeoffCache.find((r) => r.key === key) ?? null;
}

/* ═════════════════════════════════════════════════════════════════════════
   Authored rows
   ═════════════════════════════════════════════════════════════════════════ */
/**
 * Category membership lives in schedule-category.ts. The old inline map
 * returned true for every category it did not know, so most catalog
 * categories (Room Schedule included) listed the whole authored model.
 * Unmapped now means empty, never everything.
 */
function matchesCategories(
  el: AuthoredElement,
  categories: string[] | null,
): boolean {
  return authoredMatchesCategories(el, categories);
}

/**
 * Columns whose "param:<name>" values rows must carry: the visible
 * columns plus any parameter a filter tests. A filter on a parameter
 * that is not itself a column (the editor offers available fields,
 * not just current columns) must still read the real value, not
 * blank-on-every-row.
 */
function paramColumnsFor(def: ScheduleDefinition): ScheduleColumn[] {
  const cols = [...def.columns];
  for (const f of def.filters ?? []) {
    if (isParamColumnKey(f.field) && !cols.some((c) => c.key === f.field)) {
      cols.push({ key: f.field, header: f.field, format: "text" });
    }
  }
  return cols;
}

/** The project material library (defaults seeded on first use). */
function materialLibrary() {
  ensureDefaultMaterials();
  return listMaterials();
}

/**
 * Saved key schedules — the definitions that drive parameter values
 * on referencing elements. Read fresh each run so editing a key row
 * (which saves its definition) is reflected on the next regenerate.
 */
function savedKeyDefinitions(): ScheduleDefinition[] {
  try {
    return listSavedSchedules().filter((d) => definitionKind(d) === "key");
  } catch {
    return [];
  }
}

/** Parameter sources for an authored element, in precedence order. */
function authoredParamSources(el: AuthoredElement): ParamSource[] {
  return [
    el.properties ?? null,
    el.params as unknown as Record<string, unknown>,
    (el.ifc?.propertySets as Record<string, unknown> | undefined) ?? null,
    (el.ifc?.quantities as Record<string, unknown> | undefined) ?? null,
  ];
}

/** Display name for a room/area level; blank when it has no level. */
function spatialLevelName(record: { levelId: string | null }): string {
  if (!record.levelId) return "";
  const lvl = getLevels().find((l) => l.id === record.levelId);
  if (lvl) return lvl.name;
  // Fallback level ids (level-0, level-1, ...) when no datum levels exist.
  const m = /^level-(\d+)$/.exec(record.levelId);
  return m ? `Level ${m[1]}` : "";
}

/**
 * Rooms live in the rooms store, not the authored element list, so a
 * Room Schedule (IFCSPACE) — a multi-category schedule naming
 * IFCSPACE, and an all-elements schedule — must read them from
 * there. Without this the category fix alone would leave the Room
 * Schedule honestly empty instead of listing the actual rooms.
 */
function roomRows(
  def: ScheduleDefinition,
  categories: string[] | null,
): ScheduleRow[] {
  if (categories && !categories.includes(ROOM_SCHEDULE_CATEGORY)) return [];
  try { roomsStore.boot(); } catch { /* store already booted */ }
  const out: ScheduleRow[] = [];
  for (const room of roomsStore.listRooms()) {
    const level = spatialLevelName(room);
    if (def.levelName && level !== def.levelName) continue;
    const row: ScheduleRow = {
      id: `room:${room.id}`,
      source: "authored",
      values: roomRowValues(room, level),
      link: { kind: "room", authoredId: room.id },
    };
    attachParamColumns(row.values, paramColumnsFor(def), [
      room.properties ?? null,
      room as unknown as Record<string, unknown>,
    ]);
    attachImageColumns(row.values, def.columns, [
      room.properties ?? null,
      room as unknown as Record<string, unknown>,
    ]);
    if (def.useCostData) attachCost(row);
    out.push(row);
  }
  return out;
}

/**
 * Areas (Batch 7 Wave 1): Area records live beside rooms in the
 * rooms store. They schedule under the internal AREAS category
 * only — explicitly, or as one entry of a multi-category list.
 * They are deliberately NOT in the all-elements schedule: Revit's
 * multi-category schedules exclude rooms/areas, and gross-area
 * regions in a quantity takeoff would double-count floor area.
 * (Rooms stay in all-elements, as they have since Batch 0a.)
 * Authored "area" elements join via authoredCategories() instead.
 * Area creation has no click-to-place UI yet (Batch 3 deferral);
 * records created by any existing path (store API, import, colour
 * schemes) are reflected here as soon as they exist.
 */
function areaRows(
  def: ScheduleDefinition,
  categories: string[] | null,
): ScheduleRow[] {
  if (!categories || !categories.includes(AREA_SCHEDULE_CATEGORY)) return [];
  try { roomsStore.boot(); } catch { /* store already booted */ }
  const out: ScheduleRow[] = [];
  for (const area of roomsStore.listAreas()) {
    const level = spatialLevelName(area);
    if (def.levelName && level !== def.levelName) continue;
    const row: ScheduleRow = {
      id: `area:${area.id}`,
      source: "authored",
      values: areaRowValues(area, level),
      link: { kind: "area", authoredId: area.id },
    };
    attachParamColumns(row.values, paramColumnsFor(def), [
      area.properties ?? null,
      area as unknown as Record<string, unknown>,
    ]);
    attachImageColumns(row.values, def.columns, [
      area.properties ?? null,
      area as unknown as Record<string, unknown>,
    ]);
    if (def.useCostData) attachCost(row);
    out.push(row);
  }
  return out;
}

function authoredRow(
  el: AuthoredElement,
  def: ScheduleDefinition,
  keyDefs: readonly ScheduleDefinition[] = [],
): ScheduleRow {
  const p = el.params;
  const values: Record<string, string | number | null> = {
    // Mark is properties.Mark falling back to name — the same
    // resolution tags use (plan-tags tagLabel). Reading el.name
    // alone made a schedule disagree with the tag on the drawing
    // whenever a Mark was set, and write-back would have had two
    // sources to choose from.
    mark: elementMark(el),
    number: String((el.properties as any)?.number ?? el.name),
    name: el.name,
    type: p.doorPanel || p.windowPanel ? `${el.type} (${p.doorPanel ?? p.windowPanel})` : el.type,
    level: levelNameForElevation(p.elevation),
    // The element's schedule category (WALL, PUMP, DUCTSEGMENT, AREAS…)
    // — what a multi-category schedule's Category column must show.
    // Elements with no known category fall back to their internal
    // type, upper-cased, rather than a blank or an invented class.
    category: shortCat(authoredCategories(el)[0] ?? el.type.toUpperCase()),
    width: r3(
      p.width ??
        (p.start && p.end
          ? Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1])
          : 0),
    ),
    height: r3(p.height ?? 0),
    depth: r3(p.depth ?? 0),
    thickness: r3(p.thickness),
    elevation: r3(p.elevation),
    // Material resolves materialId through the library, like
    // material tags/graphics (Batch 7 Wave 3, audit 68): reading
    // only properties.material left every element assigned through
    // the materials dialog blank in schedules and takeoffs.
    material: resolveElementMaterial(el, materialLibrary()).name,
    fireRating: String((el.properties as any)?.fireRating ?? ""),
    panel: p.doorPanel ?? p.windowPanel ?? null,
    glazing: p.windowPanel ?? null,
    // properties.system is the field the router and the CSD rules use; the
    // schedule column keeps its name and reads it first, then the older field.
    systemType: String((el.properties as any)?.system ?? (el.properties as any)?.systemType ?? ""),
    department: String((el.properties as any)?.department ?? ""),
    occupancy: String((el.properties as any)?.occupancy ?? ""),
    areaType: String((el.properties as any)?.areaType ?? ""),
    scheme: String(
      (el.properties as any)?.scheme ?? (el.properties as any)?.areaScheme ?? "",
    ),
    count: 1,
  };

  // Classification (UniFormat II / Uniclass 2015 EF / OmniClass Table 21):
  // the element's first assigned code, its published title and the system
  // name — empty strings when the element carries no assignment.
  try {
    Object.assign(values, classificationRowValues(el.id, getAssignments(), listSystems()));
  } catch { /* classification optional */ }

  // Polygon elements (authored areas/rooms/slabs) carry their plan
  // outline in params.polygon: its shoelace area/perimeter are real
  // values, so an authored area does not schedule with a blank Area
  // when live quantities are off. Takeoff values below override.
  if (p.polygon && p.polygon.length >= 3) {
    let twice = 0;
    let perimeter = 0;
    for (let i = 0; i < p.polygon.length; i++) {
      const [x1, z1] = p.polygon[i];
      const [x2, z2] = p.polygon[(i + 1) % p.polygon.length];
      twice += x1 * z2 - x2 * z1;
      perimeter += Math.hypot(x2 - x1, z2 - z1);
    }
    values.area = r3(Math.abs(twice) / 2);
    values.perimeter = r3(perimeter);
  }

  // Live quantities — pull from the takeoff engine when enabled.
  // A zero takeoff value never overwrites a real polygon quantity:
  // authored areas/rooms have no mesh for the takeoff engine to
  // measure, so it reports 0 and the schedule printed Area 0.000
  // for a 21 m² area (found by the Batch 7 live proof).
  if (def.useLiveQuantities && takeoffCache) {
    const t = lookupTakeoff(`authored:${el.id}`);
    if (t) {
      if (t.length > 0 || values.length === undefined) values.length = t.length;
      if (t.area > 0 || values.area === undefined) values.area = t.area;
      if (t.volume > 0 || values.volume === undefined) values.volume = t.volume;
    }
  }

  // Arbitrary parameter fields ("param:<name>"): blank where the
  // element does not carry the parameter — never invented.
  attachParamColumns(values, paramColumnsFor(def), authoredParamSources(el));
  attachImageColumns(values, def.columns, authoredParamSources(el));

  // Key schedules (Batch 7 Wave 3): while a key is assigned, driven
  // parameters read from the key row, overriding the element's own
  // stored value. drivenKeys marks those cells read-only in the
  // panel with the reason.
  const assignment = resolveKeyAssignment(el.properties ?? null, keyDefs, (keyDef) =>
    authoredMatchesCategories(el, definitionCategories(keyDef)),
  );
  const drivenKeys = applyKeyDrivenValues(values, assignment);

  return {
    id: `authored:${el.id}`,
    source: "authored",
    values,
    link: { kind: "authored", authoredId: el.id },
    ...(Object.keys(drivenKeys).length ? { drivenKeys } : {}),
  };
}

/* ═════════════════════════════════════════════════════════════════════════
   IFC rows
   ═════════════════════════════════════════════════════════════════════════ */
interface IfcCacheEntry {
  ids: number[];
  categoryBy: Map<number, string>;
  meta: Map<number, Record<string, string>>;
  boxes: THREE.Box3[];
  matrix: THREE.Matrix4;
  name: string;
}
const ifcCache = new Map<string, IfcCacheEntry>();

async function buildIfcCache(modelId: string, model: any): Promise<void> {
  if (ifcCache.has(modelId)) return;

  let ids: number[] = [];
  let boxes: THREE.Box3[] = [];
  try {
    ids = ((await (model as any).getItemsIdsWithGeometry?.()) as number[]) ?? [];
    boxes = await (model as any).getBoxes(ids);
  } catch {
    ifcCache.set(modelId, {
      ids: [],
      categoryBy: new Map(),
      meta: new Map(),
      boxes: [],
      matrix: new THREE.Matrix4(),
      name: modelId,
    });
    return;
  }

  const categoryBy = new Map<number, string>();
  try {
    const cats = await (model as any).getItemsOfCategories([/.+/]);
    for (const [c, list] of Object.entries(cats ?? {})) {
      for (const id of (list as number[]) ?? []) categoryBy.set(id, c);
    }
  } catch {
    /* */
  }

  // Attributes — batch in chunks of 500.
  const meta = new Map<number, Record<string, string>>();
  const CHUNK = 500;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    try {
      const data = await (model as any).getItemsData(slice, {
        attributesDefault: false,
        attributes: ["Name", "ObjectType", "Tag", "Description", "PredefinedType", "FireRating"],
      });
      for (let j = 0; j < slice.length; j++) {
        const d = (data as any)?.[j] ?? {};
        const m: Record<string, string> = {};
        for (const k of Object.keys(d)) {
          const v = d[k]?.value ?? d[k];
          if (v != null && typeof v !== "object") m[k] = String(v);
        }
        meta.set(slice[j], m);
      }
    } catch {
      /* */
    }
  }

  try {
    model.object?.updateMatrixWorld?.(true);
  } catch {
    /* */
  }
  const matrix =
    (model.object?.matrixWorld?.clone?.() as THREE.Matrix4) ?? new THREE.Matrix4();

  ifcCache.set(modelId, {
    ids,
    categoryBy,
    meta,
    boxes,
    matrix,
    name: (model as any)?.name ?? modelId,
  });
}

export function clearIfcScheduleCache(): void {
  ifcCache.clear();
  takeoffCache = null;
  takeoffCacheAt = 0;
}

async function ifcRows(
  def: ScheduleDefinition,
  categories: string[] | null,
  signal?: { cancelled: boolean },
): Promise<ScheduleRow[]> {
  await ensureTakeoff();
  const out: ScheduleRow[] = [];

  for (const [modelId, model] of ctx.fragments.list) {
    if (signal?.cancelled) break;
    await buildIfcCache(modelId, model);
    const cache = ifcCache.get(modelId);
    if (!cache || !cache.ids.length) continue;

    for (let i = 0; i < cache.ids.length; i++) {
      if (signal?.cancelled) break;
      const id = cache.ids[i];
      const rawCat = cache.categoryBy.get(id) ?? "Other";
      if (!ifcMatchesCategories(rawCat, categories)) continue;

      const b = cache.boxes[i];
      if (!b || b.isEmpty()) continue;
      const world = b.clone().applyMatrix4(cache.matrix);
      const size = bboxSize(world);
      const meta = cache.meta.get(id) ?? {};
      const name = meta.Name ?? meta.ObjectType ?? meta.Tag ?? `#${id}`;

      const values: Record<string, string | number | null> = {
        mark: name,
        name,
        type: meta.ObjectType ?? shortCat(rawCat),
        level: null,
        category: shortCat(rawCat),
        width: r3(Math.max(size.x, size.z)),
        height: r3(size.y),
        depth: r3(Math.min(size.x, size.z)),
        thickness: r3(Math.min(size.x, size.z)),
        area: r3(2 * (size.x * size.y + size.x * size.z + size.y * size.z)),
        volume: r3(Math.abs(size.x * size.y * size.z)),
        fireRating: meta.FireRating ?? "",
        material: meta.Material ?? "",
        count: 1,
      };

      // Live quantities — prefer geometric extraction when triangles exist.
      if (def.useLiveQuantities) {
        try {
          const tris = getElementTriangles(model.object, id);
          if (tris && tris.length) {
            values.volume = r3(signedVolume(tris));
            values.area = r3(surfaceArea(tris));
            const diag = Math.hypot(size.x, size.y, size.z);
            values.length = r3(diag * 0.9);
          }
        } catch {
          /* fall back to bbox */
        }
      }

      // Parameter fields on IFC rows resolve from the attributes the
      // cache fetched (Name/ObjectType/Tag/Description/PredefinedType/
      // FireRating); anything else is blank, not guessed. Fetching
      // full property sets per row is a later wave's cost decision.
      attachParamColumns(values, paramColumnsFor(def), [meta]);
      attachImageColumns(values, def.columns, [meta]);

      out.push({
        id: `ifc:${modelId}:${id}`,
        source: "ifc",
        values,
        link: { kind: "ifc", modelId, localId: id },
      });
    }
  }
  return out;
}

/* ═════════════════════════════════════════════════════════════════════════
   Cost attachment
   ═════════════════════════════════════════════════════════════════════════ */
function attachCost(row: ScheduleRow): void {
  try {
    const line = computeLine({
      key: row.id,
      source: row.source === "ifc" ? "ifc" : "authored",
      label: String(row.values.name ?? ""),
      detail: "",
      count: Number(row.values.count ?? 1),
      length: Number(row.values.length ?? 0),
      area: Number(row.values.area ?? 0),
      volume: Number(row.values.volume ?? 0),
    } as any);
    if (line.item) {
      row.values.costItem = `${line.item.code} · ${line.item.name}`;
      row.values.unitRate = line.rate;
      row.values.lineCost = r3(line.lineCost);
    } else {
      row.values.costItem = "";
      row.values.unitRate = 0;
      row.values.lineCost = 0;
    }
  } catch {
    row.values.costItem = "";
    row.values.unitRate = 0;
    row.values.lineCost = 0;
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Formulas
   ═════════════════════════════════════════════════════════════════════════ */
type CompiledCol = { key: string; fn: ReturnType<typeof compileFormula> };

function compileFormulaColumns(def: ScheduleDefinition): CompiledCol[] {
  const out: CompiledCol[] = [];
  for (const col of def.columns) {
    if (col.format !== "formula") continue;
    if (!col.formula) continue;
    const v = validateFormula(col.formula);
    if (!v.ok) {
      console.warn(`[schedule] invalid formula for "${col.key}":`, v.error);
      continue;
    }
    out.push({ key: col.key, fn: compileFormula(col.formula) });
  }
  return out;
}

/**
 * Row values plus header aliases for formula references. Templates
 * and the editor write [Area], [Qty], [Total], [Has Name] — the
 * column HEADERS — while row values are keyed by column key (area,
 * count, lineCost, hasName). Without the aliases every such formula
 * silently read blank and produced 0. Keys win over a colliding
 * header; a header only fills a name no key carries.
 */
function formulaValues(
  def: ScheduleDefinition,
  row: ScheduleRow,
): Record<string, string | number | null> {
  const values: Record<string, string | number | null> = { ...row.values };
  for (const col of def.columns) {
    if (!(col.header in values) && col.key in row.values) {
      values[col.header] = row.values[col.key];
    }
  }
  return values;
}

/** Resolve an aggregate's [Header] to the column key it names. */
function aggregateKey(def: ScheduleDefinition, header: string): string {
  const col =
    def.columns.find((c) => c.key === header) ??
    def.columns.find((c) => c.header.toLowerCase() === header.toLowerCase());
  return col?.key ?? header;
}

/** Evaluate every formula column for every row, using group-scope aggregates.
 *  Columns evaluate in definition order, so a calculated field may
 *  reference an earlier calculated field. */
function evaluateFormulas(
  def: ScheduleDefinition,
  rows: ScheduleRow[],
  compiled: CompiledCol[],
): void {
  if (!compiled.length || !rows.length) return;

  for (const row of rows) {
    for (const { key, fn } of compiled) {
      const ctxAgg = {
        sum: (header: string) => aggregateOver(rows, aggregateKey(def, header), row, "sum"),
        avg: (header: string) => aggregateOver(rows, aggregateKey(def, header), row, "avg"),
        count: (header: string) => aggregateOver(rows, aggregateKey(def, header), row, "count"),
        min: (header: string) => aggregateOver(rows, aggregateKey(def, header), row, "min"),
        max: (header: string) => aggregateOver(rows, aggregateKey(def, header), row, "max"),
      };
      try {
        const v = fn({ values: formulaValues(def, row), aggregates: ctxAgg });
        row.values[key] = Number.isFinite(v) ? r3(v) : 0;
      } catch (err) {
        row.values[key] = 0;
      }
    }
  }
}

/**
 * Which columns a totals row may sum — policy lives in the pure module
 * schedule-totals.ts (unit-tested there); this generator only applies it.
 */

function aggregateOver(
  rows: ScheduleRow[],
  header: string,
  scopeRow: ScheduleRow,
  op: "sum" | "avg" | "count" | "min" | "max",
): number {
  // For now, aggregate over all rows of the same source-kind.
  // Group-scoped aggregation is a later enhancement.
  const sameKind = rows.filter((r) => !r.subtotal && r.source === scopeRow.source);
  const vals: number[] = [];
  for (const r of sameKind) {
    const v = headerValue(r, header);
    const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
    if (Number.isFinite(n)) vals.push(n);
  }
  if (!vals.length) return 0;
  switch (op) {
    case "sum": return vals.reduce((a, b) => a + b, 0);
    case "avg": return vals.reduce((a, b) => a + b, 0) / vals.length;
    case "count": return vals.length;
    case "min": return Math.min(...vals);
    case "max": return Math.max(...vals);
  }
}

function headerValue(row: ScheduleRow, header: string): string | number | null {
  if (header in row.values) return row.values[header];
  const lower = header.toLowerCase();
  for (const [k, v] of Object.entries(row.values)) {
    if (k.toLowerCase() === lower) return v;
  }
  return null;
}

/* ═════════════════════════════════════════════════════════════════════════
   Grouping
   ═════════════════════════════════════════════════════════════════════════ */
function bucketValue(value: any, bucket: GroupLevel["bucket"]): string | number {
  if (bucket === "thousands") {
    const n = parseFloat(String(value ?? ""));
    return Number.isFinite(n) ? Math.floor(n / 1000) * 1000 : "—";
  }
  if (bucket === "firstLetter") {
    const s = String(value ?? "");
    return s ? s[0].toUpperCase() : "—";
  }
  if (bucket === "ifcPrefix") {
    const s = String(value ?? "").replace(/^IFC/i, "");
    return s.slice(0, 4).toUpperCase() || "—";
  }
  if (bucket === "level") {
    return String(value ?? "—") || "—";
  }
  if (bucket === "classification") {
    const s = String(value ?? "").trim();
    return s || UNCODED_LABEL;
  }
  if (bucket === "classificationGroup" || bucket === "classificationSub") {
    const s = String(value ?? "").trim();
    if (!s) return UNCODED_LABEL;
    return classificationGroup(s, bucket === "classificationGroup" ? 2 : 3) || UNCODED_LABEL;
  }
  return String(value ?? "—") || "—";
}

/** Attach `groupPath` to each row based on the definition's group levels. */
function assignGroupPath(rows: ScheduleRow[], levels: GroupLevel[]): void {
  if (!levels.length) return;
  for (const row of rows) {
    const path: (string | number)[] = [];
    for (const lvl of levels) {
      const v = headerValue(row, lvl.key);
      path.push(bucketValue(v, lvl.bucket));
    }
    row.groupPath = path;
  }
}

/** Build subtotal rows per group level. Returns a new array with rows
 *  reordered by group and subtotal rows inserted. */
function buildGroupedRows(
  rows: ScheduleRow[],
  levels: GroupLevel[],
  numericColumns: string[],
  sortKeys: readonly ScheduleSortKey[] = [],
): ScheduleRow[] {
  if (!levels.length) return rows;

  const out: ScheduleRow[] = [];
  const recursion = (subset: ScheduleRow[], level: number, prefix: (string | number)[]) => {
    if (level >= levels.length) {
      for (const r of subset) out.push(r);
      return;
    }
    const buckets = new Map<string | number, ScheduleRow[]>();
    for (const r of subset) {
      const key = r.groupPath?.[level] ?? "—";
      const arr = buckets.get(key) ?? [];
      arr.push(r);
      buckets.set(key, arr);
    }
    // Group order follows the sort direction when a sort key names this
    // level's column (Revit Sorting/Grouping); other levels ascend.
    // Header/data/subtotal rows are emitted per bucket below, so flipping
    // bucket order keeps each subtotal attached to its own group.
    const sortedKeys = sortGroupKeys([...buckets.keys()], levels[level]!.key, sortKeys);

    for (const k of sortedKeys) {
      const group = buckets.get(k)!;
      // Emit a header row at this level (unless the level's header
      // toggle is off — data rows and footer still show).
      const headerRow: ScheduleRow = {
        id: `group:${prefix.concat(k).join("|")}`,
        source: "mixed",
        values: {},
        groupPath: prefix.concat(k),
        depth: level,
        subtotal: true,
      };
      const firstColKey = numericColumns[0] ? undefined : undefined;
      const labelCol = levels[level].key;
      headerRow.values[labelCol] = k;
      if (levels[level].header !== false) out.push(headerRow);

      // Recurse or emit data rows
      recursion(group, level + 1, prefix.concat(k));

      // Emit subtotal after this group if it's the last level or subtotal is on.
      const subtotalEnabled = levels[level].subtotal !== false;
      if (subtotalEnabled) {
        const subtotalRow: ScheduleRow = {
          id: `subtotal:${prefix.concat(k).join("|")}`,
          source: "mixed",
          values: {},
          groupPath: prefix.concat(k),
          depth: level,
          subtotal: true,
          subtotalValues: {},
        };
        for (const colKey of numericColumns) {
          let s = 0;
          for (const r of group) {
            const v = headerValue(r, colKey);
            const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
            if (Number.isFinite(n)) s += n;
          }
          subtotalRow.subtotalValues![colKey] = r3(s);
        }
        subtotalRow.values[levels[level].key] = `Subtotal · ${k}`;
        out.push(subtotalRow);
      }
    }
  };
  recursion(rows, 0, []);
  return out;
}

/* ═════════════════════════════════════════════════════════════════════════
   Key / material / embedded rows (Batch 7 Wave 3, audit 65/68)
   ═════════════════════════════════════════════════════════════════════════ */

/** Elements in a definition's category + level scope. */
function scopedElements(
  def: ScheduleDefinition,
  categories: string[] | null,
): AuthoredElement[] {
  return getElements().filter(
    (el) =>
      matchesCategories(el, categories) &&
      (!def.levelName ||
        levelNameForElevation(el.params.elevation) === def.levelName),
  );
}

/**
 * Key-schedule rows: one per key, driven values as stored, plus the
 * count of authored elements in scope referencing the key — the
 * number that tells the user what editing the row will move.
 */
function keyScheduleRows(
  def: ScheduleDefinition,
  categories: string[] | null,
): ScheduleRow[] {
  const cfg = def.keySchedule;
  if (!cfg) return [];
  const elements = scopedElements(def, categories);
  return cfg.keys.map((entry) => {
    const referencing = elements.filter((el) => {
      const raw = (el.properties as any)?.[cfg.keyParameter];
      return (
        typeof raw === "string" &&
        raw.trim().toLowerCase() === entry.name.toLowerCase()
      );
    }).length;
    const values: Record<string, string | number | null> = {
      key: entry.name,
      count: referencing,
    };
    for (const field of cfg.drivenFields) {
      values[`param:${field}`] = entry.values[field] ?? null;
    }
    return {
      id: `key:${entry.name}`,
      source: "authored" as const,
      values,
      keyName: entry.name,
    };
  });
}

/**
 * Material takeoff rows over authored elements in scope. Imported
 * IFC elements are excluded and the dialog says so: their material
 * is usually absent from the attribute cache, so including them
 * would bury the takeoff under a giant "(no material)" group that
 * says more about the cache than the model. Quantities come from
 * the takeoff engine (live quantities forced on for this kind);
 * layer rows, when enabled, are appended after the material rows
 * and excluded from grand totals by the caller.
 */
function materialTakeoffRows(
  def: ScheduleDefinition,
  categories: string[] | null,
): { rows: ScheduleRow[]; layerRows: ScheduleRow[] } {
  const library = materialLibrary();
  const elements = scopedElements(def, categories);
  const quantityDef = { ...def, useLiveQuantities: true };
  const inputs: TakeoffElementInput[] = elements.map((el) => {
    const row = authoredRow(el, quantityDef);
    const resolved = resolveElementMaterial(el, library);
    return {
      id: el.id,
      category: String(row.values.category ?? el.type.toUpperCase()),
      materialName: resolved.name,
      density: resolved.material?.density,
      area: typeof row.values.area === "number" ? row.values.area : null,
      volume: typeof row.values.volume === "number" ? row.values.volume : null,
    };
  });
  const rows = aggregateMaterialRows(inputs);

  let layerRows: ScheduleRow[] = [];
  if (def.materialTakeoff?.includeLayers) {
    const walls: LayerWallInput[] = [];
    const wallPeers = (selfId: string) => elements
      .filter((w) => w.id !== selfId && w.type === "wall" && w.params.start && w.params.end)
      .map((w) => ({
        a: [Number(w.params.start![0]), Number(w.params.start![1])] as [number, number],
        b: [Number(w.params.end![0]), Number(w.params.end![1])] as [number, number],
        thickness: Number(w.params.thickness ?? 0.2),
      }));
    for (const el of elements) {
      if (el.type !== "wall" || !el.params.start || !el.params.end) continue;
      const props = (el.properties ?? {}) as Record<string, unknown>;
      const layers =
        (typeof props.layers === "string" && props.layers) ||
        getWallTypePreset(String(props.wallTypeId ?? ""))?.layers ||
        null;
      if (!layers) continue;
      // One measurement, shared with the default quantity takeoff: the booked
      // run (centreline less any embedment into a peer), measured along the arc
      // when the wall is curved, with the hosted openings deducted from the face
      // area. The schedule used to multiply the trimmed chord by the height and
      // ignore the arc and the openings, so a curved wall or a wall with a door
      // booked a different area here than in the cost panel.
      const run = measureWallRun({
        start: [Number(el.params.start[0]), Number(el.params.start[1])],
        end: [Number(el.params.end[0]), Number(el.params.end[1])],
        thickness: Number(el.params.thickness ?? 0.2),
        height: Number(el.params.height ?? 0),
        elevation: Number(el.params.elevation ?? 0),
        arcHeight: Number((el.params as { arcHeight?: number }).arcHeight ?? 0),
        peers: wallPeers(el.id),
        hosted: elements as unknown as WallRunOpening[],
        id: el.id,
      });
      walls.push({
        id: el.id,
        // Layer rows are per face: a layer's volume is its own thickness times
        // one face, so the wall's two-face total must not be handed in here.
        faceArea: run.quantity.faceArea / 2,
        thickness: el.params.thickness ?? 0,
        layers,
      });
    }
    layerRows = aggregateLayerRows(walls, library);
  }
  return { rows, layerRows };
}

/**
 * Insert embedded sub-rows under their parent rows. Runs after
 * filtering/sorting/grouping/totals: embedded rows are detail
 * under a parent, never inputs to the parent schedule's maths.
 * Relations: "hosted" = children whose hostId is the parent
 * element; "in-room" = children whose plan centre lies inside the
 * parent room's boundary (and, when both levels are known, on the
 * room's level). Children are authored elements matching the
 * embedded category, built with the embedded columns.
 */
function insertEmbeddedRows(
  def: ScheduleDefinition,
  rows: ScheduleRow[],
  keyDefs: readonly ScheduleDefinition[],
): ScheduleRow[] {
  const embedded = def.embedded;
  if (!embedded) return rows;
  const childDef: ScheduleDefinition = {
    ...def,
    columns: embedded.columns,
    grouping: undefined,
    filters: undefined,
    embedded: undefined,
  };
  const allElements = getElements();
  const childrenFor = (parent: ScheduleRow): AuthoredElement[] => {
    let kids: AuthoredElement[] = [];
    if (embedded.relation === "hosted") {
      if (parent.link?.kind !== "authored" || !parent.link.authoredId) return [];
      kids = allElements.filter((el) => el.hostId === parent.link!.authoredId);
    } else {
      if (parent.link?.kind !== "room" || !parent.link.authoredId) return [];
      try { roomsStore.boot(); } catch { /* already booted */ }
      const room = roomsStore.getRoom(parent.link.authoredId);
      if (!room) return [];
      const roomLevel = spatialLevelName(room);
      kids = allElements.filter((el) => {
        const centre = elementPlanCentre(el.params as any);
        if (!centre || !pointInPolygon(centre, room.boundary)) return false;
        // Level check only when both sides name a level: an element
        // with no level datum still belongs by position alone.
        return !roomLevel ||
          levelNameForElevation(el.params.elevation) === roomLevel;
      });
    }
    return kids.filter((el) =>
      authoredMatchesCategories(
        el,
        embedded.category ? [embedded.category] : null,
      ),
    );
  };

  const out: ScheduleRow[] = [];
  for (const row of rows) {
    out.push(row);
    if (row.subtotal) continue;
    const kids = childrenFor(row);
    row.values.embeddedCount = kids.length;
    for (const kid of kids) {
      const child = authoredRow(kid, childDef, keyDefs);
      child.id = `embedded:${row.id}:${kid.id}`;
      child.embedded = true;
      child.parentId = row.id;
      child.depth = 1;
      out.push(child);
    }
  }
  return out;
}

/* ═════════════════════════════════════════════════════════════════════════
   Public
   ═════════════════════════════════════════════════════════════════════════ */
export interface RunScheduleOptions {
  signal?: { cancelled: boolean };
  onProgress?: (p: { phase: string; current: number; total: number }) => void;
}

export async function runSchedule(
  def: ScheduleDefinition,
  opts: RunScheduleOptions = {},
): Promise<ScheduleRun> {
  const onProg = opts.onProgress ?? (() => {});

  onProg({ phase: "Reading authored elements", current: 0, total: 3 });

  // Warm the take-off cache BEFORE building authored rows. authoredRow()
  // attaches live Length/Area/Volume from the cache; ensureTakeoff() used to
  // run only inside ifcRows() below, so on every cold run (>30 s since the
  // last one) authored rows were built while the cache was still null and
  // every geometry-derived column came out empty. First run of a wall
  // schedule showed no Length/Area/Volume at all; a re-run within 30 s
  // appeared to "fix" it — a classic stale-order bug.
  const kind = definitionKind(def);
  // A material takeoff always needs quantities, whatever the
  // definition's live-quantities toggle says.
  if (def.useLiveQuantities || kind === "material") await ensureTakeoff();

  // One resolution of the definition's categories (multi-category
  // list wins over the legacy single category; null = all elements)
  // shared by authored, room, area and IFC rows alike.
  const categories = definitionCategories(def);
  const keyDefs = savedKeyDefinitions();

  const authoredRows: ScheduleRow[] = [];
  let layerRows: ScheduleRow[] = [];
  if (kind === "key") {
    authoredRows.push(...keyScheduleRows(def, categories));
  } else if (kind === "material") {
    const takeoff = materialTakeoffRows(def, categories);
    authoredRows.push(...takeoff.rows);
    layerRows = takeoff.layerRows;
  } else {
    for (const el of getElements()) {
      if (opts.signal?.cancelled) break;
      if (!matchesCategories(el, categories)) continue;
      if (def.levelName && levelNameForElevation(el.params.elevation) !== def.levelName) continue;
      const row = authoredRow(el, def, keyDefs);
      if (def.useCostData) attachCost(row);
      authoredRows.push(row);
    }

    // Rooms from the rooms store (IFCSPACE / multi naming it / all),
    // areas only when AREAS is named explicitly (see areaRows).
    for (const row of roomRows(def, categories)) authoredRows.push(row);
    for (const row of areaRows(def, categories)) authoredRows.push(row);
  }

  onProg({ phase: "Reading IFC elements", current: 1, total: 3 });
  // Key/material rows are authored-model aggregates; IFC rows do not
  // join them (see materialTakeoffRows for why).
  const ifc = kind === "standard" ? await ifcRows(def, categories, opts.signal) : [];
  if (def.useCostData) for (const r of ifc) attachCost(r);

  onProg({ phase: "Grouping and totals", current: 2, total: 3 });
  let all: ScheduleRow[] = [...authoredRows, ...ifc];

  // Formula columns — evaluated BEFORE sorting so a formula column can be
  // the sort (or grouping) key; previously its values were still absent at
  // sort time and every row compared equal. Formula aggregates are
  // order-independent, and totals/grouping below already ran after
  // evaluation, so nothing else depends on the old order.
  const compiled = compileFormulaColumns(def);
  if (compiled.length) evaluateFormulas(def, all, compiled);

  // Filters (Batch 7 Wave 2): AND semantics over every row source,
  // applied before sorting/grouping/totals so an excluded row
  // contributes to nothing. Formula columns are already evaluated
  // above, so a filter may test a calculated field; when filters
  // actually exclude rows the formulas re-evaluate on the kept set
  // so aggregates (SUM/AVG/…) describe the rows shown, not the
  // rows filtered away.
  const filtered = applyScheduleFilters(all, def.filters);
  all = filtered.rows;
  if (filtered.excluded > 0 && compiled.length) {
    evaluateFormulas(def, all, compiled);
  }

  // Sorting (policy in schedule-sort.ts). Pre-grouping: bucket insertion
  // preserves this order within each group, and buildGroupedRows orders
  // the buckets themselves when the sort key is a grouping level.
  const sortKeys = resolveSortKeys(def);
  sortScheduleRows(all, sortKeys);

  // Grand totals (before grouping so we don't count subtotal rows).
  // Only quantity columns are totalled — summing per-element dimensions
  // (thickness/height/width/elevation) produces meaningless "totals".
  const numericCols = summableColumnKeys(
    def.columns.filter((c) => c.format !== "text" && c.format !== "date" && c.format !== "image"),
  );
  const totals: Record<string, number> = {};
  for (const c of numericCols) {
    let s = 0;
    for (const r of all) {
      const v = r.values[c];
      const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
      if (Number.isFinite(n)) s += n;
    }
    totals[c] = r3(s);
  }

  // Grouping
  if (def.grouping?.length) {
    assignGroupPath(all, def.grouping);
    all = buildGroupedRows(all, def.grouping, numericCols, sortKeys);
  }

  // Embedded sub-rows and wall-layer rows are detail under/after the
  // parent rows: inserted only now, after filters, totals and
  // grouping, so they can never double-count into the schedule's
  // maths (a layer row re-states part of its wall's volume).
  if (kind === "standard" && def.embedded) {
    all = insertEmbeddedRows(def, all, keyDefs);
  }
  if (layerRows.length) all = [...all, ...layerRows];

  onProg({ phase: "Done", current: 3, total: 3 });

  return {
    definition: def,
    rows: all,
    totals,
    generatedAt: Date.now(),
    ...(filtered.excluded > 0 ? { filteredOutCount: filtered.excluded } : {}),
  };
}

export async function runBuiltInSchedule(
  id: string,
  opts?: RunScheduleOptions,
): Promise<ScheduleRun | null> {
  const { getTemplate } = await import("./schedule-templates");
  const def = getTemplate(id);
  if (!def) return null;
  return runSchedule(def, opts);
}
/**
 * Parameter names actually present on the rows this definition
 * would schedule (authored elements in category scope, plus rooms /
 * areas when in scope) — the field picker's source list. Names are
 * read from the same sources "param:<name>" columns resolve from,
 * so every name offered here yields a value on at least one row.
 * Imported IFC attributes are not scanned (the cache is built during
 * a run); a custom name can still be typed in the picker.
 */
export function listScheduleParameterNames(def: ScheduleDefinition): string[] {
  const categories = definitionCategories(def);
  const sources: ParamSource[] = [];
  for (const el of getElements()) {
    if (!matchesCategories(el, categories)) continue;
    sources.push(...authoredParamSources(el));
  }
  try { roomsStore.boot(); } catch { /* store already booted */ }
  if (!categories || categories.includes(ROOM_SCHEDULE_CATEGORY)) {
    for (const room of roomsStore.listRooms()) {
      sources.push(room.properties ?? null, room as unknown as Record<string, unknown>);
    }
  }
  if (categories?.includes(AREA_SCHEDULE_CATEGORY)) {
    for (const area of roomsStore.listAreas()) {
      sources.push(area.properties ?? null, area as unknown as Record<string, unknown>);
    }
  }
  const names = collectParameterNames(sources);
  // Key parameters and their driven fields are schedulable even
  // before any element carries them — that is how a key assignment
  // column gets added to a schedule in the first place.
  for (const keyDef of savedKeyDefinitions()) {
    if (!keyDef.keySchedule) continue;
    for (const name of [keyDef.keySchedule.keyParameter, ...keyDef.keySchedule.drivenFields]) {
      if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
  }
  return names.sort((a, b) => a.localeCompare(b));
}
