#!/usr/bin/env node
// The opening frame must hold the whole drawing. His RCP file carries a saved
// view that is a 145,944 x 218,915 mm window centred at (37,681, -2,612) on a
// drawing whose content is 420,048 x 369,684 mm: applying it cropped the plan at
// both edges and pulled in the comment boxes beside it, while the CAD app he
// compares against shows the whole plan with margin.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const loaded = {};
function loadTsc(rel) {
  if (!loaded[rel]) {
    const { execSync } = require("child_process");
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "frame-"));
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

const drawing = { minX: -93984, minY: -357805, maxX: 306110, maxY: 11880 }; // 420,048 x 369,684
// His saved window: height 145,944 mm in a 1200x800 frame, so scale = 800/145944.
const hisSaved = { cx: 37681, cy: -2612, scale: 800 / 145944, w: 1200, h: 800 };

t("his saved view does not contain his drawing", () => {
  assert.equal(M.viewContainsBounds(hisSaved, drawing, 1200, 800), false);
});

t("a frame fitted to the drawing does contain it", () => {
  const fitted = M.fitView(drawing, 1200, 800, 0.06);
  assert.equal(M.viewContainsBounds(fitted, drawing, 1200, 800), true);
});

t("a wider frame around the same centre does contain it", () => {
  const wide = { cx: 37681, cy: -2612, scale: 800 / 800000, w: 1200, h: 800 };
  assert.equal(M.viewContainsBounds(wide, drawing, 1200, 800), true);
});

t("no bounds means nothing to contain", () => {
  assert.equal(M.viewContainsBounds(hisSaved, null, 1200, 800), false);
});

t("the viewer drops a saved view that cuts the drawing", () => {
  assert.ok(/M\.viewContainsBounds\(savedView, modelBounds, view\.w, view\.h\)/.test(src), "the opening path must ask the predicate");
  assert.ok(/const sv = savedView && M\.viewContainsBounds/.test(src), "a saved view that fails it must be dropped");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
