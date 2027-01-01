/* A cost item's unit has to apply to the row it is assigned to.
 *
 * The take-off bills a fitting, a door or a piece of equipment by the piece: it
 * has no length, area or volume of its own. A per-metre item assigned to one of
 * those rows used to multiply 0 by the rate and print $0.00 - which reads as
 * "this work is free" and quietly understates the estimate. The row now carries
 * `pieceOnly`, and a unit the row cannot measure is reported as missing rather
 * than booked as zero.
 *
 * Run: node tests/cost-fitting-units.test.cjs
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-costunit-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* */ }
execSync(
  `npx tsc src/modules/cost/cost.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const cost = require(find(out, "cost.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

const row = (over = {}) => ({ key: "authored:f1", source: "authored", label: "Elbow 001", detail: "fitting (authored, duct fitting (Ø 300 mm))", count: 1, length: 0, area: 0, volume: 0, ...over });
const item = (over = {}) => ({ id: "ci-1", code: "C-100", name: "Galvanised ductwork", category: "HVAC", unit: "m", rate: 42, ...over });

const setup = (r, i) => {
  cost.setCostData({ items: [i], assignments: { [r.key]: { costItemId: i.id } }, updatedAt: 0 });
  return cost.computeLine(r);
};

t("a per-metre item on a fitting reports the unit as missing, not as a free line", () => {
  const line = setup(row({ pieceOnly: true }), item());
  assert.strictEqual(line.unitMissing, true, "unitMissing should be set");
  assert.strictEqual(line.lineCost, 0, "nothing should be booked");
  assert.strictEqual(cost.qtyForUnit(row({ pieceOnly: true }), "m"), null, "qtyForUnit should refuse a length the row does not have");
});

t("a per-piece item on the same fitting books the piece", () => {
  const line = setup(row({ pieceOnly: true }), item({ unit: "pcs", rate: 35 }));
  assert.strictEqual(line.unitMissing, false, "the piece unit applies");
  assert.strictEqual(line.qty, 1, "one fitting");
  assert.strictEqual(line.lineCost, 35, "one fitting at 35");
});

t("a quantity override still wins, and clears the missing-unit flag", () => {
  const r = row({ pieceOnly: true });
  const i = item();
  cost.setCostData({ items: [i], assignments: { [r.key]: { costItemId: i.id, qtyOverride: 3 } }, updatedAt: 0 });
  const line = cost.computeLine(r);
  assert.strictEqual(line.unitMissing, false, "an explicit quantity is the user's answer");
  assert.strictEqual(line.lineCost, 126, "3 x 42");
});

t("a run row keeps its per-metre quantity", () => {
  const r = row({ key: "authored:d1", detail: "duct (authored, circular run)", length: 59.133, area: 55.7, volume: 4.1 });
  const line = setup(r, item());
  assert.strictEqual(line.unitMissing, false, "a duct has a length");
  assert.strictEqual(Number(line.qty.toFixed(3)), 59.133, "the run's own metres");
  assert.strictEqual(Number(line.lineCost.toFixed(2)), 2483.59, "59.133 m x 42");
});

t("a per-square-metre item on a fitting is refused the same way", () => {
  const line = setup(row({ pieceOnly: true }), item({ unit: "m2", rate: 12 }));
  assert.strictEqual(line.unitMissing, true, "a fitting has no area either");
});

t("the CSV carries the same signal as the panel: n/a, not 0.00", () => {
  const r = row({ pieceOnly: true });
  const i = item();
  cost.setCostData({ items: [i], assignments: { [r.key]: { costItemId: i.id, qtyOverride: null } }, updatedAt: 0 });
  const line = cost.computeLine(r);
  assert.strictEqual(line.unitMissing, true, "the unit does not apply");
  assert.strictEqual(cost.formatLineCostCell(line), "n/a", "LineCost cell");
  assert.strictEqual(cost.formatQtyCell(line), "n/a", "Qty cell");
  const run = row({ key: "authored:d2", detail: "duct (authored, circular run)", length: 59.133 });
  cost.setCostData({ items: [i], assignments: { [run.key]: { costItemId: i.id, qtyOverride: null } }, updatedAt: 0 });
  const booked = cost.computeLine(run);
  assert.strictEqual(cost.formatLineCostCell(booked), "2483.59", "a real line keeps its money");
  assert.strictEqual(cost.formatQtyCell(booked), "59.133", "and its quantity");
});

t("an unassigned row leaves the CSV cells blank", () => {
  const r = row({});
  cost.setCostData({ items: [], assignments: {}, updatedAt: 0 });
  const line = cost.computeLine(r);
  assert.strictEqual(cost.formatLineCostCell(line), "", "nothing assigned leaves the cell blank, not 0.00");
  assert.strictEqual(cost.formatQtyCell(line), "", "no item, no quantity cell");
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
