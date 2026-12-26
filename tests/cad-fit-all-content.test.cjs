/**
 * Fit and the zoom floor come from everything drawn, not from trimmed bounds.
 *
 * A real drawing can hold two legitimate clusters: a site plan at grid
 * coordinates and a detail block near the origin. robustEntityBounds drops
 * geometry whose centre sits beyond the 98th percentile distance from the
 * median centre, which is what the viewer used to fit to, so the far cluster
 * was never on screen and could not be reached except by blind panning.
 * contentBounds is the plain union of every entity box; the viewer now fits to
 * it.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "fit-all-content-"));
execSync(
  `npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

// One cluster of 200 lines at grid coordinates, one block of 4 lines near the
// origin - the shape of the real file that exposed this.
const L = (x1, y1, x2, y2) => ({ type: "LINE", layer: "0", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const near = [
  L(0, 0, 10, 0), L(10, 0, 10, 10), L(10, 10, 0, 10), L(0, 10, 0, 0),
];
const far = [];
for (let i = 0; i < 200; i++) {
  const x = 607343 + i * 30, y = 807121 + i * 25;
  far.push(L(x, y, x + 20, y + 20));
}
const all = [...near, ...far];

t("contentBounds covers both clusters", () => {
  const b = M.contentBounds(all);
  assert.ok(b, "no bounds");
  assert.ok(Math.abs(b.minX - 0) < 1e-6, `minX ${b.minX} should reach the origin cluster`);
  assert.ok(b.maxX > 607343 + 199 * 30, `maxX ${b.maxX} should reach the far cluster`);
  assert.ok(b.maxY > 807121 + 199 * 25, `maxY ${b.maxY} should reach the far cluster`);
});

t("robustEntityBounds drops the small far cluster - which is why fitting to it stranded the drawing", () => {
  const r = M.robustEntityBounds(all);
  assert.ok(r, "no robust bounds");
  // With 204 entities the 98th-percentile rule keeps the 200-line cluster and
  // cuts the 4-line block near the origin.
  assert.ok(r.minX > 1, `robust minX ${r.minX} should be far from the origin cluster`);
});

t("fitting to contentBounds puts both clusters on screen", () => {
  const b = M.contentBounds(all);
  const v = M.fitView(b, 1200, 800, 0.06);
  // Project both clusters' corners through the fitted view: everything must
  // land inside the screen rectangle.
  const inside = (x, y) => {
    const sx = (x - v.cx) * v.scale + v.w / 2;
    const sy = v.h / 2 - (y - v.cy) * v.scale;
    return sx >= -1 && sx <= v.w + 1 && sy >= -1 && sy <= v.h + 1;
  };
  for (const [x, y] of [[0, 0], [10, 10], [607343, 807121], [607343 + 199 * 30, 807121 + 199 * 25]]) {
    assert.ok(inside(x, y), `(${x},${y}) is off screen after a fit to the content bounds`);
  }
});

t("bounds are the whole drawing while the first open uses the file's own view", () => {
  const s = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.match(s, /M\.contentBounds\?\.\(modelEnts\)/, "bounds must come from the content bounds");
  assert.match(s, /M\.contentBounds\?\.\(ents\)/, "the re-fit path must use the content bounds");
  assert.ok(!/if \(rb\) b = rb/.test(s), "a trimmed box still overrides the bounds");
  // The open frames what the file declares - the extents its own viewer shows -
  // falling back to the trimmed cluster and then the content. Fitting the whole
  // content opened his georeferenced file on a speck: its stray geometry is
  // 3 million units from the drawing.
  assert.match(s, /openFitBounds = declared \?\? M\.robustEntityBounds\?\.\(modelEnts\) \?\? modelBounds/,
    "the open fit must use the declared extents, then the main cluster");
  assert.match(s, /const fitTo = openFitBounds \?\? bounds;/, "the first open must fit to openFitBounds");
});

t("the status-bar zoom percentage is relative to the working view", () => {
  const s = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  // Measured against a fit of the content box, his drawing reads 250,737% at an
  // ordinary view, because the content box is widened by stray geometry.
  // The baseline is chosen per space: model space keeps the working view, a
  // layout measures its own sheet (zoomReadoutBase in viewer-math.ts).
  assert.match(s, /const zoomBase = M\.zoomReadoutBase\(layoutI, bounds, openFitBounds\);/,
    "the zoom baseline must be the working view in model space");
  assert.match(s, /Math\.round\(\(view\.scale \/ M\.fitView\(zoomBase, view\.w, view\.h\)\.scale\) \* 100\)/,
    "the zoom percentage must be measured against that baseline");
});

t("Zoom Extents goes to the whole drawing, so the way back is one command", () => {
  const s = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  // The fit lives in fitExtents() (the detail catalogue uses the same one);
  // Zoom Extents runs it, so the two together are what this guard is about.
  const i = s.indexOf("function fitExtents()");
  assert.ok(i > 0, "fitExtents not found");
  const body = s.slice(i, s.indexOf("function zoomExtents()"));
  assert.match(s.slice(s.indexOf("function zoomExtents()"), s.indexOf("function zoomAll()")), /fitExtents\(\)/,
    "Zoom Extents must fit through fitExtents");
  // The whole drawing, measured in the frame the user sees: the raw content box
  // holds geometry a million feet out on a georeferenced file, so fitting it
  // literally lands on a speck. The trimmed fit still covers the drawing.
  assert.match(body, /M\.fitViewToGeometry\?\.\(boxes, view\.w, view\.h, 0\.06, uprightRot, null, true\)/,
    "Zoom Extents must fit the whole drawing's geometry in view space");
  assert.match(body, /M\.fitView\(bounds, view\.w, view\.h, 0\.06, uprightRot\)/,
    "with no geometry to measure, Zoom Extents still fits to bounds");
  // A layout's bounds are the sheet. Fitting the model's geometry there would
  // put the sheet off screen and break every paper-space flow after ZOOM E.
  assert.match(body, /const boxes = layoutI < 0 \? entityBoxes\(\) : \[\];/,
    "paper space keeps the plain sheet fit");
  const a = s.indexOf("function zoomAll()");
  assert.ok(a > i, "ZOOM ALL is the untrimmed box");
  assert.match(s.slice(a, a + 600), /M\.fitView\(bounds, view\.w, view\.h, 0\.06, uprightRot\)/,
    "ZOOM ALL still fits the raw content box, outliers included");
});

console.log(`\n${pass} passed, ${fail} failed`);
