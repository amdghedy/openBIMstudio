/* Insulation has to be fed the run the take-off booked, not a typed length.
 *
 * src/modules/mep/insulation.ts could always size a wrap (runTakeoff), but the
 * only caller was the calculator dialog, where the user types a length. The
 * take-off billed the duct and stopped: insulation and lagging - a real cost
 * line on any HVAC or plumbing job - were outside the estimate, and the number
 * a user typed into the calculator was not the run they drew.
 *
 * This pins the bridge (src/modules/cost/insulation-quantity.ts): the same run
 * length the take-off books, the run's own section, one thickness. The wrap
 * area must be larger than the bare surface area (a thicker section), the wrap
 * volume must be the bare perimeter times length times thickness, and a run
 * with nothing to wrap must produce null rather than a row of zeroes.
 *
 * Run: node tests/cost-insulation-takeoff.test.cjs
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-insul-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* */ }
execSync(
  `npx tsc src/modules/cost/insulation-quantity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const { insulationQuantityForRun, DEFAULT_INSULATION_THICKNESS_M, MAX_INSULATION_THICKNESS_M } =
  require(find(out, "insulation-quantity.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const near = (a, b, what, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} !== ${b}`);

// A 600 x 400 mm duct, 10 m long: the take-off books 20 m2 of bare surface.
t("a rectangular duct wraps around its whole section", () => {
  const q = insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, 0.025);
  assert.ok(q, "expected a wrap");
  near(q.thicknessM, 0.025, "thickness");
  near(q.perimeterM, 2 * (0.6 + 0.05 + 0.4 + 0.05), "perimeter");
  near(q.areaM2, 2.2 * 10, "area");
  near(q.volumeM3, 2.0 * 10 * 0.025, "volume");
  assert.ok(q.areaM2 > 20, `wrap area ${q.areaM2} must exceed the bare 20 m2`);
});

// The same run with the default thickness is the number the panel shows.
t("the default thickness is 25 mm", () => {
  near(DEFAULT_INSULATION_THICKNESS_M, 0.025, "default");
  const a = insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, DEFAULT_INSULATION_THICKNESS_M);
  const b = insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, 0.025);
  near(a.areaM2, b.areaM2, "area at the default");
});

// A round pipe wraps as a cylinder, not as a box.
t("a round pipe wraps as a cylinder", () => {
  const q = insulationQuantityForRun({ lengthM: 12, outerDiameterM: 0.1 }, 0.03);
  assert.ok(q, "expected a wrap");
  near(q.perimeterM, Math.PI * (0.1 + 0.06), "perimeter");
  near(q.areaM2, Math.PI * 0.16 * 12, "area");
  near(q.volumeM3, Math.PI * 0.1 * 12 * 0.03, "volume");
});

// A sloped run books its real axis length - the length the take-off already
// uses - so the wrap grows with the run, not with its plan shadow.
t("the wrap follows the length it is given, not the plan", () => {
  const flat = insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, 0.025);
  const sloped = insulationQuantityForRun({ lengthM: 10.2, widthM: 0.6, heightM: 0.4 }, 0.025);
  assert.ok(sloped.areaM2 > flat.areaM2, "a longer run wraps more");
  near(sloped.areaM2 / flat.areaM2, 10.2 / 10, "area scales with length");
});

// Nothing to wrap is null, never a zero row that reads as free insulation.
t("no thickness, no length or no section yields null", () => {
  assert.strictEqual(insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, 0), null, "zero thickness");
  assert.strictEqual(insulationQuantityForRun({ lengthM: 0, widthM: 0.6, heightM: 0.4 }, 0.025), null, "zero length");
  assert.strictEqual(insulationQuantityForRun({ lengthM: 10 }, 0.025), null, "no section");
  assert.strictEqual(insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0 }, 0.025), null, "flat section");
});

// A thickness beyond the product range is clamped, not multiplied through.
t("an absurd thickness is clamped to the product range", () => {
  const q = insulationQuantityForRun({ lengthM: 10, widthM: 0.6, heightM: 0.4 }, 5);
  near(q.thicknessM, MAX_INSULATION_THICKNESS_M, "clamped thickness");
  near(q.areaM2, 2 * (0.6 + 0.4 + 4 * MAX_INSULATION_THICKNESS_M) * 10, "area at the clamp");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
