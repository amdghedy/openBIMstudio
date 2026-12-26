/**
 * The zoom readout in a layout measures the sheet, not the model.
 *
 * His Layout1 fills the screen at the zoom the layout opens on, and the status
 * bar read 125,120% there: 100% was anchored on the model's open fit, so paper
 * millimetres were compared against model millimetres. A fitted sheet now reads
 * about 100%, and model space keeps the open-fit base it always had.
 */
const assert = require("assert");
const path = require("path");
const os = require("os");
const esbuild = require("esbuild");
const root = path.join(__dirname, "..");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const out = path.join(os.tmpdir(), "cad-zoom-paper-base-vm.cjs");
esbuild.buildSync({ entryPoints: [path.join(root, "src/modules/cad-viewer/viewer-math.ts")], bundle: true, platform: "node", format: "cjs", outfile: out, logLevel: "error" });
const M = require(out);

const W = 1280, H = 860;
// Model open fit: the whole ground-floor plan, hundreds of metres wide.
const openFit = { minX: -113937, minY: -357804, maxX: 306110, maxY: 11879 };
// Layout1 paper bounds: a 328 x 212 mm sheet.
const paper = { minX: -35.3, minY: -5.6, maxX: 293.0, maxY: 206.0 };

const readout = (layoutIndex, bounds, fit, scale) => {
  const base = M.zoomReadoutBase(layoutIndex, bounds, fit);
  return base ? Math.round((scale / (M.fitView(base, W, H).scale || 1)) * 100) : null;
};

t("model space keeps the open-fit base", () => {
  const base = M.zoomReadoutBase(-1, paper, openFit);
  assert.strictEqual(base, openFit, "model space must measure against the open fit");
});

t("a layout measures against the sheet", () => {
  const base = M.zoomReadoutBase(0, paper, openFit);
  assert.strictEqual(base, paper, "a layout must measure against its paper bounds");
});

t("a fitted layout reads about 100%, not five figures", () => {
  const fitted = M.fitView(paper, W, H).scale;
  const pct = readout(0, paper, openFit, fitted);
  assert.ok(Math.abs(pct - 100) <= 1, "fitted sheet should read 100%, got " + pct);
  const wrong = Math.round((fitted / (M.fitView(openFit, W, H).scale || 1)) * 100);
  assert.ok(wrong > 10000, "the model base must be wildly different, got " + wrong);
});

t("a layout without paper bounds still has a base", () => {
  const base = M.zoomReadoutBase(0, null, openFit);
  assert.strictEqual(base, openFit, "fall back to the open fit rather than show nothing");
});

t("no bounds at all yields no percentage", () => {
  assert.strictEqual(M.zoomReadoutBase(0, null, null), null);
});

console.log(`${pass} passed, ${fail} failed`);
