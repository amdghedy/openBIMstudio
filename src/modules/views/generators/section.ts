/**
 * Section view generator — analytic vertical cut.
 *
 *   section-2D X = distance along the cut line
 *   section-2D Z = world Y (elevation)
 *
 * Documentation truth (Revit parity):
 *   • cut faces carry material-aware poché (patterned hatch or solid tint)
 *     instead of a flat gray wash — same conventions as the plan generator;
 *   • a cut through a hosted opening shows the void: doors read as an open
 *     passage with a lintel above, windows keep sill and head slices with a
 *     glazing line between; jamb reveal lines close the void;
 *   • walls behind the cut keep their verticals, gain their (visible) top
 *     edge, and project their hosted openings as outlines;
 *   • "right" looks to the right-hand side of the cut (the marker
 *     arrow's side) and "left" reverses scene X, so neither is
 *     mirrored; projection is clipped to the far-clip depth interval
 *     and point / polygon elements project too (Batch 3 Wave 2).
 */

import { getElements, getLevels } from "../../../features/authoring";
import type { AuthoredElement } from "../../projects/types";
import type { ViewDef } from "../types";
import type { Scene2D, SceneEntity, StrokeStyle } from "../scene";
import { clipSceneToBand } from "../scene-band";
import { emptyScene } from "../scene";
import { applyAnnotationCategoryGraphics, applyDetailLevelToScene, buildVisibilityResolver, clipSceneToCrop, levelDatumEntities, resolveViewVg, restyleGeneratedEntities } from "./vg-resolve";
import { annotationCategoryVisible } from "../../view-templates/vg-apply";
import {
  hostedOpeningsForWall, openingAt, cutWallPieces,
  projectedTopEdge, projectedOpeningShapes, surfaceHatchRect,
  type CutTop,
} from "../../drawings/section-elevation-doc";
import {
  cutStyleForElement, surfaceStyleForElement,
} from "../../materials/material-graphics";
import { scopeBoxesForView } from "../../scope-box/scope-box";
import { refPlanesStore } from "../../ref-planes/ref-planes";
import {
  datumSceneEntities, intersectCrop, sectionDatums,
} from "../../datum/datum-2d";
import { annotationSourceViewId } from "../store";

const CUT_STYLE: StrokeStyle = { color: "#111827", widthPt: 0.5, dash: null };
const PROJECT_STYLE: StrokeStyle = { color: "#6b7280", widthPt: 0.2, dash: null };

interface CutPlane {
  origin: [number, number];
  dir: [number, number];
  normal: [number, number];
  /** Scene-X sign: +1 looking right, -1 looking left (see makePlane). */
  xSign: 1 | -1;
}

function makePlane(cut: NonNullable<ViewDef["section"]>): CutPlane {
  const { x1, z1, x2, z2 } = cut.cutLine;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const L = Math.hypot(dx, dz) || 1;
  const dir: [number, number] = [dx / L, dz / L];
  // Look semantics (Batch 3 Wave 2, a visible bug fix): "right" looks
  // to the right-hand side of the cut direction — the side the plan
  // marker's arrow points to (annotation-layer / plan-annotation-
  // geometry: eastward cut, "right", arrow to -z). The old normal
  // [-dirZ, dirX] projected the opposite side, so a default section
  // showed the side its marker denied. Right-hand normal in plan
  // coordinates (x east, z north/up) is [dirZ, -dirX].
  //
  // Scene X: looking right, screen-right runs along the cut
  // direction; looking left the viewer stands on the other side, so
  // scene X reverses — otherwise the flipped section is a mirror
  // image. (Same frame as bim-gaps/m3-project sectionFrame.)
  // Existing sections therefore now show the side their marker
  // claims, and a flipped section reads unmirrored.
  const right = cut.lookDir !== "left";
  const normal: [number, number] = right
    ? [dir[1], -dir[0]]
    : [-dir[1], dir[0]];
  return { origin: [x1, z1], dir, normal, xSign: right ? 1 : -1 };
}

function alongCut(plane: CutPlane, px: number, pz: number): number {
  return plane.xSign
    * ((px - plane.origin[0]) * plane.dir[0] + (pz - plane.origin[1]) * plane.dir[1]);
}

function signedDist(plane: CutPlane, px: number, pz: number): number {
  return (px - plane.origin[0]) * plane.normal[0] + (pz - plane.origin[1]) * plane.normal[1];
}

export async function generateSectionScene(def: ViewDef): Promise<Scene2D> {
  const scene = emptyScene();
  if (!def.section) return scene;

  const plane = makePlane(def.section);
  // Per-view Visibility/Graphics (template, category overrides, phase/design option, filter rules) — same
  // resolution as the plan generator. Default VG = everything visible, nothing halftone.
  const vg = resolveViewVg(def);
  const resolve = buildVisibilityResolver(def, vg);
  const allElements = getElements();
  const elementById = new Map(allElements.map((e) => [e.id, e]));
  const elements = allElements.filter((el) => resolve(el).visible);
  const allX: number[] = [];
  const allZ: number[] = [];

  // Hosted doors/windows grouped by host wall — same pattern as the plan
  // generator, so both views agree on where openings are.
  const hostedByWall = new Map<string, AuthoredElement[]>();
  for (const el of elements) {
    if (typeof el.hostId !== "string" || !el.hostId) continue;
    if (el.type !== "door" && el.type !== "window") continue;
    if (!hostedByWall.has(el.hostId)) hostedByWall.set(el.hostId, []);
    hostedByWall.get(el.hostId)!.push(el);
  }

  const hatchScale = Math.max(1, def.scale);

  // Pass 1 — cut. Collect cut x-ranges + tops so pass 2 can suppress
  // projected top edges that would sit inside cut poché.
  const cutTops: CutTop[] = [];
  for (const el of elements) {
    // V/G cuttability: a category the view draws as a projection is never cut;
    // pass 2 still projects it, so it draws in the view rather than vanishing.
    const cut = resolve(el).cut === "projection"
      ? null
      : cutElement(el, plane, hostedByWall, hatchScale, cutTops);
    if (!cut) continue;
    const slice = restyleGeneratedEntities(cut, el, resolve, "cut", def.scale,
      (id) => elementById.get(id));
    for (const e of slice) { scene.layers.cut.push(e); updateBoundsFromEntity(e, allX, allZ); }
  }

  // Pass 2 — project.
  for (const el of elements) {
    const projected = projectElement(el, plane, def.section, hostedByWall, cutTops, hatchScale);
    if (!projected) continue;
    const projection = restyleGeneratedEntities(projected, el, resolve, "projection", def.scale,
      (id) => elementById.get(id));
    for (const e of projection) { scene.layers.project.push(e); updateBoundsFromEntity(e, allX, allZ); }
  }

  // Level datums (Batch 4 Wave 1): dashed line + head/label at each
  // level inside the Top/Bottom band, gated and restyled by the Levels
  // VG category. They span the cut geometry (or the cut line itself
  // when nothing was cut, so an empty section still reads its levels).
  if (annotationCategoryVisible(vg, "Levels")) {
    const cutLen = Math.hypot(
      def.section.cutLine.x2 - def.section.cutLine.x1,
      def.section.cutLine.z2 - def.section.cutLine.z1,
    );
    const spanMin = allX.length ? Math.min(...allX) - 0.5 : Math.min(0, plane.xSign * cutLen);
    const spanMax = allX.length ? Math.max(...allX) + 0.5 : Math.max(0, plane.xSign * cutLen);
    const inBand = getLevels().filter(
      (l) => l.elevation >= def.section!.bottom - 0.01
        && l.elevation <= def.section!.top + 0.01,
    );
    const datums = applyAnnotationCategoryGraphics(
      levelDatumEntities(inBand, spanMin, spanMax, def.scale), vg, "Levels", def.scale,
    );
    for (const e of datums) {
      scene.layers.annotation.push(e);
      updateBoundsFromEntity(e, allX, allZ);
    }
  }

  // Datum (Batch 8 Wave 3, audit 75): applied scope boxes outline
  // where the cut plane intersects them and clip the scene (below);
  // reference planes draw their intersection line. Gated/restyled by
  // the ScopeBoxes / ReferencePlanes VG categories. A dependent
  // inherits its primary's scope-box application, like plan.
  const datum = sectionDatums(
    [...new Map(
      [...scopeBoxesForView(def.id),
        ...(annotationSourceViewId(def.id) !== def.id
          ? scopeBoxesForView(annotationSourceViewId(def.id)) : [])]
        .map((b) => [b.id, b]),
    ).values()],
    refPlanesStore.listPlanes(),
    def.section,
  );
  for (const category of ["ScopeBoxes", "ReferencePlanes"] as const) {
    if (!annotationCategoryVisible(vg, category)) continue;
    const shapes = datum.datums.filter((d) =>
      (d.kind === "scope-box") === (category === "ScopeBoxes"));
    for (const e of applyAnnotationCategoryGraphics(
      datumSceneEntities(shapes), vg, category, def.scale,
    )) {
      scene.layers.annotation.push(e);
      updateBoundsFromEntity(e, allX, allZ);
    }
  }

  // A section shows the vertical slice between its Top and Bottom. Both were
  // stored on the view and never read here, so the cut drew the whole height of
  // whatever it passed through.
  const clipped = clipSceneToBand(scene, def.section.bottom, def.section.top);
  if (allX.length) {
    scene.bounds = {
      minX: Math.min(...allX), minZ: Math.min(...allZ),
      maxX: Math.max(...allX), maxZ: Math.max(...allZ),
    };
  }
  scene.generatedAt = Date.now();
  const banded = clipped === scene ? scene : { ...clipped, generatedAt: scene.generatedAt };
  // Batch 1: the stored crop clips the section in scene space (x along
  // the cut, y = elevation) — it was ignored here before — and the view's
  // VG detail level scales stroke weights (Coarse 0.8 / Fine 1.15).
  // The stored crop and an applied scope box both clip the section
  // in scene space; their intersection is the effective crop. A
  // scope box the cut plane misses yields no datum crop and the
  // view draws unclipped by it (named limit, datum-2d.ts).
  const effectiveCrop = def.crop && datum.crop
    ? intersectCrop(def.crop, datum.crop) ?? def.crop
    : def.crop ?? datum.crop;
  return applyDetailLevelToScene(clipSceneToCrop(banded, effectiveCrop), vg.detailLevel);
}

function cutElement(
  el: AuthoredElement,
  plane: CutPlane,
  hostedByWall: Map<string, AuthoredElement[]>,
  hatchScale: number,
  cutTops: CutTop[],
): SceneEntity[] | null {
  const p = el.params;

  if (p.start && p.end) {
    const [ax, az] = p.start;
    const [bx, bz] = p.end;
    const dA = signedDist(plane, ax, az);
    const dB = signedDist(plane, bx, bz);
    if (Math.sign(dA) !== Math.sign(dB) || Math.abs(dA) < 1e-6 || Math.abs(dB) < 1e-6) {
      const t = dA / (dA - dB);
      const cx = ax + (bx - ax) * t;
      const cz = az + (bz - az) * t;
      const x = alongCut(plane, cx, cz);
      const y0 = p.elevation;
      const y1 = p.elevation + p.height;
      const halfT = (p.thickness ?? 0.2) / 2;
      const L = Math.hypot(bx - ax, bz - az);
      const openings = hostedOpeningsForWall(hostedByWall.get(el.id) ?? [], L, p.height);
      const op = openingAt(openings, t * L);
      const style = cutStyleForElement(el);
      cutTops.push({ x0: x - halfT, x1: x + halfT, top: y1 });
      return cutWallPieces({
        x, halfT, y0, y1, op, style, hatchScale, cutStyle: CUT_STYLE,
      });
    }
    return null;
  }

  if (p.point) {
    const [px, pz] = p.point;
    const d = signedDist(plane, px, pz);
    const halfT = (p.thickness ?? 0.3) / 2;
    if (Math.abs(d) > halfT) return null;
    const x = alongCut(plane, px, pz);
    const y0 = p.elevation;
    const y1 = p.elevation + p.height;
    const style = cutStyleForElement(el);
    cutTops.push({ x0: x - halfT, x1: x + halfT, top: y1 });
    return cutWallPieces({
      x, halfT, y0, y1, op: null, style, hatchScale, cutStyle: CUT_STYLE,
    });
  }

  if (p.polygon && p.polygon.length >= 3) {
    const crossings: number[] = [];
    for (let i = 0; i < p.polygon.length; i++) {
      const a = p.polygon[i];
      const b = p.polygon[(i + 1) % p.polygon.length];
      const dA = signedDist(plane, a[0], a[1]);
      const dB = signedDist(plane, b[0], b[1]);
      if (Math.sign(dA) !== Math.sign(dB)) {
        const t = dA / (dA - dB);
        const cx = a[0] + (b[0] - a[0]) * t;
        const cz = a[1] + (b[1] - a[1]) * t;
        crossings.push(alongCut(plane, cx, cz));
      }
    }
    if (crossings.length >= 2) {
      const x0 = Math.min(...crossings);
      const x1 = Math.max(...crossings);
      const y0 = p.elevation;
      const y1 = p.elevation + p.height;
      const style = cutStyleForElement(el);
      cutTops.push({ x0, x1, top: y1 });
      return cutWallPieces({
        x: (x0 + x1) / 2, halfT: (x1 - x0) / 2, y0, y1,
        op: null, style, hatchScale, cutStyle: CUT_STYLE,
      });
    }
  }

  return null;
}

/**
 * Clip a segment to the depth interval [0, farClip] (signed distance
 * beyond the cut plane). Returns the surviving endpoints, or null
 * when no part of the segment lies in the interval. A segment lying
 * exactly in the cut plane survives whole (depth 0 is inside).
 */
function clipSegmentToDepth(
  ax: number, az: number, dA: number,
  bx: number, bz: number, dB: number,
  farClip: number,
): [[number, number], [number, number]] | null {
  let t0 = 0;
  let t1 = 1;
  const dd = dB - dA;
  if (Math.abs(dd) < 1e-12) {
    if (dA < 0 || dA > farClip) return null;
  } else {
    // t where depth crosses 0 and where it crosses farClip.
    const tNear = (0 - dA) / dd;
    const tFar = (farClip - dA) / dd;
    t0 = Math.max(0, Math.min(tNear, tFar));
    t1 = Math.min(1, Math.max(tNear, tFar));
    if (t1 < t0) return null;
  }
  const at = (t: number): [number, number] => [ax + (bx - ax) * t, az + (bz - az) * t];
  return [at(t0), at(t1)];
}

function projectElement(
  el: AuthoredElement,
  plane: CutPlane,
  cfg: NonNullable<ViewDef["section"]>,
  hostedByWall: Map<string, AuthoredElement[]>,
  cutTops: CutTop[],
  hatchScale: number,
): SceneEntity[] | null {
  const p = el.params;
  const out: SceneEntity[] = [];
  // Material surface graphics (Wave 3) hatch the projected face;
  // absent surface layers draw outline-only, as before. VG
  // surfacePattern overrides layer on at restyle time.
  const surface = surfaceStyleForElement(el);
  const addSurface = (x0: number, x1: number) => {
    if (!surface) return;
    const hatch = surfaceHatchRect({
      x0: Math.min(x0, x1), y0: p.elevation,
      x1: Math.max(x0, x1), y1: p.elevation + p.height,
      style: surface, hatchScale,
    });
    if (hatch) out.push(hatch);
  };
  const farClip = cfg.farClip;
  const y0 = p.elevation;
  const y1 = p.elevation + p.height;
  if (p.start && p.end) {
    const [ax, az] = p.start;
    const [bx, bz] = p.end;
    const dA = signedDist(plane, ax, az);
    const dB = signedDist(plane, bx, bz);
    // Far clip (Batch 3 Wave 2): the element is CLIPPED to the depth
    // interval [0, farClip] beyond the cut, not dropped whole when
    // one endpoint crosses a boundary — a long wall running away
    // from the cut used to vanish from the section entirely. The
    // depth-0 end is included: geometry in the cut plane itself is
    // pass 1's poché, and its projection coincides with it.
    const seg = clipSegmentToDepth(ax, az, dA, bx, bz, dB, farClip);
    if (seg) {
      const x0 = alongCut(plane, seg[0][0], seg[0][1]);
      const x1 = alongCut(plane, seg[1][0], seg[1][1]);
      addSurface(x0, x1);
      out.push({ kind: "line", x1: x0, z1: y0, x2: x0, z2: y1, stroke: PROJECT_STYLE });
      out.push({ kind: "line", x1: x1, z1: y0, x2: x1, z2: y1, stroke: PROJECT_STYLE });
      // Top edge only where the cut geometry does not already cover it.
      for (const top of projectedTopEdge(
        Math.min(x0, x1), Math.max(x0, x1), y1, cutTops, PROJECT_STYLE,
      )) {
        out.push(top);
      }
      // Hosted openings read on the projected face (doors/windows) —
      // only when the whole wall is inside the depth interval: an
      // opening's position is measured along the full wall, and on a
      // clipped wall it could sit in the clipped-away part, so
      // drawing it would place a door where the wall no longer is.
      const fullyInside = dA >= 0 && dB >= 0 && dA <= farClip && dB <= farClip;
      if (fullyInside) {
        const L = Math.hypot(bx - ax, bz - az);
        const openings = hostedOpeningsForWall(hostedByWall.get(el.id) ?? [], L, p.height);
        for (const s of projectedOpeningShapes(openings, L, x0, x1, y0, PROJECT_STYLE)) {
          out.push(s);
        }
      }
    }
  } else if (p.point) {
    // Point elements (columns, fixtures) project as a rect outline —
    // they never projected before, so a column behind the cut was
    // invisible in section. Depth is the centre's, widened by half
    // the thickness so a column straddling the far clip still draws.
    const [px, pz] = p.point;
    const d = signedDist(plane, px, pz);
    const halfT = (p.thickness ?? 0.3) / 2;
    if (d + halfT >= 0 && d - halfT <= farClip) {
      const xc = alongCut(plane, px, pz);
      addSurface(xc - halfT, xc + halfT);
      out.push({
        kind: "polyline", closed: true,
        points: [[xc - halfT, y0], [xc + halfT, y0], [xc + halfT, y1], [xc - halfT, y1]],
        stroke: PROJECT_STYLE,
      });
    }
  } else if (p.polygon && p.polygon.length >= 3) {
    // Polygon elements (slabs, roofs, masses) project as the rect
    // outline of their along-cut extent, like the elevation
    // generator — subject to the same depth interval: kept when the
    // footprint's depth range intersects [0, farClip].
    const depths = p.polygon.map(([x, z]) => signedDist(plane, x, z));
    if (Math.max(...depths) >= 0 && Math.min(...depths) <= farClip) {
      const xs = p.polygon.map(([x, z]) => alongCut(plane, x, z));
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      addSurface(x0, x1);
      out.push({
        kind: "polyline", closed: true,
        points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
        stroke: PROJECT_STYLE,
      });
    }
  }
  return out.length ? out : null;
}

function updateBoundsFromEntity(e: SceneEntity, xs: number[], zs: number[]): void {
  if (e.kind === "line") { xs.push(e.x1, e.x2); zs.push(e.z1, e.z2); }
  else if (e.kind === "polyline") { for (const [x, z] of e.points) { xs.push(x); zs.push(z); } }
  else if (e.kind === "arc") { xs.push(e.cx - e.r, e.cx + e.r); zs.push(e.cz - e.r, e.cz + e.r); }
  else if (e.kind === "circle") { xs.push(e.cx - e.r, e.cx + e.r); zs.push(e.cz - e.r, e.cz + e.r); }
  else if (e.kind === "hatch") { for (const [x, z] of e.polygon) { xs.push(x); zs.push(z); } }
  else if (e.kind === "text" || e.kind === "symbol") { xs.push(e.x); zs.push(e.z); }
}
