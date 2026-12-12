/**
 * A plan opened onto a model that is still settling must not keep footprints.
 *
 * Measured on index-CvYfJHxd.js, clean project, small.ifc: plan opened first then
 * file dropped gives 42 fragments / 5766 segments / 1386 poche polygons; file
 * imported first then plan opened gives 42 fragments / 168 segments / 0 polygons.
 * 168 is 4 per fragment - the bounding-box footprint the generator emits when
 * every item answers "no triangles". The panel generates once on open, so the
 * wrong picture is what stays on screen.
 *
 * These assertions pin the retry and its bound: the counter comes from the
 * generator's own fallback branch, the panel asks again only while the plan is
 * visible, and it stops after a fixed number of attempts instead of looping.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const gen = rd("src/modules/drawings/plan-generator.ts");
const types = rd("src/modules/drawings/plan-types.ts");
const panel = rd("src/features/plan-view-panel.ts");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const at = (s, needle) => { const i = s.indexOf(needle); assert.ok(i >= 0, "missing: " + needle); return i; };

t("the generator counts the items that fell back to a footprint", () => {
  const fb = at(gen, "// Fallback — footprint of the bounding box");
  const before = gen.slice(Math.max(0, fb - 500), fb);
  assert.ok(/fragmentNoGeometry\+\+;/.test(before), "counted in the null branch, before the footprint");
  assert.ok(/fragmentNoGeometry,/.test(gen), "reported in the stats object");
  assert.ok(/fragmentNoGeometry\?: number;/.test(types), "declared on the stats type");
});

t("the panel asks again when a pass produced footprints", () => {
  const call = at(panel, "scheduleGeometryRetry(plan);");
  const render = panel.indexOf("renderPlan(plan);", call - 400);
  assert.ok(render > 0 && render < call, "scheduled after the plan is rendered, not before");
  const fn = at(panel, "function scheduleGeometryRetry(plan: PlanView): void {");
  const body = panel.slice(fn, fn + 900);
  assert.ok(/plan\.stats\?\.fragmentNoGeometry/.test(body), "keyed on the footprint count");
  assert.ok(/isPlanViewVisible\(\)/.test(body), "never retries with the panel closed");
  assert.ok(/void regenerate\(\);/.test(body), "asks the same regenerate path");
});

t("the retry is bounded and resets on a good pass", () => {
  const fn = at(panel, "function scheduleGeometryRetry(plan: PlanView): void {");
  const body = panel.slice(fn, fn + 900);
  assert.ok(/GEOMETRY_RETRY_LIMIT/.test(body), "a limit exists");
  assert.ok(/geometryRetries >= GEOMETRY_RETRY_LIMIT/.test(body), "and is enforced");
  assert.ok(/geometryRetries = 0;/.test(body), "reset when the pass has geometry");
  const decl = panel.slice(at(panel, "const GEOMETRY_RETRY_LIMIT"), at(panel, "const GEOMETRY_RETRY_LIMIT") + 60);
  const limit = Number((decl.match(/=\s*(\d+)/) || [])[1]);
  assert.ok(limit > 0 && limit <= 6, `bounded (${limit})`);
});

console.log(`\nplan-geometry-retry: ${n} passed, 0 failed`);
