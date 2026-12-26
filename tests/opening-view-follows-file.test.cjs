#!/usr/bin/env node
// A file whose own saved view frames model-space geometry was last left in
// model space, looking at the drawing. The opening tab used to be decided by a
// raw entity count (a plot layout repeats the drawing across viewports and adds
// a title block, so it nearly always wins), which opened the sheet instead of
// the drawing on a 16 MB RCP export: model space held 50,529 entities, the one
// paper layout 76,734, so the saved view was never reached. Math runs against
// the compiled viewer-math; the wiring is gated statically over cad-viewer.ts.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const loaded = {};
function loadTsc(rel) {
  if (!loaded[rel]) {
    const { execSync } = require("child_process");
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "opening-"));
    execSync(`npx tsc ${rel} --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
    const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
    loaded[rel] = require(find(out, path.basename(rel).replace(/\.ts$/, ".js")));
  }
  return loaded[rel];
}

const M = loadTsc("src/modules/cad-viewer/viewer-math.ts");
const src = fs.readFileSync(path.join(__dirname, "..", "src", "features", "cad-viewer.ts"), "utf8");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); }
};

// A 10 m square of line work around the origin.
const square = [
  { type: "LINE", start: { x: -5000, y: -5000 }, end: { x: 5000, y: -5000 } },
  { type: "LINE", start: { x: 5000, y: -5000 }, end: { x: 5000, y: 5000 } },
  { type: "LINE", start: { x: 5000, y: 5000 }, end: { x: -5000, y: 5000 } },
  { type: "LINE", start: { x: -5000, y: 5000 }, end: { x: -5000, y: -5000 } },
];
const bounds = { minX: -5000, minY: -5000, maxX: 5000, maxY: 5000 };

t("a saved view centred on the drawing holds it", () => {
  const sv = { cx: 0, cy: 0, height: 12000 };
  assert.equal(M.savedViewFramesModel(sv, bounds, square, 1200, 800), true);
});

t("a saved view parked on empty space holds nothing", () => {
  const sv = { cx: 900000, cy: -400000, height: 12000 };
  assert.equal(M.savedViewFramesModel(sv, bounds, square, 1200, 800), false);
});

t("no saved view means the file does not decide", () => {
  assert.equal(M.savedViewFramesModel(undefined, bounds, square, 1200, 800), false);
});

t("no model geometry means the file does not decide", () => {
  assert.equal(M.savedViewFramesModel({ cx: 0, cy: 0, height: 12000 }, bounds, [], 1200, 800), false);
});

t("a saved view zoomed into one corner still holds the drawing", () => {
  const sv = { cx: -4500, cy: -4500, height: 2000 };
  assert.equal(M.savedViewFramesModel(sv, bounds, square, 1200, 800), true);
});

t("the opening tab is decided by the file, not by the entity count", () => {
  assert.ok(
    /const savedViewHoldsDrawing = M\.savedViewFramesModel\(doc\.savedView, modelBounds, modelEnts/.test(src),
    "cad-viewer.ts must ask the helper whether the file's saved view holds model geometry",
  );
  assert.ok(
    /if \(doc\.layouts\?\.length && !savedViewHoldsDrawing\)/.test(src),
    "the layout-density rule must not override a file whose saved view holds the drawing",
  );
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
