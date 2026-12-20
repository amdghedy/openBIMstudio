/**
 * Colour-fill legend — the table a colour scheme plan needs.
 *
 * The plan carries translucent fills; this table says what each colour
 * means, once per scheme value, with how many rooms/areas carry it.
 * Laid out at true paper size (1 scene unit = 1 mm of paper), like the
 * keynote legend, so the sheet viewport placed at 1:1 prints it
 * exactly as drawn.
 *
 * Pure: no DOM, no stores. Rows come from the same autoAssignColors
 * over the same spatial source the fill uses, so a legend swatch
 * cannot disagree with the fill it explains.
 */

import type { Scene2D, SceneEntity, StrokeStyle } from "../views/scene";
import { emptyScene } from "../views/scene";
import {
  autoAssignColors, getRoomValue, type ColorScheme,
} from "./types";

export interface ColorSchemeLegendRow {
  value: string;
  color: string;
  opacity: number;
  count: number;
}

/**
 * Legend rows for a scheme over a spatial source (rooms, or areas for
 * by-area-type). Only records with a drawable boundary count — the
 * same filter generateColorFill applies — so the counts are the fills
 * on the plan, not records that drew nothing.
 */
export function colorSchemeLegendRows(
  scheme: ColorScheme,
  spatial: any[],
): ColorSchemeLegendRow[] {
  const drawable = spatial.filter((r) => r.boundary && r.boundary.length >= 3);
  const assigned = autoAssignColors(scheme, drawable);
  const counts = new Map<string, number>();
  for (const r of drawable) {
    const value = getRoomValue(r, scheme);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return assigned.entries.map((e) => ({
    value: e.value,
    color: e.color,
    opacity: scheme.opacity,
    count: counts.get(e.value) ?? 0,
  }));
}

/* Paper metrics in millimetres — the keynote legend's, so the two
 * tables sit alike on a sheet. */
export const COLOR_LEGEND_TITLE_H_MM = 7;
export const COLOR_LEGEND_HEADER_H_MM = 6;
export const COLOR_LEGEND_ROW_H_MM = 5;
export const COLOR_LEGEND_CELL_PAD_MM = 1.5;
export const COLOR_LEGEND_SWATCH_COL_MM = 12;
export const COLOR_LEGEND_QTY_COL_MM = 14;
export const COLOR_LEGEND_TEXT_COL_MM = 104;

const COL_GRID: StrokeStyle = { color: "#9ca3af", widthPt: 0.18, dash: null };
const TABLE_BORDER: StrokeStyle = { color: "#111827", widthPt: 0.35, dash: null };
const HEADER_FILL = "#e5e7eb";
const HEADER_TEXT = "#374151";
const CELL_TEXT = "#111827";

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

function filledRect(
  x0: number, z0: number, x1: number, z1: number, color: string, opacity = 1,
): SceneEntity {
  return {
    kind: "polyline",
    closed: true,
    points: [[mm(x0), mm(z0)], [mm(x1), mm(z0)], [mm(x1), mm(z1)], [mm(x0), mm(z1)]],
    stroke: COL_GRID,
    fill: { color, opacity },
  };
}

/** Column widths: swatch, scheme value, quantity. */
export const COLOR_LEGEND_COLS = [
  COLOR_LEGEND_SWATCH_COL_MM, COLOR_LEGEND_TEXT_COL_MM, COLOR_LEGEND_QTY_COL_MM,
];

export function colorSchemeLegendSize(rowCount: number): { widthMm: number; heightMm: number } {
  return {
    widthMm: COLOR_LEGEND_COLS.reduce((a, b) => a + b, 0),
    heightMm: COLOR_LEGEND_TITLE_H_MM + COLOR_LEGEND_HEADER_H_MM
      + Math.max(1, rowCount) * COLOR_LEGEND_ROW_H_MM,
  };
}

/**
 * The legend table as a scene. A legend with no rows still draws its
 * header and one line saying why — an empty box on a sheet reads as a
 * broken viewport.
 */
export function buildColorSchemeLegendScene(
  rows: ReadonlyArray<ColorSchemeLegendRow>,
  opts: { title?: string; emptyMessage?: string } = {},
): Scene2D {
  const scene = emptyScene();
  const title = opts.title ?? "Color Fill Legend";
  const width = COLOR_LEGEND_COLS.reduce((a, b) => a + b, 0);
  const edgeX: number[] = [];
  let acc = 0;
  for (const w of COLOR_LEGEND_COLS) { edgeX.push(acc); acc += w; }
  edgeX.push(width);

  scene.layers.symbols.push(text(0, COLOR_LEGEND_TITLE_H_MM - 3, title, 3.5, CELL_TEXT));

  const headerTop = 0;
  const headerBottom = headerTop - COLOR_LEGEND_HEADER_H_MM;
  scene.layers.project.push(filledRect(0, headerTop, width, headerBottom, HEADER_FILL));

  const headers = ["", "Value", "Qty"];
  headers.forEach((label, i) => {
    if (!label) return;
    const numeric = i === 2;
    const x = numeric
      ? edgeX[i + 1] - COLOR_LEGEND_CELL_PAD_MM
      : edgeX[i] + COLOR_LEGEND_CELL_PAD_MM;
    scene.layers.symbols.push(
      text(x, headerTop - (COLOR_LEGEND_HEADER_H_MM + 2.1) / 2, label, 2.1, HEADER_TEXT, numeric ? "end" : "start"),
    );
  });

  let y = headerBottom;
  if (!rows.length) {
    const bottom = y - COLOR_LEGEND_ROW_H_MM;
    scene.layers.symbols.push(
      text(
        COLOR_LEGEND_CELL_PAD_MM, y - (COLOR_LEGEND_ROW_H_MM + 2.2) / 2,
        opts.emptyMessage ?? "No colour scheme values in this view", 2.2, "#6b7280",
      ),
    );
    scene.layers.project.push(line(0, bottom, width, bottom, COL_GRID));
    y = bottom;
  } else {
    for (const r of rows) {
      const bottom = y - COLOR_LEGEND_ROW_H_MM;
      const cellY = y - (COLOR_LEGEND_ROW_H_MM + 2.2) / 2;
      // The swatch carries the fill's own colour AND opacity, so it
      // reads on paper the way the plan fill does.
      scene.layers.project.push(filledRect(
        edgeX[0] + 1.5, y - 1, edgeX[1] - 1.5, bottom + 1, r.color, r.opacity,
      ));
      scene.layers.symbols.push(text(edgeX[1] + COLOR_LEGEND_CELL_PAD_MM, cellY, r.value, 2.2, CELL_TEXT));
      scene.layers.symbols.push(text(edgeX[2 + 1] - COLOR_LEGEND_CELL_PAD_MM, cellY, String(r.count), 2.2, CELL_TEXT, "end"));
      scene.layers.project.push(line(0, bottom, width, bottom, COL_GRID));
      y = bottom;
    }
  }

  for (let i = 1; i < edgeX.length - 1; i++) {
    scene.layers.project.push(line(edgeX[i], headerTop, edgeX[i], y, COL_GRID));
  }
  scene.layers.project.push(line(0, headerTop, width, headerTop, TABLE_BORDER));
  scene.layers.project.push(line(0, y, width, y, TABLE_BORDER));
  scene.layers.project.push(line(0, headerTop, 0, y, TABLE_BORDER));
  scene.layers.project.push(line(width, headerTop, width, y, TABLE_BORDER));

  scene.bounds = { minX: 0, minZ: mm(y), maxX: mm(width), maxZ: mm(COLOR_LEGEND_TITLE_H_MM) };
  return scene;
}
