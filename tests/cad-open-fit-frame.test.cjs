/**
 * The open fits the drawing in the frame the user sees, not its world box.
 *
 * On a rotated view, fitting the axis-aligned world box fits the box's rotated
 * corners - a diamond - so it zooms out to about twice the drawing's footprint.
 * His file shows it: the corridor's world box is 7,925 x 5,637 ft, the corridor
 * itself about 8,800 x 2,000 ft once turned by the 41.4 degrees the file stores.
 * Fitting the world box leaves the corridor a band across 38% of the window; his
 * native viewer fills the width.
 */
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const esbuild = require("esbuild");
const root = path.join(__dirname, "..");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const out = path.join(os.tmpdir(), "cad-open-fit-frame-vm.cjs");
esbuild.buildSync({ entryPoints: [path.join(root, "src/modules/cad-viewer/viewer-math.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error" });
const M = require(out);

const W = 1230, H = 632.78;
const TWIST = 41.44875228950279;
const declared = { minX: 605937.4689457719, minY: 807121.7468769313, maxX: 613862.9365772246, maxY: 812759.2388 };
const spanFt = 7925;

// A long thin corridor drawn at the angle the file carries.
const boxes = [];
const a = (-37.12 * Math.PI) / 180, cx = 609900, cy = 809940;
for (let d = -spanFt / 2; d <= spanFt / 2; d += 40) {
  const x = cx + d * Math.cos(a), y = cy + d * Math.sin(a);
  boxes.push({ minX: x - 15, minY: y - 15, maxX: x + 15, maxY: y + 15 });
}

t("fitting the geometry fills the width, fitting the world box does not", () => {
  const world = M.fitView(declared, W, H, 0.06, TWIST);
  const geom = M.fitViewToGeometry(boxes, W, H, 0.06, TWIST, declared);
  assert.ok(geom, "the geometry fit must produce a view");
  const shareWorld = (spanFt * world.scale) / W;
  const shareGeom = (spanFt * geom.scale) / W;
  assert.ok(shareWorld < 0.45, `the world-box fit leaves the corridor at ${(shareWorld * 100).toFixed(0)}% of the width`);
  assert.ok(shareGeom > 0.85, `the geometry fit must fill the width, got ${(shareGeom * 100).toFixed(0)}%`);
});

t("the fitted view keeps the file's rotation and centres on the drawing", () => {
  const v = M.fitViewToGeometry(boxes, W, H, 0.06, TWIST, declared);
  assert.strictEqual(v.rot, TWIST, "the view keeps the file's rotation");
  assert.ok(Math.abs(v.cx - cx) < 60 && Math.abs(v.cy - cy) < 60, `centre ${v.cx.toFixed(0)},${v.cy.toFixed(0)} should sit on the corridor`);
});

t("geometry outside the declared extents cannot pull the frame open", () => {
  const stray = { minX: 2450896, minY: 3248622, maxX: 2450900, maxY: 3248626 };
  const withStray = M.fitViewToGeometry([...boxes, stray], W, H, 0.06, TWIST, declared);
  const without = M.fitViewToGeometry(boxes, W, H, 0.06, TWIST, declared);
  assert.ok(Math.abs(withStray.scale - without.scale) < 1e-12, "a cluster 3 million units away must not change the fit");
});

t("no rotation, no difference", () => {
  const plain = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
  const v = M.fitViewToGeometry([plain], 1000, 500, 0, 0);
  assert.ok(v && Math.abs(v.scale - 10) < 1e-9, `expected scale 10, got ${v && v.scale}`);
  assert.strictEqual(v.rot, undefined, "no rotation means no rot field");
});

console.log(`\ncad-open-fit-frame: ${pass} passed, ${fail} failed`);
