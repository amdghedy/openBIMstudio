/* NEC demand checks against published table values.
 *
 * The demand factors named their NEC sections but every number was pinned by
 * our own fixtures. These checks run the production functions on worked cases
 * whose arithmetic is in the test, and fail if the result is not the published
 * one. Table arithmetic, not a chart read: the band is exact.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "ecc-"));
execSync(`npx tsc src/modules/mep/electrical-code-checks.ts src/modules/mep/demand-factors.ts src/modules/mep/electrical.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const m = require(find(out, "electrical-code-checks.js"));
const el = require(find(out, "electrical.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const { checks, panel } = m.allElectricalCodeChecks();

t("every published check reproduces the NEC value", () => {
  assert.ok(checks.length >= 4, "the four rule families are covered");
  for (const c of checks) {
    assert.ok(c.passed, `${c.id} off by ${c.deviationPct.toFixed(3)}% (computed ${c.computedVA}, NEC ${c.referenceVA})`);
  }
});

t("220.42 dwelling: 30,000 VA of lighting demands 12,450 VA", () => {
  const c = checks.find((x) => x.id === "nec-220-42-30000");
  assert.ok(c, "the 30 kVA case exists");
  assert.ok(Math.abs(c.computedVA - 12450) < 0.01, `got ${c.computedVA}`);
});

t("220.42 dwelling above 120 kVA keeps the 25% tail", () => {
  const c = checks.find((x) => x.id === "nec-220-42-150000");
  assert.ok(c, "the 150 kVA case exists");
  assert.ok(Math.abs(c.computedVA - 51450) < 0.01, `got ${c.computedVA}`);
});

t("220.44 receptacles: 18,000 VA demands 14,000 VA", () => {
  const c = checks.find((x) => x.id === "nec-220-44-18000");
  assert.ok(Math.abs(c.computedVA - 14000) < 0.01, `got ${c.computedVA}`);
});

t("210.19 continuous: 8,000 VA at 125% is 10,000 VA", () => {
  const c = checks.find((x) => x.id === "nec-210-19-8000");
  assert.ok(Math.abs(c.computedVA - 10000) < 0.01, `got ${c.computedVA}`);
});

t("430.24 motors: 100% of all plus 25% of the largest", () => {
  const c = checks.find((x) => x.id === "nec-430-24-motors");
  assert.ok(Math.abs(c.computedVA - 11250) < 0.01, `got ${c.computedVA}`);
});

t("the worked panel roll-up lands on the hand arithmetic, category by category", () => {
  assert.ok(panel.passed, `total off by ${panel.deviationPct.toFixed(3)}% (computed ${panel.computedVA}, hand ${panel.referenceVA})`);
  for (const [type, expected] of Object.entries(panel.expectedByType)) {
    assert.ok(Math.abs(panel.computedByType[type] - expected) < 0.01, `${type}: computed ${panel.computedByType[type]}, hand ${expected}`);
  }
  assert.strictEqual(Math.round(panel.computedVA), 36450);
});

t("a continuous circuit is sized at 125% in the roll-up, not at 100%", () => {
  // The regression this check exists for: a circuit flagged continuous came back
  // at 100% demand because the flag was ignored and the item joined its type
  // pool, which is where the 220.44 and 220.42 rules then applied to it.
  const roll = m.panelRollupCheck();
  assert.ok(Math.abs(roll.computedByType.continuous - 10000) < 0.01, `continuous circuit: ${roll.computedByType.continuous}`);
});


t("the served panel schedule reports 125% for a continuous circuit and 100% otherwise", () => {
  // Three circuits on one 230 V single-phase panel, the case the served probe builds:
  // 1 lighting 3,000 VA, 2 receptacles 4,600 VA, 3 continuous water heater 8,000 VA.
  const panel = { id: "P1", name: "LP-1", voltageV: 230, phase: 1, busRatingA: 100, circuitSpaces: 12, circuits: [
    { id: "C1", panelId: "P1", circuitNumber: 1, loadIds: ["L1"], breakerRatingA: 16, poles: 1, voltageV: 230, phase: 1 },
    { id: "C2", panelId: "P1", circuitNumber: 2, loadIds: ["L2"], breakerRatingA: 25, poles: 1, voltageV: 230, phase: 1 },
    { id: "C3", panelId: "P1", circuitNumber: 3, loadIds: ["L3"], breakerRatingA: 50, poles: 1, voltageV: 230, phase: 1 },
  ]};
  const loads = [
    { id: "L1", name: "Lighting level 1", apparentPowerVA: 3000, voltageV: 230, phase: 1, poles: 1 },
    { id: "L2", name: "General receptacles", apparentPowerVA: 4600, voltageV: 230, phase: 1, poles: 1 },
    { id: "L3", name: "Water heater 8 kW", apparentPowerVA: 8000, voltageV: 230, phase: 1, poles: 1, continuous: true },
  ];
  const sched = el.buildPanelSchedule(panel, loads);
  const row = (n) => sched.rows.find((r) => r.circuitNumber === n);
  // NEC 210.19(A)(1): 8,000 VA / 230 V = 34.78 A, sized at 125% = 43.48 A.
  assert.ok(Math.abs(row(1).designCurrentA - 3000 / 230) < 0.01, `circuit 1: ${row(1).designCurrentA}`);
  assert.ok(Math.abs(row(2).designCurrentA - 4600 / 230) < 0.01, `circuit 2: ${row(2).designCurrentA}`);
  assert.ok(Math.abs(row(3).designCurrentA - (8000 / 230) * 1.25) < 0.01, `circuit 3 continuous: ${row(3).designCurrentA}`);
  // Totals stay the connected/demand VA: the 125% is a sizing rule, not extra load.
  assert.strictEqual(Math.round(sched.totalConnectedVA), 15600);
  assert.strictEqual(Math.round(sched.totalDemandVA), 15600);
});

t("a breaker below the continuous circuit's 125% current is flagged, one above is not", () => {
  const mk = (breaker) => ({
    panel: { id: "P1", name: "LP-1", voltageV: 230, phase: 1, busRatingA: 100, circuitSpaces: 12, circuits: [
      { id: "C3", panelId: "P1", circuitNumber: 3, loadIds: ["L3"], breakerRatingA: breaker, poles: 1, voltageV: 230, phase: 1 } ] },
    loads: [{ id: "L3", name: "Water heater 8 kW", apparentPowerVA: 8000, voltageV: 230, phase: 1, poles: 1, continuous: true }],
  });
  const small = mk(32);
  const ok = mk(50);
  const s1 = el.buildPanelSchedule(small.panel, small.loads);
  const s2 = el.buildPanelSchedule(ok.panel, ok.loads);
  assert.strictEqual(s1.rows[0].status === "ok", false, "a 32 A breaker cannot carry 43.5 A of continuous load");
  assert.strictEqual(s2.rows[0].status, "ok", "a 50 A breaker carries it");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
