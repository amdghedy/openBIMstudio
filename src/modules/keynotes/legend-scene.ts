/**
 * Keynote legend — the table a numbered plan needs.
 *
 * The plan carries numbers in bubbles; this table says what each number means,
 * once per keynote, with how many tags use it. Laid out at true paper size
 * (1 scene unit = 1 mm of paper), like a schedule, so the sheet viewport placed
 * at 1:1 prints it exactly as drawn.
 *
 * Pure: no DOM, no stores. The legend view generator resolves which tags apply
 * and hands the rows here, which keeps the table testable on its own.
 */

import type { Scene2D, SceneEntity, StrokeStyle } from "../views/scene";
import { emptyScene } from "../views/scene";
import type { KeynoteLegendRow } from "./render";

/* Paper metrics in millimetres. */
export const LEGEND_TITLE_H_MM = 7;
export const LEGEND_HEADER_H_MM = 6;
export const LEGEND_ROW_H_MM = 5;
export const LEGEND_CELL_PAD_MM = 1.5;
export const LEGEND_NUM_COL_MM = 12;
export const LEGEND_QTY_COL_MM = 14;
export const LEGEND_TEXT_COL_MM = 104;

const COL_GRID: StrokeStyle = { color: "#9ca3af", widthPt: 0.18, dash: null };
const TABLE_BORDER: StrokeStyle = { color: "#111827", widthPt: 0.35, dash: null };
const HEADER_FILL = "#e5e7eb";
const HEADER_TEXT = "#374151";
const CELL_TEXT = "#111827";

const TEXT_LAYER: keyof Scene2D["layers"] = "symbols";

const mm = (v: number): number => v / 1000;

function text(
  x: number, z: number, value: string, sizePt: number, color: string,
  anchor: "start" | "middle" | "end" = "start",
): SceneEntity {
  return { kind: "text", x: mm(x), z: mm(z), text: value, anchor, sizePt, rotation: 0, color };
}

function line(x1: number, z1: number, x2: number, z2: number, stroke: StrokeStyle): SceneEntity {
  return { kind: "line", x1: mm(x1), z1: mm(z1), x2: mm(x2), z2: mm(z2), stroke };
}

function filledRect(x0: number, z0: number, x1: number, z1: number, color: string): SceneEntity {
  return {
    kind: "polyline",
    closed: true,
    points: [[mm(x0), mm(z0)], [mm(x1), mm(z0)], [mm(x1), mm(z1)], [mm(x0), mm(z1)]],
    stroke: COL_GRID,
    fill: { color, opacity: 1 },
  };
}

/** Column widths: number, keynote description, quantity. */
export const LEGEND_COLS = [LEGEND_NUM_COL_MM, LEGEND_TEXT_COL_MM, LEGEND_QTY_COL_MM];

/** Table size in millimetres, for a viewport that wants to fit itself. */
export function keynoteLegendSize(rowCount: number): { widthMm: number; heightMm: number } {
  return {
    widthMm: LEGEND_COLS.reduce((a, b) => a + b, 0),
    heightMm: LEGEND_TITLE_H_MM + LEGEND_HEADER_H_MM + Math.max(1, rowCount) * LEGEND_ROW_H_MM,
  };
}

/**
 * The legend table as a scene. A legend with no rows still draws its header and
 * one line saying so: an empty box on a sheet reads as a broken viewport, and
 * "no keynotes in this sheet" is information the reader needs.
 */
export function buildKeynoteLegendScene(
  rows: ReadonlyArray<KeynoteLegendRow>,
  opts: { title?: string; emptyMessage?: string } = {},
): Scene2D {
  const scene = emptyScene();
  const title = opts.title ?? "Keynote Legend";
  const width = LEGEND_COLS.reduce((a, b) => a + b, 0);
  const edgeX: number[] = [];
  let acc = 0;
  for (const w of LEGEND_COLS) { edgeX.push(acc); acc += w; }
  edgeX.push(width);

  // Title sits above the header band.
  scene.layers[TEXT_LAYER].push(text(0, LEGEND_TITLE_H_MM - 3, title, 3.5, CELL_TEXT));

  const headerTop = 0;
  const headerBottom = headerTop - LEGEND_HEADER_H_MM;
  scene.layers.project.push(filledRect(0, headerTop, width, headerBottom, HEADER_FILL));

  const headers = ["No.", "Keynote", "Qty"];
  headers.forEach((label, i) => {
    const numeric = i === 2;
    const x = numeric
      ? edgeX[i + 1] - LEGEND_CELL_PAD_MM
      : edgeX[i] + LEGEND_CELL_PAD_MM;
    scene.layers[TEXT_LAYER].push(
      text(x, headerTop - (LEGEND_HEADER_H_MM + 2.1) / 2, label, 2.1, HEADER_TEXT, numeric ? "end" : "start"),
    );
  });

  let y = headerBottom;
  if (!rows.length) {
    const bottom = y - LEGEND_ROW_H_MM;
    scene.layers[TEXT_LAYER].push(
      text(
        LEGEND_CELL_PAD_MM, y - (LEGEND_ROW_H_MM + 2.2) / 2,
        opts.emptyMessage ?? "No keynotes in this view", 2.2, "#6b7280",
      ),
    );
    scene.layers.project.push(line(0, bottom, width, bottom, COL_GRID));
    y = bottom;
  } else {
    for (const r of rows) {
      const bottom = y - LEGEND_ROW_H_MM;
      const cellY = y - (LEGEND_ROW_H_MM + 2.2) / 2;
      scene.layers[TEXT_LAYER].push(text(edgeX[0] + LEGEND_CELL_PAD_MM, cellY, String(r.number), 2.2, CELL_TEXT));
      scene.layers[TEXT_LAYER].push(text(edgeX[1] + LEGEND_CELL_PAD_MM, cellY, r.title || r.code, 2.2, CELL_TEXT));
      scene.layers[TEXT_LAYER].push(text(edgeX[2] - LEGEND_CELL_PAD_MM, cellY, String(r.count), 2.2, CELL_TEXT, "end"));
      scene.layers.project.push(line(0, bottom, width, bottom, COL_GRID));
      y = bottom;
    }
  }

  // Column separators and the outer border last, so they sit over the fills.
  for (let i = 1; i < edgeX.length - 1; i++) {
    scene.layers.project.push(line(edgeX[i], headerTop, edgeX[i], y, COL_GRID));
  }
  scene.layers.project.push(line(0, headerTop, width, headerTop, TABLE_BORDER));
  scene.layers.project.push(line(0, y, width, y, TABLE_BORDER));
  scene.layers.project.push(line(0, headerTop, 0, y, TABLE_BORDER));
  scene.layers.project.push(line(width, headerTop, width, y, TABLE_BORDER));

  // The table's own extent, in scene units. Without this the scene kept the
  // empty-scene default box (0..10) and a viewport framed that instead, so the
  // table — 130 mm wide, a tenth of a unit — fell outside the viewBox and the
  // sheet drew a corner of it at the edge of the viewport.
  scene.bounds = { minX: 0, minZ: mm(y), maxX: mm(width), maxZ: mm(LEGEND_TITLE_H_MM) };

  return scene;
}
