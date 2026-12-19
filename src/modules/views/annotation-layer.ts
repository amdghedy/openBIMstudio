/**
 * Annotation layer.
 *
 * Given a view id, gathers the dimensions and tags that belong to that view,
 * resolves each against the current element model, and returns the combined
 * SceneEntity[] for the annotation layer of the view's Scene2D.
 *
 * This is the single integration point between the annotation model and the
 * rendering pipeline. Call it from the view generator, and dims/tags flow
 * through the same SVG renderer as wall lines.
 */

import { getElements, getGrids, getLevels } from "../../features/authoring";
import type { AuthoredElement } from "../projects/types";
import { getDimensions, getTags, getNotes, getCallouts } from "./annotations";
import { annotationSourceViewId, getView, vgSourceViewId } from "./store";
import { planAnnotationEntities, type PlanAnnotationKind } from "./plan-annotation-geometry";
import { planAnnotationSet } from "./plan-annotation-source";
import { resolveDimension } from "./dimension-engine";
import { resolveTag } from "./tag-engine";
import type { SceneEntity } from "./scene";
import { paperToWorld } from "./scene";
import { viewTemplatesStore } from "../view-templates/view-templates-store";
import { annotationCategoryVisible } from "../view-templates/vg-apply";
import type { VisibilityGraphicsState } from "../view-templates/types";
import { applyDetailLevelToEntities } from "./generators/vg-resolve";
import { listAllRevisions, listCloudsVisibleInView } from "../revisions/model";
import { cloudPolygonToPolyline, revisionDeltaTag } from "../revisions/cloud-renderer";
import { regionSceneEntities } from "../filled-regions/scene-entities";
import { getRegions } from "../filled-regions/types";
import { migrateLegacyRegionsNow } from "./region-migration";
import { getAssignments, getKeynoteTagMode } from "../keynotes/types";
import {
  keynoteAnchorFromElements, keynoteTagSceneEntities, keynoteTagsFromAssignments,
} from "../keynotes/render";
import { mirrorEntities } from "./mirror-scene";

/** Revision-cloud stroke (red) — matches the SVG cloud renderer. */
const CLOUD_COLOR = "#ef4444";

export interface AnnotationStats {
  dimensions: number;
  dimensionsInvalid: number;
  tags: number;
  tagsInvalid: number;
  notes: number;
  callouts: number;
  /** Entities projected from the plan workspace's own annotation records. */
  planAnnotations?: number;
  /** Filled / masking / plan regions drawn (detail layer). */
  regions?: number;
  /** Keynote tags drawn. */
  keynotes?: number;
}

export interface AnnotationLayerResult {
  entities: SceneEntity[];
  /**
   * Detail-item entities (regions), for the scene's `detail` layer:
   * above model linework, below annotation. A masking region merged
   * into the annotation layer would paint over dimensions and bubbles.
   */
  detailEntities: SceneEntity[];
  stats: AnnotationStats;
}

export interface AnnotationLayerOptions {
  /** Effective VG already resolved by the caller; wins over fallbackTemplateId. */
  vg?: VisibilityGraphicsState;
  /** The ViewDef's templateId, for views with no store binding yet — the
   *  same fallback the plan generator passes (generators/plan.ts). Without
   *  it a template assigned only on the ViewDef hid model categories in
   *  the plan but never hid a dimension on the sheet. */
  fallbackTemplateId?: string | null;
}

export function buildAnnotationLayer(
  viewId: string,
  viewScale: number,
  elements: readonly AuthoredElement[] = getElements(),
  options: AnnotationLayerOptions = {},
): AnnotationLayerResult {
  const entities: SceneEntity[] = [];
  const detailEntities: SceneEntity[] = [];
  const stats: AnnotationStats = {
    dimensions: 0,
    dimensionsInvalid: 0,
    tags: 0,
    tagsInvalid: 0,
    notes: 0,
    callouts: 0,
  };

  // Frame gate: every record this layer draws is plan-frame (world XZ).
  // A section, elevation, detail, drafting, legend or schedule view has
  // a different frame, so plan annotation bound to one is preserved but
  // not drawn until a frame transform exists (Batch 2b) — drawing it in
  // plan coordinates on a section was simply wrong ink. Legend and
  // schedule tables come from their own generators and are unaffected.
  // An unknown view id keeps the historical behaviour (bound records
  // draw, legacy unbound do not): callers with no store binding yet
  // still get their annotation.
  const viewKind = getView(viewId)?.kind ?? "unknown";
  if (viewKind !== "plan" && viewKind !== "rcp" && viewKind !== "unknown") {
    return { entities: [], detailEntities: [], stats };
  }

  // Dependent view (Batch 2 Wave 3): annotation records are read from
  // the primary — canonical, plan-workspace projection, regions,
  // clouds, keynotes — so detailing placed on the primary draws here
  // with no copy step. The dependent keeps its own crop/annotation
  // crop/scale (the caller's scene and this layer's viewScale), and
  // legacy unbound/null records keep their every-plan behaviour.
  const sourceId = annotationSourceViewId(viewId);

  // View templates / VG, per annotation category: the showAnnotations
  // master switch AND each category's own override (Dimensions, Tags,
  // TextNotes, Sections, RevisionClouds). With no template this resolves
  // to the default VG (everything visible), so existing views are
  // unaffected. A hidden kind contributes no entities and no stats.
  // VG is inherited from the primary the same way (vgSourceViewId):
  // resolved from the primary's binding, never copied onto the
  // dependent, until a VG write on the dependent gives it its own.
  const vgViewId = vgSourceViewId(viewId);
  const vg = options.vg
    ?? viewTemplatesStore.getEffectiveVg(
      vgViewId,
      vgViewId === viewId
        ? options.fallbackTemplateId ?? null
        : getView(vgViewId)?.templateId ?? null,
    );
  const catVisible = (cat: string) => annotationCategoryVisible(vg, cat);

  // Datum context for dimension/tag references: grids and levels live in
  // the authoring datum stores, not in the element list (references.ts).
  const refCtx = { grids: getGrids(), levels: getLevels() };

  for (const dim of catVisible("Dimensions") ? getDimensions(sourceId) : []) {
    const r = resolveDimension(dim, elements, viewScale, refCtx);
    if (!r.valid) {
      stats.dimensionsInvalid += 1;
      continue;
    }
    stats.dimensions += 1;
    for (const e of r.entities) entities.push(e);
  }

  for (const tag of catVisible("Tags") ? getTags(sourceId) : []) {
    const r = resolveTag(tag, elements, viewScale, refCtx);
    if (!r.valid) {
      stats.tagsInvalid += 1;
      continue;
    }
    stats.tags += 1;
    for (const e of r.entities) entities.push(e);
  }

  for (const note of catVisible("TextNotes") ? getNotes(sourceId) : []) {
    stats.notes += 1;
    // Include leader + arrowhead data in the text entity.
    // The SVG renderer checks for these optional fields and renders
    // the leader line + arrowhead when present.
    entities.push({
      kind: "text",
      x: note.x,
      z: note.z,
      text: note.text,
      anchor: note.anchor,
      sizePt: note.sizePt,
      rotation: note.rotation,
      color: note.color,
      leader: note.leader,
      leaderTarget: note.leaderTarget,
      arrowhead: note.arrowhead,
    });
  }

  // Section callouts: render as a cut line + direction arrows + label.
  for (const callout of catVisible("Sections") ? getCallouts(sourceId) : []) {
    stats.callouts += 1;
    const [sx, sz] = callout.start;
    const [ex, ez] = callout.end;
    const dx = ex - sx, dz = ez - sz;
    const L = Math.hypot(dx, dz) || 1;
    // Perpendicular direction (the direction the section looks toward).
    const sign = callout.direction === "left" ? 1 : -1;
    const px = -dz / L * sign;
    const pz = dx / L * sign;

    // Cut line.
    entities.push({
      kind: "line",
      x1: sx, z1: sz, x2: ex, z2: ez,
      stroke: { color: callout.color, widthPt: 0.35, dash: null },
    });

    // Direction arrows at both ends.
    const arrowSize = paperToWorld(2.0, viewScale);
    for (const [cx, cz] of [[sx, sz], [ex, ez]] as [number, number][]) {
      const ax = cx + px * arrowSize;
      const az = cz + pz * arrowSize;
      entities.push({
        kind: "line",
        x1: cx, z1: cz, x2: ax, z2: az,
        stroke: { color: callout.color, widthPt: 0.3, dash: null },
      });
    }

    // Label text at the midpoint.
    const mx = (sx + ex) / 2 + px * paperToWorld(3, viewScale);
    const mz = (sz + ez) / 2 + pz * paperToWorld(3, viewScale);
    entities.push({
      kind: "text",
      x: mx, z: mz,
      text: `Section ${callout.label}`,
      anchor: "middle",
      sizePt: 3,
      rotation: 0,
      color: callout.color,
    });
  }

  // The plan workspace's own annotations, drawn from the records it owns.
  // Without this the canvas showed a dimension the sheet never did: the sheet
  // read only the canonical store, which the plan canvas does not write to.
  // Same geometry functions as the canvas, so the two cannot disagree.
  const planSet = planAnnotationSet();
  if (planSet) {
    // The plan's own records resolve against the set they were placed on, which
    // for a linked-IFC-only project is the plan frame's synthetic walls, not the
    // authored store this layer defaults to.
    const kindCategory: Record<PlanAnnotationKind, string> = {
      dimensions: "Dimensions", tags: "Tags", notes: "TextNotes", callouts: "Sections",
    };
    // Legacy unbound plan records are plan-frame coordinates: they draw
    // on plan views only (not RCP — an unbound record cannot know it
    // belongs to the ceiling). Bound records draw on plan and RCP; the
    // RCP mirror below registers them with the mirrored model.
    const planEntities = planAnnotationEntities(
      planSet, sourceId, viewScale, planSet.elements ?? elements,
      (kind) => catVisible(kindCategory[kind]),
      viewKind,
    );
    for (const e of planEntities) entities.push(e);
    stats.planAnnotations = planEntities.length;
  }

  // Revision clouds bound to this exact view: scalloped closed
  // polylines in revision red, each with its delta tag showing the
  // revision sequence. Because this layer feeds the Views-panel plan
  // SVG, the sheet SVG composer and the sheet PDF alike, one wiring
  // point renders clouds on all three documentation surfaces — and a
  // cloud bound to another view (or to no view) renders on none.
  const revisionById = new Map(listAllRevisions().map((r) => [r.id, r]));
  for (const cloud of catVisible("RevisionClouds") ? listCloudsVisibleInView(sourceId) : []) {
    const pts = cloudPolygonToPolyline(cloud.points, paperToWorld(2.5, viewScale));
    if (pts.length < 3) continue;
    entities.push({
      kind: "polyline",
      points: pts,
      closed: true,
      stroke: { color: CLOUD_COLOR, widthPt: 0.25, dash: null },
    });
    const revision = revisionById.get(cloud.revisionId);
    const tag = revisionDeltaTag(cloud.points, paperToWorld(7, viewScale));
    if (revision && tag) {
      entities.push({
        kind: "polyline",
        points: tag.triangle,
        closed: true,
        stroke: { color: CLOUD_COLOR, widthPt: 0.35, dash: null },
        fill: { color: "#ffffff", opacity: 1 },
      });
      entities.push({
        kind: "text",
        x: tag.center[0],
        z: tag.center[1] - paperToWorld(0.6, viewScale),
        text: String(revision.sequence),
        anchor: "middle",
        sizePt: 3.2,
        rotation: 0,
        color: CLOUD_COLOR,
      });
    }
  }

  // Filled / masking / plan regions bound to this view, on the detail
  // layer (over the model, under annotation). Legacy `plan:<levelName>`
  // records are rekeyed first, whichever surface draws first. The
  // DetailItems VG category gates them here exactly as it gates them
  // on the plan canvas. A plan region's cut plane is the generator's
  // job (generators/plan.ts looks it up by the same view id); here its
  // boundary draws, as on the canvas.
  migrateLegacyRegionsNow();
  if (catVisible("DetailItems")) {
    stats.regions = getRegions(sourceId).filter((r) => r.boundary.length >= 3).length;
    for (const e of regionSceneEntities(sourceId, viewScale)) detailEntities.push(e);
  }

  // Keynote tags bound to this view (plus legacy unbound assignments,
  // which apply in every view), anchored over the same element set the
  // plan records resolve against. The Keynotes VG category gates them
  // here and on the canvas; geometry and ink are the canvas's own.
  if (catVisible("Keynotes")) {
    const anchorElements = planSet?.elements ?? elements;
    const tags = keynoteTagsFromAssignments(
      getAssignments(sourceId),
      (id) => keynoteAnchorFromElements(anchorElements, id),
    );
    stats.keynotes = tags.length;
    for (const e of keynoteTagSceneEntities(tags, viewScale, getKeynoteTagMode())) {
      entities.push(e);
    }
  }

  // Detail level (Batch 1): annotation strokes carry the same VG
  // detailLevel factor as the model linework (Coarse 0.8 / Medium 1 /
  // Fine 1.15); text stays paper-sized. The generators apply the factor
  // to their own layers, so nothing is scaled twice.
  let outEntities = applyDetailLevelToEntities(entities, vg.detailLevel);
  let outDetail = applyDetailLevelToEntities(detailEntities, vg.detailLevel);

  // Reflected ceiling plan: the model scene is mirrored about the
  // view's vertical axis (generators/plan.ts), so annotation bound to
  // the RCP view mirrors with it or it would sit registered to the
  // floor plan while the ceiling reads reflected. Legacy unbound plan
  // records never reach here on an RCP (plan-only, above); keynote
  // assignments with no view apply in every view and mirror too.
  if (viewKind === "rcp") {
    outEntities = mirrorEntities(outEntities);
    outDetail = mirrorEntities(outDetail);
  }
  return { entities: outEntities, detailEntities: outDetail, stats };
}
