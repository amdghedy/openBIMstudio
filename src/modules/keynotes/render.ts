/**
 * Keynote tags — the drawing half.
 *
 * A keynote is a number in a bubble on the plan, with a leader back to the
 * element it describes, and a matching row in the keynote legend. The number is
 * what a 1:100 plan can actually carry; the description lives in the legend.
 * "code" mode draws the keynote code instead, for offices whose tags are keyed
 * by code rather than numbered.
 *
 * Pure geometry: no DOM, no stores. The plan canvas and the sheet renderer both
 * turn this into SVG, so the two surfaces cannot disagree about where a tag
 * sits or what it says.
 */
import type { SceneEntity } from "../views/scene";
import { paperToWorld } from "../views/scene";

export type KeynoteTagMode = "number" | "code";

export interface KeynoteTagStyle {
  /** What the tag draws: the number (default) or the keynote code. */
  mode: KeynoteTagMode;
  /** Bubble radius in metres. Default 0.3 m reads as a 3 mm bubble at 1:100. */
  radiusM?: number;
}

export interface KeynoteTagInput {
  /** Assignment identity, for hit-testing and selection. */
  id: string;
  number: number;
  code: string;
  title?: string;
  /** Where the element is, in plan metres (world X/Z). */
  anchor: [number, number];
  /** Tag offset from the anchor, in millimetres (the stored assignment unit). */
  offsetMm: [number, number];
  /** Draw a leader from the bubble back to the element. */
  leader: boolean;
  /** Explicit leader endpoint in plan metres; absent means the element anchor. */
  leaderTarget?: [number, number] | null;
}

export interface KeynoteTagGeometry {
  id: string;
  number: number;
  /** Text drawn in the bubble: the number, or the code in code mode. */
  label: string;
  /** Bubble centre and radius, plan metres. */
  bubble: { cx: number; cz: number; r: number };
  /** Leader line, plan metres; null when the tag draws without one. */
  leader: { x1: number; z1: number; x2: number; z2: number } | null;
}

/** Default bubble radius in metres (3 mm at 1:100). */
export const KEYNOTE_BUBBLE_RADIUS_M = 0.3;

/**
 * Geometry for every tag in a view. Offsets are millimetres on the assignment
 * and metres in the drawing, so the conversion happens here once rather than in
 * each renderer.
 */
export function keynoteTagGeometry(
  tags: ReadonlyArray<KeynoteTagInput>,
  style: KeynoteTagStyle = { mode: "number" },
): KeynoteTagGeometry[] {
  const r = style.radiusM ?? KEYNOTE_BUBBLE_RADIUS_M;
  return tags.map((t) => {
    const [ax, az] = t.anchor;
    const [dxMm, dzMm] = t.offsetMm ?? [0, 0];
    const cx = ax + (Number(dxMm) || 0) / 1000;
    const cz = az + (Number(dzMm) || 0) / 1000;
    const target = t.leaderTarget && t.leaderTarget.length === 2 ? t.leaderTarget : t.anchor;
    return {
      id: t.id,
      number: t.number,
      label: style.mode === "code" ? t.code : String(t.number),
      bubble: { cx, cz, r },
      // A leader shorter than the bubble itself would be a stub inside the
      // bubble, so a tag dropped almost on top of its element draws clean.
      leader: t.leader && Math.hypot(target[0] - cx, target[1] - cz) > r
        ? { x1: cx, z1: cz, x2: target[0], z2: target[1] }
        : null,
    };
  });
}

/** The legend rows a numbered plan needs: number, code, title, and how many tags use it. */
export interface KeynoteLegendRow {
  number: number;
  code: string;
  title: string;
  count: number;
}

/**
 * Legend rows for a set of tags, in tag-number order. Two tags carrying the same
 * keynote share a row (the count says how many), which is how a keynote legend
 * reads: one line per keynote, not one line per tag.
 */
export function keynoteLegendRows(
  tags: ReadonlyArray<{ number: number; code: string; title?: string }>,
  titles: ReadonlyMap<string, string> | Record<string, string> = new Map(),
): KeynoteLegendRow[] {
  const titleOf = (code: string): string =>
    titles instanceof Map ? (titles.get(code) ?? "") : ((titles as Record<string, string>)[code] ?? "");
  const byCode = new Map<string, KeynoteLegendRow>();
  for (const t of tags) {
    const row = byCode.get(t.code);
    if (row) { row.count += 1; continue; }
    byCode.set(t.code, { number: t.number, code: t.code, title: t.title ?? titleOf(t.code), count: 1 });
  }
  return [...byCode.values()].sort((a, b) => a.number - b.number);
}

/** Element anchor lookup: the plan position of an element, in world metres. */
export type KeynoteAnchorLookup = (elementId: string) => [number, number] | null;

/**
 * The tags a view draws, from stored assignments. An assignment whose element
 * no longer exists is skipped: a tag pointing at nothing is worse than no tag,
 * and the legend is built from what actually draws.
 */
export function keynoteTagsFromAssignments(
  assignments: ReadonlyArray<{
    elementId: string; code: string; offsetMm: [number, number]; leader: boolean;
    number: number; leaderTarget?: [number, number] | null; viewId?: string | null;
  }>,
  anchorOf: KeynoteAnchorLookup,
  titles: ReadonlyMap<string, string> | Record<string, string> = new Map(),
): KeynoteTagInput[] {
  const titleOf = (code: string): string =>
    titles instanceof Map ? (titles.get(code) ?? "") : ((titles as Record<string, string>)[code] ?? "");
  const out: KeynoteTagInput[] = [];
  for (const a of assignments) {
    const anchor = anchorOf(a.elementId);
    if (!anchor) continue;
    out.push({
      id: a.elementId + '@' + (a.viewId ?? '*'),
      number: a.number,
      code: a.code,
      title: titleOf(a.code),
      anchor,
      offsetMm: a.offsetMm,
      leader: a.leader,
      leaderTarget: a.leaderTarget ?? null,
    });
  }
  return out.sort((x, y) => x.number - y.number);
}

/**
 * Where an element sits on the plan, from the element list a surface is
 * drawing against. Shared by the plan canvas (its authored cache) and
 * the annotation layer (the layer's elements, which for a linked-IFC
 * project are the plan frame's synthetic walls): one lookup, so a tag
 * anchors to the same point on the canvas and on the sheet.
 */
export function keynoteAnchorFromElements(
  elements: readonly any[],
  elementId: string,
): [number, number] | null {
  const el = elements?.find?.((x) => x && String(x.id) === String(elementId));
  const pr = el?.params;
  if (!pr) return null;
  if (Array.isArray(pr.point) && pr.point.length >= 2) return [Number(pr.point[0]), Number(pr.point[1])];
  if (Array.isArray(pr.start) && Array.isArray(pr.end)) {
    return [
      (Number(pr.start[0]) + Number(pr.end[0])) / 2,
      (Number(pr.start[1]) + Number(pr.end[1])) / 2,
    ];
  }
  if (Array.isArray(pr.polygon) && pr.polygon.length) {
    const xs = pr.polygon.map((q: any) => Number(q[0]));
    const zs = pr.polygon.map((q: any) => Number(q[1]));
    return [
      xs.reduce((a: number, v: number) => a + v, 0) / xs.length,
      zs.reduce((a: number, v: number) => a + v, 0) / zs.length,
    ];
  }
  return null;
}

/** Keynote tag ink: the bubble ring, its leader and the number inside. */
export const KEYNOTE_TAG_INK = "#111827";
/** Bubble radius on paper, millimetres — the canvas's paper-sized tag. */
export const KEYNOTE_BUBBLE_RADIUS_MM = 4;

/**
 * Keynote tags as Scene2D entities for the annotation layer, identical
 * to what the plan canvas paints: a white paper-sized bubble, its
 * leader, and the number (or code) centred inside. `viewScale` is the
 * view's scale denominator.
 */
export function keynoteTagSceneEntities(
  tags: ReadonlyArray<KeynoteTagInput>,
  viewScale: number,
  mode: KeynoteTagMode = "number",
): SceneEntity[] {
  const radiusM = paperToWorld(KEYNOTE_BUBBLE_RADIUS_MM, Math.max(1, viewScale));
  const out: SceneEntity[] = [];
  for (const tag of keynoteTagGeometry(tags, { mode, radiusM })) {
    if (tag.leader) {
      out.push({
        kind: "line",
        x1: tag.leader.x1, z1: tag.leader.z1, x2: tag.leader.x2, z2: tag.leader.z2,
        stroke: { color: KEYNOTE_TAG_INK, widthPt: 0.25, dash: null },
        source: tag.id, subcategory: "Leader",
      });
    }
    out.push({
      kind: "circle", cx: tag.bubble.cx, cz: tag.bubble.cz, r: tag.bubble.r,
      stroke: { color: KEYNOTE_TAG_INK, widthPt: 0.25, dash: null },
      fill: { color: "#ffffff", opacity: 1 },
      source: tag.id, subcategory: "Bubble",
    });
    out.push({
      kind: "text", x: tag.bubble.cx, z: tag.bubble.cz, text: tag.label,
      anchor: "middle",
      // Canvas parity: the label is 1.15x the bubble radius tall in
      // number mode, 0.5x in code mode (a code is wider than a number).
      sizePt: KEYNOTE_BUBBLE_RADIUS_MM * (mode === "code" ? 0.5 : 1.15),
      rotation: 0, color: KEYNOTE_TAG_INK, subcategory: "Bubble",
    });
  }
  return out;
}
