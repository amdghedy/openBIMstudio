/**
 * tests/plan-region-cut.test.cjs
 *
 * Plan regions as local cut planes (audit gap 3): a closed outline overrides the
 * view's cut plane inside itself, so a low wall reads CUT inside the region and
 * BELOW outside it, and a high element that the view's own cut plane misses
 * reads CUT inside a region that cuts higher.
 *
 * Drives the real chain: generatePlanScene -> generatePlanView -> classifyElevation,
 * with the region store seeded through addRegion (the same module instance the
 * generator reads). The authored-element source is stubbed, as
 * tests/plan-graphics-toggles.test.cjs does, because features/authoring boots the app.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const Module = require("module");

const root = path.resolve(__dirname, "..");
// Compiled modules live in a temp dir; resolve their package imports from the repo.
process.env.NODE_PATH = path.join(root, "node_modules");
Module._initPaths();
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-planregion-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node ` +
  `--lib es2022,dom --skipLibCheck --noCheck --esModuleInterop ` +
  `src/modules/views/generators/plan.ts src/modules/filled-regions/types.ts`,
  { cwd: root, stdio: "inherit" },
);
function findEmitted(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { try { return findEmitted(p, name); } catch { /* keep looking */ } }
    else if (e.name === name) return p;
  }
  throw new Error(`emitted ${name} not found`);
}

const store = new Map();
global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
global.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
global.window = { dispatchEvent() {}, addEventListener() {}, localStorage: global.localStorage };
global.document = {};

const wall = (id, s, e, o = {}) => ({ id, type: "wall", params: { start: s, end: e, height: 3, thickness: 0.2, elevation: 0, ...o } });
const low = wall("low", [0, 0], [4, 0], { height: 0.5 });        // below the 1.2 cut plane
const high = wall("high", [0, 6], [4, 6], { height: 2.6, elevation: 1.5 }); // above the 1.2 cut plane
const elements = [low, high];
const levels = [{ id: "L0", name: "Ground", elevation: 0 }];

const pdfApi = { pushGraphicsState: () => ["q"], popGraphicsState: () => ["Q"], setFillingRgbColor: () => ["rg"], moveTo: () => ["m"], lineTo: () => ["l"], closePath: () => ["h"], fill: () => ["f"] };
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "pdf-lib") return pdfApi;
  if (typeof request === "string" && request.replace(/\\/g, "/").endsWith("features/authoring")) {
    return { getElements: () => elements, getGrids: () => [], getLevels: () => levels };
  }
  return origLoad.call(this, request, ...rest);
};

const ctxPath = path.join(out, "core", "context.js");
const { ctx } = require(ctxPath);
ctx.features = { authoring: { getElements: () => elements, getLevels: () => levels } };
ctx.fragments = { list: new Map() };

const gen = require(path.join(out, "modules", "views", "generators", "plan.js"));
const regions = require(path.join(out, "modules", "filled-regions", "types.js"));

let passed = 0;
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); passed++; console.log("  ok  " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n")[0]); process.exitCode = 1; }
};

const viewDef = () => ({
  id: "view-plan-region-test", kind: "plan", name: "Plan", scale: 100,
  plan: { levelId: "L0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
});
const kindsOf = (scene, id) => {
  const out2 = new Set();
  for (const layer of ["cut", "project", "overhead", "below"]) {
    for (const e of scene.layers[layer]) if (e.source === id) out2.add(layer);
  }
  return out2;
};
const clearRegions = () => { for (const r of regions.getRegions("view-plan-region-test")) regions.removeRegion("view-plan-region-test", r.id); };

console.log("plan regions (local cut plane)");

(async () => {
  await t("without a region: a 0.5 m wall is below the 1.2 m cut plane, a 2.6 m wall starting at 1.5 m is above it", async () => {
    clearRegions();
    const scene = await gen.generatePlanScene(viewDef());
    assert.ok(kindsOf(scene, "low").has("below"), "low wall should be BELOW, saw " + [...kindsOf(scene, "low")]);
    assert.ok(!kindsOf(scene, "low").has("cut"), "low wall must not be cut");
    assert.ok(kindsOf(scene, "high").has("overhead"), "high wall should be OVERHEAD, saw " + [...kindsOf(scene, "high")]);
  });

  await t("a region cutting at 0.3 m makes the same low wall CUT inside its outline", async () => {
    clearRegions();
    regions.addRegion({
      viewId: "view-plan-region-test", type: "plan-region", cutPlane: 0.3,
      boundary: [[-1, 1], [5, 1], [5, -1], [-1, -1]], // y = -worldZ, so z from -1 to 1 around the wall
      lineWeightMm: 0.35, lineColor: "#7c3aed",
    });
    const scene = await gen.generatePlanScene(viewDef());
    assert.ok(kindsOf(scene, "low").has("cut"), "low wall inside the region should be CUT, saw " + [...kindsOf(scene, "low")]);
    assert.ok(!kindsOf(scene, "low").has("below"), "low wall inside the region must not stay BELOW");
  });

  await t("the region only moves the plane inside itself: the other wall keeps its own band", async () => {
    const scene = await gen.generatePlanScene(viewDef());
    assert.ok(kindsOf(scene, "high").has("overhead"), "the wall outside the region must keep the view's plane, saw " + [...kindsOf(scene, "high")]);
  });

  await t("a region cutting at 2.0 m brings an element above the view's cut plane into the cut", async () => {
    clearRegions();
    regions.addRegion({
      viewId: "view-plan-region-test", type: "plan-region", cutPlane: 2.0,
      boundary: [[-1, -5], [5, -5], [5, -7], [-1, -7]], // y = -worldZ, so z from 5 to 7 around the high wall
      lineWeightMm: 0.35, lineColor: "#7c3aed",
    });
    const scene = await gen.generatePlanScene(viewDef());
    assert.ok(kindsOf(scene, "high").has("cut"), "high wall inside a 2.0 m region should be CUT, saw " + [...kindsOf(scene, "high")]);
  });

  await t("a filled or masking region never moves a cut plane", async () => {
    clearRegions();
    regions.addRegion({
      viewId: "view-plan-region-test", type: "filled", pattern: "ANSI31", patternScale: 1,
      boundary: [[-1, 1], [5, 1], [5, -1], [-1, -1]],
      lineWeightMm: 0.35, lineColor: "#1f2937",
    });
    const scene = await gen.generatePlanScene(viewDef());
    assert.ok(kindsOf(scene, "low").has("below"), "a filled region must not cut anything, saw " + [...kindsOf(scene, "low")]);
    assert.strictEqual(regions.cutPlaneRegionsForView("view-plan-region-test").length, 0, "a filled region is not a cut-plane region");
  });

  await t("a plan region draws its boundary and nothing else (no mask, no hatch)", async () => {
    clearRegions();
    regions.addRegion({
      viewId: "view-plan-region-test", type: "plan-region", cutPlane: 0.3,
      boundary: [[-1, 1], [5, 1], [5, -1], [-1, -1]],
      lineWeightMm: 0.35, lineColor: "#7c3aed",
    });
    const ents = regions.regionsToEntities("view-plan-region-test", 1);
    assert.strictEqual(ents.length, 1);
    assert.strictEqual(ents[0].maskOpacity, undefined, "a plan region must not mask");
    assert.strictEqual(ents[0].patternLines, undefined, "a plan region must not hatch");
    assert.strictEqual(ents[0].points.length, 4);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
})();
