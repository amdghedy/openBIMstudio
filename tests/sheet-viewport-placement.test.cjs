// tests/sheet-viewport-placement.test.cjs
//
// A sheet could not hold two views. `addSelectedViewport` in
// src/features/sheets-2d-panel.ts placed every new viewport at
// `20 mm + 15 mm × (viewports already on the sheet)` and sized it at a fixed
// 400 × 280 mm, so the second view landed almost exactly on the first and the
// sheet became a pile. Measured on the served build (2026-12-20,
// /assets/index-V2EdXaq_.js): three viewports on an A1 sheet sat at
// 20/20, 35/35 and 50/50 mm, each 400 × 280 mm — one unreadable stack.
//
// The fix has two halves, both pure and pinned here:
//   - `viewportSizeForExtent` sizes a viewport from the view's own drawing
//     extent at its paper scale (8 × 6 m at 1:100 is 96 × 82 mm of paper,
//     not 400 × 280), so several views fit on one sheet at all.
//   - `findFreeViewportSpot` returns the first free spot in reading order
//     (corner, then beside an existing viewport, then below it), honours a
//     printable margin and a gap, clamps to the sheet, and reports
//     placed:false when nothing fits so the caller warns instead of stacking.
// The same view may not be placed twice on one sheet.
//
// Run: node tests/sheet-viewport-placement.test.cjs
// CI:  test:sheet-viewport-placement (package.json — auto-discovered by
//      scripts/ci-unit-tests.mjs)

const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => assert.deepStrictEqual(a, b, m);

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".sheet-place-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => {
  try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ }
});
execSync(
  "npx tsc src/modules/sheets/sheet-placement.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (name) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === name) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const { findFreeViewportSpot, viewportSizeForExtent, viewportWouldOverlap } =
  require(find("sheet-placement.js"));

// A1 landscape, the sheet the served build defaulted to.
const A1 = { width: 841, height: 594 };
// The plan of the room modelled in the live check: 8 × 6 m at 1:100.
const PLAN = viewportSizeForExtent({ w: 8, h: 6 }, 100, A1);
const rect = (x, y, w = PLAN.w, h = PLAN.h) => ({ x, y, w, h });
const overlapsAny = (spot, existing, size = PLAN, gap = 0) =>
  existing.some((e) => viewportWouldOverlap([e], { x: spot.x, y: spot.y, w: size.w, h: size.h }, gap));

// ── Viewport sizing ────────────────────────────────────────────────────────
{
  eq(PLAN, { w: 96, h: 82 }, "an 8 x 6 m plan at 1:100 is 96 x 82 mm of paper");
  const half = viewportSizeForExtent({ w: 8, h: 6 }, 50, A1);
  eq(half, { w: 176, h: 142 }, "at 1:50 the same plan takes twice the paper");
  const tiny = viewportSizeForExtent({ w: 0, h: 0 }, 100, A1);
  eq(tiny, { w: 60, h: 45 }, "an empty view keeps a usable minimum box");
  const huge = viewportSizeForExtent({ w: 400, h: 300 }, 100, A1);
  ok(huge.w <= A1.width - 40 + 1e-6 && huge.h <= A1.height - 40 + 1e-6,
    "a drawing far bigger than the sheet is clamped to the printable area");
  const noExtent = viewportSizeForExtent(null, 100, A1);
  eq(noExtent, { w: 60, h: 45 }, "a view whose scene failed to build keeps the minimum box");
  const badScale = viewportSizeForExtent({ w: 8, h: 6 }, 0, A1);
  eq(badScale, PLAN, "a missing scale falls back to 1:100 rather than dividing by zero");
  // Live-found (Batch 6 proof): the seeded Section A-A scene bounds X
  // is NaN, and the placement stored a NaN-width viewport — invisible,
  // unselectable, toasted as "NaN x 146 mm". Non-finite extent sizes
  // like an empty view.
  const nanExtent = viewportSizeForExtent({ w: NaN, h: 6 }, 50, A1);
  ok(Number.isFinite(nanExtent.w) && Number.isFinite(nanExtent.h),
    "a NaN scene extent never sizes a NaN viewport");
  eq(nanExtent.w, 60, "the NaN axis keeps the minimum box width");
  const infExtent = viewportSizeForExtent({ w: Infinity, h: -Infinity }, 100, A1);
  eq(infExtent, { w: 60, h: 45 }, "infinite extents keep the minimum box");
}

// ── Empty sheet ─────────────────────────────────────────────────────────────
{
  const s = findFreeViewportSpot([], PLAN, A1);
  eq(s, { x: 20, y: 20, placed: true }, "an empty sheet places at the printable corner");
}

// ── The regression: the old cascade position must be refused ────────────────
{
  const first = rect(20, 20);
  const s = findFreeViewportSpot([first], PLAN, A1);
  ok(s.placed, "a second viewport fits on an A1 sheet");
  ok(!overlapsAny(s, [first]), "the second viewport does not overlap the first");
  // The old code put it at 35/35, which lands inside the first viewport.
  ok(viewportWouldOverlap([first], rect(35, 35)),
    "the old 15 mm cascade position would have overlapped (guards the bug)");
  ok(!(s.x === 35 && s.y === 35), "the cascade position is not used when a free spot exists");
}

// ── Reading order: right of the first, then below it ────────────────────────
{
  const first = rect(20, 20);
  const second = findFreeViewportSpot([first], PLAN, A1);
  eq(second, { x: 126, y: 20, placed: true },
    "the second viewport goes to the right of the first, in line with it");
  const third = findFreeViewportSpot([first, rect(second.x, second.y)], PLAN, A1);
  eq(third, { x: 232, y: 20, placed: true }, "the third continues that row to the right");
  // The row holds seven 96 mm viewports with 10 mm gaps (20 + 7*96 + 6*10 = 752,
  // the eighth would end at 858 mm past the 821 mm printable edge), so the
  // eighth starts a new row below.
  const row = [];
  for (let i = 0; i < 7; i++) {
    const s = findFreeViewportSpot(row, PLAN, A1);
    row.push(rect(s.x, s.y));
  }
  const eighth = findFreeViewportSpot(row, PLAN, A1);
  eq(eighth, { x: 20, y: 112, placed: true }, "the eighth starts a new row below the first");
}

// ── Eight viewports, all clear of each other, all inside the sheet ─────────
{
  const placed = [];
  for (let i = 0; i < 8; i++) {
    const s = findFreeViewportSpot(placed, PLAN, A1);
    ok(s.placed, `viewport ${i + 1} of 8 fits`);
    ok(s.x >= 20 && s.y >= 20, `viewport ${i + 1} keeps the left/top margin`);
    ok(s.x + PLAN.w <= A1.width - 20 + 1e-6, `viewport ${i + 1} stays inside the right margin`);
    ok(s.y + PLAN.h <= A1.height - 20 + 1e-6, `viewport ${i + 1} stays inside the bottom margin`);
    ok(!overlapsAny(s, placed), `viewport ${i + 1} does not overlap any earlier one`);
    placed.push(rect(s.x, s.y));
  }
  eq(placed.length, 8, "eight plan viewports on one A1 sheet");
  // The old fixed 400 x 280 mm box fitted exactly one per sheet.
  const old = findFreeViewportSpot([{ x: 20, y: 20, w: 400, h: 280 }], { w: 400, h: 280 }, A1);
  eq(old.placed, false, "the old fixed 400 x 280 mm size could not fit a second view at all");
}

// ── Gap is honoured, not just non-overlap ──────────────────────────────────
{
  const first = rect(20, 20);
  const s = findFreeViewportSpot([first], PLAN, A1);
  ok(s.x >= first.x + first.w + 10 - 1e-6, "the 10 mm gap is kept to the right");
}

// ── A sheet with no room: placed:false, not a silent stack ─────────────────
{
  const placed = [];
  let spot = findFreeViewportSpot(placed, PLAN, A1);
  let guard = 0;
  while (spot.placed && guard++ < 200) {
    ok(!overlapsAny(spot, placed), `filled viewport ${placed.length + 1} is clear of the rest`);
    placed.push(rect(spot.x, spot.y));
    spot = findFreeViewportSpot(placed, PLAN, A1);
  }
  ok(guard < 200, "filling the sheet terminates instead of looping");
  ok(placed.length >= 30, `an A1 sheet takes ${placed.length} plan viewports before it is full`);
  eq(spot.placed, false, "a full sheet reports placed:false");
  ok(spot.x >= 20 && spot.y >= 20, "the fallback still sits inside the printable area");
}

// ── A viewport bigger than the remaining space ─────────────────────────────
// The place packing code usually breaks: the free column right of the first
// viewport is 841 - 20 - 96 - 10 - 20 = 695 mm, but a 700 mm request does not
// fit there and must go below instead.
{
  const first = rect(20, 20);
  const wide = { w: 700, h: 200 };
  const s = findFreeViewportSpot([first], wide, A1);
  ok(s.placed, "a wide viewport still fits below the first on an A1 sheet");
  ok(!overlapsAny(s, [first], wide), "a wide viewport is not placed over the first one");
  ok(s.x + wide.w <= A1.width - 20 + 1e-6, "a wide viewport stays inside the sheet");
  eq(s.y, 112, "it goes below, because the right-hand column is too narrow");
}

// ── A viewport wider than the printable area: refused, not clamped on top ──
{
  const s = findFreeViewportSpot([], { w: 820, h: 280 }, A1);
  eq(s.placed, false, "a viewport wider than the printable width is refused");
  eq(s.x, 20, "and reported at the margin so the caller can name the reason");
}

// ── Small sheet: two legend-sized viewports still land cleanly ─────────────
{
  const A4 = { width: 297, height: 210 };
  const box = { w: 120, h: 100 };
  const s1 = findFreeViewportSpot([], box, A4);
  const s2 = findFreeViewportSpot([rect(s1.x, s1.y, box.w, box.h)], box, A4);
  ok(s1.placed && s2.placed, "two 120 x 100 mm viewports fit on A4");
  ok(!viewportWouldOverlap([rect(s1.x, s1.y, box.w, box.h)], rect(s2.x, s2.y, box.w, box.h)),
    "and do not overlap on A4");
}

// ── The panel wiring: the cascade is gone, duplicates are refused ──────────
{
  const src = fs.readFileSync(path.join(root, "src/features/sheets-2d-panel.ts"), "utf8");
  ok(/from "\.\.\/modules\/sheets\/sheet-placement"/.test(src),
    "the panel imports the placement module");
  ok(/findFreeViewportSpot\(/.test(src), "the panel calls findFreeViewportSpot");
  ok(/viewportSizeForExtent\(/.test(src), "the panel sizes the viewport from the view extent");
  ok(!/x: 20 \+ offset/.test(src), "the 15 mm cascade x is gone");
  ok(!/y: 20 \+ offset/.test(src), "the 15 mm cascade y is gone");
  // Batch 6 Wave 2: the one-sheet rule moved to the store (any sheet,
  // not just this one); the panel detects via findViewPlacement and the
  // refusal names the holding sheet/detail.
  ok(/findViewPlacement\(viewId\)/.test(src),
    "a view already placed on any sheet is detected");
  ok(/duplicatePlacementMessage\(viewDef\.name, viewId\)/.test(src),
    "the refusal names the sheet the view is already on");
  ok(/x: spot\.x,\s*\n\s*y: spot\.y,/.test(src), "the viewport uses the free spot");
}

console.log(`sheet viewport placement: ${n} assertions passed`);
