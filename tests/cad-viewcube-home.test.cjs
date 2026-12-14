/**
 * ViewCube Home returns to the view the drawing opened on.
 *
 * It used to fit everything drawn. On a georeferenced file that box is
 * millions of units wide, so Home turned the drawing into a speck and the only
 * way back was wheel-zooming blindly. Home now fits openFitBounds - the view the
 * open used - while _ZOOM _EXTENTS keeps showing everything.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

t("Home fits the working view, not everything drawn", () => {
  const body = p.match(/function homeView\(\) \{[\s\S]*?\n  \}/);
  assert.ok(body, "homeView not found");
  assert.ok(body[0].includes("const target = openFitBounds ?? bounds;"), "Home must fit the working view");
  assert.ok(body[0].includes("M.fitView(target,"), "Home must fit that target");
  assert.ok(!/fitView\(bounds,/.test(body[0]), "Home must not fit the whole content box");
});

t("both ViewCube home controls use it", () => {
  assert.strictEqual((p.match(/addEventListener\("click", homeView\)/g) ?? []).length, 1, "the cube face must call homeView");
  const btn = p.match(/data-r=vc-home-btn[\s\S]{0,120}?homeView\(\)/);
  assert.ok(btn, "the home button must call homeView");
  assert.ok(!/data-r=vc-home\]"?\)\?\.addEventListener\("click", zoomExtents\)/.test(p), "the cube face must not call zoomExtents");
});

t("Zoom Extents still shows everything", () => {
  const body = p.match(/function zoomExtents\(\) \{[\s\S]*?\n  \}/);
  assert.ok(body, "zoomExtents not found");
  assert.ok(body[0].includes("M.fitView(bounds,"), "Zoom Extents must keep fitting the whole drawing");
});

t("the tooltips say what the control does", () => {
  assert.ok(p.includes("Home — the view the drawing opened on"), "the tooltip must name the new behaviour");
});

console.log(`\ncad-viewcube-home: ${pass} passed, ${fail} failed`);
