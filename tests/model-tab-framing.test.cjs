/* The Model tab frames what the drawing opened on.
 *
 * #1017 made the DXF reader keep the file's declared $EXTMIN/$EXTMAX, and the
 * open path frames it - but the Model tab's own switch fitted the geometry box
 * instead (cad-viewer.ts activate()). On the real 16 MB RCP the geometry box is
 * 972 x 775 m against a declared 420 x 370 m, so a drawing that opened framed
 * from its DWG opened as a blob at a 500,000 mm scale bar the moment the user
 * clicked Model. tabFitBounds is the seam the tab switch uses.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "tabfit-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { tabFitBounds, fitView } = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const declared = { minX: -113937.98, minY: -357804.74, maxX: 306110.37, maxY: 11879.57 };
const geometry = { minX: -493003.58, minY: -512076.28, maxX: 478775.81, maxY: 263252.84 };
const sheet = { minX: -35.29, minY: -5.61, maxX: 293.01, maxY: 206.03 };

t("the Model tab takes the declared box the drawing opened on", () => {
  assert.strictEqual(tabFitBounds(true, declared, geometry), declared);
});

t("a Model tab with no declared extents keeps the geometry box", () => {
  assert.strictEqual(tabFitBounds(true, null, geometry), geometry);
  assert.strictEqual(tabFitBounds(true, undefined, geometry), geometry);
});

t("a paper layout always keeps its own sheet bounds", () => {
  assert.strictEqual(tabFitBounds(false, declared, sheet), sheet);
});

t("framing the declared box is about half as wide as framing the geometry box", () => {
  const w = 1200, h = 800;
  const a = fitView(tabFitBounds(true, declared, geometry), w, h, 0.06, 0);
  const b = fitView(geometry, w, h, 0.06, 0);
  const fa = a.w / a.scale, fb = b.w / b.scale;
  assert.ok(fa < fb * 0.7, `declared frame ${Math.round(fa)} should be well under the geometry frame ${Math.round(fb)}`);
  // The geometry box is 972,000 mm across, so its frame is over a million mm at
  // this viewport - the scale bar the user saw read 500,000 mm.
  assert.ok(fb > 900000, `geometry frame ${Math.round(fb)} mm`);
  assert.ok(fa < 800000, `declared frame ${Math.round(fa)} mm`);
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
