/**
 * Material takeoff + embedded-relation geometry (Batch 7 Wave 3,
 * audit 68).
 *
 * Pure module: the generator supplies element quantities and the
 * material library; this module aggregates. Honesty rules:
 *  - an element's material resolves the way material graphics and
 *    material tags resolve it (properties.materialId, then
 *    properties.material/Material, then params) — the old generator
 *    read only properties.material, so an element assigned through
 *    the materials dialog (materialId) scheduled blank;
 *  - elements with no material group under "(no material)", stated,
 *    never dropped and never given an invented material;
 *  - mass is volume × density only when the library material really
 *    carries a density; otherwise blank — no generic density;
 *  - wall-layer rows come only from walls that carry a layers
 *    string, with area/volume from the wall's own geometry.
 */
import type { ScheduleRow } from "./schedule-types";

export const NO_MATERIAL_LABEL = "(no material)";

export interface MaterialLike {
  id: string;
  name: string;
  density?: number;
}

export interface ResolvedMaterial {
  /** Display name; "" when the element carries no material at all. */
  name: string;
  /** Library material when the assignment resolves to one. */
  material: MaterialLike | null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Resolve an element's material name + library record. An id that
 * matches no library material reads "(unknown material)" rather
 * than a raw uuid or a blank that looks unassigned; a declared name
 * that matches no library material still reads as declared (and
 * carries no density, so its mass stays blank).
 */
export function resolveElementMaterial(
  el: {
    properties?: Record<string, unknown> | null;
    params?: Record<string, unknown> | null;
  },
  library: readonly MaterialLike[],
): ResolvedMaterial {
  const props = el.properties ?? {};
  const params = el.params ?? {};
  const byId = str(props.materialId) || str(params.materialId);
  const byName = str(props.material) || str(props.Material) || str(params.material);
  const ref = byId || byName;
  if (!ref) return { name: "", material: null };
  const found =
    library.find((m) => m.id === ref) ??
    library.find((m) => m.name.toLowerCase() === ref.toLowerCase()) ??
    null;
  if (found) return { name: found.name, material: found };
  return { name: byName || "(unknown material)", material: null };
}

export interface TakeoffElementInput {
  id: string;
  category: string;
  materialName: string;
  density?: number;
  area?: number | null;
  volume?: number | null;
}

function r3(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 0;
}

/**
 * Aggregate elements into one row per material. Area/volume sum the
 * quantities the takeoff engine reported; an element with no
 * reported quantity contributes count only (its area is not
 * invented). Mass sums volume × density over elements whose
 * material has a known density; if none in the group does, mass is
 * blank (null), not zero — zero would claim the material is
 * weightless.
 */
export function aggregateMaterialRows(
  inputs: readonly TakeoffElementInput[],
): ScheduleRow[] {
  interface Group {
    name: string;
    count: number;
    area: number;
    volume: number;
    mass: number;
    massKnown: boolean;
    categories: Map<string, number>;
  }
  const groups = new Map<string, Group>();
  for (const input of inputs) {
    const name = input.materialName || NO_MATERIAL_LABEL;
    let g = groups.get(name.toLowerCase());
    if (!g) {
      g = { name, count: 0, area: 0, volume: 0, mass: 0, massKnown: false, categories: new Map() };
      groups.set(name.toLowerCase(), g);
    }
    g.count++;
    if (typeof input.area === "number" && Number.isFinite(input.area)) g.area += input.area;
    if (typeof input.volume === "number" && Number.isFinite(input.volume)) {
      g.volume += input.volume;
      if (typeof input.density === "number" && Number.isFinite(input.density) && input.density > 0) {
        g.mass += input.volume * input.density;
        g.massKnown = true;
      }
    }
    g.categories.set(input.category, (g.categories.get(input.category) ?? 0) + 1);
  }
  const rows: ScheduleRow[] = [...groups.values()]
    .sort((a, b) => {
      // "(no material)" last: it is the gap report, not a material.
      if (a.name === NO_MATERIAL_LABEL) return 1;
      if (b.name === NO_MATERIAL_LABEL) return -1;
      return a.name.localeCompare(b.name);
    })
    .map((g) => ({
      id: `material:${g.name}`,
      source: "authored" as const,
      values: {
        material: g.name,
        categoryBreakdown: [...g.categories.entries()]
          .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          .map(([cat, n]) => `${cat} ×${n}`)
          .join(", "),
        count: g.count,
        area: r3(g.area),
        volume: r3(g.volume),
        mass: g.massKnown ? r3(g.mass) : null,
      },
    }));
  return rows;
}

/* ════════════════════════════════════════════════════════════════════════
   Wall layers
   ════════════════════════════════════════════════════════════════════════ */

export interface WallLayer {
  name: string;
  thickness: number;
}

/**
 * Parse a wall layers string ("Exterior Finish 0.025|#c4b59a;
 * Structure Core 0.20|#a8a29e", or legacy "Brick:0.1, Gypsum:0.015")
 * — the same formats buildCompoundWall consumes. Unlike the geometry
 * parser this returns [] when nothing usable is declared instead of
 * inventing a core layer: a takeoff must not fabricate a layer the
 * wall does not carry. When the declared thicknesses do not sum to
 * the wall thickness they are scaled proportionally, matching how
 * the compound geometry is actually built.
 */
export function parseWallLayerString(
  layerStr: string | null | undefined,
  totalThickness: number,
): WallLayer[] {
  const text = String(layerStr ?? "").trim();
  if (!text) return [];
  const segments = (text.includes(";")
    ? text.split(";")
    : text.includes("|")
      ? [text]
      : text.split(",")
  ).map((x) => x.trim()).filter(Boolean);
  const layers: WallLayer[] = [];
  segments.forEach((seg, i) => {
    const main = seg.split("|")[0].trim();
    let name = "";
    let thickness = NaN;
    const colon = main.lastIndexOf(":");
    if (colon > 0) {
      name = main.slice(0, colon).trim();
      thickness = parseFloat(main.slice(colon + 1));
    } else {
      const m = /^(.*?)\s+([0-9]*\.?[0-9]+)\s*(mm|cm|m)?$/i.exec(main);
      if (m) {
        name = m[1].trim();
        thickness = parseFloat(m[2]);
        const unit = (m[3] ?? "m").toLowerCase();
        if (unit === "mm") thickness /= 1000;
        else if (unit === "cm") thickness /= 100;
      }
    }
    if (!Number.isFinite(thickness) || thickness <= 0) return;
    layers.push({ name: name || `Layer ${i + 1}`, thickness });
  });
  if (!layers.length) return [];
  const sum = layers.reduce((acc, l) => acc + l.thickness, 0);
  if (totalThickness > 0 && Math.abs(sum - totalThickness) > 0.01 && sum > 0) {
    const factor = totalThickness / sum;
    for (const l of layers) l.thickness *= factor;
  }
  return layers;
}

export interface LayerWallInput {
  id: string;
  /** Wall face area (length × height), m² — from wall geometry. */
  faceArea: number;
  thickness: number;
  layers: string | null | undefined;
}

/**
 * One row per layer material across all layered walls. Layer area
 * is the wall face area (each layer spans the wall), volume is
 * face area × layer thickness. Rows are labelled "Layer: <name>"
 * in the category breakdown so they are never mistaken for
 * whole-element material rows, and the generator excludes them
 * from grand totals (the whole-wall material row already counts
 * the wall; adding layers would double-count volume).
 */
export function aggregateLayerRows(
  walls: readonly LayerWallInput[],
  library: readonly MaterialLike[],
): ScheduleRow[] {
  interface Group {
    name: string;
    count: number;
    area: number;
    volume: number;
    mass: number;
    massKnown: boolean;
    thicknesses: Set<number>;
  }
  const groups = new Map<string, Group>();
  for (const wall of walls) {
    const layers = parseWallLayerString(wall.layers, wall.thickness);
    for (const layer of layers) {
      let g = groups.get(layer.name.toLowerCase());
      if (!g) {
        g = { name: layer.name, count: 0, area: 0, volume: 0, mass: 0, massKnown: false, thicknesses: new Set() };
        groups.set(layer.name.toLowerCase(), g);
      }
      g.count++;
      g.area += wall.faceArea;
      const volume = wall.faceArea * layer.thickness;
      g.volume += volume;
      g.thicknesses.add(Math.round(layer.thickness * 10000) / 10000);
      // Density only when the layer name is a library material.
      const mat = library.find(
        (m) => m.name.toLowerCase() === layer.name.toLowerCase(),
      );
      if (mat && typeof mat.density === "number" && mat.density > 0) {
        g.mass += volume * mat.density;
        g.massKnown = true;
      }
    }
  }
  return [...groups.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => ({
      id: `material-layer:${g.name}`,
      source: "authored" as const,
      values: {
        material: g.name,
        categoryBreakdown:
          `Wall layer ×${g.count}` +
          (g.thicknesses.size === 1
            ? ` · ${[...g.thicknesses][0]} m thick`
            : ` · ${g.thicknesses.size} thicknesses`),
        count: g.count,
        area: r3(g.area),
        volume: r3(g.volume),
        mass: g.massKnown ? r3(g.mass) : null,
      },
    }));
}

/* ════════════════════════════════════════════════════════════════════════
   Embedded relations
   ════════════════════════════════════════════════════════════════════════ */

export interface PlanPoint {
  x: number;
  z: number;
}

/** Ray-casting point-in-polygon over a room boundary (world XZ). */
export function pointInPolygon(
  point: PlanPoint,
  polygon: readonly PlanPoint[],
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, zi = polygon[i].z;
    const xj = polygon[j].x, zj = polygon[j].z;
    const crosses =
      zi > point.z !== zj > point.z &&
      point.x < ((xj - xi) * (point.z - zi)) / (zj - zi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
}

/** Plan centre of an authored element from its params, or null. */
export function elementPlanCentre(params: {
  point?: readonly number[] | null;
  start?: readonly number[] | null;
  end?: readonly number[] | null;
  polygon?: readonly (readonly number[])[] | null;
  x?: number;
  z?: number;
} | null | undefined): PlanPoint | null {
  if (!params) return null;
  if (params.point && params.point.length >= 2) {
    return { x: Number(params.point[0]), z: Number(params.point[1]) };
  }
  if (params.start && params.end) {
    return {
      x: (Number(params.start[0]) + Number(params.end[0])) / 2,
      z: (Number(params.start[1]) + Number(params.end[1])) / 2,
    };
  }
  if (params.polygon && params.polygon.length) {
    let x = 0, z = 0;
    for (const v of params.polygon) { x += Number(v[0]); z += Number(v[1]); }
    return { x: x / params.polygon.length, z: z / params.polygon.length };
  }
  if (typeof params.x === "number" && typeof params.z === "number") {
    return { x: params.x, z: params.z };
  }
  return null;
}
