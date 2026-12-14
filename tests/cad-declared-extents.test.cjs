/**
 * A file's declared extents are only usable if they have extent in both axes.
 *
 * A DXF with no HEADER section reports extents from entity insertion points:
 * {min:(0,0), max:(200,0)} for a file whose two texts sit at x=0 and x=200. That
 * box has height 0, and the open fitted it - a zero-height box divides by zero,
 * so the drawing filled the screen at a random zoom. It also broke the SHX
 * stroke test: at that zoom a thin stroke and a bold one cover the same pixels.
 * The guard must reject it and let the caller fall back to the geometry.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const esbuild = require("esbuild");
const root = path.join(__dirname, "..");

let pass = 0, fail = 0;
const t = (n, f) => {
  try { f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};

const out = path.join(require("os").tmpdir(), "cad-declared-extents-viewer-math.cjs");
esbuild.buildSync({
  entryPoints: [path.join(root, "src/modules/cad-viewer/viewer-math.ts")],
  bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error",
});
const M = require(out);
const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

t("the exported guard exists", () => {
  assert.strictEqual(typeof M.usableExtentsBox, "function", "usableExtentsBox must be exported from viewer-math");
});

t("a box with no height is rejected (the DXF insertion-point extents)", () => {
  const box = M.usableExtentsBox({ min: { x: 0, y: 0, z: 0 }, max: { x: 200, y: 0, z: 0 } });
  assert.strictEqual(box, null, "height 0 cannot say where the drawing sits");
});

t("a box with no width is rejected", () => {
  const box = M.usableExtentsBox({ min: { x: 5, y: 0 }, max: { x: 5, y: 40 } });
  assert.strictEqual(box, null, "width 0 cannot say where the drawing sits");
});

t("missing, partial and non-finite extents are rejected", () => {
  assert.strictEqual(M.usableExtentsBox(null), null, "null extents");
  assert.strictEqual(M.usableExtentsBox(undefined), null, "undefined extents");
  assert.strictEqual(M.usableExtentsBox({ min: { x: 0, y: 0 } }), null, "no max");
  assert.strictEqual(M.usableExtentsBox({ min: { x: 0, y: 0 }, max: { x: NaN, y: 10 } }), null, "NaN");
  assert.strictEqual(M.usableExtentsBox({ min: { x: 0, y: 0 }, max: { x: Infinity, y: 10 } }), null, "Infinity");
});

t("the owner's corridor extents are accepted unchanged", () => {
  const box = M.usableExtentsBox({ min: { x: 605937.4689, y: 807121.7469 }, max: { x: 613862.9366, y: 812759.2388 } });
  assert.deepStrictEqual(box, { minX: 605937.4689, minY: 807121.7469, maxX: 613862.9366, maxY: 812759.2388 });
});

t("the open uses the guard, and still falls back to the geometry", () => {
  assert.ok(/const declared = M\.usableExtentsBox\(doc\.extents\);/.test(src), "the open must go through the guard");
  assert.ok(/openFitBounds = declared \?\? M\.robustEntityBounds\?\.\(modelEnts\) \?\? modelBounds;/.test(src),
    "a rejected box must fall back to the trimmed cluster, then the content");
});

console.log(`\ncad-declared-extents: ${pass} passed, ${fail} failed`);
if (fail) process.exitCode = 1;
