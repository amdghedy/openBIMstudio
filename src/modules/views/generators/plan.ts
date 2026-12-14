/**
 * Plan view generator — wraps the existing plan-generator.ts and adapts
 * its PlanView output to the general Scene2D format.
 */

import { generatePlanView } from "../../drawings/plan-generator";
import type { PlanView } from "../../drawings/plan-types";
import { resolvePlanCrop } from "../../drawings/plan-crop";
import { scopeBoxesForView } from "../../scope-box/scope-box";
import { insulationBattingPoints } from "../annotate-distinctions";
import { POCHE_PATTERN_LINE } from "../../drawings/plan-poche";
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { emptyScene } from "../scene";
import { mirrorScene } from "../mirror-scene";
import { viewTemplatesStore } from "../../view-templates/view-templates-store";
import { lineWeightToPt, resolveElementVisibility } from "../../view-templates/vg-apply";
import { phasesStore } from "../../phases/phases";
import { cutPlaneRegionsForView } from "../../filled-regions/types";
import { designOptionsStore } from "../../design-options/design-options";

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
  const vg = viewTemplatesStore.getEffectiveVg(def.id, def.templateId ?? null);
  type Resolved = {
    visible: boolean;
    halftone: boolean;
    lineColor?: string | null;
    surfaceColor?: string | null;
    lineWeight?: number | null;
  };
  const resolved = new Map<string, Resolved>();
  const resolve = (el: { id: string; type?: string; category?: string; phaseCreated?: string | null; phaseDemolished?: string | null; designOptionId?: string | null; properties?: Record<string, unknown> }) => {
    let r = resolved.get(el.id);
    if (!r) {
      r = resolveElementVisibility(el, vg, {
        phaseVisible: (a) => phasesStore.isVisible(a),
        designOptionVisible: (id) => designOptionsStore.isVisible(id),
      });
      resolved.set(el.id, r);
    }
    return r;
  };

  // Plan regions: a closed outline that overrides the view's cut plane inside
  // itself (Revit's Plan Region). Only regions carrying a cut plane count, so a
  // filled or masking region still just draws.
  const cutRegions = cutPlaneRegionsForView(def.id);
  const cutPlaneAt = cutRegions.length
    ? (x: number, z: number): number => {
        // Region boundaries are [x, y] with y = -world Z (see Region2D).
        for (const r of cutRegions) {
          let inside = false;
          const poly = r.boundary;
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i][0], yi = poly[i][1];
            const xj = poly[j][0], yj = poly[j][1];
            const crosses = (yi > -z) !== (yj > -z) && x < ((xj - xi) * (-z - yi)) / (yj - yi + 1e-12) + xi;
            if (crosses) inside = !inside;
          }
          if (inside) return r.cutPlane;
        }
        return planCfg.levelElevation + planCfg.cutHeight;
      }
    : undefined;
  // A region may cut higher than the view's own top; widen the band so those
  // elements are not pre-filtered out before classification sees them.
  const regionTop = cutRegions.length ? Math.max(...cutRegions.map((r) => r.cutPlane)) : 0;
  const topHeight = cutRegions.length
    ? Math.max(def.plan.topHeight, regionTop - def.plan.levelElevation)
    : def.plan.topHeight;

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
    maxSegments: 250_000,
    // R14: the stored crop (ViewDef.crop) is read here — it was write-only
    // before — intersected with every scope box applied to this view, so
    // Crop View and scope boxes clip the model in the canonical plan too.
    crop: resolvePlanCrop({
      viewCrop: def.crop,
      scopeBoxes: scopeBoxesForView(def.id),
    }),
    visibility: {
      isVisible: (el) => resolve(el).visible,
      halftone: (el) => resolve(el).halftone,
      // View-graphics graphic overrides: the plan generator stamps these onto
      // the geometry each element emits, and the scene mapping below paints
      // them. No override means the default style, exactly as before.
      style: (el) => {
        const r = resolve(el);
        return r.lineColor || r.surfaceColor || r.lineWeight != null
          ? { lineColor: r.lineColor ?? null, surfaceColor: r.surfaceColor ?? null, lineWeight: r.lineWeight ?? null }
          : null;
      },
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
    if (f.pattern && f.pattern !== "poche") {
      scene.layers.cut.push({
        kind: "hatch",
        polygon: f.points,
        pattern: f.pattern,
        color: f.halftone ? "#9ca3af" : (f.surfaceColor ?? POCHE_PATTERN_LINE),
        scale: Math.max(1, def.scale),
        source: f.source,
      });
    } else {
      scene.layers.cut.push({
        kind: "polyline",
        points: f.points,
        closed: true,
        stroke: f.halftone
          ? { color: "#9ca3af", widthPt: 0.12, dash: null }
          : { color: f.lineColor ?? POCHE_PATTERN_LINE, widthPt: lineWeightToPt(f.lineWeight) ?? 0.12, dash: null },
        fill: { color: f.surfaceColor ?? f.color, opacity: f.halftone ? 0.35 : 1 },
        source: f.source,
      });
    }
  }

  for (const seg of planView.segments) {
    const base = seg.halftone ? HALFTONE_STYLE : ((STYLE as any)[seg.kind] ?? STYLE.cut);
    const pt = seg.halftone ? null : lineWeightToPt(seg.lineWeight);
    const style = !seg.halftone && (seg.lineColor || pt !== null)
      ? { ...base, color: seg.lineColor ?? base.color, widthPt: pt ?? base.widthPt }
      : base;
    // G7: insulation runs export as batting polylines, not plain lines.
    if (seg.lineStyle === "insulation") {
      const pts = insulationBattingPoints(seg.x1, seg.z1, seg.x2, seg.z2);
      const entity: SceneEntity = {
        kind: "polyline", points: pts.map((q) => [q.x, q.z] as [number, number]),
        closed: false, stroke: style, source: seg.source,
      };
      scene.layers.cut.push(entity);
      continue;
    }
    const entity: SceneEntity = {
      kind: "line", x1: seg.x1, z1: seg.z1, x2: seg.x2, z2: seg.z2, stroke: style, source: seg.source,
    };
    if (seg.kind === "grid") scene.layers.grid.push(entity);
    else if (seg.kind === "overhead") scene.layers.overhead.push(entity);
    else if (seg.kind === "below" || seg.kind === "beyond") scene.layers.below.push(entity);
    else scene.layers.cut.push(entity);
  }

  for (const arc of planView.arcs) {
    // R7: swing arcs carry their opening's line kind — an overhead door
    // swing draws dashed like its leaf instead of solid-cut. The VG
    // overrides (lineColor/lineWeight) still apply on top of that base.
    const arcBase = arc.lineKind && arc.lineKind !== "cut"
      ? (STYLE as Record<string, StrokeStyle>)[arc.lineKind] ?? STYLE.cut
      : STYLE.cut;
    const arcStyle = arc.halftone
      ? HALFTONE_STYLE
      : (arc.lineColor || arc.lineWeight != null
        ? { ...arcBase, color: arc.lineColor ?? arcBase.color, widthPt: lineWeightToPt(arc.lineWeight) ?? arcBase.widthPt }
        : arcBase);
    scene.layers.cut.push({
      kind: "arc", cx: arc.cx, cz: arc.cz, r: arc.r, a0: arc.start, a1: arc.end, stroke: arcStyle,
      source: arc.source,
    });
  }

  for (const t of planView.texts) {
    scene.layers.symbols.push({
      kind: "text",
      x: t.x, z: t.z,
      text: t.text,
      anchor: t.anchor ?? "middle",
      sizePt: (t.size ?? 0.4) * 10,
      rotation: t.rotation ?? 0,
      color: t.kind === "grid" ? "#a04a4a" : "#1a1a1a",
    });
  }

  scene.generatedAt = Date.now();
  viewExt?.plan?.(def, scene);
  // A ceiling plan is the reflected plan: same model, mirrored about the view's
  // vertical axis, because the view looks up instead of down. Applied last, so
  // every layer (model, poché, symbols) goes through the same mapping.
  return def.kind === "rcp" ? mirrorScene(scene) : scene;
}