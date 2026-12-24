/**
 * Plan view generator — wraps the existing plan-generator.ts and adapts
 * its PlanView output to the general Scene2D format.
 */

import { generatePlanView } from "../../drawings/plan-generator";
import type { PlanView } from "../../drawings/plan-types";
import { resolvePlanCrop } from "../../drawings/plan-crop";
import { scopeBoxesForView } from "../../scope-box/scope-box";
import { annotationSourceViewId, getView, resolveViewPhase, vgSourceViewId } from "../store";
import { insulationBattingPoints } from "../annotate-distinctions";
import { POCHE_PATTERN_LINE } from "../../drawings/plan-poche";
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { emptyScene, paperToWorld } from "../scene";
import { mirrorScene } from "../mirror-scene";
import { viewTemplatesStore } from "../../view-templates/view-templates-store";
import { applyAnnotationCategoryGraphics, applyDetailLevelToScene } from "./vg-resolve";
import { annotationCategoryVisible, lineWeightToPt, resolveElementVisibility, resolveFragmentVisibility, VG_TRANSPARENT_OPACITY } from "../../view-templates/vg-apply";
import { patternDash } from "../../object-styles/types";
import { objectStylesStore } from "../../object-styles/store";
import { phasesStore } from "../../phases/phases";
import { planRegionCutPlaneAt, planRegionHighestCut } from "../../filled-regions/types";
import { migrateLegacyRegionsNow } from "../region-migration";
import { designOptionsStore } from "../../design-options/design-options";
import { GRID_BUBBLE_RADIUS_MM, isGridBubbleHidden } from "../../grid-bubbles/types";
import { datumSceneEntities, planDatumsAsScene } from "../../datum/datum-2d";

/** Matchline stroke: the drawing-convention heavy dash, dark red-brown. */
const MATCHLINE_COLOR = "#7c2d12";

function stroke(color: string, widthPt: number, dash: number[] | null = null): StrokeStyle {
  return { color, widthPt, dash };
}

const STYLE = {
  cut:      stroke("#111827", 0.35, null),
  overhead: stroke("#6b7280", 0.18, [1.2, 0.8]),
  below:    stroke("#9ca3af", 0.15, [0.6, 0.8]),
  // R10 — Revit <Beyond> line style for the Bottom-to-View-Depth band:
  // lighter and more sparsely dashed than the below/projection style, so
  // the three below-cut bands read cut > below > beyond. Routed to the
  // below layer (drawn first, underneath) — the SVG renderer itself is
  // stroke-agnostic and needs no change.
  beyond:   stroke("#b6bcc8", 0.12, [0.4, 1.0]),
  grid:     stroke("#b91c1c", 0.20, [3, 0.6, 0.6, 0.6]),
};

/** Revit-style halftone: light grey, thin — the element reads as background. */
const HALFTONE_STYLE = stroke("#9ca3af", 0.15, null);

export async function generatePlanScene(def: ViewDef): Promise<Scene2D> {
  if (!def.plan) return emptyScene();
  // Captured for the plan-region callback below: TypeScript does not carry the
  // narrowing into a closure.
  const planCfg = def.plan;

  // Per-view Visibility/Graphics: the view's effective VG (applied template
  // + local overrides) decides which elements draw and which draw halftone.
  // With no template and no local overrides this resolves to the default VG
  // (everything visible, nothing halftone), so existing views render
  // exactly as before. Phase / design-option predicates come from the real
  // stores, so the plan honours the same combined filter as the 3D bridge.
  // Dependent view: VG, plan-region cuts and matchlines resolve from
  // the primary (shared detailing); crop/scale stay the dependent's own.
  const sourceId = annotationSourceViewId(def.id);
  const vgViewId = vgSourceViewId(def.id);
  const vg = viewTemplatesStore.getEffectiveVg(
    vgViewId,
    vgViewId === def.id ? def.templateId ?? null : getView(vgViewId)?.templateId ?? null,
  );
  type Resolved = ReturnType<typeof resolveElementVisibility>;
  const resolved = new Map<string, Resolved>();
  const resolve = (
    el: { id: string; type?: string; category?: string; phaseCreated?: string | null; phaseDemolished?: string | null; designOptionId?: string | null; properties?: Record<string, unknown> },
    subcategory?: string | null,
  ) => {
    const key = subcategory ? `${el.id}|${subcategory}` : el.id;
    let r = resolved.get(key);
    if (!r) {
      const viewPhase = resolveViewPhase(def.id) ?? def.phase;
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a, viewPhase),
        phaseGraphics: (a) => phasesStore.phaseGraphicsFor(a, viewPhase),
        discipline: def.discipline,
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      }, subcategory);
      resolved.set(key, r);
    }
    return r;
  };

  // Plan regions: a closed outline that overrides the view's cut plane inside
  // itself (Revit's Plan Region). Only regions carrying a cut plane count, so a
  // filled or masking region still just draws. Legacy `plan:<levelName>`
  // records are rekeyed onto this view's id first, or the lookup below
  // would never find a region placed before the rekey.
  migrateLegacyRegionsNow();
  const cutPlaneAt = planRegionCutPlaneAt(sourceId, planCfg.levelElevation + planCfg.cutHeight) ?? undefined;
  // A region may cut higher than the view's own top; widen the band so those
  // elements are not pre-filtered out before classification sees them.
  const regionTop = planRegionHighestCut(sourceId);
  const topHeight = regionTop
    ? Math.max(planCfg.topHeight, regionTop - planCfg.levelElevation)
    : planCfg.topHeight;

  const planView: PlanView = await generatePlanView({
    levelName: def.name,
    levelElevation: def.plan.levelElevation,
    cutHeight: def.plan.cutHeight,
    cutDepth: def.plan.bottomDepth,
    viewRangeTop: topHeight,
    viewRangeBottom: def.plan.bottomDepth,
    viewDepth: def.plan.viewDepth,
    includeOverhead: true,
    // A reflected ceiling plan looks up: the floor and everything standing on it
    // below the cut plane is behind the viewer, so it does not draw. The bands
    // above the cut plane (the ceiling and what hangs under it) do.
    includeBelow: def.kind !== "rcp",
    // Plan regions: a closed outline cuts at its own plane inside itself.
    cutPlaneAt,
    viewId: sourceId,
    maxSegments: 250_000,
    // R14: the stored crop (ViewDef.crop) is read here — it was write-only
    // before — intersected with every scope box applied to this view, so
    // Crop View and scope boxes clip the model in the canonical plan too.
    crop: resolvePlanCrop({
      viewCrop: def.crop,
      // Scope boxes applied to the dependent itself, plus (for a
      // dependent) its primary's — application is inherited, not copied.
      scopeBoxes: [...new Map(
        [...scopeBoxesForView(def.id), ...(sourceId !== def.id ? scopeBoxesForView(sourceId) : [])]
          .map((b) => [b.id, b]),
      ).values()],
    }),
    visibility: {
      isVisible: (el) => resolve(el).visible,
      halftone: (el) => resolve(el).halftone,
      // V/G cuttability: a category the view sets to Projection is not cut.
      cut: (el) => resolve(el).cut !== "projection",
      // View-graphics graphic overrides, resolved through the Wave 2
      // precedence cascade (object style < VG < subcategory < filter):
      // the plan generator stamps these onto the geometry each element
      // (or hosted part) emits, and the scene mapping below paints
      // them. No override means the default style, exactly as before.
      style: (el, subcategory) => {
        const r = resolve(el, subcategory);
        return {
          lineColor: r.lineColor ?? null,
          surfaceColor: r.surfaceColor ?? null,
          lineWeight: r.lineWeight ?? null,
          linePattern: r.linePattern ?? null,
          cutLineColor: r.cutLineColor ?? null,
          cutLineWeight: r.cutLineWeight ?? null,
          cutLinePattern: r.cutLinePattern ?? null,
          surfacePattern: r.surfacePattern ?? null,
          cutPattern: r.cutPattern ?? null,
          objectSurfacePattern: r.objectSurfacePattern ?? null,
          objectCutPattern: r.objectCutPattern ?? null,
          transparent: !!r.transparent,
          halftone: r.halftone,
          ...(r.opacity !== undefined ? { opacity: r.opacity } : {}),
        };
      },
      partVisible: (el, subcategory) => resolve(el, subcategory).visible,
      // Linked fragments (Wave 4): category VG + per-link override
      // through the same cascade; a hidden link or category drops
      // the fragment geometry before it is read.
      fragment: ({ modelId, itemId, category }) =>
        resolveFragmentVisibility(vg, modelId, itemId, category),
    },
  });

  // M3 plan-graphics anchors (see modules/bim-gaps/m3-register.ts):
  // planFilter runs BEFORE the scene is built from planView — it drops
  // base geometry that M3 symbols replace (stairs, railings, ...) and
  // gates the base poche fills when the poche toggle is off. plan runs
  // AFTER the scene is built, adding room tags, door/window marks and
  // the remaining M3 symbols. Order matters. Only the plan hooks are
  // wired here: the section/elevation hooks replace the base generators
  // wholesale and are out of scope for the plan-graphics toggles.
  // Guarded for non-browser runtimes (node tests) where window is absent.
  // The hook shape is typed (no `any`): planFilter drops base geometry
  // that M3 symbols replace and gates the base poche fills, plan adds the
  // M3 symbols into the finished scene.
  interface ObsViewExt {
    planFilter?: (planView: PlanView, def: ViewDef) => void;
    plan?: (def: ViewDef, scene: Scene2D) => void;
  }
  const viewExt = (typeof window === "undefined"
    ? undefined
    : (window as unknown as Record<string, unknown>).__obsViewExt) as ObsViewExt | undefined;
  viewExt?.planFilter?.(planView, def);

  const scene = emptyScene();
  scene.bounds = {
    minX: planView.bounds.minX,
    minZ: planView.bounds.minZ,
    maxX: planView.bounds.maxX,
    maxZ: planView.bounds.maxZ,
  };

  // Wall poché cut-fills: patterned fills become hatch entities (paper-true
  // via the view scale), solid fills become filled polylines — both in the
  // cut layer so sheets and PDF exports inherit the Revit-style poché.
  for (const f of planView.fills ?? []) {
    if (!f.points || f.points.length < 3) continue;
    // Surface fills (slab/roof/ceiling faces below the cut) ride the
    // project layer under the cut linework; cut poché stays cut.
    const layer = f.band === "surface" ? scene.layers.project : scene.layers.cut;
    if ((f.pattern && f.pattern !== "poche") || f.backgroundPattern) {
      layer.push({
        kind: "hatch",
        polygon: f.points,
        pattern: f.pattern && f.pattern !== "poche" ? f.pattern : "none",
        color: f.halftone ? "#9ca3af"
          : (f.surfaceColor ?? f.patternColor ?? POCHE_PATTERN_LINE),
        scale: Math.max(1, def.scale),
        source: f.source,
        ...(f.backgroundPattern !== undefined
          ? { backgroundPattern: f.backgroundPattern } : {}),
        ...(f.backgroundColor !== undefined
          ? { backgroundColor: f.backgroundColor } : {}),
        ...(f.fromMaterial ? { fromMaterial: true } : {}),
        ...(f.category ? { category: f.category } : {}),
        ...((f.transparent || f.vgOpacity !== undefined || f.opacity !== undefined)
          ? { opacity: Math.min(
            f.opacity ?? 1,
            f.transparent ? VG_TRANSPARENT_OPACITY : 1,
            f.vgOpacity ?? 1,
          ) }
          : {}),
      });
    } else {
      layer.push({
        kind: "polyline",
        points: f.points,
        closed: true,
        stroke: {
          ...(f.halftone
            ? { color: "#9ca3af", widthPt: 0.12, dash: null }
            : {
              color: f.cutLineColor ?? f.lineColor ?? POCHE_PATTERN_LINE,
              widthPt: lineWeightToPt(f.cutLineWeight ?? f.lineWeight, def.scale) ?? 0.12,
              dash: patternDash(objectStylesStore.getState(), f.cutLinePattern ?? f.linePattern) ?? null,
            }),
          ...((f.transparent || f.vgOpacity !== undefined)
            ? { opacity: Math.min(
              f.transparent ? VG_TRANSPARENT_OPACITY : 1, f.vgOpacity ?? 1,
            ) }
            : {}),
        },
        fill: {
          color: f.surfaceColor ?? f.backgroundColor ?? f.color,
          opacity: Math.min(f.halftone ? VG_TRANSPARENT_OPACITY : 1, f.opacity ?? 1,
            f.transparent ? VG_TRANSPARENT_OPACITY : 1, f.vgOpacity ?? 1),
        },
        source: f.source,
        ...(f.fromMaterial ? { fromMaterial: true } : {}),
        ...(f.category ? { category: f.category } : {}),
      });
    }
  }

  // Grids are an annotation category: the VG Grids row (AND the
  // showAnnotations master) decides whether grid lines and bubbles draw.
  // The plan generator emits them unconditionally; this scene mapping is
  // where the view's answer applies.
  const gridsVisible = annotationCategoryVisible(vg, "Grids");
  for (const seg of planView.segments) {
    if (seg.kind === "grid" && !gridsVisible) continue;
    const base = seg.halftone ? HALFTONE_STYLE : ((STYLE as any)[seg.kind] ?? STYLE.cut);
    // Band fields (Wave 2): cut segments paint the cut fields; the
    // overhead/below/beyond bands paint projection colour/weight but
    // keep their band dash — those bands are the <Overhead>/<Beyond>
    // line styles, and a category pattern must not silently solidify
    // an overhead line. Pattern applies on the cut band here and on
    // projection geometry in section/elevation.
    const isCut = seg.kind === "cut";
    const segColor = isCut ? seg.cutLineColor ?? seg.lineColor : seg.lineColor;
    const pt = seg.halftone
      ? null
      : lineWeightToPt(isCut ? seg.cutLineWeight ?? seg.lineWeight : seg.lineWeight, def.scale);
    const dash = !seg.halftone && isCut
      ? patternDash(objectStylesStore.getState(), seg.cutLinePattern ?? seg.linePattern)
      : undefined;
    const style: StrokeStyle = {
      ...(!seg.halftone && (segColor || pt !== null || dash !== undefined)
        ? {
          ...base,
          color: segColor ?? base.color,
          widthPt: pt ?? base.widthPt,
          ...(dash !== undefined ? { dash } : {}),
        }
        : base),
      ...((seg.transparent || seg.vgOpacity !== undefined)
        ? { opacity: Math.min(
          seg.transparent ? VG_TRANSPARENT_OPACITY : 1, seg.vgOpacity ?? 1,
        ) }
        : {}),
    };
    // G7: insulation runs export as batting polylines, not plain lines.
    if (seg.lineStyle === "insulation") {
      const pts = insulationBattingPoints(seg.x1, seg.z1, seg.x2, seg.z2);
      const entity: SceneEntity = {
        kind: "polyline", points: pts.map((q) => [q.x, q.z] as [number, number]),
        closed: false, stroke: style, source: seg.source,
        subcategory: seg.subcategory, category: seg.category,
      };
      scene.layers.cut.push(entity);
      continue;
    }
    const entity: SceneEntity = {
      kind: "line", x1: seg.x1, z1: seg.z1, x2: seg.x2, z2: seg.z2, stroke: style, source: seg.source,
      subcategory: seg.subcategory, category: seg.category,
    };
    if (seg.kind === "grid") scene.layers.grid.push(entity);
    else if (seg.kind === "overhead") scene.layers.overhead.push(entity);
    else if (seg.kind === "below" || seg.kind === "beyond") scene.layers.below.push(entity);
    else scene.layers.cut.push(entity);
  }

  // Grids annotation graphics (halftone / colour / weight / transparent)
  // restyle the grid lines the same way the annotation layer restyles
  // dimensions; visibility was gated above.
  scene.layers.grid = applyAnnotationCategoryGraphics(scene.layers.grid, vg, "Grids", def.scale);

  for (const arc of planView.arcs) {
    // R7: swing arcs carry their opening's line kind — an overhead door
    // swing draws dashed like its leaf instead of solid-cut. The VG
    // overrides (lineColor/lineWeight) still apply on top of that base.
    const arcBase = arc.lineKind && arc.lineKind !== "cut"
      ? (STYLE as Record<string, StrokeStyle>)[arc.lineKind] ?? STYLE.cut
      : STYLE.cut;
    const arcIsCut = !arc.lineKind || arc.lineKind === "cut";
    const arcColor = arcIsCut ? arc.cutLineColor ?? arc.lineColor : arc.lineColor;
    const arcDash = arcIsCut
      ? patternDash(objectStylesStore.getState(), arc.cutLinePattern ?? arc.linePattern)
      : undefined;
    const arcStyle: StrokeStyle = {
      ...(arc.halftone
        ? HALFTONE_STYLE
        : (arcColor || arc.lineWeight != null || arc.cutLineWeight != null || arcDash !== undefined
          ? {
            ...arcBase,
            color: arcColor ?? arcBase.color,
            widthPt: lineWeightToPt(
              arcIsCut ? arc.cutLineWeight ?? arc.lineWeight : arc.lineWeight, def.scale,
            ) ?? arcBase.widthPt,
            ...(arcDash !== undefined ? { dash: arcDash } : {}),
          }
          : arcBase)),
      ...((arc.transparent || arc.vgOpacity !== undefined)
        ? { opacity: Math.min(
          arc.transparent ? VG_TRANSPARENT_OPACITY : 1, arc.vgOpacity ?? 1,
        ) }
        : {}),
    };
    scene.layers.cut.push({
      kind: "arc", cx: arc.cx, cz: arc.cz, r: arc.r, a0: arc.start, a1: arc.end, stroke: arcStyle,
      source: arc.source, subcategory: arc.subcategory, category: arc.category,
    });
  }

  const gridHeadEntities: SceneEntity[] = [];
  for (const t of planView.texts) {
    if (t.kind === "grid" && !gridsVisible) continue;
    // Per-view bubble hiding (Batch 2b): this view's own list — a
    // dependent carries its own, so hiding a bubble here never hides
    // it on the primary (or vice versa). The grid line above is
    // untouched; VG Grids / Grids.Bubble still gate line and bubbles.
    if (t.kind === "grid" && isGridBubbleHidden(def.hiddenGridBubbles, t.gridId, t.gridEnd)) continue;
    const color = t.kind === "grid" ? "#a04a4a" : "#1a1a1a";
    // A grid head is a bubble: the ring and its label are annotation, so they
    // ride the annotation layer (the one dimensions and tags use) at paper
    // size — the ring is GRID_BUBBLE_RADIUS_MM on paper whatever the view
    // scale, which is what makes it scale with the view instead of the model.
    const layer = t.kind === "grid" ? gridHeadEntities
      : t.bubble ? scene.layers.annotation : scene.layers.symbols;
    if (t.bubble) {
      layer.push({
        kind: "circle",
        cx: t.x, cz: t.z,
        r: paperToWorld(t.bubbleRadiusMm ?? GRID_BUBBLE_RADIUS_MM, Math.max(1, def.scale)),
        stroke: { color, widthPt: 0.35, dash: null },
        ...(t.kind === "grid" ? { subcategory: "Bubble", category: "Grids" } : {}),
      });
    }
    layer.push({
      kind: "text",
      x: t.x, z: t.z,
      text: t.text,
      anchor: t.anchor ?? "middle",
      sizePt: (t.size ?? 0.4) * 10,
      rotation: t.rotation ?? 0,
      color,
      ...(t.kind === "grid" ? { subcategory: "Bubble" as const, category: "Grids" } : {}),
    });
  }
  // Grid heads are Grids annotation: restyle with the grid lines, then
  // land on the annotation layer (bubble) / symbols layer as before.
  for (const e of applyAnnotationCategoryGraphics(gridHeadEntities, vg, "Grids", def.scale)) {
    scene.layers.annotation.push(e);
  }

  // Matchlines: a heavy dashed polyline with a label at each end, on the
  // annotation layer (the one dimensions and tags use), paper-scaled so the
  // dashes and the labels hold at any view scale. Not model linework.
  // The Matchlines VG category (AND showAnnotations) gates them, like
  // every other annotation kind; the generator already filtered them to
  // this view (bound here, or legacy unbound).
  const matchlineEntities: SceneEntity[] = [];
  for (const m of annotationCategoryVisible(vg, "Matchlines") ? planView.matchlines ?? [] : []) {
    if (m.points.length < 2) continue;
    const scale = Math.max(1, def.scale);
    matchlineEntities.push({
      kind: "polyline",
      points: m.points.map((p) => [p.x, p.z] as [number, number]),
      closed: false,
      stroke: { color: MATCHLINE_COLOR, widthPt: 0.7, dash: [4, 1.5] },
      subcategory: "Line", category: "Matchlines",
    });
    const first = m.points[0];
    const last = m.points[m.points.length - 1];
    const dx = last.x - first.x, dz = last.z - first.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len, uz = dz / len;
    const off = paperToWorld(5, scale);
    const ends: Array<[string, number, number]> = [
      [m.leftLabel, first.x - ux * off, first.z - uz * off],
      [m.rightLabel, last.x + ux * off, last.z + uz * off],
    ];
    for (const [label, x, z] of ends) {
      matchlineEntities.push({
        kind: "text", x, z, text: label, anchor: "middle", sizePt: 3, rotation: 0,
        color: MATCHLINE_COLOR, subcategory: "Label", category: "Matchlines",
      });
    }
  }

  for (const e of applyAnnotationCategoryGraphics(matchlineEntities, vg, "Matchlines", def.scale)) {
    scene.layers.annotation.push(e);
  }

  // Datum (Batch 8 Wave 3, audit 75): scope-box footprints and
  // reference-plane lines on the annotation layer, gated and
  // restyled by their VG categories like matchlines. An RCP mirrors
  // the whole scene below, datum included.
  for (const category of ["ScopeBoxes", "ReferencePlanes"] as const) {
    if (!annotationCategoryVisible(vg, category)) continue;
    const shapes = planDatumsAsScene(
      (planView.datums ?? []).filter((d) =>
        (d.kind === "scope-box") === (category === "ScopeBoxes")),
    );
    for (const e of applyAnnotationCategoryGraphics(
      datumSceneEntities(shapes), vg, category, def.scale,
    )) {
      scene.layers.annotation.push(e);
    }
  }

  scene.generatedAt = Date.now();
  viewExt?.plan?.(def, scene);
  // Detail level (Batch 1): the view's VG detailLevel scales every stroke
  // (Coarse 0.8 / Medium 1 / Fine 1.15) — applied after the M3 extras hook
  // so symbols and model linework carry the same weight. The annotation
  // layer applies the same factor separately (annotation-layer.ts).
  applyDetailLevelToScene(scene, vg.detailLevel);
  // A ceiling plan is the reflected plan: same model, mirrored about the view's
  // vertical axis, because the view looks up instead of down. Applied last, so
  // every layer (model, poché, symbols) goes through the same mapping.
  return def.kind === "rcp" ? mirrorScene(scene) : scene;
}