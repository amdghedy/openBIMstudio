/* NFPA 13 published values against the hazard presets, and the layout coverage rule.
 *
 * The presets carried metric numbers nobody had checked against the published
 * imperial criteria. These checks convert the published values and compare.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "fcc-"));
execSync(`npx tsc src/modules/mep/fire-code-checks.ts src/modules/mep/fire.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const m = require(find(out, "fire-code-checks.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

// Coverage measured from the placed heads, not from the typed number.
t("a measured grid reports the spacing the heads actually have", () => {
  const grid = [];
  for (let x = 0; x < 4; x++) for (let z = 0; z < 3; z++) grid.push({ x: x * 3, z: z * 4 });
  const g = m.measureHeadGrid(grid);
  assert.strictEqual(g.count, 12);
  assert.ok(Math.abs(g.spacingXM - 3) < 1e-9, `x spacing ${g.spacingXM}`);
  assert.ok(Math.abs(g.spacingYM - 4) < 1e-9, `y spacing ${g.spacingYM}`);
});
t("a grid wider than the hazard allows fails on the measurement, whatever was typed", () => {
  const heads = [];
  for (let x = 0; x < 4; x++) for (let z = 0; z < 4; z++) heads.push({ x: x * 6, z: z * 6 });
  const g = m.measureHeadGrid(heads);
  const r = m.layoutCoverageCheck("light", g.spacingXM, g.spacingYM);
  assert.ok(!r.withinCoverage, "36 m2 per head must exceed the light-hazard maximum");
  assert.ok(!r.withinSpacing, "6 m spacing must exceed the published maximum");
});
t("a single row of heads measures one axis and leaves the other unmeasured", () => {
  const g = m.measureHeadGrid([{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 8, z: 0 }]);
  assert.ok(Math.abs(g.spacingXM - 4) < 1e-9);
  assert.strictEqual(g.spacingYM, null, "one row has no z spacing to measure");
});
t("fewer than two heads cannot be measured", () => {
  assert.strictEqual(m.measureHeadGrid([]), null);
  assert.strictEqual(m.measureHeadGrid([{ x: 1, z: 2 }]), null);
});

const checks = m.fireCodeReferenceChecks();

t("every hazard's density reproduces the published gpm/ft² value", () => {
  const d = checks.filter((c) => c.id.startsWith("nfpa13-density-"));
  assert.strictEqual(d.length, 5, "five hazard groups");
  for (const c of d) assert.ok(c.passed, `${c.id} off by ${c.deviationPct.toFixed(2)}% (module ${c.computedMetric}, published ${c.expectedMetric.toFixed(2)})`);
});

t("every hazard's maximum area reproduces the published ft² value", () => {
  const a = checks.filter((c) => c.id.startsWith("nfpa13-area-"));
  assert.strictEqual(a.length, 5);
  for (const c of a) assert.ok(c.passed, `${c.id} off by ${c.deviationPct.toFixed(2)}% (module ${c.computedMetric}, published ${c.expectedMetric.toFixed(2)})`);
});

t("light hazard reads 0.10 gpm/ft² and 225 ft²", () => {
  const d = checks.find((c) => c.id === "nfpa13-density-light");
  const a = checks.find((c) => c.id === "nfpa13-area-light");
  assert.ok(Math.abs(d.computedMetric - 4.07) < 0.05, `density ${d.computedMetric}`);
  assert.ok(Math.abs(a.computedMetric - 20.9) < 0.05, `area ${a.computedMetric}`);
});

t("the square-grid spacing limit is the published 15 ft for light hazard", () => {
  const s = m.maxSquareGridSpacingM("light");
  const fifteenFt = 15 * m.M_PER_FT;
  assert.ok(Math.abs(s - fifteenFt) < 0.02, `spacing ${s.toFixed(3)} m vs 15 ft = ${fifteenFt.toFixed(3)} m`);
});

t("a 4.0 x 4.0 m light-hazard grid passes both limits", () => {
  const r = m.layoutCoverageCheck("light", 4, 4);
  assert.ok(r.withinCoverage && r.withinSpacing, JSON.stringify(r.messages));
  assert.strictEqual(r.coveragePerHeadM2, 16);
});

t("a 4.0 x 6.0 m grid keeps the area but breaks the spacing", () => {
  const r = m.layoutCoverageCheck("light", 4, 6);
  assert.ok(!r.withinCoverage && !r.withinSpacing, "24 m² over 20.9 and 6 m over 4.57 m");
  assert.strictEqual(r.messages.length, 2);
});

t("a 3.4 x 3.4 m ordinary-hazard grid passes, 3.6 x 4.0 does not", () => {
  // 130 ft² = 12.08 m², so the square-grid limit is 3.48 m — a 3.6 m grid is
  // already over, which is the point of checking the published value rather
  // than trusting a round number.
  const ok = m.layoutCoverageCheck("ordinary-1", 3.4, 3.4);
  assert.ok(ok.withinCoverage && ok.withinSpacing, JSON.stringify(ok.messages));
  const over = m.layoutCoverageCheck("ordinary-1", 3.6, 4);
  assert.ok(!over.withinCoverage, `coverage ${over.coveragePerHeadM2} vs ${over.maxCoverageM2}`);
});

t("K80 at 0.5 bar discharges 56.57 L/min", () => {
  const c = m.headFlowCheck();
  assert.ok(c.passed, `off by ${c.deviationPct}%`);
  assert.ok(Math.abs(c.computedMetric - 56.5685) < 0.001, `got ${c.computedMetric}`);
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
