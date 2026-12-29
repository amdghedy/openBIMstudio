/**
 * Plan view generator.
 *
 * Cut plane at `levelElevation + cutHeight`. Looks down (bird's eye).
 * Fragment geometry: per-element triangle edges, filtered to the cut band,
 * projected to XZ, deduplicated at 1 mm resolution.
 *
 * Authored elements (walls, doors, windows, columns, beams, slabs) generate
 * parametric 2D symbols — real BIM-style plan representations, not
 * bounding boxes.
 *
 * Screen convention inside the plan: `screenX = worldX`, `screenY = -worldZ`.
 * The panel handles the flip when rendering SVG.
 */
import { defaultBendRadius, elbowGeometry } from "../mep/elbow-geometry";
import { mitreEndFaces, endEmbedment, type JoinPeer } from "../geometry/linear-join";
import { transitionOutlineSegments, unionOutlineSegments, capOutlineSegments, fittingBranchAngles, openBranchInSegment, fittingArmAngles, fittingArmLength, fittingOutlineSegments } from "../mep/fitting-outline";
import * as THREE from "three";
import { ctx } from "../../core/context";
import { fmtLength } from "../../core/units";
import { GRID_BUBBLE_RADIUS_MM, resolveGridBubbles } from "../grid-bubbles/types";
import { visibleMatchlines } from "../matchline/matchline-store";
import { listScopeBoxes, scopeBoxesForView } from "../scope-box/scope-box";
import { refPlanesStore } from "../ref-planes/ref-planes";
import { planDatums } from "../datum/datum-2d";
import { getElementTriangles, modelHasItemRanges } from "../clash/geometry";
import { extractElementGeometry } from "../native-twin/geometry-extract";
import {
  getElements,
  getGrids,
  getLevels,
} from "../../features/authoring";
import type { AuthoredElement } from "../projects/types";
import type {
  PlanArc, PlanFill, PlanGenerationOptions, PlanLineKind, PlanSegment, PlanText, PlanView, PlanVisibility,
} from "./plan-types";
import {
  pocheStyleFor, rectQuad, spanQuad,
  type PocheFaces, type PocheSpan, type PocheStyle,
} from "./plan-poche";
import {
  cutStyleForElement, surfaceStyleForElement,
} from "../materials/material-graphics";
import { arcWallCentreline } from "./arc-wall-plan";
import {
  emitDoorSymbol, emitWindowSymbol, standaloneOpeningAnchor, windowLineKind,
  type OpeningFrame, type OpeningLineKind,
} from "./plan-openings";
import {
  classifyElevation, resolveViewRangePlanes,
  type ViewRangePlanes,
} from "./plan-view-range";
import { applyCropToPlanGeometry } from "./plan-crop";
import { demoteCut } from "../view-templates/vg-cut";
import { toVgCategory } from "../view-templates/category-map";
import { dropSegmentsInsideFills, fragmentCutFills, isNonConstructionCategory, joinOutlineSegments, projectedBoundaryEdges, triSetSignature } from "./plan-fragment-fill";

/** Storey height assumed for a linear element that declares none (an imported wall). */
const DEFAULT_LINEAR_HEIGHT = 3;

/** PlanFill from a resolved cut/surface style (Wave 3 FG/BG layers). */
function fillFromStyle(
  points: Array<[number, number]>,
  source: string,
  style: PocheStyle,
  band: "cut" | "surface" = "cut",
): PlanFill {
  return {
    points, source, band,
    pattern: style.pattern, color: style.color,
    ...(style.patternColor ? { patternColor: style.patternColor } : {}),
    ...(style.backgroundPattern !== undefined
      ? { backgroundPattern: style.backgroundPattern } : {}),
    ...(style.backgroundColor !== undefined
      ? { backgroundColor: style.backgroundColor } : {}),
    ...(style.fromMaterial ? { fromMaterial: true } : {}),
  };
}

/**
 * IFC category → authored-type word for fragment poché (Wave 3).
 * Imported fragments used to draw every cut face as a generic wall
 * (solid grey) whatever they were; where the fragments model can
 * name the category, the heuristic and the VG category stamp now
 * follow it (a slab cuts concrete, a beam steel). Material
 * associations are not read — the fragments API surface this code
 * uses exposes categories, not material assignments — so fragment
 * poché is category-true, not material-true (named limitation).
 */
const FRAGMENT_CATEGORY_TYPE: Array<[RegExp, string]> = [
  [/^IFCWALL/i, "wall"],
  [/^IFCSLAB/i, "slab"],
  [/^IFCCOLUMN/i, "column"],
  [/^IFCBEAM/i, "beam"],
  [/^IFCFOOTING/i, "footing"],
  [/^IFCROOF/i, "roof"],
  [/^IFCSTAIR/i, "stairs"],
  [/^IFCCURTAINWALL/i, "curtain-wall"],
  [/^IFCMEMBER/i, "beam"],
  [/^IFCPLATE/i, "beam"],
  [/^IFCDOOR/i, "door"],
  [/^IFCWINDOW/i, "window"],
  [/^IFCCOVERING/i, "ceiling"],
];

function fragmentTypeForCategory(category: string): string | null {
  for (const [re, type] of FRAGMENT_CATEGORY_TYPE) {
    if (re.test(category)) return type;
  }
  return null;
}

const EDGE_ROUND = 1000; // 1 mm dedup
const MIN_EDGE_LEN = 0.005; // 5 mm — kill degenerate projections

function key2(x: number, z: number): string {
  return `${Math.round(x * EDGE_ROUND)},${Math.round(z * EDGE_ROUND)}`;
}

function edgeKey(x1: number, z1: number, x2: number, z2: number): string {
  const a = key2(x1, z1);
  const b = key2(x2, z2);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export async function generatePlanView(
  opts: PlanGenerationOptions,
): Promise<PlanView> {
  // BIM-like view range: Top is above the cut plane; Bottom and View Depth
  // control how far below the associated level the plan can see. Legacy cutDepth
  // remains the fallback for callers that only provide the original API.
  // R10: the absolute planes are resolved once here (see plan-view-range.ts)
  // and drive both the band pre-filter and the per-element classification.
  const planes = resolveViewRangePlanes(opts.levelElevation, opts.cutHeight, {
    viewRangeTop: opts.viewRangeTop,
    viewRangeBottom: opts.viewRangeBottom,
    viewDepth: opts.viewDepth,
    cutDepth: opts.cutDepth,
  });
  let bandLow = planes.depth;
  let bandHigh = planes.top;
  const cutElevation = planes.cut;
  // R14: a scope box's elevation band further intersects the view-range
  // band, so elements above/below the box never reach the symbol stage.
  if (opts.crop?.minY != null) bandLow = Math.max(bandLow, opts.crop.minY);
  if (opts.crop?.maxY != null) bandHigh = Math.min(bandHigh, opts.crop.maxY);

  let segments: PlanSegment[] = [];
  let arcs: PlanArc[] = [];
  let texts: PlanText[] = [];
  let fills: PlanFill[] = [];
  let truncated = false;
  const edgeSeen = new Set<string>();

  const pushSeg = (s: PlanSegment) => {
    if (segments.length >= opts.maxSegments) {
      truncated = true;
      return;
    }
    const len = Math.hypot(s.x2 - s.x1, s.z2 - s.z1);
    if (len < MIN_EDGE_LEN) return;
    segments.push(s);
  };

  /** Wall poché: cut-face fills under the outline segments (Revit parity). */
  const pushFill = (f: PlanFill) => {
    if (fills.length >= opts.maxSegments) {
      truncated = true;
      return;
    }
    fills.push(f);
  };

  // ── 1. Authored elements (all modeling categories) ───────────────────
  const authored = getElements();
  // Include every authored element; symbol layer chooses cut / overhead / below
  const authoredInBand = authored.filter((el) => {
    const elev = el.params.elevation ?? 0;
    const h = el.params.height ?? 0.1;
    // Always include linear MEP / structure even if slightly outside band
    if (["duct", "pipe", "cable-tray", "conduit", "beam", "brace", "truss", "mline", "strip"].includes(el.type)) {
      return elev <= bandHigh + 3 && elev + h >= bandLow - 1;
    }
    return elev <= bandHigh && elev + h >= bandLow;
  });

  // Build hosted-opening map by host wall (doors, windows and plain openings)
  const hostedByWall = new Map<string, AuthoredElement[]>();
  for (const el of authored) {
    if ((el.type === "door" || el.type === "window" || el.type === "opening") && el.hostId) {
      if (!hostedByWall.has(el.hostId)) hostedByWall.set(el.hostId, []);
      hostedByWall.get(el.hostId)!.push(el);
    }
  }

  const authoredById = new Map(authored.map((e) => [e.id, e]));
  for (const el of authoredInBand) {
    if (opts.signal?.cancelled) break;
    // Per-view visibility (templates / VG): a hidden category contributes
    // no plan geometry at all. Halftone is stamped onto everything this
    // element emits so the scene generator can restyle it.
    if (opts.visibility && !opts.visibility.isVisible(el)) continue;
    const segBefore = segments.length;
    const arcBefore = arcs.length;
    const fillBefore = fills.length;
    emitAuthoredSymbol(el, segments, arcs, texts, pushSeg, pushFill, hostedByWall,
      planesForElement(el, planes, opts.cutPlaneAt),
      { includeOverhead: opts.includeOverhead, includeBelow: opts.includeBelow }, opts.visibility);
    // Batch 4 Wave 2: stamp source-aware. A host wall emits its hosted
    // doors'/windows' symbols inside its own range with the opening's
    // id as source; those parts resolve against the opening's category
    // and subcategory, not the wall's — before this, a Walls colour
    // recoloured the door swing and the Doors row did nothing hosted.
    // Wall-sourced outline segments are the Common Edges subcategory.
    const stampRange = <T extends { source?: string; subcategory?: string; category?: string; halftone?: boolean }>(
      list: T[], from: number,
    ): void => {
      for (let i = from; i < list.length; i++) {
        const item = list[i];
        const srcEl = item.source ? authoredById.get(item.source) : undefined;
        const owner = srcEl ?? el;
        if (!item.subcategory && owner.type === "wall" && item.source === owner.id
          && "kind" in item) {
          item.subcategory = "CommonEdges";
        }
        item.category = toVgCategory(owner.type);
        const gfx = opts.visibility?.style?.(owner, item.subcategory ?? null);
        const halftone = gfx?.halftone ?? opts.visibility?.halftone(owner);
        if (halftone) item.halftone = true;
        if (gfx && (gfx.lineColor || gfx.surfaceColor || gfx.lineWeight
          || gfx.linePattern || gfx.cutLineColor || gfx.cutLineWeight
          || gfx.cutLinePattern || gfx.transparent
          || (gfx.opacity !== undefined && gfx.opacity < 1))) {
          const {
            halftone: _h, surfacePattern: _sp, cutPattern: _cp,
            objectSurfacePattern: _osp, objectCutPattern: _ocp,
            opacity: _op, ...rest
          } = gfx;
          Object.assign(item, rest);
          if (gfx.opacity !== undefined && gfx.opacity < 1) {
            (item as { vgOpacity?: number }).vgOpacity = gfx.opacity;
          }
        }
        // Fill pattern override (Wave 3), fills only: precedence
        // object style < material < VG category < subcategory <
        // filter. The VG cascade arrives resolved in gfx; the object
        // style pattern applies only when the fill's pattern did not
        // come from material graphics. "none" clears the pattern
        // (solid fill in the tint/foreground colour).
        if (gfx && "points" in item && "color" in item) {
          const fill = item as unknown as PlanFill;
          const surface = fill.band === "surface";
          const override = surface ? gfx.surfacePattern : gfx.cutPattern;
          const objectPattern = surface
            ? gfx.objectSurfacePattern : gfx.objectCutPattern;
          const effective = override
            ?? (fill.fromMaterial ? null : objectPattern);
          if (effective) {
            fill.pattern = effective === "none" ? null : effective;
          }
        }
      }
    };
    stampRange(segments, segBefore);
    stampRange(arcs, arcBefore);
    stampRange(fills, fillBefore);
  }

  // Subcategory visibility (Batch 4 Wave 2): drop tagged parts the
  // view hides — Doors.Swing off keeps the panel, Doors off drops
  // every hosted door part the wall emitted. Untagged geometry and
  // callers without partVisible are untouched.
  if (opts.visibility?.partVisible) {
    const partVisible = opts.visibility.partVisible;
    const keep = (item: { source?: string; subcategory?: string }): boolean => {
      if (!item.subcategory || !item.source) return true;
      const owner = authoredById.get(item.source);
      return !owner || partVisible(owner, item.subcategory);
    };
    segments = segments.filter(keep);
    arcs = arcs.filter(keep);
  }

  // ── 2. Fragments (triangle edge extraction) ──────────────────────────
  opts.onProgress?.({ phase: "Reading models", current: 0, total: ctx.fragments.list.size });

  let mi = 0;
  let fragmentElements = 0;
  let fragmentEdgeCount = 0;
  let fragmentFillCount = 0;
  let fragmentOpenChains = 0;
  let fragmentDuplicateItems = 0;
  let fragmentNoGeometry = 0;
  let fragmentApiGeometry = 0;
  let fragmentSpacesSkipped = 0;
  let fragmentSpacesUnknown = 0;
  let fragmentSceneGeometry = 0;
  let fragmentInteriorEdges = 0;
  let fragmentCoveredEdges = 0;
  let fragmentJoinedEdges = 0;
  for (const [modelId, model] of ctx.fragments.list) {
    mi++;
    opts.onProgress?.({ phase: `Model: ${modelId}`, current: mi, total: ctx.fragments.list.size });
    if (opts.signal?.cancelled) break;
    // Linked-model VG (Wave 4): a model hidden in this view is
    // skipped before any geometry is read. Category VG and the
    // per-link override resolve per item below.
    const modelGate = opts.visibility?.fragment?.({
      modelId: String(modelId), itemId: "", category: null, type: null,
    });
    if (modelGate && !modelGate.visible) continue;

    let ids: number[] = [];
    let boxes: THREE.Box3[] = [];
    try {
      ids = (await model.getItemsIdsWithGeometry()) ?? [];
      boxes = await model.getBoxes(ids);
    } catch {
      continue;
    }

    // Volumes, not construction: the fragments model knows its categories
    // directly, and that is the source the model tree itself builds from. The
    // tree is not reliable here because it is refreshed on its own schedule —
    // asking it at plan time skipped 5 of duplex-a's 21 spaces and left the
    // rest filling the plate.
    const nonConstructionIds = new Set<number>();
    // Fragment category per item id (Wave 3): cut poché and the VG
    // category stamp follow the IFC category where the model can
    // name it, instead of every fragment cutting as a generic wall.
    const fragmentTypeById = new Map<number, string>();
    let categoriesKnown = false;
    try {
      const byCategory = await (model as any).getItemsOfCategories?.([
        /^IFCSPACE$/i, /^IFCSPATIALZONE$/i, /^IFCOPENINGELEMENT$/i,
        ...FRAGMENT_CATEGORY_TYPE.map(([re]) => re),
      ]);
      if (byCategory) {
        categoriesKnown = true;
        for (const [category, list] of Object.entries(byCategory)) {
          const idsOfCat = (list as number[]) ?? [];
          if (isNonConstructionCategory(category)) {
            for (const id of idsOfCat) nonConstructionIds.add(id);
            continue;
          }
          const type = fragmentTypeForCategory(category);
          if (!type) continue;
          for (const id of idsOfCat) fragmentTypeById.set(id, type);
        }
      }
    } catch {
      categoriesKnown = false;
    }
    // The model is the only source of truth here. There is deliberately no
    // per-item fallback: the model tree holds a partial answer while it
    // refreshes, and a fallback that silently wins on some models is worse than
    // a counted unknown. When the model cannot answer, the count says so.
    if (!categoriesKnown) fragmentSpacesUnknown++;

    try {
      model.object.updateMatrixWorld(true);
    } catch { /* */ }
    const mw: THREE.Matrix4 = model.object.matrixWorld?.clone?.() ?? new THREE.Matrix4();
    // Fragments merges many elements into one tile mesh and leaves no per-element
    // index ranges on it. The walk then answers "this element is the whole mesh"
    // for every id, which drew one element carrying the entire model: every bay
    // got a diagonal and every member a doubled outline. When the ranges are
    // missing the walk cannot answer, so each element is asked for its own
    // geometry instead.
    const sceneHasRanges = modelHasItemRanges(model.object);
    // Per model, never across models: two models can legitimately hold identical
    // geometry (the same wall imported twice) and both must still draw.
    const seenTriSets = new Set<string>();

    for (let i = 0; i < ids.length; i++) {
      if (opts.signal?.cancelled) break;
      if (truncated && segments.length >= opts.maxSegments) break;

      const b = boxes[i];
      if (!b || b.isEmpty()) continue;
      const world = b.clone().applyMatrix4(mw);
      // Quick reject: box outside the cut band
      if (world.max.y < bandLow || world.min.y > bandHigh) continue;

      // A space is not a construction element. It is a closed volume whose
      // cross-section at the cut plane is the whole room, so cutting it filled
      // the plan solid: on duplex-a the six largest fills matched its six
      // IfcSpace boxes, and duplex-mep has 42 spaces and no walls, slabs or
      // coverings at all yet still filled. Nothing a space contributes belongs
      // in a plan drawing, so it is skipped before any geometry is read, for
      // its fills and for its outlines alike.
      if (nonConstructionIds.has(ids[i])) {
        fragmentSpacesSkipped++;
        continue;
      }

      // Category VG + linked override for this item (Wave 4): hiding
      // Walls in the view now hides linked walls too, and the link's
      // own override (halftone / colour / fill / transparency)
      // stamps onto everything the item emits.
      const fragType0 = fragmentTypeById.get(ids[i]) ?? null;
      const fragVg = opts.visibility?.fragment?.({
        modelId: String(modelId), itemId: String(ids[i]),
        category: fragType0 ? toVgCategory(fragType0) : null,
        type: fragType0,
      }) ?? null;
      if (fragVg && !fragVg.visible) continue;
      const fragStamp = <T extends object>(item: T): T => {
        const st = item as Record<string, unknown>;
        st.linkId = String(modelId);
        if (fragType0) st.category = toVgCategory(fragType0);
        if (fragVg?.halftone) st.halftone = true;
        const style = fragVg?.style;
        if (style) {
          for (const k of [
            "lineColor", "surfaceColor", "lineWeight", "linePattern",
            "cutLineColor", "cutLineWeight", "cutLinePattern",
          ] as const) {
            if (style[k]) st[k] = style[k];
          }
          if (style.transparent) st.transparent = true;
          if (style.opacity !== undefined && style.opacity < 1) {
            st.vgOpacity = style.opacity;
          }
        }
        return item;
      };

      let tris: any[] | null = null;
      if (sceneHasRanges) {
        try {
          tris = getElementTriangles(model.object, ids[i]);
        } catch {
          tris = null;
        }
      }

      // Fragments 3.x keeps element geometry in tile samples, and the viewport
      // meshes it uploads carry GPU-only position attributes with no CPU array
      // once the upload lands. The walk above then finds nothing for a model
      // that is completely intact, and every element was drawn as its bounding
      // box. Ask the model's own geometry API before calling the element empty:
      // that is where its triangles actually live, and it is the same extractor
      // the Native Twin conversion uses.
      let fromApi = false;
      if (!tris || !tris.length) {
        const api = await extractElementGeometry(model, ids[i], String(modelId), { quiet: true });
        if (api.ok && api.tris.length) {
          tris = api.tris;
          fromApi = true;
          fragmentApiGeometry++;
        }
      }
      if (tris && tris.length && !fromApi) fragmentSceneGeometry++;

      if (!tris || !tris.length) {
        fragmentElements++;
        // Counted: a model whose geometry has not reached the scene graph yet
        // answers "no triangles" for every item, and the caller uses this to
        // know the drawing is a set of footprints rather than a real plan.
        fragmentNoGeometry++;
        // Fallback — footprint of the bounding box
        emitBoxFootprint(world, (seg) => pushSeg(fragStamp(seg)), "cut", String(ids[i]));
        continue;
      }

      // A merged mesh with no per-element index ranges makes getElementTriangles
      // return the whole mesh for every item id, so the same triangles would be
      // chained and filled once per item — items x elements work and poche
      // polygons stacked on each other. Signature the set and skip a repeat.
      // The skip is counted, not silent: a guard that drops work invisibly is
      // how the next duplication hides.
      const triSig = triSetSignature(tris);
      if (seenTriSets.has(triSig)) {
        fragmentDuplicateItems++;
        continue;
      }
      seenTriSets.add(triSig);

      fragmentElements++;

      // Cut-plane poche: an imported wall reads as a cut solid only when the
      // plane's cross-section is filled, not just its triangulation drawn.
      // Loops are chained per element here, never across elements, so two
      // touching walls stay two filled shapes.
      const cutFill = fragmentCutFills(tris, { cutY: cutElevation, bandLow, bandHigh });
      fragmentOpenChains += cutFill.openChains;
      if (cutFill.outline.length) {
        // The element id goes on the line, not only on the fill: the plan's
        // synthetic pick targets are built from these segments, and a segment
        // without a source can only be named by its slot in the list.
        for (const [x1, z1, x2, z2] of cutFill.outline) {
          pushSeg(fragStamp({ x1, z1, x2, z2, kind: "cut" as const, source: String(ids[i]) }));
        }
        // Category-true poché where known (slab concrete, beam
        // steel…); unknown categories keep the generic wall grey.
        const fragType = fragmentTypeById.get(ids[i]);
        const cutStyle = pocheStyleFor(fragType ?? "wall");
        for (const points of cutFill.fills) {
          const fill = fragStamp({
            points, color: cutStyle.color, pattern: cutStyle.pattern,
            source: String(ids[i]),
            ...(fragType ? { category: toVgCategory(fragType) } : {}),
          });
          // Cut fill pattern override (VG category < linked < filter
          // < element, resolved by the caller); "none" clears it.
          const cutPattern = fragVg?.style?.cutPattern;
          if (cutPattern) fill.pattern = cutPattern === "none" ? null : cutPattern;
          pushFill(fill);
          fragmentFillCount++;
        }
      }
      // Where every loop closed, the crossing triangles' own edges are the
      // triangulation, not the wall: the loop outline above is the wall.
      const skipCrossingEdges = cutFill.outline.length > 0 && cutFill.openChains === 0;

      // Only the boundary of the projected surface is a line in the drawing.
      // An edge two triangles share is their tessellation - the bay diagonals
      // and the doubled outlines came from stroking those - so it is counted
      // and dropped here instead of being drawn.
      // Where the element produced a cut fill, its own outline is the drawing:
      // stroking the projected triangle boundaries as well put a second line a
      // hair outside the fill with the page showing through the gap.
      const projected = cutFill.outline.length ? { boundary: [], interior: 0 } : projectedBoundaryEdges(tris, (t) => {
        const y0 = t[1], y1 = t[4], y2 = t[7];
        const minY = Math.min(y0, y1, y2);
        const maxY = Math.max(y0, y1, y2);
        if (maxY < bandLow || minY > bandHigh) return false;
        if (skipCrossingEdges && minY < cutElevation && maxY > cutElevation) return false;
        return true;
      });
      fragmentInteriorEdges += projected.interior;
      for (const e of projected.boundary) {
        const k = edgeKey(e.x1, e.z1, e.x2, e.z2);
        // Another element of this model may already have drawn this line.
        if (edgeSeen.has(k)) continue;
        edgeSeen.add(k);
        fragmentEdgeCount++;
        pushSeg(fragStamp({ x1: e.x1, z1: e.z1, x2: e.x2, z2: e.z2, kind: "cut" as const, source: String(ids[i]) }));
      }
    }
    await new Promise((r) => setTimeout(r, 0));
  }

  // The junction: one band's cross-section outline runs through the other
  // band's fill, which is what made the crossings read as a small checkerboard.
  // Anything covered by a fill is not a line in the drawing.
  {
    const filtered = dropSegmentsInsideFills(segments, fills, "cut");
    if (filtered.dropped) {
      segments.length = 0;
      segments.push(...filtered.kept);
      fragmentCoveredEdges = filtered.dropped;
    }
    // Touching elements each end their own outline at the other's edge, so a
    // line that should run the length of a wall is stroked in pieces and shows
    // a hairline break at every join. Collinear runs become one stroke.
    // Join only segments carrying the same VG stamp: joining a
    // halftoned linked outline into a host wall's solid run (or the
    // reverse) would paint the merged stroke with the first
    // segment's graphics and lose the other's source.
    const stampKey = (seg: PlanSegment): string => [
      seg.linkId ?? "", seg.category ?? "", seg.halftone ? "h" : "",
      seg.lineColor ?? "", seg.cutLineColor ?? "",
      seg.lineWeight ?? "", seg.cutLineWeight ?? "",
      seg.linePattern ?? "", seg.cutLinePattern ?? "",
      seg.transparent ? "t" : "", seg.vgOpacity ?? "",
    ].join("|");
    const joined = joinOutlineSegments(segments, "cut", 0.002, stampKey);
    if (joined.joined) {
      segments.length = 0;
      segments.push(...joined.segments);
      fragmentJoinedEdges = joined.joined;
    }
  }

  // ── 3. Grid lines ────────────────────────────────────────────────────
  for (const gr of getGrids()) {
    // Extend grid to just past the plan bounds (will be clamped later)
    const dx = gr.end[0] - gr.start[0];
    const dz = gr.end[1] - gr.start[1];
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len, uz = dz / len;
    const pad = 3.0;
    const x1 = gr.start[0] - ux * pad;
    const z1 = gr.start[1] - uz * pad;
    const x2 = gr.end[0] + ux * pad;
    const z2 = gr.end[1] + uz * pad;
    pushSeg({ x1, z1, x2, z2, kind: "grid", gridId: gr.id, subcategory: "Line", category: "Grids" });
  }

  // Grid heads: one bubble at each end of every grid line, labelled from the
  // grid element itself. They are annotation, not model geometry — the plan
  // scene maps them onto the annotation layer and the sheet, PDF and CAD
  // exports draw them there, so no bubble ever enters the model linework or
  // the element count. The show/hide flag lives in the grid-bubbles store
  // (the palette row "Grid bubbles: show/hide").
  for (const b of resolveGridBubbles(getGrids())) {
    if (!b.visible) continue;
    texts.push({
      x: b.x,
      z: b.z,
      text: b.label,
      kind: "grid",
      anchor: "middle",
      size: 0.6,
      bubble: true,
      bubbleRadiusMm: GRID_BUBBLE_RADIUS_MM,
      // Identity for per-view bubble hiding (Batch 2b): the scene
      // mapping and the plan canvas drop this text when the view's
      // hiddenGridBubbles names this grid end.
      gridId: b.gridId,
      gridEnd: b.end,
    });
  }

  // ── 4. Level annotation ──────────────────────────────────────────────
  // The level is named in the panel's own tag line under the drawing
  // ("Plan: <level> · Cut +<height>"), which is placed outside the extents by the
  // panel that owns the sheet. A second copy at the plan origin sat on top of
  // the geometry - half on the poché, half off it - and said the same thing.

  // ── 4b. Crop (R14): the crop region clips the model, not just the
  // picture. Segments/fills are clipped to the boundary, arcs survive
  // whole when they touch it, texts are culled (grid bubbles clamp onto
  // the boundary). Runs before bounds so the bounds cover the cropped
  // geometry only.
  if (opts.crop) {
    const cropped = applyCropToPlanGeometry({ segments, arcs, texts, fills }, opts.crop);
    segments = cropped.segments;
    arcs = cropped.arcs;
    texts = cropped.texts;
    fills = cropped.fills;
  }

  // ── 5. Compute bounds ────────────────────────────────────────────────
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const consider = (x: number, z: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };
  for (const s of segments) { consider(s.x1, s.z1); consider(s.x2, s.z2); }
  for (const a of arcs) { consider(a.cx - a.r, a.cz - a.r); consider(a.cx + a.r, a.cz + a.r); }
  if (!Number.isFinite(minX)) { minX = 0; minZ = 0; maxX = 10; maxZ = 10; }

  // Matchlines are annotation: they ride the plan view so every surface that
  // draws the plan draws them, and they are read from the project store so a
  // matchline that was placed is still there after a reload. A matchline
  // bound to another view does not draw here; a legacy unbound one (null)
  // draws on every plan.
  const matchlines = visibleMatchlines(opts.viewId ?? null)
    .map((m) => ({ id: m.id, points: m.points, leftLabel: m.leftLabel, rightLabel: m.rightLabel }));

  // Datum (Batch 8 Wave 3, audit 75): scope-box footprints whose
  // elevation band intersects the view range, and reference-plane
  // lines at the cut elevation. Annotation, like matchlines: they
  // ride the plan so the workspace, Views panel, sheets, PDF and CAD
  // all draw them, gated there by their VG categories. The band is
  // the view range before the crop intersection, so an applied box
  // still outlines the region it crops.
  let datums: ReturnType<typeof planDatums> = [];
  try {
    datums = planDatums(listScopeBoxes(), refPlanesStore.listPlanes(), {
      bandBottom: planes.depth,
      bandTop: planes.top,
      cutElevation,
      appliedBoxIds: opts.viewId
        ? scopeBoxesForView(opts.viewId).map((b) => b.id)
        : [],
    });
  } catch { /* datum stores not booted: no datum, never a failed plan */ }

  return {
    level: { name: opts.levelName, elevation: opts.levelElevation },
    cutElevation,
    segments,
    arcs,
    texts,
    fills,
    matchlines,
    datums,
    bounds: { minX, minZ, maxX, maxZ },
    generatedAt: Date.now(),
    truncated,
    stats: {
      authoredElements: authoredInBand.length,
      fragmentElements,
      segments: segments.length,
      fragmentEdgeCount,
      fragmentFills: fragmentFillCount,
      fragmentOpenChains,
      fragmentDuplicateItems,
      fragmentNoGeometry,
      fragmentApiGeometry,
      fragmentSpacesSkipped,
      fragmentSpacesUnknown,
      fragmentSceneGeometry,
      fragmentInteriorEdges,
      fragmentCoveredEdges,
      fragmentJoinedEdges,
    },
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Authored element plan symbols
// ══════════════════════════════════════════════════════════════════════════

/** True when an elbow fitting of the same system has a connection point at (x, z). */
function connectedToFitting(el: AuthoredElement, x: number, z: number): boolean {
  try {
    for (const f of getElements()) {
      if (f.type !== "fitting") continue;
      const fp: any = f.params;
      if (String(fp.parentType ?? "duct") !== el.type || !fp.point) continue;
      const fkind = String(fp.fittingKind ?? "elbow");
      if (fkind === "tee" || fkind === "cross" || fkind === "wye" || fkind === "cap" || fkind === "transition" || fkind === "union") {
        // a run that ends at a junction / cap continues into the fitting outline: no end cap here
        if (Math.hypot(fp.point[0] - x, fp.point[1] - z) < 0.03) return true;
        continue;
      }
      if (fkind !== "elbow") continue;
      const t = fp.thickness ?? 0.3;
      const r = Number(fp.bendRadius) > 0 ? Number(fp.bendRadius) : defaultBendRadius(Math.max(t, 0.05));
      const eg = elbowGeometry([fp.point[0], fp.point[1]], fp.angleIn ?? 0, fp.angleOut ?? Math.PI / 2, r);
      if (!eg) continue;
      if (Math.hypot(eg.T1[0] - x, eg.T1[1] - z) < 0.03 || Math.hypot(eg.T2[0] - x, eg.T2[1] - z) < 0.03) return true;
    }
  } catch { /* */ }
  return false;
}

function emitLinearThick(
  push: (s: PlanSegment) => void,
  el: AuthoredElement,
  kind: PlanLineKind,
  thickness: number,
): void {
  const p = el.params;
  if (!p.start || !p.end) return;
  const [ax, az] = p.start;
  const [bx, bz] = p.end;
  const dx = bx - ax, dz = bz - az;
  const L = Math.hypot(dx, dz);
  if (L < 0.02) return;
  const ux = dx / L, uz = dz / L;
  const nx = -uz, nz = ux;
  const t2 = Math.max(0.02, thickness / 2);
  const sideA = { x1: ax + nx * t2, z1: az + nz * t2, x2: bx + nx * t2, z2: bz + nz * t2 };
  const sideB = { x1: ax - nx * t2, z1: az - nz * t2, x2: bx - nx * t2, z2: bz - nz * t2 };
  let piecesA = [sideA], piecesB = [sideB];
  const runType = el.type;
  if (runType === "duct" || runType === "pipe" || runType === "cable-tray" || runType === "conduit") {
    // A tee / cross / wye on this run opens its side line where the branch joins (RVT).
    try {
      for (const f of getElements()) {
        if (f.type !== "fitting") continue;
        const fp: any = f.params;
        const fk = String(fp.fittingKind ?? "");
        if ((fk !== "tee" && fk !== "cross" && fk !== "wye") || !fp.point) continue;
        if (String(fp.parentType ?? "duct") !== runType) continue;
        const cx = fp.point[0], cz = fp.point[1];
        const along = (cx - ax) * ux + (cz - az) * uz, across = Math.abs(-(cx - ax) * uz + (cz - az) * ux);
        if (along < -0.02 || along > L + 0.02 || across > 0.02) continue;     // junction not on this run's centreline
        const aIn = fp.angleIn ?? 0;
        const ft0 = fp.thickness ?? thickness;
        const armLen0 = fittingArmLength(ft0, fp.height ?? ft0, Number(fp.bendRadius), runType === "pipe" || runType === "conduit");
        if (Math.abs(Math.sin(aIn - Math.atan2(uz, ux))) > 0.05) {
          // A branch run ending at the junction: drop its sides inside the main run's body.
          if (along < 0.03 || along > L - 0.03) {
            for (const ang of [aIn, aIn + Math.PI]) {
              piecesA = piecesA.flatMap((sg) => openBranchInSegment(sg, cx, cz, ang, armLen0, ft0));
              piecesB = piecesB.flatMap((sg) => openBranchInSegment(sg, cx, cz, ang, armLen0, ft0));
            }
          }
          continue;                                                             // not the main direction
        }
        const ft = fp.thickness ?? thickness;
        const armLen = fittingArmLength(ft, fp.height ?? ft, Number(fp.bendRadius), runType === "pipe" || runType === "conduit");
        for (const ang of fittingBranchAngles(fk as any, aIn, fp.angleOut ?? Math.PI / 2)) {
          piecesA = piecesA.flatMap((sg) => openBranchInSegment(sg, cx, cz, ang, armLen, ft));
          piecesB = piecesB.flatMap((sg) => openBranchInSegment(sg, cx, cz, ang, armLen, ft));
        }
      }
    } catch { /* fittings optional */ }
  }
  for (const sg of [...piecesA, ...piecesB]) push({ ...sg, kind, source: el.id });
  // Runs joined to an elbow continue into the fitting outline: no end cap there (RVT).
  const joinable = el.type === "duct" || el.type === "pipe" || el.type === "cable-tray" || el.type === "conduit";
  if (!(joinable && connectedToFitting(el, ax, az))) {
    push({ x1: ax + nx * t2, z1: az + nz * t2, x2: ax - nx * t2, z2: az - nz * t2, kind, source: el.id });
  }
  if (!(joinable && connectedToFitting(el, bx, bz))) {
    push({ x1: bx + nx * t2, z1: bz + nz * t2, x2: bx - nx * t2, z2: bz - nz * t2, kind, source: el.id });
  }
}

/**
 * A plan region moves the cut plane for what is inside its boundary. The
 * generator classifies one element at a time, so the plane is resolved at the
 * element's own anchor point (midpoint of a run, position of a point element).
 *
 * Documented limitation: an element that straddles a region boundary takes the
 * plane at its anchor, so a long wall crossing the boundary is cut or not cut as
 * a whole. Clipping the geometry at the boundary is the next slice.
 */
function elementAnchorPoint(el: AuthoredElement): [number, number] | null {
  const p = (el.params ?? {}) as Record<string, unknown>;
  const a = p.start;
  const b = p.end;
  if (Array.isArray(a) && Array.isArray(b)) {
    return [(Number(a[0]) + Number(b[0])) / 2, (Number(a[1]) + Number(b[1])) / 2];
  }
  if (Array.isArray(a)) return [Number(a[0]), Number(a[1])];
  if (typeof p.x === "number" && typeof p.z === "number") return [p.x, p.z];
  const pos = (el as unknown as { position?: number[] }).position;
  if (Array.isArray(pos)) return [Number(pos[0]), Number(pos[2] ?? pos[1])];
  return null;
}

function planesForElement(
  el: AuthoredElement,
  planes: ViewRangePlanes,
  cutPlaneAt?: (x: number, z: number) => number,
): ViewRangePlanes {
  if (!cutPlaneAt) return planes;
  const pt = elementAnchorPoint(el);
  if (!pt) return planes;
  const cut = cutPlaneAt(pt[0], pt[1]);
  if (!Number.isFinite(cut) || Math.abs(cut - planes.cut) < 1e-9) return planes;
  // The top plane never sits below the cut plane (resolveViewRangePlanes keeps
  // that invariant for the view; a region has to keep it too).
  return { ...planes, cut, top: Math.max(planes.top, cut) };
}

function emitAuthoredSymbol(
  el: AuthoredElement,
  segments: PlanSegment[],
  arcs: PlanArc[],
  texts: PlanText[],
  push: (s: PlanSegment) => void,
  pushFill: (f: PlanFill) => void,
  hostedByWall: Map<string, AuthoredElement[]>,
  planes: ViewRangePlanes,
  rangeFlags: { includeOverhead: boolean; includeBelow: boolean },
  visibility?: PlanVisibility,
): void {
  const p = el.params;
  const elev = p.elevation ?? 0;
  // R10: classify by actual cut-plane intersection, not by base elevation
  // alone — a low wall that never reaches the cut plane is BELOW, not CUT,
  // and a wall whose base sits just above the cut is OVERHEAD. "hidden"
  // covers elements outside the view-range volume and bands the caller
  // suppressed via includeOverhead / includeBelow: emit nothing for them.
  // A linear element with no declared height is still a solid in plan: an
  // imported IFC wall carries its footprint but not always a height, and with
  // height 0 it classified as BELOW, so it drew as two light outlines with no
  // poche - a wall that reads as a wireframe. Fall back to a storey height so
  // the cut plane passes through it, which is what the element is.
  const isLinear = el.type === "wall" || el.type === "beam" || el.type === "strip" ||
    el.type === "duct" || el.type === "pipe" || el.type === "cable-tray" ||
    el.type === "conduit" || el.type === "mline" || el.type === "brace" ||
    el.type === "truss";
  const height = p.height ?? (isLinear ? DEFAULT_LINEAR_HEIGHT : 0);
  let elevKind = classifyElevation(elev, height, planes, rangeFlags);
  if (elevKind === "hidden") return;
  // V/G cuttability: where the cut plane meets a category the view draws as a
  // projection, the element belongs to the below-cut band (dashed, no poche)
  // instead of the cut band. Every other classification is untouched.
  if (visibility?.cut && !visibility.cut(el)) elevKind = demoteCut(elevKind, "projection");
  // R7+R10 seam: opening symbols only know cut/overhead/below
  // (plan-openings.ts) — a BEYOND host draws its openings with the below
  // style, the same band the Scene2D adapter routes beyond segments to.
  const openingKind: OpeningLineKind = elevKind === "beyond" ? "below" : elevKind;

  switch (el.type) {
    // miter-linear-v4
    // Only wall / beam / brace / strip share the mitered plan footprint.
    // MEP types use flat thickness so the corner is filled by the elbow
    // fitting — matching BIM.
    case "wall":
    case "beam":
    case "brace":
    case "strip": {
      // BIM-style linear join v2 - robust thickness, wider tolerance,
      // perpendicularity preference, wider miter cap. Applies to walls
      // and beams; both miter identically at L-corners.
      if (!p.start || !p.end) return;
      const [ax, az] = p.start;
      const [bx, bz] = p.end;
      const dx = bx - ax, dz = bz - az;
      let L = Math.hypot(dx, dz);
      if (L < 0.05) return;
      const ux = dx / L, uz = dz / L;
      const nx = -uz, nz = ux;
      const rawThick = Number(p.thickness);
      const wallThick = Number.isFinite(rawThick) && rawThick > 0.001 ? rawThick : 0.2;
      const t2 = wallThick / 2;
      const joinStat = String((el as any).properties?.joinStatus ?? "allow");
      const peers: JoinPeer[] = [];
      for (const o of getElements()) {
        if (o.type !== el.type || !o.params.start || !o.params.end) continue;
        const ot = Number(o.params.thickness);
        peers.push({
          id: o.id,
          start: [o.params.start[0], o.params.start[1]],
          end: [o.params.end[0], o.params.end[1]],
          thickness: Number.isFinite(ot) && ot > 0.001 ? ot : 0.2,
          joinStatus: String((o as any).properties?.joinStatus ?? "allow"),
        });
      }
      if (!peers.some((q) => q.id === el.id)) {
        peers.push({ id: el.id, start: [ax, az], end: [bx, bz], thickness: wallThick, joinStatus: joinStat });
      }
      // A butt end that reaches into a peer stops at the peer's near face, the
      // same rule the solid and the schedule already use (endEmbedment): the
      // branch's plan outline and poche end on the host face instead of running
      // on to the host centreline, which drew the two walls' bodies overlapping
      // at the junction. Curved walls keep the chord/arc mapping untouched.
      const curvedWall = arcWallCentreline(ax, az, bx, bz, Number((p as any).arcHeight ?? 0));
      const emb = curvedWall
        ? { start: 0, end: 0 }
        : endEmbedment([ax, az], [bx, bz], wallThick,
          peers.filter((q) => q.id !== el.id).map((q) => ({ a: q.start, b: q.end, thickness: q.thickness })));
      const trimStart = Math.min(Math.max(0, emb.start), L - 0.01);
      const trimEnd = Math.min(Math.max(0, emb.end), L - trimStart - 0.01);
      const Lfull = L;
      const trimmedL = Lfull - trimStart - trimEnd;
      // Everything below measures along the trimmed wall: the outline spans, the
      // poche spans and the opening offsets all use one origin.
      L = trimmedL;
      const faceEndsAt = (endX: number, endZ: number, atStart: boolean, trimmed: boolean) => {
        const plainL = { x: endX + nx * t2, z: endZ + nz * t2 };
        const plainR = { x: endX - nx * t2, z: endZ - nz * t2 };
        // A pulled-back end is a cut face: square to the wall, capped, and not a
        // mitre target for the next wall along.
        if (trimmed) return { left: plainL, right: plainR, joined: false };
        const m = mitreEndFaces([endX, endZ], [ux, uz], t2, atStart, el.id, peers);
        if (!m) return { left: plainL, right: plainR, joined: false };
        return { left: { x: m.left[0], z: m.left[1] }, right: { x: m.right[0], z: m.right[1] }, joined: m.joined };
      };
      const startFaces = faceEndsAt(ax + ux * trimStart, az + uz * trimStart, true, trimStart > 1e-6);
      const endFaces = faceEndsAt(bx - ux * trimEnd, bz - uz * trimEnd, false, trimEnd > 1e-6);

      const hosts = (hostedByWall.get(el.id) ?? []).filter(
        (h) => (h.type === "door" || h.type === "window" || h.type === "opening") && (!visibility || visibility.isVisible(h)),
      );
      const openings: { start: number; end: number; el: AuthoredElement }[] = [];
      for (const h of hosts) {
        const w = h.params.width ?? 0.9;
        const off = (h.params.offsetAlongHost ?? Lfull / 2) - trimStart;
        openings.push({ start: Math.max(0, off - w / 2), end: Math.min(L, off + w / 2), el: h });
      }
      openings.sort((a, b) => a.start - b.start);

      const merged: { start: number; end: number; el?: AuthoredElement }[] = [];
      for (const o of openings) {
        if (merged.length && o.start <= merged[merged.length - 1].end + 0.01) {
          merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, o.end);
        } else {
          merged.push({ ...o });
        }
      }

      // Curved wall: the stored chord plus a signed arcHeight describes a real
      // arc (modules/drawings/arc-wall-plan.ts documents the convention and
      // matches the 3D mesh). Emit that arc, its poché and its end caps instead
      // of the straight footprint below, which would draw the chord.
      const curved = arcWallCentreline(ax, az, bx, bz, Number((p as any).arcHeight ?? 0));
      if (curved) {
        // Opening spans are measured along the stored chord (the straight path
        // below uses the same t / L), so map them by chord fraction; the wall's
        // own ends land exactly on a0 and a1.
        const angAt = (t: number) =>
          curved.a0 + curved.sweep * (L > 1e-9 ? Math.min(1, Math.max(0, t / L)) : 0);
        const faceR = (side: 1 | -1) => curved.r + curved.sign * side * t2;
        const spans: Array<[number, number]> = [];
        let spanCursor = 0;
        for (const o of merged) { spans.push([spanCursor, o.start]); spanCursor = o.end; }
        spans.push([spanCursor, L]);
        const arcPoche = elevKind === "cut" ? cutStyleForElement(el) : null;
        for (const [t0, t1] of spans) {
          if (t1 - t0 < 0.02) continue;
          for (const side of [1, -1] as const) {
            arcs.push({
              cx: curved.cx, cz: curved.cz, r: faceR(side),
              start: angAt(t0), end: angAt(t1), kind: "wall-face",
              source: el.id, lineKind: openingKind,
            });
          }
          if (arcPoche) {
            const n = Math.max(8, Math.ceil((24 * (t1 - t0)) / Math.max(0.01, L)));
            const pts: Array<[number, number]> = [];
            for (let i = 0; i <= n; i++) {
              const a = angAt(t0 + ((t1 - t0) * i) / n);
              pts.push([curved.cx + Math.cos(a) * faceR(1), curved.cz + Math.sin(a) * faceR(1)]);
            }
            for (let i = n; i >= 0; i--) {
              const a = angAt(t0 + ((t1 - t0) * i) / n);
              pts.push([curved.cx + Math.cos(a) * faceR(-1), curved.cz + Math.sin(a) * faceR(-1)]);
            }
            pushFill(fillFromStyle(pts, el.id, arcPoche));
          }
        }
        // End caps close the footprint at both ends of the arc. A curved wall's
        // ends meet other walls at a tangent, so they are never mitered.
        for (const t of [0, L]) {
          const a = angAt(t);
          push({
            x1: curved.cx + Math.cos(a) * faceR(1), z1: curved.cz + Math.sin(a) * faceR(1),
            x2: curved.cx + Math.cos(a) * faceR(-1), z2: curved.cz + Math.sin(a) * faceR(-1),
            kind: elevKind, source: el.id,
          });
        }
        return;
      }

      const emitSides = (from: number, to: number) => {
        if (to - from < 0.02) return;
        const t0 = from / L, t1 = to / L;
        const l1x = startFaces.left.x + (endFaces.left.x - startFaces.left.x) * t0;
        const l1z = startFaces.left.z + (endFaces.left.z - startFaces.left.z) * t0;
        const l2x = startFaces.left.x + (endFaces.left.x - startFaces.left.x) * t1;
        const l2z = startFaces.left.z + (endFaces.left.z - startFaces.left.z) * t1;
        const r1x = startFaces.right.x + (endFaces.right.x - startFaces.right.x) * t0;
        const r1z = startFaces.right.z + (endFaces.right.z - startFaces.right.z) * t0;
        const r2x = startFaces.right.x + (endFaces.right.x - startFaces.right.x) * t1;
        const r2z = startFaces.right.z + (endFaces.right.z - startFaces.right.z) * t1;
        push({ x1: l1x, z1: l1z, x2: l2x, z2: l2z, kind: elevKind, source: el.id });
        push({ x1: r1x, z1: r1z, x2: r2x, z2: r2z, kind: elevKind, source: el.id });
      };

      let cursor = 0;
      for (const o of merged) {
        emitSides(cursor, o.start);
        cursor = o.end;
      }
      emitSides(cursor, L);

      // -- Wall poché (Revit cut-fill): each solid span between openings is
      //    filled with the wall type's cut pattern, spans reusing the exact
      //    cursor walk as emitSides so fills sit flush under the outline. --
      if (elevKind === "cut") {
        const pocheStyle = cutStyleForElement(el);
        const faces: PocheFaces = {
          startLeft: startFaces.left, startRight: startFaces.right,
          endLeft: endFaces.left, endRight: endFaces.right,
        };
        const fillSpans: PocheSpan[] = [];
        let fCursor = 0;
        for (const o of merged) {
          fillSpans.push({ start: fCursor, end: o.start });
          fCursor = o.end;
        }
        fillSpans.push({ start: fCursor, end: L });
        for (const sp of fillSpans) {
          if (sp.end - sp.start < 0.02) continue;
          pushFill(fillFromStyle(spanQuad(faces, L, sp), el.id, pocheStyle));
        }
      }

      if (!startFaces.joined) {
        push({
          x1: startFaces.left.x, z1: startFaces.left.z,
          x2: startFaces.right.x, z2: startFaces.right.z,
          kind: elevKind, source: el.id,
        });
      }
      if (!endFaces.joined) {
        push({
          x1: endFaces.left.x, z1: endFaces.left.z,
          x2: endFaces.right.x, z2: endFaces.right.z,
          kind: elevKind, source: el.id,
        });
      }

      // R7 — opening symbols by panel type (plan-openings.ts). The leaf
      // draws with the host wall's line kind — a door in an overhead wall
      // draws overhead, not solid-cut — and windows are sill-height-aware
      // (a high-sill window draws overhead, not as a cut opening).
      for (const o of merged) {
        const openingEl = openings.find((x) => x.start === o.start)?.el;
        if (!openingEl) continue;
        const frame: OpeningFrame = {
          hingeX: ax + ux * o.start, hingeZ: az + uz * o.start,
          ux, uz, nx, nz, t2,
        };
        const w = o.end - o.start;
        if (openingEl.type === "door") {
          emitDoorSymbol(frame, w, openingEl.params.doorPanel, openingKind, openingEl.id, { push, arcs });
        } else if (openingEl?.type === "window" || openingEl?.type === "opening") {
          if (openingEl.type === "window") {
            const wkind = windowLineKind(elev, openingEl.params.sillHeight, openingEl.params.height, planes.cut, planes.depth, openingKind);
            emitWindowSymbol(frame, w, openingEl.params.windowPanel, openingEl.params.mullion === true, wkind, openingEl.id, { push, arcs });
          } else {
            // Plain opening (main's branch, kept): two jamb lines.
            const l1x = ax + ux * o.start, l1z = az + uz * o.start;
            const l2x = ax + ux * o.end, l2z = az + uz * o.end;
            push({ x1: l1x + nx * t2, z1: l1z + nz * t2, x2: l1x - nx * t2, z2: l1z - nz * t2, kind: "cut" });
            push({ x1: l2x + nx * t2, z1: l2z + nz * t2, x2: l2x - nx * t2, z2: l2z - nz * t2, kind: "cut" });
          }
        }
      }
      break;
    }
    case "column":
    case "equipment":
    case "footing": {
      if (!p.point) return;
      const w = p.thickness;
      const d = p.depth ?? p.thickness;
      const x = p.point[0], z = p.point[1];
      const hw = w / 2, hd = d / 2;
      // R10: point elements classify like everything else — a column on the
      // floor above is OVERHEAD (or hidden), not CUT. Previously the outline
      // was hardcoded "cut" at any elevation.
      push({ x1: x - hw, z1: z - hd, x2: x + hw, z2: z - hd, kind: elevKind, source: el.id });
      push({ x1: x + hw, z1: z - hd, x2: x + hw, z2: z + hd, kind: elevKind, source: el.id });
      push({ x1: x + hw, z1: z + hd, x2: x - hw, z2: z + hd, kind: elevKind, source: el.id });
      push({ x1: x - hw, z1: z + hd, x2: x - hw, z2: z - hd, kind: elevKind, source: el.id });
      // Poché: cut columns and footings read as solids (Revit parity);
      // equipment stays outline-only, like Revit's specialty equipment.
      // Only CUT elements get poché — an overhead/below column is outline only.
      if ((el.type === "column" || el.type === "footing") && elevKind === "cut") {
        pushFill(fillFromStyle(rectQuad(x, z, w, d), el.id, cutStyleForElement(el)));
      }
      break;
    }

    case "slab": {
      if (!p.polygon || p.polygon.length < 3) return;
      const poly = p.polygon;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const b = poly[(i + 1) % poly.length];
        push({ x1: a[0], z1: a[1], x2: b[0], z2: b[1], kind: elevKind, source: el.id });
      }
      // Slab/floor poché (Wave 3): a slab the cut plane passes
      // through fills with its cut pattern like a wall (it was
      // outline-only); a slab below the cut fills only when surface
      // graphics are defined (material surface layers, or a VG /
      // object-style surface pattern the stamp will apply), so the
      // default plan is unchanged.
      if (elevKind === "cut") {
        pushFill(fillFromStyle(poly.map(([x, z]) => [x, z] as [number, number]), el.id, cutStyleForElement(el)));
      } else if (elevKind === "below" || elevKind === "beyond") {
        const surface = surfaceStyleForElement(el);
        const gfx = visibility?.style?.(el, null);
        if (surface) {
          pushFill(fillFromStyle(poly.map(([x, z]) => [x, z] as [number, number]), el.id, surface, "surface"));
        } else if (gfx?.surfacePattern || gfx?.objectSurfacePattern) {
          pushFill({
            points: poly.map(([x, z]) => [x, z] as [number, number]),
            source: el.id, band: "surface", pattern: null, color: "#e5e7eb",
          });
        }
      }
      break;
    }

    case "truss":
      emitLinearThick(push, el, elevKind, p.thickness ?? 0.2);
      break;

    case "mline": {
      // G7: insulation runs keep their centreline and render as batting in
      // the plan view (lineStyle on the segment); detail lines keep the
      // plain thick outline.
      if ((el.properties as any)?.lineStyle === "insulation" && p.start && p.end) {
        push({ x1: p.start[0], z1: p.start[1], x2: p.end[0], z2: p.end[1], kind: elevKind, source: el.id, lineStyle: "insulation" });
      } else {
        emitLinearThick(push, el, elevKind, p.thickness ?? 0.2);
      }
      break;
    }

    // MEP categories — flat thickness, fitting covers the corner
    case "duct":
      emitLinearThick(push, el, elevKind, p.thickness ?? 0.6);
      break;
    case "pipe":
      emitLinearThick(push, el, elevKind, Math.max(0.08, p.thickness ?? 0.1));
      break;
    case "cable-tray":
      emitLinearThick(push, el, elevKind, p.thickness ?? 0.3);
      break;
    case "conduit":
      emitLinearThick(push, el, elevKind, Math.max(0.05, p.thickness ?? 0.05));
      break;
    case "fitting": {
      // MEP elbow v1: render the fitting as two concentric arcs matching
      // the 3D buildFitting geometry. BIM draws duct/pipe elbows as
      // clean quarter (or half) circles in plan — not the tiny box the
      // previous placeholder produced.
      const cxF = p.point?.[0];
      const czF = p.point?.[1];
      if (cxF == null || czF == null) {
        // Legacy line-based fitting fallback: small box.
        if (p.start && p.end) {
          const x = (p.start[0] + p.end[0]) / 2;
          const z = (p.start[1] + p.end[1]) / 2;
          const s = (p.thickness ?? 0.3) / 2;
          push({ x1: x - s, z1: z - s, x2: x + s, z2: z - s, kind: elevKind, source: el.id });
          push({ x1: x + s, z1: z - s, x2: x + s, z2: z + s, kind: elevKind, source: el.id });
          push({ x1: x + s, z1: z + s, x2: x - s, z2: z + s, kind: elevKind, source: el.id });
          push({ x1: x - s, z1: z + s, x2: x - s, z2: z - s, kind: elevKind, source: el.id });
        }
        break;
      }

      const parentType = String((p as any).parentType || "duct");
      const kind = String((p as any).fittingKind || "elbow");
      const aIn = p.angleIn ?? 0;
      const aOut = p.angleOut ?? Math.PI / 2;
      const t = p.thickness ?? 0.3;
      const t2 = Math.max(0.02, t / 2);
      const isRound = parentType === "pipe" || parentType === "conduit";
      // Same construction as the 3D fitting and the duct trimming (shared module).
      const ductWidth = Math.max(t, 0.05);
      const baseR = Number(p.bendRadius);
      const r = Number.isFinite(baseR) && baseR > 0 ? baseR : defaultBendRadius(ductWidth);

      if (kind === "elbow") {
        const eg = elbowGeometry([cxF, czF], aIn, aOut, r);
        if (!eg) break;
        const rOuter = r + t2;
        const rInner = Math.max(0.01, r - t2);
        arcs.push({ cx: eg.O[0], cz: eg.O[1], r: rOuter, start: eg.startAngle, end: eg.startAngle + eg.sweep, kind: "fitting", source: el.id });
        arcs.push({ cx: eg.O[0], cz: eg.O[1], r: rInner, start: eg.startAngle, end: eg.startAngle + eg.sweep, kind: "fitting", source: el.id });
        break;
      }

      // Tee / cross / wye: true plan outline (run continues, branch opens into it)
      if (kind === "tee" || kind === "cross" || kind === "wye") {
        const armLen = fittingArmLength(t, p.height ?? t, Number(p.bendRadius), isRound);
        for (const sg of fittingOutlineSegments(cxF, czF, fittingArmAngles(kind, aIn, aOut), t, armLen)) {
          push({ ...sg, kind: elevKind, source: el.id });
        }
        break;
      }
      if (kind === "cap") {
        for (const sg of capOutlineSegments(cxF, czF, aIn, t, Math.max(0.1, t * 0.4))) {
          push({ ...sg, kind: elevKind, source: el.id });
        }
        break;
      }

      if (kind === "transition" || kind === "union") {
        const rr = Math.max((isRound ? t : Math.max(t, p.height ?? t)) / 2, 0.04);
        const segs = kind === "transition"
          ? transitionOutlineSegments(cxF, czF, aIn, t, rr * 2.8)
          : unionOutlineSegments(cxF, czF, aIn, t, Math.max(0.12, t * 0.35));
        for (const sg of segs) push({ ...sg, kind: elevKind, source: el.id });
        break;
      }

      // Unknown fitting kind: small box fallback
      const s = t / 2;
      push({ x1: cxF - s, z1: czF - s, x2: cxF + s, z2: czF - s, kind: elevKind, source: el.id });
      push({ x1: cxF + s, z1: czF - s, x2: cxF + s, z2: czF + s, kind: elevKind, source: el.id });
      push({ x1: cxF + s, z1: czF + s, x2: cxF - s, z2: czF + s, kind: elevKind, source: el.id });
      push({ x1: cxF - s, z1: czF + s, x2: cxF - s, z2: czF - s, kind: elevKind, source: el.id });
      break;
    }

    case "door":
    case "window": {
      // R7 — unhosted openings: the old code drew nothing here. Draw a
      // standalone symbol when the element carries a position (point from
      // IFC reconstruction, start/end, or legacy x/z); with no anchor at
      // all there is nothing to draw — the 3D builder returns null for
      // these too, and the model checker flags them UNHOSTED.
      const anchor = standaloneOpeningAnchor(p);
      if (!anchor) break;
      const ux = Math.cos(anchor.angle), uz = Math.sin(anchor.angle);
      const nx = -uz, nz = ux;
      const w = p.width ?? (el.type === "door" ? 0.9 : 1.2);
      const t2 = Math.max(0.02, (p.thickness ?? 0.2) / 2);
      const frame: OpeningFrame = {
        hingeX: anchor.cx - ux * (w / 2), hingeZ: anchor.cz - uz * (w / 2),
        ux, uz, nx, nz, t2,
      };
      if (el.type === "door") {
        emitDoorSymbol(frame, w, p.doorPanel, openingKind, el.id, { push, arcs });
      } else {
        const wkind = windowLineKind(elev, p.sillHeight, p.height, planes.cut, planes.depth, openingKind);
        emitWindowSymbol(frame, w, p.windowPanel, p.mullion === true, wkind, el.id, { push, arcs });
      }
      break;
    }

    case "opening":
      // Handled by host wall projection (main's branch, kept): the host
      // wall's outline, poché and jambs break at the opening span, so a
      // plain opening is drawn as the hole it cuts rather than as an
      // object of its own.
      break;

    default: {
      // Any other category: linear if start/end, point if point, else skip
      if (p.start && p.end) {
        emitLinearThick(push, el, elevKind, p.thickness ?? 0.2);
      } else if (p.point) {
        const w = p.thickness ?? 0.3;
        const d = p.depth ?? w;
        const x = p.point[0], z = p.point[1];
        const hw = w / 2, hd = d / 2;
        push({ x1: x - hw, z1: z - hd, x2: x + hw, z2: z - hd, kind: elevKind, source: el.id });
        push({ x1: x + hw, z1: z - hd, x2: x + hw, z2: z + hd, kind: elevKind, source: el.id });
        push({ x1: x + hw, z1: z + hd, x2: x - hw, z2: z + hd, kind: elevKind, source: el.id });
        push({ x1: x - hw, z1: z + hd, x2: x - hw, z2: z - hd, kind: elevKind, source: el.id });
      } else if (p.polygon && p.polygon.length >= 2) {
        for (let i = 0; i < p.polygon.length; i++) {
          const a = p.polygon[i];
          const b = p.polygon[(i + 1) % p.polygon.length];
          push({ x1: a[0], z1: a[1], x2: b[0], z2: b[1], kind: elevKind, source: el.id });
        }
        // Roof/ceiling faces fill like slabs (Wave 3): cut poché
        // when cut, surface fill only when surface graphics exist.
        if ((el.type === "roof" || el.type === "ceiling") && p.polygon.length >= 3) {
          const pts = p.polygon.map(([x, z]) => [x, z] as [number, number]);
          if (elevKind === "cut") {
            pushFill(fillFromStyle(pts, el.id, cutStyleForElement(el)));
          } else {
            const surface = surfaceStyleForElement(el);
            const gfx = visibility?.style?.(el, null);
            if (surface) pushFill(fillFromStyle(pts, el.id, surface, "surface"));
            else if (gfx?.surfacePattern || gfx?.objectSurfacePattern) {
              pushFill({ points: pts, source: el.id, band: "surface", pattern: null, color: "#e5e7eb" });
            }
          }
        }
      }
      break;
    }
  }
}

// ══════════════════════════════════════════════════════════════════════════
// Fallback: box footprint
// ══════════════════════════════════════════════════════════════════════════

function emitBoxFootprint(
  box: THREE.Box3,
  push: (s: PlanSegment) => void,
  kind: "cut" | "overhead" | "below",
  source?: string,
): void {
  const minX = box.min.x, minZ = box.min.z, maxX = box.max.x, maxZ = box.max.z;
  push({ x1: minX, z1: minZ, x2: maxX, z2: minZ, kind, source });
  push({ x1: maxX, z1: minZ, x2: maxX, z2: maxZ, kind, source });
  push({ x1: maxX, z1: maxZ, x2: minX, z2: maxZ, kind, source });
  push({ x1: minX, z1: maxZ, x2: minX, z2: minZ, kind, source });
}

// ══════════════════════════════════════════════════════════════════════════
// Convenience: generate a default plan from the current levels
// ══════════════════════════════════════════════════════════════════════════

export function listAvailableLevels(): { id: string; name: string; elevation: number }[] {
  const user = getLevels().map((l) => ({ id: l.id, name: l.name, elevation: l.elevation }));
  if (user.length) return user;
  // Fallback set if no levels defined — ids match the seeded plan views
  // (plan-level-0/1/2) so the panel can resolve its live crop id per level.
  return [
    { id: "level-0", name: "Level 0", elevation: 0 },
    { id: "level-1", name: "Level 1", elevation: 3 },
    { id: "level-2", name: "Level 2", elevation: 6 },
  ];
}
