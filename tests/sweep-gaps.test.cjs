/**
 * tests/sweep-gaps.test.cjs — Batches 2-8 sweep gaps fix batch.
 *  - duplicate seeded "Level 0 Plan": ensure adopts the orphan seeded
 *    plan (one plan per level, seeded id kept); reconcile merges an
 *    already-duplicated seeded plan into the canonical view and
 *    reports the merge for annotation/sheet rekeying
 *  - canonical annotation rekey moves records, counts preserved
 * Run: node tests/sweep-gaps.test.cjs
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("sweep-gaps: 0 passed, 1 failed (esbuild required)"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sweep-gaps-"));
const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true, addEventListener: () => {} };
let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

(async () => {
  await esbuild.build({
    stdin: {
      contents:
        'export * from "./src/modules/views/store";\n' +
        'export { rekeyCanonicalAnnotationViewId, setDimensions, getDimensions, setTags, getTags } from "./src/modules/views/annotations";\n',
      resolveDir: root, loader: "ts",
    },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "core.cjs"), logLevel: "silent",
  });
  const M = require(path.join(out, "core.cjs"));
  M.bootViewsStore();
  const lvl = { id: "uuid-level-0", name: "Level 0", elevation: 0 };

  await tt("ensure adopts orphan seeded plan: one Level 0 Plan, seeded id kept", () => {
    const v = M.ensurePlanViewForLevel(lvl);
    assert.strictEqual(v.id, "plan-level-0");
    assert.strictEqual(v.plan.levelId, "uuid-level-0");
    const plans = M.listViews().filter((x) => x.kind === "plan" && x.name === "Level 0 Plan");
    assert.strictEqual(plans.length, 1);
  });

  await tt("reconcile merges pre-existing seeded duplicate into canonical", () => {
    // Simulate an old project: canonical UUID plan + seeded duplicate
    // bound to the placeholder level.
    M.restoreViews([
      { id: "plan-uuid-level-0", kind: "plan", name: "Level 0 Plan", scale: 100, discipline: "COORD", crop: null,
        plan: { levelId: "uuid-level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
        createdAt: 1, updatedAt: 1 },
      { id: "plan-level-0", kind: "plan", name: "Level 0 Plan", scale: 100, discipline: "COORD", crop: null,
        plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
        createdAt: 1, updatedAt: 1 },
    ]);
    const r = M.reconcilePlanViews([lvl]);
    assert.deepStrictEqual(r.merged, [{ from: "plan-level-0", to: "plan-uuid-level-0" }]);
    const plans = M.listViews().filter((x) => x.kind === "plan" && x.name === "Level 0 Plan");
    assert.strictEqual(plans.length, 1);
    assert.strictEqual(plans[0].id, "plan-uuid-level-0");
  });

  await tt("annotation rekey moves records, counts preserved", () => {
    M.setDimensions("plan-level-0", [{ id: "d1", viewId: "plan-level-0" }]);
    M.setTags("plan-level-0", [{ id: "t1", viewId: "plan-level-0" }, { id: "t2", viewId: "plan-level-0" }]);
    const moved = M.rekeyCanonicalAnnotationViewId("plan-level-0", "plan-uuid-level-0");
    assert.strictEqual(moved, 3);
    assert.strictEqual(M.getDimensions("plan-level-0").length, 0);
    assert.strictEqual(M.getDimensions("plan-uuid-level-0")[0].viewId, "plan-uuid-level-0");
    assert.strictEqual(M.getTags("plan-uuid-level-0").length, 2);
  });

  console.log(`sweep-gaps: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
