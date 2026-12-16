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
  // Home now restores the exact view the open produced; the fit target is the
  // fallback for a drawing opened before this was recorded.
  assert.ok(/openedView|M\.fitView\(target!,/.test(body[0]), "Home must return to the opened view");
  assert.ok(!/fitView\(bounds,/.test(body[0]), "Home must not fit the whole content box");
});

t("both ViewCube home controls use it", () => {
  assert.strictEqual((p.match(/addEventListener\("click", homeView\)/g) ?? []).length, 1, "the cube face must call homeView");
  const btn = p.match(/data-r=vc-home-btn[\s\S]{0,120}?homeView\(\)/);
  assert.ok(btn, "the home button must call homeView");
  assert.ok(!/data-r=vc-home\]"?\)\?\.addEventListener\("click", zoomExtents\)/.test(p), "the cube face must not call zoomExtents");
});

t("Zoom Extents still shows everything", () => {
  // The fit itself lives in fitExtents(), which the detail catalogue now uses
  // too: check the fit there, and that Zoom Extents still runs it.
  const body = p.match(/function fitExtents\(\)[^{]*\{[\s\S]*?\n  \}/);
  assert.ok(body, "fitExtents not found");
  assert.ok(body[0].includes("M.fitView(bounds,"), "Zoom Extents must keep fitting the whole drawing");
  const zx = p.match(/function zoomExtents\(\) \{[\s\S]*?\n  \}/);
  assert.ok(zx && zx[0].includes("fitExtents()"), "Zoom Extents must fit through fitExtents");
});

t("the tooltips say what the control does", () => {
  assert.ok(p.includes("Home — the view the drawing opened on"), "the tooltip must name the new behaviour");
});


t("Home keeps the view's rotation", () => {
  const body = p.match(/function homeView\(\) \{[\s\S]*?\n  \}/);
  assert.ok(body, "homeView not found");
  assert.ok(/uprightRot = view\.rot \?\? uprightRot \?\? 0;/.test(body[0]),
    "Home must keep the rotation the drawing is shown with, or a file with a saved twist comes up diagonal");
  assert.ok(!/uprightRot = 0;/.test(body[0]), "Home must not reset the rotation to zero");
});

t("Zoom Extents keeps the view's rotation too", () => {
  const body = p.match(/function fitExtents\(\)[^{]*\{[\s\S]*?\n  \}/);
  assert.ok(body, "fitExtents not found");
  assert.ok(/uprightRot = view\.rot \?\? uprightRot \?\? 0;/.test(body[0]),
    "Zoom Extents must fit in the rotation the user is looking through");
  const zx = p.match(/function zoomExtents\(\) \{[\s\S]*?\n  \}/);
  assert.ok(zx && zx[0].includes("fitExtents()"), "Zoom Extents must fit through fitExtents");
});


t("Home restores the view the open produced, not a re-fit of its box", () => {
  const body = p.match(/function homeView\(\) \{[\s\S]*?\n  \}/);
  assert.ok(body, "homeView not found");
  assert.ok(/if \(openedView\) \{/.test(body[0]), "Home must restore the opened view when it has one");
  assert.ok(/view = \{ \.\.\.openedView, w: view\.w, h: view\.h \};/.test(body[0]),
    "Home must restore its centre, scale and rotation");
  assert.ok(/openedView = \{ \.\.\.view \};/.test(p), "the open must record the view it produced");
});

console.log(`\ncad-viewcube-home: ${pass} passed, ${fail} failed`);
