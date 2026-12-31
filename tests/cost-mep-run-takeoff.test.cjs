/* A run's quantities in the 5D take-off must be the run's quantities.
 *
 * The take-off engine (src/modules/cost/quantities.ts) had no branch for pipe,
 * duct, conduit or cable tray: every run row booked count 1 and left length /
 * area / volume at zero. A cost item billed per metre therefore had nothing to
 * multiply, and the take-off could not be reconciled against the geometry the
 * user drew - while the Properties panel showed those very numbers. Two
 * surfaces, one element, different answers.
 *
 * This pins the shared rule (src/modules/cost/mep-run-quantity.ts) and that it
 * agrees with the Properties rows for the same element.
 *
 * Run: node tests/cost-mep-run-takeoff.test.cjs
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-meprun-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* */ }
execSync(
  `npx tsc src/modules/cost/mep-run-quantity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const { mepRunQuantity } = require(find(out, "mep-run-quantity.js"));
const { SCHEMAS } = require(find(out, "property-schema.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  ok " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const near = (a, b, what, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} !== ${b}`);

const duct = { type: "duct", params: { start: [0, 0], end: [10, 0], elevation: 3, height: 0.4, thickness: 0.6 } };
const ductSloped = { type: "duct", params: { start: [0, 0], end: [10, 0], elevation: 3, endElevation: 2.8, height: 0.4, thickness: 0.6 } };
const pipe = { type: "pipe", params: { start: [0, 0], end: [10, 0], elevation: 1, height: 0.1, thickness: 0.1 } };
const conduit = { type: "conduit", params: { start: [0, 0], end: [10, 0], elevation: 1, height: 0.05, thickness: 0.05 } };
const tray = { type: "cable-tray", params: { start: [0, 0], end: [10, 0], elevation: 2.5, height: 0.1, thickness: 0.3 } };
const wall = { type: "wall", params: { start: [0, 0], end: [10, 0], elevation: 0, height: 3, thickness: 0.2 } };

t("a duct books its run, surface area and volume", () => {
  const q = mepRunQuantity(duct);
  assert.ok(q, "a quantity came back");
  near(q.length, 10, "length");
  near(q.area, 20, "area (2 x (0.6 + 0.4) x 10)");
  near(q.volume, 2.4, "volume (0.6 x 0.4 x 10)");
  assert.strictEqual(q.width, 0.6, "width booked");
  assert.strictEqual(q.height, 0.4, "height booked");
  assert.match(q.detail, /600 × 400 mm/, "detail names the section: " + q.detail);
});

t("a sloped duct books its real axis length, not its plan shadow", () => {
  const q = mepRunQuantity(ductSloped);
  near(q.length, Math.hypot(10, 0.2), "sloped length");
  near(q.area, 2 * (0.6 + 0.4) * Math.hypot(10, 0.2), "area follows that length");
  near(q.volume, 0.6 * 0.4 * Math.hypot(10, 0.2), "volume follows that length");
});

t("a pipe books circumference x length and section x length", () => {
  const q = mepRunQuantity(pipe);
  near(q.length, 10, "length");
  near(q.area, Math.PI * 0.1 * 10, "area");
  near(q.volume, (Math.PI / 4) * 0.1 * 0.1 * 10, "volume");
  assert.strictEqual(q.diameter, 0.1, "diameter booked");
  assert.match(q.detail, /Ø 100 mm/, "detail names the diameter: " + q.detail);
});

t("a conduit follows the same circular rule", () => {
  const q = mepRunQuantity(conduit);
  near(q.area, Math.PI * 0.05 * 10, "area");
  near(q.volume, (Math.PI / 4) * 0.05 * 0.05 * 10, "volume");
});

t("a cable tray books its run, with an open channel's surface area", () => {
  const q = mepRunQuantity(tray);
  near(q.length, 10, "length");
  near(q.area, (2 * 0.1 + 0.3) * 10, "area (two sides and the bottom, no lid)");
  near(q.volume, 0.3 * 0.1 * 10, "volume");
});

t("the take-off and the Properties rows book one measurement", () => {
  for (const el of [duct, ductSloped, pipe, conduit, tray]) {
    const q = mepRunQuantity(el);
    const schema = SCHEMAS[el.type];
    assert.ok(schema, `${el.type} has a Properties schema`);
    const propLength = schema.fields.find((f) => f.key === "length").compute(el);
    const propArea = schema.fields.find((f) => f.key === "surfaceArea").compute(el);
    const propVolume = schema.fields.find((f) => f.key === "volume").compute(el);
    near(q.length, propLength, `${el.type} length vs Properties`);
    near(q.area, propArea, `${el.type} area vs Properties`);
    near(q.volume, propVolume, `${el.type} volume vs Properties`);
  }
});

t("a run with one end, or a non-MEP element, books nothing", () => {
  assert.strictEqual(mepRunQuantity({ type: "duct", params: { start: [0, 0], height: 0.4, thickness: 0.6 } }), null, "one end");
  assert.strictEqual(mepRunQuantity(wall), null, "a wall is not an MEP run");
  assert.strictEqual(mepRunQuantity({ type: "duct", params: { start: [0, 0], end: [0, 0], height: 0.4, thickness: 0.6 } }), null, "zero length");
});

t("the take-off engine routes the four run types through that rule", () => {
  const src = fs.readFileSync(path.join(root, "src/modules/cost/quantities.ts"), "utf8");
  assert.ok(/MEP_RUN_TYPES\.has\(String\(el\.type\)\)/.test(src), "the branch keys off the shared run types");
  assert.ok(/const q = mepRunQuantity\(el\);/.test(src), "and calls the shared rule");
  assert.ok(!/el\.type === "duct"[^\n]*length = /.test(src), "no second duct measurement lives in the engine");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
if (fail) process.exit(1);
