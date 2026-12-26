/**
 * Scene2D — renderer-agnostic description of a 2D view.
 *
 * Every view generator produces a Scene2D. Every renderer consumes one.
 * Units are world metres. Stroke widths are paper points — converted to
 * world units by paperToWorld() at render time.
 */

export interface StrokeStyle {
  color: string;
  widthPt: number;
  dash: number[] | null;
  /** Stroke opacity 0–1 (VG Transparent / annotation transparency).
   *  Absent = opaque, so every pre-existing entity renders as before. */
  opacity?: number;
}

export interface FillStyle {
  color: string;
  opacity: number;
}

/**
 * `subcategory` tags a symbol sub-part ("Panel", "Swing", "Bubble"…,
 * Batch 4 Wave 2) so subcategory VG / object styles can address it;
 * `category` is set where the entity's category differs from the
 * element that emitted it (a hosted door's panel inside its wall).
 * Both absent = plain category geometry, painted as before.
 */
export type SceneEntity =
  | { kind: "line"; x1: number; z1: number; x2: number; z2: number; stroke: StrokeStyle; source?: string; subcategory?: string; category?: string }
  | { kind: "polyline"; points: Array<[number, number]>; closed: boolean; stroke: StrokeStyle; fill?: FillStyle; source?: string; subcategory?: string; category?: string; fromMaterial?: boolean }
  | { kind: "arc"; cx: number; cz: number; r: number; a0: number; a1: number; stroke: StrokeStyle; source?: string; subcategory?: string; category?: string }
  | { kind: "circle"; cx: number; cz: number; r: number; stroke: StrokeStyle; fill?: FillStyle; source?: string; subcategory?: string; category?: string }
  | { kind: "text"; x: number; z: number; text: string; anchor: "start" | "middle" | "end"; sizePt: number; rotation: number; color: string; leader?: boolean; leaderTarget?: [number, number]; arrowhead?: boolean; lineSpacing?: number; bold?: boolean; italic?: boolean; widthFactor?: number; opacity?: number; source?: string; subcategory?: string; category?: string }
  | { kind: "symbol"; x: number; z: number; name: string; size: number; rotation: number }
  /** Raster image (Batch 7 Wave 4, schedule image columns): x/z is
   *  the TOP-LEFT corner in world metres (z up), w/h extend right
   *  and down. href is an http(s) or data:image reference already
   *  sanitized by the producer. SVG renders <image>; PDF embeds
   *  PNG/JPEG data URLs and states the reference otherwise. */
  | { kind: "image"; x: number; z: number; w: number; h: number; href: string; alt?: string; source?: string }
  | {
      kind: "hatch"; polygon: Array<[number, number]>;
      /** Foreground fill pattern id, "poche" for solid, "none" for
       *  background-only. `color` is the foreground pattern colour
       *  (or the solid colour when pattern is "poche"). */
      pattern: string; color: string; scale: number;
      /** Background layer (Wave 3): pattern id and/or colour painted
       *  under the foreground. Absent = no background, as before. */
      backgroundPattern?: string | null; backgroundColor?: string | null;
      /** Pattern came from material graphics: outranks the object
       *  style fill pattern at VG restyle time. */
      fromMaterial?: boolean;
      source?: string; opacity?: number; subcategory?: string; category?: string;
    };

export interface SceneLayer {
  cut: SceneEntity[];
  project: SceneEntity[];
  overhead: SceneEntity[];
  below: SceneEntity[];
  grid: SceneEntity[];
  /**
   * Detail items (filled / masking / plan regions): paint above model
   * linework and symbols — a masking region hides geometry — and below
   * annotation, so a mask never covers a dimension or a tag.
   */
  detail: SceneEntity[];
  annotation: SceneEntity[];
  symbols: SceneEntity[];
}

export interface Scene2D {
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  layers: SceneLayer;
  generatedAt: number;
}

export function emptyScene(): Scene2D {
  return {
    bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 10 },
    layers: { cut: [], project: [], overhead: [], below: [], grid: [], detail: [], annotation: [], symbols: [] },
    generatedAt: Date.now(),
  };
}

/**
 * Convert paper millimetres to world metres at a given view scale.
 *   paperToWorld(0.18, 100) === 0.018   // 0.18 mm at 1:100 = 18 mm world
 */
export function paperToWorld(paperMm: number, viewScale: number): number {
  return (paperMm / 1000) * viewScale;
}

export function worldToPaper(worldM: number, viewScale: number): number {
  return (worldM / viewScale) * 1000;
}