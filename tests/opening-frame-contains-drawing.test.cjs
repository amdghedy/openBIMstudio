#!/usr/bin/env node
// The opening frame honours the view stored in the file. A CAD app opens a file
// on its stored view, and a crop is correct when the file says to show part of
// the drawing. An earlier change dropped a stored view that did not contain the
// whole drawing; that is further from the native app, not closer, so the rule
// here is the opposite: honour it, and refuse it only when it is degenerate.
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

t("the viewer opens on the saved view instead of dropping it", () => {
  assert.ok(/const sv = savedView;/.test(src), "the stored view is honoured as-is");
  assert.ok(!/const sv = savedView && M\.viewContainsBounds/.test(src), "a stored view must not be dropped for cutting the drawing");
  assert.ok(/Opened on the \$\{Math\.round\(doc\.savedView!\.height\)\} mm view saved in the drawing/.test(src), "the user is told what the file asks for and how to see everything");
});

t("the file stores no width, so nothing may claim one", () => {
  // The DWG engine reports centre, height, twist and direction only: there is no
  // stored aspect to letterbox against, and a made-up width would be a silent
  // guess about what the user's CAD window showed.
  const acad = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "drawings", "acad-engine.ts"), "utf8");
  assert.ok(/doc\.savedView = \{ cx: Number\(sv\.center\[0\]\), cy: Number\(sv\.center\[1\]\), height: Number\(sv\.height\)/.test(acad), "the saved view is centre + height (+ twist)");
  assert.ok(!/savedView[^\n]*aspect/i.test(acad), "no aspect may be invented for the saved view");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
