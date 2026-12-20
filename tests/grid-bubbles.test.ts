/**
 * tests/grid-bubbles.test.ts
 *
 * Grid bubbles are labels on a drawing, not things in the building. Batch 0c
 * removed the old "Grid bubbles: ensure all" row because it added records
 * nothing drew; this suite pins the replacement: one anchor per grid end,
 * labels read from the grid element itself, an idempotent ensure, a show/hide
 * flag the drawing honours, and the ring drawn on the annotation layer - never
 * in the model linework, never counted as an element.
 *
 * Run: npx tsx tests/grid-bubbles.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GRID_BUBBLE_GAP_M, GRID_BUBBLE_PAD_M, GRID_BUBBLE_RADIUS_MM,
  ensureGridBubbles, getGridBubbles, gridBubbleAnchors, resetGridBubbles,
  resolveGridBubbles, toggleGridBubbles,
} from "../src/modules/grid-bubbles/types";
import type { GridDatum } from "../src/modules/projects/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
};

const GRIDS: GridDatum[] = [
  { id: "g-a", label: "A", start: [0, 0], end: [0, 12] },
  { id: "g-1", label: "1", start: [0, 0], end: [18, 0] },
];

test("one anchor per grid end, past the line, on the grid's own direction", () => {
  const a = gridBubbleAnchors(GRIDS);
  assert.equal(a.length, 4, `expected 2 anchors per grid, got ${a.length}`);
  const off = GRID_BUBBLE_PAD_M + GRID_BUBBLE_GAP_M;
  const endA = a.find((b) => b.gridId === "g-a" && b.end === "end")!;
  assert.equal(endA.label, "A");
  assert.ok(Math.abs(endA.z - (12 + off)) < 1e-9, `end anchor z ${endA.z}`);
  assert.ok(Math.abs(endA.x) < 1e-9, `end anchor x ${endA.x}`);
  const startA = a.find((b) => b.gridId === "g-a" && b.end === "start")!;
  assert.ok(Math.abs(startA.z + off) < 1e-9, `start anchor z ${startA.z}`);
});

test("the label comes from the grid element, not from a stored copy", () => {
  const renamed: GridDatum[] = [{ id: "g-a", label: "AA", start: [0, 0], end: [0, 12] }];
  const a = gridBubbleAnchors(renamed);
  assert.ok(a.every((b) => b.label === "AA"), "anchor label is not the grid's label");
});

test("a zero-length grid has no direction, so it gets no bubble", () => {
  const degenerate: GridDatum[] = [{ id: "g-x", label: "X", start: [3, 3], end: [3, 3] }];
  assert.equal(gridBubbleAnchors(degenerate).length, 0);
});

test("bubbles show until someone turns them off", () => {
  resetGridBubbles();
  const r = resolveGridBubbles(GRIDS);
  assert.equal(r.length, 4);
  assert.ok(r.every((b) => b.visible), "a fresh project must draw its grid heads");
});

test("ensure is idempotent: running it twice adds nothing", () => {
  resetGridBubbles();
  const first = ensureGridBubbles(GRIDS);
  assert.equal(first.created, 4);
  assert.equal(first.total, 4);
  const second = ensureGridBubbles(GRIDS);
  assert.equal(second.created, 0, "second ensure created records again");
  assert.equal(second.total, 4);
  assert.equal(getGridBubbles().length, 4);
});

test("ensure drops records for grids that no longer exist", () => {
  resetGridBubbles();
  ensureGridBubbles(GRIDS);
  const fewer = ensureGridBubbles([GRIDS[0]]);
  assert.equal(fewer.removed, 2, `expected 2 removed, got ${fewer.removed}`);
  assert.equal(fewer.total, 2);
});

test("the toggle hides every bubble, then brings them back", () => {
  resetGridBubbles();
  const hidden = toggleGridBubbles(GRIDS);
  assert.equal(hidden.shown, false);
  assert.equal(hidden.visible, 0);
  assert.ok(resolveGridBubbles(GRIDS).every((b) => !b.visible), "hide did not reach the drawing");
  const shown = toggleGridBubbles(GRIDS);
  assert.equal(shown.shown, true);
  assert.equal(shown.visible, 4);
  assert.ok(resolveGridBubbles(GRIDS).every((b) => b.visible), "show did not reach the drawing");
});

test("the plan generator draws a bubble text per visible grid end", () => {
  const gen = read("src/modules/drawings/plan-generator.ts");
  assert.match(gen, /for \(const b of resolveGridBubbles\(getGrids\(\)\)\)/);
  assert.match(gen, /if \(!b\.visible\) continue;/);
  assert.match(gen, /bubble: true,/);
  assert.match(gen, /bubbleRadiusMm: GRID_BUBBLE_RADIUS_MM/);
});

test("the scene mapping puts the ring and its label on the annotation layer", () => {
  const map = read("src/modules/views/generators/plan.ts");
  // Batch 4 Wave 1: grid heads collect, restyle by the Grids VG row,
  // then land on the annotation layer.
  assert.match(map, /const layer = t\.kind === "grid" \? gridHeadEntities/);
  assert.match(map, /applyAnnotationCategoryGraphics\(gridHeadEntities, vg, "Grids", [^)]+\)/);
  // Batch 4 Wave 1 also restyles the mapped grid lines themselves as a slice.
  assert.match(map, /scene\.layers\.grid = applyAnnotationCategoryGraphics\(scene\.layers\.grid, vg, "Grids", [^)]+\)/);
  assert.match(map, /scene\.layers\.annotation\.push\(e\)/);
  assert.match(map, /r: paperToWorld\(t\.bubbleRadiusMm \?\? GRID_BUBBLE_RADIUS_MM, Math\.max\(1, def\.scale\)\)/);
  assert.ok(!/layers\.cut\.push\(\{\s*kind: "circle"/.test(map), "grid ring drawn as model geometry");
});

test("the plan canvas sizes the ring on paper, so it scales with the view", () => {
  const panel = read("src/features/plan-view-panel.ts");
  assert.match(panel, /t\.bubble \? paperMmToWorld\(t\.bubbleRadiusMm \?\? GRID_BUBBLE_RADIUS_MM\)/);
});

test("the palette row exists, is wired to the toggle, and reports the state", () => {
  const pack = read("src/modules/bim-gaps/critical-workflow-pack.ts");
  assert.match(pack, /\["rg-grid-bubbles", "Grid bubbles: show\/hide"/);
  assert.match(pack, /const r = toggleGridBubbles\(grids\);/);
  assert.match(pack, /Grid bubbles: no grids in this model/);
  assert.match(pack, /Grid bubbles: \$\{r\.visible\} shown/);
});

test("the removed row stays removed from the Batch 0c lists", () => {
  const honesty = read("tests/batch0c-palette-honesty.test.cjs");
  const packs = read("tests/critical-workflow-packs-34567.test.cjs");
  assert.ok(!/"rg-grid-bubbles"/.test(honesty), "rg-grid-bubbles is back in the Batch 0c REMOVED list");
  assert.ok(!/gone of \["rg-keynotes", "rg-filter-doors", "rg-grid-bubbles"/.test(packs),
    "rg-grid-bubbles is still pinned as must-not-register");
  const docs = read("docs/BIM_GAPS_M2.md");
  assert.ok(!/Grid bubbles: ensure all/.test(docs), "the gap table still lists grid bubbles as missing");
});

console.log(`\n${passed} passed`);
