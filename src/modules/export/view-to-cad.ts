/**
 * Scene → CAD entities: converts a generated 2D view (plan / section /
 * elevation / schedule Scene2D) into DXF entities, the way Revit's
 * "Export > CAD Formats" turns a view into DWG/DXF. The same converter
 * feeds view export (model space, 1:1) and sheet export (paper space,
 * millimetres — see sheet-to-cad.ts), so a wall layers, hatches and
 * dashes identically wherever it is exported.
 *
 * Layers come from the project CAD layer mapping (cad-layer-mapping.ts,
 * audit 71): the entity's category/subcategory when it carries one (or
 * the caller's source-element lookup resolves one), else the scene-band
 * fallback layer. An unmapped category lands on the named Unmapped
 * layer and is reported in the stats — never silently on layer 0.
 *
 * Hatches carry real pattern definitions (cad-hatch.ts), text is
 * TEXT with paper-true height, dimension/tag annotation is geometry +
 * text (the scene carries no dimension definition points, so no
 * DIMENSION entity is faked), symbols are circle + label (no block is
 * invented for them). Limits are listed in docs/EXPORT-VIEW-TO-CAD.md.
 */
import type { Scene2D, SceneEntity, StrokeStyle } from "../views/scene";
import type { DxfDocument, DxfEntity, DxfLayer, DxfPoint } from "../drawings/dxf-types";
import {
  cadLayerPreset, resolveCadLayer, sanitizeCadLayerName,
  type CadLayerMappingDef,
} from "./cad-layer-mapping";
import { cadHatchPattern } from "./cad-hatch";
import type { UserFillPattern } from "../fill-patterns/types";

export type CadUnits = "m" | "mm";

export interface ViewToCadOptions {
  /** Output units; geometry is scaled by 1 (m) or 1000 (mm). Default "mm". */
  units?: CadUnits;
  /** Prefix for every layer name, e.g. a discipline ("ARC-"). */
  layerPrefix?: string;
  /** View scale denominator (1:100 → 100) used to size text. */
  scale?: number;
  /** Which scene layers to export. Default: all. */
  include?: Partial<Record<keyof Scene2D["layers"], boolean>>;
  /** Add the view name as a title line under the drawing. Default true. */
  title?: string | null;
  /** Draw hatches as real fills. Default true. */
  hatches?: boolean;
  /** Project layer mapping; default = the Default standard. */
  mapping?: CadLayerMappingDef;
  /**
   * Resolve an entity's category key ("Walls", "Doors.Panel") from its
   * source element. Entities carrying their own `category` win; return
   * null for ink with no category (it layers by scene band).
   */
  categoryOf?: (e: SceneEntity, band: keyof Scene2D["layers"]) => string | null;
  /** Project user fill patterns, for real hatch definitions. */
  userPatterns?: readonly UserFillPattern[];
}

/** Historic scene-band layer names (the mapping's band fallback). */
export const SCENE_LAYER_NAMES: Record<keyof Scene2D["layers"], { name: string; color: number; plot: boolean }> = {
  cut: { name: "A-CUT", color: 7, plot: true },
  project: { name: "A-PROJ", color: 8, plot: true },
  overhead: { name: "A-OVHD", color: 4, plot: true },
  below: { name: "A-BELW", color: 9, plot: true },
  grid: { name: "A-GRID", color: 1, plot: true },
  detail: { name: "A-DETL", color: 2, plot: true },
  annotation: { name: "A-ANNO", color: 3, plot: true },
  symbols: { name: "A-SYMB", color: 6, plot: true },
};
const PT_MM = 25.4 / 72;

export function hexToRgb(hex: string): number | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()) ?? (() => { const s = /^#?([0-9a-f]{3})$/i.exec(hex.trim()); return s ? [null, s[1].split("").map((c) => c + c).join("")] : null; })();
  return m ? parseInt(m[1] as string, 16) : undefined;
}

/**
 * Affine scene→drawing transform: drawing = (a·x + b·z + e, c·x + d·z + f)
 * for scene metres (x east/along, z north/up). Uniform scale + optional
 * flip/rotation only — every caller (view 1:1, sheet viewport) is that.
 */
export interface SceneCadTransform {
  a: number; b: number; c: number; d: number; e: number; f: number;
}

export interface SceneToCadOptions {
  mapping: CadLayerMappingDef;
  layerPrefix?: string;
  include?: Partial<Record<keyof Scene2D["layers"], boolean>>;
  hatches?: boolean;
  categoryOf?: ViewToCadOptions["categoryOf"];
  userPatterns?: readonly UserFillPattern[];
  /**
   * Drawing units per paper millimetre at the view's scale: sheet
   * paper space = 1, model-space mm at 1:100 = 100, metres = 0.1.
   * Sizes text, dash patterns and hatch spacing paper-true.
   */
  paperMm: number;
  /** View scale denominator the scene/annotation was built at. */
  viewScale: number;
  /** Clip rect in drawing coordinates (sheet viewport frame). */
  clip?: { minX: number; minY: number; maxX: number; maxY: number } | null;
}

export interface SceneToCadResult {
  entities: DxfEntity[];
  /** Layers actually used, mapping colour/weight/linetype applied. */
  layers: DxfLayer[];
  /** Linetype definitions used (dash patterns from object styles). */
  linetypes: Record<string, number[]>;
  stats: {
    entities: number;
    byLayer: Record<string, number>;
    skipped: Record<string, number>;
    /** Category keys with no mapping entry (landed on Unmapped). */
    unmapped: string[];
    /** Hatch pattern ids exported name-only (unknown to the registry). */
    hatchUnknown: string[];
    /** Hatch pattern ids whose motif is a family approximation. */
    hatchApproximated: string[];
    /** Entities dropped/clipped by the clip rect. */
    clipped: number;
  };
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const norm = (d: number) => ((d % 360) + 360) % 360;

type ClipRect = { minX: number; minY: number; maxX: number; maxY: number };

function clipSegment(p: DxfPoint, q: DxfPoint, r: ClipRect): [DxfPoint, DxfPoint] | null {
  // Liang–Barsky.
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  const edges: Array<[number, number]> = [
    [-dx, p.x - r.minX], [dx, r.maxX - p.x],
    [-dy, p.y - r.minY], [dy, r.maxY - p.y],
  ];
  for (const [pp, qq] of edges) {
    if (Math.abs(pp) < 1e-12) { if (qq < 0) return null; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
    else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [
    { x: round(p.x + dx * t0), y: round(p.y + dy * t0), z: 0 },
    { x: round(p.x + dx * t1), y: round(p.y + dy * t1), z: 0 },
  ];
}

function clipPolygon(pts: DxfPoint[], r: ClipRect): DxfPoint[] {
  // Sutherland–Hodgman against the four clip edges.
  let poly = pts;
  const edges: Array<(p: DxfPoint) => number> = [
    (p) => p.x - r.minX, (p) => r.maxX - p.x,
    (p) => p.y - r.minY, (p) => r.maxY - p.y,
  ];
  for (const dist of edges) {
    if (!poly.length) break;
    const out: DxfPoint[] = [];
    for (let i = 0; i < poly.length; i++) {
      const cur = poly[i], prev = poly[(i + poly.length - 1) % poly.length];
      const dc = dist(cur), dp = dist(prev);
      if (dc >= 0) {
        if (dp < 0) {
          const t = dp / (dp - dc);
          out.push({ x: round(prev.x + (cur.x - prev.x) * t), y: round(prev.y + (cur.y - prev.y) * t), z: 0 });
        }
        out.push(cur);
      } else if (dp >= 0) {
        const t = dp / (dp - dc);
        out.push({ x: round(prev.x + (cur.x - prev.x) * t), y: round(prev.y + (cur.y - prev.y) * t), z: 0 });
      }
    }
    poly = out;
  }
  return poly;
}

const inside = (p: DxfPoint, r: ClipRect) =>
  p.x >= r.minX && p.x <= r.maxX && p.y >= r.minY && p.y <= r.maxY;

/**
 * Convert one scene under an affine transform. Shared by view export
 * and sheet viewport export; see the module header for the contract.
 */
export function sceneToCadEntities(
  scene: Scene2D, tf: SceneCadTransform, opts: SceneToCadOptions,
): SceneToCadResult {
  const prefix = opts.layerPrefix ?? "";
  const wantHatch = opts.hatches !== false;
  const scale = Math.hypot(tf.a, tf.c) || 1; // drawing units per scene metre
  const det = tf.a * tf.d - tf.b * tf.c;
  const entities: DxfEntity[] = [];
  const byLayer: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const unmapped = new Set<string>();
  const hatchUnknown = new Set<string>();
  const hatchApproximated = new Set<string>();
  const layerDefs = new Map<string, DxfLayer>();
  const linetypes: Record<string, number[]> = {};
  let clipped = 0;

  const P = (x: number, z: number): DxfPoint => ({
    x: round(tf.a * x + tf.b * z + tf.e),
    y: round(tf.c * x + tf.d * z + tf.f),
    z: 0,
  });
  /** Drawing-space angle (deg CCW) of a scene direction (deg CCW in xz). */
  const dirAngle = (sceneDeg: number): number => {
    const rad = (sceneDeg * Math.PI) / 180;
    const ux = Math.cos(rad), uz = Math.sin(rad);
    return norm((Math.atan2(tf.c * ux + tf.d * uz, tf.a * ux + tf.b * uz) * 180) / Math.PI);
  };

  const layerFor = (band: keyof Scene2D["layers"], e: SceneEntity): string => {
    let key: string | null = null;
    if ("category" in e && e.category) {
      key = "subcategory" in e && e.subcategory
        ? `${e.category}.${e.subcategory}` : e.category;
    } else if (opts.categoryOf) {
      key = opts.categoryOf(e, band);
      if (key && "subcategory" in e && e.subcategory && !key.includes(".")) {
        key = `${key}.${e.subcategory}`;
      }
    }
    const res = resolveCadLayer(opts.mapping, key ?? `band:${band}`);
    if (res.unmapped && key) unmapped.add(key);
    const name = sanitizeCadLayerName(prefix + res.entry.layer);
    if (!layerDefs.has(name)) {
      layerDefs.set(name, {
        name, color: res.entry.color,
        ...(res.entry.lineweight !== undefined
          ? { lineweight: res.entry.lineweight } : {}),
        ...(res.entry.lineType ? { lineType: res.entry.lineType } : {}),
        ...(res.entry.plot === false ? { plot: false } : {}),
      });
      if (res.entry.lineType && !linetypes[res.entry.lineType]) {
        // A named linetype gets a dashed definition at paper scale so
        // the layer never points at an undefined linetype; the writer's
        // library definitions win where it knows the name.
        linetypes[res.entry.lineType] = [6 * opts.paperMm, -3 * opts.paperMm];
      }
    }
    byLayer[name] = (byLayer[name] ?? 0) + 1;
    return name;
  };

  const dashLinetype = (stroke: StrokeStyle): string | undefined => {
    if (!stroke.dash || stroke.dash.length < 2) return undefined;
    const dash = stroke.dash.map((d) => round(d * opts.paperMm));
    if (!dash.some((d) => d > 0)) return undefined;
    const name = "OBS-" + dash.map((d) => String(d).replace(".", "_")).join("-");
    if (!linetypes[name]) {
      // Scene dash arrays are on/off pairs in paper mm; DXF wants
      // signed lengths (+dash, −gap).
      linetypes[name] = dash.map((d, i) => (i % 2 === 0 ? d : -d));
    }
    return name;
  };

  const common = (band: keyof Scene2D["layers"], e: SceneEntity, stroke?: StrokeStyle) => {
    const layer = layerFor(band, e);
    const rgb = stroke ? hexToRgb(stroke.color) : undefined;
    const lt = stroke ? dashLinetype(stroke) : undefined;
    const opacity = stroke?.opacity;
    return {
      layer,
      ...(rgb !== undefined ? { rgb } : {}),
      ...(stroke ? { lineweight: Math.max(0.05, Math.round(stroke.widthPt * PT_MM * 100) / 100) } : {}),
      ...(lt ? { lineType: lt } : {}),
      ...(opacity !== undefined && opacity < 1
        ? { transparency: Math.min(90, Math.round((1 - opacity) * 100)) } : {}),
    };
  };
  const skip = (kind: string) => { skipped[kind] = (skipped[kind] ?? 0) + 1; };
  const clip = opts.clip ?? null;

  const pushLine = (
    band: keyof Scene2D["layers"], e: SceneEntity,
    p: DxfPoint, q: DxfPoint, stroke?: StrokeStyle,
  ) => {
    let a = p, b = q;
    if (clip) {
      const seg = clipSegment(p, q, clip);
      if (!seg) { clipped++; return; }
      if (seg[0].x !== p.x || seg[0].y !== p.y
        || seg[1].x !== q.x || seg[1].y !== q.y) clipped++;
      [a, b] = seg;
      if (a.x === b.x && a.y === b.y) { clipped++; return; }
    }
    entities.push({ type: "LINE", ...common(band, e, stroke), start: a, end: b });
  };

  type HatchData = Extract<DxfEntity, { type: "LWPOLYLINE" }>["hatch"];
  const pushPolyline = (
    band: keyof Scene2D["layers"], e: SceneEntity,
    pts: DxfPoint[], closed: boolean, stroke?: StrokeStyle,
    hatch?: HatchData, fillRgb?: number,
  ) => {
    if (pts.length < 2) { skip("polyline<2"); return; }
    if (!clip) {
      const ent: DxfEntity = {
        type: "LWPOLYLINE", ...common(band, e, stroke),
        points: pts, closed,
        ...(hatch ? { hatch } : {}),
      };
      if (fillRgb !== undefined) ent.rgb = fillRgb;
      entities.push(ent);
      return;
    }
    if (hatch && closed) {
      const poly = clipPolygon(pts, clip);
      if (poly.length < 3) { clipped++; return; }
      const ent: DxfEntity = {
        type: "LWPOLYLINE", ...common(band, e, stroke),
        points: poly, closed: true,
        hatch: { ...hatch, loops: [poly] },
      };
      if (fillRgb !== undefined) ent.rgb = fillRgb;
      entities.push(ent);
      return;
    }
    // Open (or unfilled closed) polyline: clip segment by segment so
    // ink outside the viewport frame never spills across the sheet.
    const runs: DxfPoint[][] = [];
    let run: DxfPoint[] = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const seg = clipSegment(pts[i], pts[(i + 1) % pts.length], clip);
      if (!seg) {
        if (run.length > 1) runs.push(run);
        run = [];
        clipped++;
        continue;
      }
      if (!run.length) run = [seg[0], seg[1]];
      else if (run[run.length - 1].x === seg[0].x && run[run.length - 1].y === seg[0].y) {
        run.push(seg[1]);
      } else {
        if (run.length > 1) runs.push(run);
        run = [seg[0], seg[1]];
      }
    }
    if (run.length > 1) runs.push(run);
    if (!runs.length) { clipped++; return; }
    for (const r of runs) {
      entities.push({
        type: "LWPOLYLINE", ...common(band, e, stroke),
        points: r, closed: false,
      });
    }
  };

  const hatchFor = (
    patternId: string, hatchScale: number, loops: DxfPoint[][],
  ): HatchData => {
    const unitScale = opts.paperMm
      * ((hatchScale > 0 ? hatchScale : opts.viewScale) / Math.max(1, opts.viewScale));
    const pat = cadHatchPattern(patternId, unitScale, opts.userPatterns ?? []);
    if (pat.unknown) hatchUnknown.add(patternId);
    if (pat.approximated) hatchApproximated.add(patternId);
    return {
      solid: pat.solid,
      ...(pat.solid ? {} : { pattern: pat.name }),
      ...(pat.patternLines ? { patternLines: pat.patternLines } : {}),
      loops,
    };
  };

  const circleInside = (center: DxfPoint, radius: number): boolean =>
    !clip || (inside(center, clip)
      && center.x - radius >= clip.minX && center.x + radius <= clip.maxX
      && center.y - radius >= clip.minY && center.y + radius <= clip.maxY);

  const push = (band: keyof Scene2D["layers"], e: SceneEntity) => {
    switch (e.kind) {
      case "line":
        pushLine(band, e, P(e.x1, e.z1), P(e.x2, e.z2), e.stroke);
        break;
      case "polyline": {
        const pts = e.points.map(([x, z]) => P(x, z));
        if (e.fill && e.closed && wantHatch) {
          pushPolyline(band, e, pts, true, e.stroke,
            { solid: true, loops: [pts] }, hexToRgb(e.fill.color));
        } else {
          pushPolyline(band, e, pts, e.closed, e.stroke);
        }
        break;
      }
      case "arc": {
        const center = P(e.cx, e.cz);
        const radius = round(e.r * scale);
        // Scene arcs run CCW from a0 to a1 in xz when a1 > a0 (CW
        // otherwise); DXF arcs are always CCW, and a flipped transform
        // (sheet paper space) reverses the sense again.
        const [from, to] = e.a1 >= e.a0 ? [e.a0, e.a1] : [e.a1, e.a0];
        const fromDeg = (from * 180) / Math.PI, toDeg = (to * 180) / Math.PI;
        if (!circleInside(center, radius)) {
          // Crossing the frame: tessellate and clip as a polyline
          // rather than dropping or spilling the arc.
          const sweep = Math.abs(toDeg - fromDeg) || 360;
          const steps = Math.max(8, Math.ceil(sweep / 10));
          const pts: DxfPoint[] = [];
          for (let i = 0; i <= steps; i++) {
            const a = from + ((to - from) * i) / steps;
            pts.push(P(e.cx + e.r * Math.cos(a), e.cz + e.r * Math.sin(a)));
          }
          pushPolyline(band, e, pts, false, e.stroke);
          break;
        }
        entities.push({
          type: "ARC", ...common(band, e, e.stroke),
          center, radius,
          startAngle: det >= 0 ? dirAngle(fromDeg) : dirAngle(toDeg),
          endAngle: det >= 0 ? dirAngle(toDeg) : dirAngle(fromDeg),
        });
        break;
      }
      case "circle": {
        const center = P(e.cx, e.cz);
        const radius = round(e.r * scale);
        if (!circleInside(center, radius)) {
          const pts: DxfPoint[] = [];
          for (let i = 0; i <= 36; i++) {
            const a = (i / 36) * Math.PI * 2;
            pts.push(P(e.cx + e.r * Math.cos(a), e.cz + e.r * Math.sin(a)));
          }
          if (e.fill && wantHatch) {
            pushPolyline(band, e, pts, true, e.stroke,
              { solid: true, loops: [pts] }, hexToRgb(e.fill.color));
          } else pushPolyline(band, e, pts, true, e.stroke);
          break;
        }
        entities.push({
          type: "CIRCLE", ...common(band, e, e.stroke), center, radius,
        });
        if (e.fill && wantHatch) {
          // A filled circle's fill rides a solid hatch on its outline.
          const pts: DxfPoint[] = [];
          for (let i = 0; i < 36; i++) {
            const a = (i / 36) * Math.PI * 2;
            pts.push({
              x: round(center.x + radius * Math.cos(a)),
              y: round(center.y + radius * Math.sin(a)), z: 0,
            });
          }
          const fillEnt: DxfEntity = {
            type: "LWPOLYLINE", ...common(band, e, e.stroke),
            points: pts, closed: true,
            hatch: { solid: true, loops: [pts] },
          };
          const f = hexToRgb(e.fill.color);
          if (f !== undefined) fillEnt.rgb = f;
          entities.push(fillEnt);
        }
        break;
      }
      case "text": {
        const pos = P(e.x, e.z);
        if (clip && !inside(pos, clip)) { clipped++; break; }
        const h = round(e.sizePt * PT_MM * opts.paperMm);
        const base = common(band, e);
        const rgb = hexToRgb(e.color);
        // Scene text rotation is SVG-clockwise (renderers/svg.ts
        // rotate(e.rotation) in y-down space), i.e. −rotation CCW in
        // xz; the transform maps that direction into drawing space.
        const rotation = e.rotation ? dirAngle(-e.rotation) : undefined;
        entities.push({
          type: "TEXT", ...base,
          ...(rgb !== undefined ? { rgb } : {}),
          position: pos,
          height: h > 0 ? h : round(2.5 * opts.paperMm),
          value: e.text,
          ...(rotation ? { rotation } : {}),
          align: e.anchor === "middle" ? "center" : e.anchor === "end" ? "right" : "left",
          ...(e.bold ? { bold: true } : {}),
          ...(e.italic ? { italic: true } : {}),
          ...(e.widthFactor && e.widthFactor !== 1
            ? { widthFactor: e.widthFactor } : {}),
          ...(e.opacity !== undefined && e.opacity < 1
            ? { transparency: Math.min(90, Math.round((1 - e.opacity) * 100)) } : {}),
        });
        if (e.leader && e.leaderTarget) {
          pushLine(band, e, pos, P(e.leaderTarget[0], e.leaderTarget[1]),
            { color: e.color, widthPt: 0.5, dash: null });
        }
        break;
      }
      case "symbol": {
        const center = P(e.x, e.z);
        if (clip && !inside(center, clip)) { clipped++; break; }
        const r = ((e.size || 0.3) / 2) * scale;
        entities.push({
          type: "CIRCLE", ...common(band, e),
          center, radius: round(r),
        });
        entities.push({
          type: "TEXT", ...common(band, e),
          position: { x: round(center.x + r * 1.2), y: center.y, z: 0 },
          height: round(2.5 * PT_MM * opts.paperMm * 1.4),
          value: e.name,
        });
        break;
      }
      case "hatch": {
        if (e.polygon.length < 3) { skip("hatch<3"); break; }
        const pts = e.polygon.map(([x, z]) => P(x, z));
        const rgb = hexToRgb(e.color);
        if (!wantHatch) {
          pushPolyline(band, e, pts, true,
            { color: e.color, widthPt: 0.5, dash: null });
          break;
        }
        // Background layer first (solid colour and/or pattern), then
        // the foreground pattern — the order the sheet paints them.
        if (e.backgroundColor) {
          pushPolyline(band, e, pts, true, undefined,
            { solid: true, loops: [pts] }, hexToRgb(e.backgroundColor));
        }
        if (e.backgroundPattern && e.backgroundPattern !== "none") {
          pushPolyline(band, e, pts, true, undefined,
            hatchFor(e.backgroundPattern, e.scale, [pts]), rgb);
        }
        if (e.pattern && e.pattern !== "none") {
          pushPolyline(band, e, pts, true, undefined,
            hatchFor(e.pattern, e.scale, [pts]), rgb);
        } else if (!e.backgroundColor && !e.backgroundPattern) {
          pushPolyline(band, e, pts, true,
            { color: e.color, widthPt: 0.5, dash: null });
        }
        break;
      }
      case "image":
        // Raster pixels do not travel inside DXF geometry here; the
        // caller reports placed images it could not carry.
        skip("image");
        break;
      default:
        skip((e as { kind: string }).kind);
    }
  };

  (Object.keys(scene.layers) as Array<keyof Scene2D["layers"]>).forEach((key) => {
    if (opts.include && opts.include[key] === false) return;
    for (const e of scene.layers[key] ?? []) push(key, e);
  });

  return {
    entities,
    layers: [...layerDefs.values()],
    linetypes,
    stats: {
      entities: entities.length, byLayer, skipped,
      unmapped: [...unmapped].sort(),
      hatchUnknown: [...hatchUnknown].sort(),
      hatchApproximated: [...hatchApproximated].sort(),
      clipped,
    },
  };
}

export interface ViewToCadResult {
  doc: DxfDocument;
  stats: SceneToCadResult["stats"];
}

/** One view scene → a model-space DXF document at 1:1. */
export function sceneToDxfDocument(scene: Scene2D, opts: ViewToCadOptions = {}): ViewToCadResult {
  const k = (opts.units ?? "mm") === "mm" ? 1000 : 1;
  const prefix = opts.layerPrefix ?? "";
  const scale = opts.scale && opts.scale > 0 ? opts.scale : 100;
  const mapping = opts.mapping ?? cadLayerPreset("default");
  const result = sceneToCadEntities(
    scene,
    { a: k, b: 0, c: 0, d: k, e: 0, f: 0 },
    {
      mapping, layerPrefix: prefix, include: opts.include,
      hatches: opts.hatches, categoryOf: opts.categoryOf,
      userPatterns: opts.userPatterns,
      paperMm: (scale * k) / 1000, viewScale: scale,
    },
  );
  const entities = [...result.entities];
  const layers: DxfLayer[] = [{ name: "0", color: 7 }, ...result.layers];
  const byLayer = { ...result.stats.byLayer };
  if (opts.title) {
    const b = scene.bounds;
    const h = round(5 * PT_MM * scale * k / 1000);
    const titleLayer = sanitizeCadLayerName(
      prefix + (mapping.entries.Titleblock?.layer ?? "A-TITLEBLOCK"),
    );
    if (!layers.some((l) => l.name === titleLayer)) {
      layers.push({ name: titleLayer, color: mapping.entries.Titleblock?.color ?? 7 });
    }
    byLayer[titleLayer] = (byLayer[titleLayer] ?? 0) + 1;
    entities.push({
      type: "TEXT", layer: titleLayer,
      position: {
        x: round(b.minX * k),
        y: round((b.minZ - 3 * (scale / 100) - (h / k) * 2) * k), z: 0,
      },
      height: h, value: `${opts.title}   1:${scale}`,
    });
  }
  return {
    doc: {
      layers, entities,
      units: opts.units === "m" ? "m" : "mm",
      sourceFormat: "cad-engine",
      linetypes: result.linetypes,
    },
    stats: { ...result.stats, entities: entities.length, byLayer },
  };
}

/** A safe file base name for a view. */
export function cadFileName(viewName: string, ext: "dxf" | "dwg", used: Set<string> = new Set()): string {
  let base = viewName.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/\s+/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "view";
  let name = `${base}.${ext}`, i = 2;
  while (used.has(name.toLowerCase())) name = `${base}_${i++}.${ext}`;
  used.add(name.toLowerCase());
  return name;
}
