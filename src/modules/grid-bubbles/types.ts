/** Grid bubbles & level markers in 2D views. */
import type { GridDatum } from "../projects/types";

export interface GridBubble {
  gridId: string;
  /** Position on the grid line [x, z] in world metres. */
  position: [number, number];
  /** Grid label (e.g. "A", "B", "1", "2"). */
  label: string;
  /** Which end: "start" or "end". */
  end: "start" | "end";
  /** Whether the bubble is visible (user can toggle). */
  visible: boolean;
}
export interface LevelMarker {
  levelId: string;
  /** Position [x, z] where the marker appears. */
  position: [number, number];
  /** Level label (e.g. "Level 1", "L2"). */
  label: string;
  /** Elevation (m). */
  elevation: number;
  visible: boolean;
}

const gridBubbles: GridBubble[] = [];
const levelMarkers: LevelMarker[] = [];

export function addGridBubble(b: GridBubble): void { gridBubbles.push(b); }
export function getGridBubbles(): GridBubble[] { return gridBubbles; }
export function toggleGridBubble(gridId: string, end: "start" | "end"): void {
  const b = gridBubbles.find(g => g.gridId === gridId && g.end === end);
  if (b) b.visible = !b.visible;
}
export function addLevelMarker(m: LevelMarker): void { levelMarkers.push(m); }
export function getLevelMarkers(): LevelMarker[] { return levelMarkers; }

let installed = false;
let gridBubblesApi: any = null;
export function setupGridBubbles() {
  if (installed) return gridBubblesApi; installed = true;
  gridBubblesApi = {
    addGrid: addGridBubble, getGrids: getGridBubbles, toggleGrid: toggleGridBubble,
    addLevel: addLevelMarker, getLevels: getLevelMarkers,
  };
  console.log("[grid-bubbles] ready.");
  return gridBubblesApi;
}

/* ── Bubble geometry ─────────────────────────────────────────────────────
 * A grid bubble is a label on a drawing, not a thing in the building. The
 * circle and its label belong to the annotation layer of the view — the plan
 * generator emits them as bubble texts and the Scene2D mapping puts them on
 * `layers.annotation` — so they never enter the model linework, the element
 * count, or the sweep's baseline numbers.
 *
 * One anchor per grid end: a grid line carries its head at both ends the way
 * the drawing conventions do. The anchor sits past the end of the line, on
 * the extension the plan generator already draws (GRID_BUBBLE_PAD_M beyond
 * the end) plus half a metre for the bubble itself.
 */

/** How far the grid line is extended past its end before the bubble. */
export const GRID_BUBBLE_PAD_M = 3.0;
/** Gap between the end of that extension and the bubble centre. */
export const GRID_BUBBLE_GAP_M = 0.5;
/** Bubble radius in paper millimetres: every renderer scales it by the view.
 *  8 mm across on paper, the drawing-convention grid head, sized to enclose
 *  the label the plan generator places inside it. */
export const GRID_BUBBLE_RADIUS_MM = 4.0;

export interface GridBubbleAnchor {
  gridId: string;
  /** Read from the grid element itself, never from a stored copy. */
  label: string;
  end: "start" | "end";
  /** Bubble centre, world metres. */
  x: number;
  z: number;
  /** Unit direction along the grid, pointing out of this end. */
  ux: number;
  uz: number;
}

/** Where every grid bubble belongs, both ends, derived from the grids. */
export function gridBubbleAnchors(grids: readonly GridDatum[]): GridBubbleAnchor[] {
  const out: GridBubbleAnchor[] = [];
  for (const g of grids) {
    const dx = g.end[0] - g.start[0];
    const dz = g.end[1] - g.start[1];
    const len = Math.hypot(dx, dz);
    // A zero-length grid has no direction, so there is no end to label.
    if (!(len >= 0.01)) continue;
    const ux = dx / len, uz = dz / len;
    const off = GRID_BUBBLE_PAD_M + GRID_BUBBLE_GAP_M;
    out.push({ gridId: g.id, label: g.label, end: "end",
      x: g.end[0] + ux * off, z: g.end[1] + uz * off, ux, uz });
    out.push({ gridId: g.id, label: g.label, end: "start",
      x: g.start[0] - ux * off, z: g.start[1] - uz * off, ux: -ux, uz: -uz });
  }
  return out;
}

export interface ResolvedGridBubble extends GridBubbleAnchor {
  visible: boolean;
}

/** Each anchor plus its stored show/hide flag. A grid end with no record
 *  shows its bubble — a drawing labels its grids until someone turns the
 *  labels off, and the palette row is what creates the record that can. */
export function resolveGridBubbles(grids: readonly GridDatum[]): ResolvedGridBubble[] {
  return gridBubbleAnchors(grids).map((a) => {
    const rec = gridBubbles.find((b) => b.gridId === a.gridId && b.end === a.end);
    return { ...a, visible: rec ? rec.visible : true };
  });
}

/** Idempotent: one record per grid end, label and position re-read from the
 *  grid, and records whose grid (or end) no longer exists dropped. Running it
 *  twice adds nothing. */
export function ensureGridBubbles(grids: readonly GridDatum[]): { created: number; removed: number; total: number } {
  const anchors = gridBubbleAnchors(grids);
  let created = 0;
  for (const a of anchors) {
    const rec = gridBubbles.find((b) => b.gridId === a.gridId && b.end === a.end);
    if (!rec) {
      gridBubbles.push({ gridId: a.gridId, end: a.end, label: a.label, position: [a.x, a.z], visible: true });
      created += 1;
      continue;
    }
    rec.label = a.label;
    rec.position = [a.x, a.z];
  }
  const live = new Set(anchors.map((a) => `${a.gridId}|${a.end}`));
  let removed = 0;
  for (let i = gridBubbles.length - 1; i >= 0; i -= 1) {
    if (!live.has(`${gridBubbles[i].gridId}|${gridBubbles[i].end}`)) {
      gridBubbles.splice(i, 1);
      removed += 1;
    }
  }
  return { created, removed, total: gridBubbles.length };
}

/** Show/hide every grid bubble. Any bubble showing means the row hides them
 *  all; only when none shows does it bring them back. */
export function toggleGridBubbles(grids: readonly GridDatum[]): { shown: boolean; visible: number; total: number } {
  ensureGridBubbles(grids);
  const shown = !gridBubbles.some((b) => b.visible);
  for (const b of gridBubbles) b.visible = shown;
  return { shown, visible: shown ? gridBubbles.length : 0, total: gridBubbles.length };
}

/** Drop every record. Used by tests and by project load. */
export function resetGridBubbles(): void {
  gridBubbles.length = 0;
}

/* ── Per-view bubble visibility (Batch 2b) ─────────────────────────────
 * ViewDef.hiddenGridBubbles holds bubble keys (`<gridId>:start` /
 * `<gridId>:end`) hidden in THAT view only — the grid line still
 * draws, and every other view (including a dependent's primary, and
 * the primary's dependents) keeps its own list, like hiddenMarkers.
 * This is separate from the global show/hide records above (which
 * remove the bubble from every drawing) and from the VG Grids
 * category / Bubble subcategory (which gate the whole grid / every
 * bubble in the view). All three must allow a bubble for it to draw.
 */

export type GridBubbleEnd = "start" | "end";

/** The hiddenGridBubbles key for one grid end. */
export function gridBubbleKey(gridId: string, end: GridBubbleEnd): string {
  return `${gridId}:${end}`;
}

/** True when this grid end's bubble is hidden in the view carrying `hidden`. */
export function isGridBubbleHidden(
  hidden: readonly string[] | null | undefined,
  gridId: string | null | undefined,
  end: GridBubbleEnd | null | undefined,
): boolean {
  if (!hidden?.length || !gridId || !end) return false;
  return hidden.includes(gridBubbleKey(gridId, end));
}

/**
 * The hidden list after showing/hiding one bubble. Returns undefined
 * when nothing is hidden, so the ViewDef field can be cleared back to
 * its absent (= all bubbles show) state instead of storing [].
 * Unknown keys (grids since deleted) are preserved: unhiding one
 * bubble must not silently unhide another.
 */
export function setGridBubbleHidden(
  hidden: readonly string[] | null | undefined,
  gridId: string,
  end: GridBubbleEnd,
  hide: boolean,
): string[] | undefined {
  const key = gridBubbleKey(gridId, end);
  const next = (hidden ?? []).filter((k) => k !== key);
  if (hide) next.push(key);
  return next.length ? next : undefined;
}
