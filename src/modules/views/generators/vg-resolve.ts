/**
 * Visibility/Graphics resolution shared by the section and elevation generators.
 *
 * Mirrors what the plan generator does: the view's effective VG (template + local overrides) plus the
 * phase / design-option stores decide whether an element draws and whether it draws halftone, including
 * VG "Filters" rules (hide / halftone by parameter value). With no template, no overrides and no filters
 * this resolves to "everything visible, nothing halftone", so existing views render exactly as before.
 */
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, SceneLayer } from "../scene";
import { paperToWorld } from "../scene";
import type { VisibilityGraphicsState } from "../../view-templates/types";
import { viewTemplatesStore } from "../../view-templates/view-templates-store";
import { getView, resolveViewPhase, vgSourceViewId } from "../store";
import { annotationCategoryGraphics, annotationCategoryVisible, lineWeightToPt, resolveElementVisibility, VG_TRANSPARENT_OPACITY, type ElementVisibilityInput, type ResolvedElementVisibility } from "../../view-templates/vg-apply";
import { patternDash, type GraphicsBand } from "../../object-styles/types";
import { objectStylesStore } from "../../object-styles/store";
import { phasesStore } from "../../phases/phases";
import { designOptionsStore } from "../../design-options/design-options";

export const HALFTONE_COLOR = "#9ca3af";
export const HALFTONE_WIDTH_PT = 0.15;

/** The view's effective VG (applied template + local overrides).
 *  A dependent view inherits its primary's binding (resolved, not
 *  copied) until a VG write gives it a binding of its own. */
export function resolveViewVg(def: ViewDef): VisibilityGraphicsState {
  let vgViewId = vgSourceViewId(def.id);
  if (vgViewId === def.id && def.primaryViewId
    && !viewTemplatesStore.hasViewBinding(def.id)) {
    vgViewId = def.primaryViewId;
  }
  return viewTemplatesStore.getEffectiveVg(
    vgViewId,
    vgViewId === def.id ? def.templateId ?? null : getView(vgViewId)?.templateId ?? null,
  );
}

export function buildVisibilityResolver(
  def: ViewDef,
  vg: VisibilityGraphicsState = resolveViewVg(def),
): (el: ElementVisibilityInput, subcategory?: string | null) => ResolvedElementVisibility {
  const cache = new Map<string, ResolvedElementVisibility>();
  return (el, subcategory) => {
    const key = subcategory ? `${el.id}|${subcategory}` : el.id;
    let r = cache.get(key);
    if (!r) {
      const viewPhase = resolveViewPhase(def.id) ?? def.phase;
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a, viewPhase),
        phaseGraphics: (a) => phasesStore.phaseGraphicsFor(a, viewPhase),
        discipline: def.discipline,
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      }, subcategory);
      cache.set(key, r);
    }
    return r;
  };
}

/**
 * Restyle entities with the view's category graphic overrides: projection line
 * colour, surface colour, line weight and transparency (Batch 4 Wave 1:
 * stroke + fill + text + hatch opacity at VG_TRANSPARENT_OPACITY, never
 * raising an opacity the entity already carries). Elements with no override
 * come back untouched (the same array, no copies), so views that use no
 * overrides render exactly as before. Applied before halftone, which still
 * wins on colour/weight: a halftoned element draws grey and thin whatever
 * colour its category asks for — but transparency survives halftone, so a
 * category set to both reads as faded background, not opaque grey.
 */
export interface GraphicOverrideInput {
  lineColor?: string | null; surfaceColor?: string | null;
  lineWeight?: number | null; linePattern?: string | null;
  cutLineColor?: string | null; cutLineWeight?: number | null;
  cutLinePattern?: string | null;
  transparent?: boolean;
  /** Resolved opacity 0–1 (Wave 4 graded transparency). */
  opacity?: number | null;
  /** Fill pattern overrides (Wave 3): VG cascade + object style. */
  surfacePattern?: string | null;
  cutPattern?: string | null;
  objectSurfacePattern?: string | null;
  objectCutPattern?: string | null;
}

/**
 * Restyle with a resolved override. `band` picks the cut or
 * projection fields (Batch 4 Wave 2); `viewScale` resolves the pen
 * weight through the line-weight-by-scale table. A pattern id
 * replaces the dash array; an unknown pattern id keeps the entity's
 * dash rather than inventing one.
 */
export function applyGraphicOverride(
  list: SceneEntity[],
  v: GraphicOverrideInput,
  band: GraphicsBand = "projection",
  viewScale?: number | null,
): SceneEntity[] {
  const color = (band === "cut" ? v.cutLineColor ?? v.lineColor : v.lineColor) ?? null;
  const surf = v.surfaceColor ?? null;
  const weight = band === "cut" ? v.cutLineWeight ?? v.lineWeight : v.lineWeight;
  const pt = lineWeightToPt(weight ?? null, viewScale);
  const patternId = band === "cut" ? v.cutLinePattern ?? v.linePattern : v.linePattern;
  const dash = patternId
    ? patternDash(objectStylesStore.getState(), patternId)
    : undefined;
  const fadeValue = Math.min(
    v.transparent ? VG_TRANSPARENT_OPACITY : 1,
    v.opacity != null ? v.opacity : 1,
  );
  const fade = fadeValue < 1 ? fadeValue : null;
  // Fill pattern (Wave 3): precedence object style < material < VG.
  // The VG cascade pattern always wins; the object-style pattern
  // applies only to faces whose pattern is not from material
  // graphics (entity.fromMaterial). "none" clears the pattern.
  const vgFillPattern = band === "cut" ? v.cutPattern : v.surfacePattern;
  const objectFillPattern = band === "cut"
    ? v.objectCutPattern : v.objectSurfacePattern;
  if (!color && !surf && pt === null && fade === null && dash === undefined
    && !vgFillPattern && !objectFillPattern) return list;
  const faded = (o: number | undefined): number =>
    Math.min(o ?? 1, fade ?? 1);
  const strokePatch = {
    ...(color ? { color } : {}),
    ...(pt !== null ? { widthPt: pt } : {}),
    ...(dash !== undefined ? { dash } : {}),
  };
  const fillPatternFor = (e: SceneEntity): string | null =>
    vgFillPattern
    ?? ("fromMaterial" in e && e.fromMaterial ? null : objectFillPattern)
    ?? null;
  return list.flatMap((e): SceneEntity[] => {
    switch (e.kind) {
      case "line": case "arc":
        return [{ ...e, stroke: { ...e.stroke, ...strokePatch, ...(fade !== null ? { opacity: faded(e.stroke.opacity) } : {}) } }];
      case "polyline": case "circle": {
        const styled: SceneEntity = {
          ...e,
          stroke: { ...e.stroke, ...strokePatch, ...(fade !== null ? { opacity: faded(e.stroke.opacity) } : {}) },
          ...(e.fill && (surf || fade !== null)
            ? { fill: { ...e.fill, ...(surf ? { color: surf } : {}), ...(fade !== null ? { opacity: faded(e.fill.opacity) } : {}) } }
            : {}),
        };
        const fillPattern = e.kind === "polyline" && e.closed && e.points.length >= 3
          ? fillPatternFor(e) : null;
        if (!fillPattern || fillPattern === "none" || e.kind !== "polyline") {
          return [styled];
        }
        if (e.fill) {
          // Solid poché gains the override pattern over its colour
          // (the solid becomes the background layer); outline stays.
          const { fill: _fill, ...outline } = styled as Extract<SceneEntity, { kind: "polyline" }>;
          return [
            {
              kind: "hatch", polygon: e.points, pattern: fillPattern,
              color: surf ?? "#374151", scale: viewScale ?? 50,
              backgroundColor: surf ?? e.fill.color,
              ...(e.fromMaterial ? { fromMaterial: true } : {}),
              ...(e.source ? { source: e.source } : {}),
              ...(fade !== null ? { opacity: faded(e.fill.opacity) } : {}),
            },
            outline,
          ];
        }
        if (band === "projection") {
          // Projection face (elevation/section rect) gains a surface
          // hatch under its outline. Cut-band outline rects are the
          // border of a hatch entity that restyles itself, so they
          // never grow a second hatch here.
          return [
            {
              kind: "hatch", polygon: e.points, pattern: fillPattern,
              color: surf ?? "#374151", scale: viewScale ?? 50,
              ...(e.source ? { source: e.source } : {}),
              ...(fade !== null ? { opacity: faded(undefined) } : {}),
            },
            styled,
          ];
        }
        return [styled];
      }
      case "hatch": {
        const fillPattern = fillPatternFor(e);
        return [{
          ...e,
          ...(fillPattern ? { pattern: fillPattern } : {}),
          ...(surf ? { color: surf } : {}),
          ...(fade !== null ? { opacity: faded(e.opacity) } : {}),
        }];
      }
      case "text":
        return [{
          ...e,
          ...(color ? { color } : {}),
          ...(fade !== null ? { opacity: faded(e.opacity) } : {}),
        }];
      default:
        return [e];
    }
  });
}

/**
 * Restyle one element's generated entities (Batch 4 Wave 2). Most
 * entities belong to the owner element and take its resolved
 * graphics; hosted-opening parts carry their own category/source
 * tags and resolve against the opening element instead — hiding
 * Doors drops the door rect inside a projected wall, and a Doors
 * colour no longer needs the wall's row to change. `lookup` finds
 * the part's element for filter matching; without it the part
 * resolves by category alone.
 */
export function restyleGeneratedEntities(
  list: SceneEntity[],
  owner: ElementVisibilityInput,
  resolve: (el: ElementVisibilityInput, subcategory?: string | null) => ResolvedElementVisibility,
  band: GraphicsBand,
  viewScale?: number | null,
  lookup?: (id: string) => ElementVisibilityInput | undefined,
): SceneEntity[] {
  const hasForeign = list.some(
    (e) => "category" in e && e.category && e.source && e.source !== owner.id,
  );
  const ownerVg = resolve(owner);
  if (!hasForeign) {
    const styled = applyGraphicOverride(list, ownerVg, band, viewScale);
    return ownerVg.halftone ? halftoneEntities(styled) : styled;
  }
  const out: SceneEntity[] = [];
  for (const e of list) {
    const foreign = "category" in e && e.category && e.source && e.source !== owner.id;
    if (!foreign) {
      const styled = applyGraphicOverride([e], ownerVg, band, viewScale);
      out.push(...(ownerVg.halftone ? halftoneEntities(styled) : styled));
      continue;
    }
    const partEl = lookup?.(e.source!) ?? { id: e.source!, category: e.category };
    const r = resolve(partEl, "subcategory" in e ? e.subcategory ?? null : null);
    if (!r.visible) continue;
    const styled = applyGraphicOverride([e], r, band, viewScale);
    out.push(...(r.halftone ? halftoneEntities(styled) : styled));
  }
  return out;
}

/** Restyle entities produced for a halftone element: light grey thin strokes, faded fills. New objects; input untouched. Stroke/text/hatch opacity is preserved (a transparent + halftone category stays faded). */
export function halftoneEntities(list: SceneEntity[]): SceneEntity[] {
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null, ...(e.stroke.opacity !== undefined ? { opacity: e.stroke.opacity } : {}) } };
      case "polyline": case "circle":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null, ...(e.stroke.opacity !== undefined ? { opacity: e.stroke.opacity } : {}) }, ...(e.fill ? { fill: { ...e.fill, opacity: Math.min(e.fill.opacity ?? 1, VG_TRANSPARENT_OPACITY) } } : {}) };
      case "hatch":
        return { ...e, color: HALFTONE_COLOR };
      case "text":
        return { ...e, color: HALFTONE_COLOR };
      default:
        return e;
    }
  });
}

/**
 * Restyle one annotation category's entities with its VG row (Batch 4
 * Wave 1): halftone / transparent / line colour / surface colour / line
 * weight, the same semantics model categories get. No override (or a
 * visibility-only row) returns the list untouched — the same array.
 * Callers gate category visibility first (annotationCategoryVisible);
 * subcategory visibility is gated here, per tagged entity (Wave 2):
 * hiding Grids.Bubble drops the bubbles and keeps the grid lines.
 * Halftone wins on colour/weight, transparency still fades, exactly
 * as for model geometry.
 */
export function applyAnnotationCategoryGraphics(
  list: SceneEntity[],
  vg: VisibilityGraphicsState,
  category: string,
  viewScale?: number | null,
): SceneEntity[] {
  if (!list.length) return list;
  const hasSub = list.some((e) => "subcategory" in e && e.subcategory);
  if (!hasSub) {
    const gfx = annotationCategoryGraphics(vg, category);
    if (!gfx) return list;
    const styled = applyGraphicOverride(list, gfx, "projection", viewScale);
    return gfx.halftone ? halftoneEntities(styled) : styled;
  }
  const out: SceneEntity[] = [];
  for (const e of list) {
    const sub = "subcategory" in e ? e.subcategory ?? null : null;
    if (sub && !annotationCategoryVisible(vg, category, sub)) continue;
    const gfx = annotationCategoryGraphics(vg, category, sub);
    if (!gfx) { out.push(e); continue; }
    const styled = applyGraphicOverride([e], gfx, "projection", viewScale);
    out.push(...(gfx.halftone ? halftoneEntities(styled) : styled));
  }
  return out;
}

/** Level datum ink: the blue datum convention the M3 section/elevation hooks already used. */
export const LEVEL_DATUM_COLOR = "#2563eb";

/**
 * Level datums for a section/elevation scene (Batch 4 Wave 1): a dashed
 * datum line at each level's elevation spanning [minX, maxX], a paper-
 * sized head (bubble) at the right end and a name + elevation label.
 * Scene Z is elevation in both generators, so the line's z IS the level
 * elevation. The caller gates on the Levels VG category and filters to
 * the view's vertical band; entities land on the annotation layer.
 */
export function levelDatumEntities(
  levels: ReadonlyArray<{ name: string; elevation: number }>,
  minX: number,
  maxX: number,
  viewScale: number,
): SceneEntity[] {
  const out: SceneEntity[] = [];
  const scale = Math.max(1, viewScale);
  const headR = paperToWorld(3.5, scale);
  for (const l of levels) {
    if (!Number.isFinite(l.elevation)) continue;
    out.push({
      kind: "line", x1: minX, z1: l.elevation, x2: maxX, z2: l.elevation,
      stroke: { color: LEVEL_DATUM_COLOR, widthPt: 0.12, dash: [3, 1, 0.6, 1] },
      source: `level:${l.name}`, subcategory: "Line",
    });
    out.push({
      kind: "circle", cx: maxX + headR, cz: l.elevation, r: headR,
      stroke: { color: LEVEL_DATUM_COLOR, widthPt: 0.25, dash: null },
      fill: { color: "#ffffff", opacity: 1 },
      source: `level:${l.name}`, subcategory: "Head",
    });
    out.push({
      kind: "text", x: maxX + headR, z: l.elevation,
      text: `${l.name} ${l.elevation >= 0 ? "+" : "-"}${Math.abs(l.elevation).toFixed(2)}`,
      anchor: "middle", sizePt: 2.6, rotation: 0, color: LEVEL_DATUM_COLOR,
      subcategory: "Head",
    });
  }
  return out;
}

/**
 * Detail level (Batch 1): the view's VG detailLevel is real in every 2D
 * renderer as a stroke-weight factor — Coarse 0.8 / Medium 1 / Fine 1.15,
 * the same factors the Plan Workspace has always used for its detail
 * control. It deliberately does not invent geometry LOD: no symbol is
 * suppressed and no element changes shape, so Coarse cannot hide model
 * content the way a visibility switch would. Text size is untouched
 * (annotation text is paper-sized at the view scale whatever the detail
 * level), and hatch pattern scale stays paper-true via the view scale.
 */
export type DetailLevel = VisibilityGraphicsState["detailLevel"];

export function detailStrokeFactor(level: DetailLevel | string | null | undefined): number {
  return level === "coarse" ? 0.8 : level === "fine" ? 1.15 : 1;
}

/** Scale every stroke width in a list by the detail factor. Medium (1)
 *  returns the list untouched — the same array, no copies — so default
 *  views render exactly as before. */
export function applyDetailLevelToEntities(list: SceneEntity[], level: DetailLevel | string | null | undefined): SceneEntity[] {
  const f = detailStrokeFactor(level);
  if (f === 1) return list;
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc": case "polyline": case "circle":
        return { ...e, stroke: { ...e.stroke, widthPt: e.stroke.widthPt * f } };
      default:
        return e;
    }
  });
}

/** Apply the detail factor to every layer of a scene (in place on the
 *  layer arrays; entities are copied only when the factor is not 1). */
export function applyDetailLevelToScene(scene: Scene2D, level: DetailLevel | string | null | undefined): Scene2D {
  if (detailStrokeFactor(level) === 1) return scene;
  const layers = scene.layers as SceneLayer;
  for (const key of Object.keys(layers) as Array<keyof SceneLayer>) {
    layers[key] = applyDetailLevelToEntities(layers[key], level);
  }
  return scene;
}

/**
 * Clip a scene to the view's stored crop rect, in scene space.
 *
 * Plan crops are world rects ({x: minX, y: minZ, w, h}) and the plan
 * generator clips in world space. A section/elevation scene's axes are
 * (distance along the view, elevation), so its crop is read the same
 * way in scene space: x = min scene-X, y = min scene-Z (elevation),
 * w/h in metres. The section/elevation generators ignored def.crop
 * entirely before Batch 1, so a cropped section drew the whole model.
 *
 * Mirrors scene-band's rules: lines are clipped exactly (Liang-Barsky),
 * polygon fills keep their visible part (vertices clamped), an arc or
 * circle straddling an edge is dropped rather than truncated (truncation
 * would invent a straight edge), text/symbols follow their anchor. An
 * unusable crop (non-finite, empty) clips nothing — never a blank view
 * by accident. Bounds are recomputed from what survived; if nothing
 * survived the bounds are the crop rect itself, so a sheet fitting the
 * scene shows the cropped window, not the whole model.
 */
export function clipSceneToCrop(scene: Scene2D, crop: ViewDef["crop"]): Scene2D {
  if (!crop) return scene;
  const minX = crop.x, minZ = crop.y;
  const maxX = crop.x + crop.w, maxZ = crop.y + crop.h;
  if (![minX, minZ, maxX, maxZ].every(Number.isFinite) || !(maxX > minX) || !(maxZ > minZ)) {
    return scene;
  }
  const clampX = (x: number) => Math.min(maxX, Math.max(minX, x));
  const clampZ = (z: number) => Math.min(maxZ, Math.max(minZ, z));
  const inside = (x: number, z: number) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;

  const clipLine = (x1: number, z1: number, x2: number, z2: number): [number, number, number, number] | null => {
    const dx = x2 - x1, dz = z2 - z1;
    let t0 = 0, t1 = 1;
    const edges: Array<[number, number]> = [
      [-dx, x1 - minX], [dx, maxX - x1],
      [-dz, z1 - minZ], [dz, maxZ - z1],
    ];
    for (const [p, q] of edges) {
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return null;
        continue;
      }
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
    return [x1 + t0 * dx, z1 + t0 * dz, x1 + t1 * dx, z1 + t1 * dz];
  };

  const bboxIntersects = (pts: Array<[number, number]>): boolean => {
    if (!pts.length) return false;
    const xs = pts.map((p) => p[0]);
    const zs = pts.map((p) => p[1]);
    return Math.max(...xs) >= minX && Math.min(...xs) <= maxX &&
      Math.max(...zs) >= minZ && Math.min(...zs) <= maxZ;
  };

  const clipEntity = (e: SceneEntity): SceneEntity | null => {
    switch (e.kind) {
      case "line": {
        const seg = clipLine(e.x1, e.z1, e.x2, e.z2);
        if (!seg) return null;
        if (Math.hypot(seg[2] - seg[0], seg[3] - seg[1]) < 1e-9) return null;
        return { ...e, x1: seg[0], z1: seg[1], x2: seg[2], z2: seg[3] };
      }
      case "polyline": {
        // A wall rectangle larger than the crop has no vertex inside it
        // yet plainly crosses it: closed shapes test their bounding box,
        // open ones test each segment, not just their vertices.
        const hit = e.closed
          ? bboxIntersects(e.points)
          : e.points.some(([x, z]) => inside(x, z)) ||
            e.points.some((p, i) => i > 0 && clipLine(e.points[i - 1][0], e.points[i - 1][1], p[0], p[1]) !== null);
        if (!hit) return null;
        return { ...e, points: e.points.map(([x, z]) => [clampX(x), clampZ(z)] as [number, number]) };
      }
      case "hatch": {
        if (!bboxIntersects(e.polygon)) return null;
        return { ...e, polygon: e.polygon.map(([x, z]) => [clampX(x), clampZ(z)] as [number, number]) };
      }
      case "arc":
      case "circle":
        return inside(e.cx - e.r, e.cz - e.r) && inside(e.cx + e.r, e.cz + e.r) ? e : null;
      case "text":
      case "symbol":
        return inside(e.x, e.z) ? e : null;
      default:
        return e;
    }
  };

  const layers = {} as SceneLayer;
  const xs: number[] = [];
  const zs: number[] = [];
  for (const key of Object.keys(scene.layers) as Array<keyof SceneLayer>) {
    layers[key] = scene.layers[key]
      .map(clipEntity)
      .filter((e): e is SceneEntity => e !== null);
    for (const e of layers[key]) {
      if (e.kind === "line") { xs.push(e.x1, e.x2); zs.push(e.z1, e.z2); }
      else if (e.kind === "polyline") { for (const [x, z] of e.points) { xs.push(x); zs.push(z); } }
      else if (e.kind === "arc" || e.kind === "circle") { xs.push(e.cx - e.r, e.cx + e.r); zs.push(e.cz - e.r, e.cz + e.r); }
      else if (e.kind === "hatch") { for (const [x, z] of e.polygon) { xs.push(x); zs.push(z); } }
      else if (e.kind === "text" || e.kind === "symbol") { xs.push(e.x); zs.push(e.z); }
    }
  }
  const bounds = xs.length
    ? { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) }
    : { minX, minZ, maxX, maxZ };
  return { bounds, layers, generatedAt: scene.generatedAt };
}
