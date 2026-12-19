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
import type { VisibilityGraphicsState } from "../../view-templates/types";
import { viewTemplatesStore } from "../../view-templates/view-templates-store";
import { getView, vgSourceViewId } from "../store";
import { lineWeightToPt, resolveElementVisibility, type ElementVisibilityInput, type ResolvedElementVisibility } from "../../view-templates/vg-apply";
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
): (el: ElementVisibilityInput) => ResolvedElementVisibility {
  const cache = new Map<string, ResolvedElementVisibility>();
  return (el) => {
    let r = cache.get(el.id);
    if (!r) {
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a),
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      });
      cache.set(el.id, r);
    }
    return r;
  };
}

/**
 * Restyle entities with the view's category graphic overrides: projection line
 * colour, surface colour and line weight. Elements with no override come back
 * untouched (the same array, no copies), so views that use no overrides render
 * exactly as before. Applied before halftone, which still wins: a halftoned
 * element draws grey and thin whatever colour its category asks for.
 */
export function applyGraphicOverride(
  list: SceneEntity[],
  v: { lineColor?: string | null; surfaceColor?: string | null; lineWeight?: number | null },
): SceneEntity[] {
  const color = v.lineColor ?? null;
  const surf = v.surfaceColor ?? null;
  const pt = lineWeightToPt(v.lineWeight ?? null);
  if (!color && !surf && pt === null) return list;
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc":
        return { ...e, stroke: { ...e.stroke, ...(color ? { color } : {}), ...(pt !== null ? { widthPt: pt } : {}) } };
      case "polyline": case "circle":
        return {
          ...e,
          stroke: { ...e.stroke, ...(color ? { color } : {}), ...(pt !== null ? { widthPt: pt } : {}) },
          ...(surf && e.fill ? { fill: { ...e.fill, color: surf } } : {}),
        };
      case "hatch":
        return surf ? { ...e, color: surf } : e;
      default:
        return e;
    }
  });
}

/** Restyle entities produced for a halftone element: light grey thin strokes, faded fills. New objects; input untouched. */
export function halftoneEntities(list: SceneEntity[]): SceneEntity[] {
  return list.map((e): SceneEntity => {
    switch (e.kind) {
      case "line": case "arc":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null } };
      case "polyline": case "circle":
        return { ...e, stroke: { color: HALFTONE_COLOR, widthPt: HALFTONE_WIDTH_PT, dash: null }, ...(e.fill ? { fill: { ...e.fill, opacity: Math.min(e.fill.opacity ?? 1, 0.35) } } : {}) };
      case "hatch":
        return { ...e, color: HALFTONE_COLOR };
      default:
        return e;
    }
  });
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
