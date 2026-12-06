/* Panel feeder cascade in the MEP lifecycle — links in, demand roll-up out.
 *
 * The cascade maths lives in modules/mep/distribution.ts; this suite covers
 * the lifecycle half: links persist through snapshot/hydrate, the roll-up
 * adds downstream demand to the feeding panel, and a broken hierarchy is
 * reported instead of silently stored.
 *
 * Run: `node tests/mep-panel-distribution.test.cjs`
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-mep-dist-"));
execSync(`npx tsc "${path.join(root, "src/modules/mep/model-lifecycle.ts")}" --outDir "${out}" --module commonjs --target es2020 --strict --skipLibCheck`, { cwd: root, stdio: "pipe" });
const findCompiled = (dir, file) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { const found = findCompiled(full, file); if (found) return found; }
    else if (entry.isFile() && entry.name === file) return full;
  }
  return null;
};
const { MepModelLifecycle } = require(findCompiled(out, "model-lifecycle.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const panel = (id, bus = 100) => ({ id, name: id, voltageV: 230, phase: 1, busRatingA: bus, circuitSpaces: 24, circuits: [] });
const load = (id, va, panelId) => ({ id, name: id, apparentPowerVA: va, voltageV: 230, phase: 1, poles: 1, panelId });
const circuit = (id, panelId, loadIds, breaker = 16) => ({
  id, panelId, circuitNumber: 1, loadIds, breakerRatingA: breaker, poles: 1, voltageV: 230, phase: 1,
});

/** Main panel (LP-1) feeding a distribution board (LP-2) that carries one load. */
function seeded() {
  const lc = new MepModelLifecycle();
  const p1 = panel("LP-1", 100);
  const p2 = panel("LP-2", 63);
  p1.circuits = [circuit("C1", "LP-1", [])];
  p2.circuits = [circuit("C2", "LP-2", ["L1"])];
  lc.setElectricalDistribution([p1, p2], [load("L1", 4600, "LP-2")]);
  return lc;
}

t("a feeder link rolls the downstream demand into the upstream panel", () => {
  const lc = seeded();
  const before = lc.getDistribution();
  const p2Own = before.rollups.find((r) => r.panelId === "LP-2").ownDemandVA;
  assert.ok(p2Own > 0, "the distribution board carries its own load");
  const diags = lc.setPanelLinks([{ downstreamPanelId: "LP-2", upstreamPanelId: "LP-1", feedBreakerA: 40 }]);
  const after = lc.getDistribution();
  const lp1 = after.rollups.find((r) => r.panelId === "LP-1");
  const lp2 = after.rollups.find((r) => r.panelId === "LP-2");
  assert.equal(lp1.downstreamDemandVA, lp2.ownDemandVA, "LP-1 carries LP-2's demand");
  assert.equal(lp1.totalDemandVA, lp1.ownDemandVA + lp2.ownDemandVA, "total = own + downstream");
  assert.equal(lp2.upstreamPanelId, "LP-1");
  assert.equal(lp1.depth, 0); assert.equal(lp2.depth, 1);
  assert.ok(Array.isArray(diags), "setPanelLinks returns diagnostics");
});

t("links survive snapshot -> hydrate (project save and reload)", () => {
  const lc = seeded();
  lc.setPanelLinks([{ downstreamPanelId: "LP-2", upstreamPanelId: "LP-1", feedBreakerA: 40, cableLengthM: 25, cableMm2: 16 }]);
  const snap = lc.snapshot();
  assert.equal(snap.panelLinks.length, 1);
  assert.equal(snap.panelLinks[0].cableLengthM, 25);
  const reloaded = new MepModelLifecycle();
  reloaded.hydrate(snap);
  assert.equal(reloaded.getPanelLinks().length, 1);
  const a = lc.getDistribution().rollups.find((r) => r.panelId === "LP-1").totalDemandVA;
  const b = reloaded.getDistribution().rollups.find((r) => r.panelId === "LP-1").totalDemandVA;
  assert.equal(a, b, "the reloaded cascade carries the same total");
});

t("a snapshot without links still hydrates (older projects)", () => {
  const lc = seeded();
  const snap = lc.snapshot();
  delete snap.panelLinks;
  const older = new MepModelLifecycle();
  older.hydrate(snap);
  assert.deepEqual(older.getPanelLinks(), []);
  assert.equal(older.getDistribution().treeOk, true);
});

t("a cycle is reported, not silently stored as a tree", () => {
  const lc = seeded();
  lc.setPanelLinks([
    { downstreamPanelId: "LP-2", upstreamPanelId: "LP-1" },
    { downstreamPanelId: "LP-1", upstreamPanelId: "LP-2" },
  ]);
  const d = lc.getDistribution();
  assert.equal(d.treeOk, false);
  assert.ok(d.diagnostics.some((x) => /cycle/i.test(x.code) || /cycle/i.test(x.message)), "a cycle diagnostic: " + JSON.stringify(d.diagnostics.map((x) => x.code)));
});

t("two parents feeding one panel is reported", () => {
  const lc = seeded();
  const snap = lc.snapshot();
  lc.setElectricalDistribution([...snap.panels, panel("LP-3", 63)], snap.loads);
  const d = lc.setPanelLinks([
    { downstreamPanelId: "LP-2", upstreamPanelId: "LP-1" },
    { downstreamPanelId: "LP-2", upstreamPanelId: "LP-3" },
  ]);
  assert.ok(d.length >= 1, "at least one diagnostic");
  assert.equal(lc.getDistribution().treeOk, false);
});

t("a link naming an unknown panel is reported", () => {
  const lc = seeded();
  const d = lc.setPanelLinks([{ downstreamPanelId: "NOPE", upstreamPanelId: "LP-1" }]);
  assert.ok(d.some((x) => /unknown/i.test(x.message) || /unknown/i.test(x.code)), "unknown-panel diagnostic: " + JSON.stringify(d.map((x) => x.code)));
});

t("no links means every panel is its own root", () => {
  const lc = seeded();
  const d = lc.getDistribution();
  assert.equal(d.treeOk, true);
  assert.equal(d.leafPanelIds.length, 2);
  assert.equal(d.rollups.every((r) => r.upstreamPanelId === null), true);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
