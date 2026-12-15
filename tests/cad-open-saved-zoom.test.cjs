/**
 * An empty saved centre does not make the saved zoom wrong.
 *
 * His file stores its view at centre (960.07, 25.64) with height 1472.23 ft and
 * a 41.45 degree twist, 610,000 ft away from its own geometry - and his native
 * viewer opens that file at the same 1472.23 ft height, centred on the drawing.
 * So the open keeps the stored zoom, moves the centre onto the drawing, and only
 * refuses the zoom when the frame it makes would open on a sliver of the drawing
 * or leave the drawing a speck.
 */
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const esbuild = require("esbuild");
const root = path.join(__dirname, "..");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const out = path.join(os.tmpdir(), "cad-open-saved-zoom-vm.cjs");
esbuild.buildSync({ entryPoints: [path.join(root, "src/modules/cad-viewer/viewer-math.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error" });
const M = require(out);

const W = 1280, H = 489;
const TWIST = 41.44875228950279;
const declared = { minX: 605937.4689457719, minY: 807121.7468769313, maxX: 613862.9365772246, maxY: 812759.2388 };
const SAVED = { cx: 960.0712158049319, cy: 25.64070178509553, height: 1472.2327295914026, twist: TWIST };

t("the stored zoom is kept and the centre moves onto the drawing", () => {
  const v = M.recentreSavedView(SAVED, declared, W, H, true);
  assert.ok(v, "a stored height must produce a view");
  assert.strictEqual(v.scale, H / SAVED.height, "the scale is the stored height, not a fit");
  assert.strictEqual(v.cx, (declared.minX + declared.maxX) / 2, "the centre is the drawing's, not the stored empty corner");
  assert.strictEqual(v.cy, (declared.minY + declared.maxY) / 2, "the centre is the drawing's, not the stored empty corner");
  assert.ok(Math.abs(v.rot - TWIST) < 1e-6, "the stored rotation still applies");
  assert.ok(v.cx > 600000 && v.cx < 620000, "the frame must land on the geometry, not at the origin");
});

t("a junk height produces no view", () => {
  assert.strictEqual(M.recentreSavedView({ height: 0 }, declared, W, H, true), null, "zero height is not a zoom");
  assert.strictEqual(M.recentreSavedView({ height: NaN }, declared, W, H, true), null, "a non-finite height is not a zoom");
  assert.strictEqual(M.recentreSavedView(undefined, declared, W, H, true), null, "no stored view means no recentre");
  assert.strictEqual(M.recentreSavedView(SAVED, null, W, H, true), null, "no drawing box means no recentre");
});

t("his stored zoom covers a real share of the drawing, so the open keeps it", () => {
  const ext = M.viewSpaceExtent([declared], TWIST, declared, true);
  assert.ok(ext, "the drawing has an extent in the frame");
  const kept = M.recentreSavedView(SAVED, declared, W, H, true);
  const cov = M.frameCoverage(kept, ext);
  assert.ok(cov >= 0.1 && cov <= 3, `his stored zoom covers ${(cov * 100).toFixed(1)}% of the drawing and must be kept`);
});

t("a sliver zoom is refused", () => {
  const ext = M.viewSpaceExtent([declared], TWIST, declared, true);
  const tiny = M.recentreSavedView({ height: 5 }, declared, W, H, true);
  const cov = M.frameCoverage(tiny, ext);
  assert.ok(cov < 0.1, `a 5 ft frame covers ${(cov * 100).toFixed(3)}% of the drawing and must fall back to the fit`);
});

t("a speck zoom is refused", () => {
  const ext = M.viewSpaceExtent([declared], TWIST, declared, true);
  const huge = M.recentreSavedView({ height: 5e6 }, declared, W, H, true);
  const cov = M.frameCoverage(huge, ext);
  assert.ok(cov > 3, `a 5,000,000 ft frame is ${cov.toFixed(0)}x the drawing and must fall back to the fit`);
});

t("the extent the guard measures is the extent the fit fits", () => {
  const boxes = [];
  const a = (-37.12 * Math.PI) / 180, cx = 609900, cy = 809940;
  for (let d = -4000; d <= 4000; d += 40) {
    const x = cx + d * Math.cos(a), y = cy + d * Math.sin(a);
    boxes.push({ minX: x - 15, minY: y - 15, maxX: x + 15, maxY: y + 15 });
  }
  const ext = M.viewSpaceExtent(boxes, TWIST, declared, true);
  const fit = M.fitViewToGeometry(boxes, W, H, 0, TWIST, declared, true);
  const bw = ext.maxX - ext.minX, bh = ext.maxY - ext.minY;
  assert.ok(Math.abs(fit.scale - Math.min(W / bw, H / bh)) < 1e-9, "the fit is the extent at the frame's size");
});

t("the open keeps the stored zoom, and the whole-drawing fit stays reachable", () => {
  const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(p.includes("M.recentreSavedView?.(doc.savedView"), "the open recentres the stored view instead of dropping its zoom");
  assert.ok(p.includes("keptCoverage >= 0.1 && keptCoverage <= 3"), "the stored zoom is only used when it is plausible for the drawing");
  assert.ok(p.includes("kept its saved zoom of"), "the log says which zoom the open used");
  assert.ok(p.includes("ZOOM EXTENTS frames the whole drawing"), "the log names the command that frames everything");
  assert.ok(p.includes("M.fitViewToGeometry?.(boxes, view.w, view.h, 0.06, fitTwist, declared, true)"),
    "the fallback still fits the drawing in the frame the user sees");
  assert.ok(p.includes("view = M.fitView(fitTo, view.w, view.h, 0.06, fitTwist)"),
    "the last-resort fit of the whole box is still there");
});

console.log(`\ncad-open-saved-zoom: ${pass} passed, ${fail} failed`);
