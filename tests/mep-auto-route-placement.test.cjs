/**
 * tests/mep-auto-route-placement.test.cjs
 *
 * A command that says "Route complete" has to have placed the run.
 *
 * The Systems ribbon's Auto-Route… and the Fab Parts panel's MEP Auto-Route…
 * both compute a route with mep.route(). Only the panel placed the legs, so
 * the ribbon button announced a completed route over a model it had not
 * touched - found on the served build, where the element count did not change
 * and the store held no duct after the toast. The placement now lives in one
 * exported function (placeRouteResult) that both commands call.
 *
 * Pinned at source level, the house pattern for modules that need the whole
 * app context: the placement loop must live in placeRouteResult, the ribbon
 * must call it, and the ribbon must not print the success message itself.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const fab = read("src/features/mep-fabrication.ts");
const ribbon = read("src/shell/ribbon.ts");

test("the placement loop lives in one exported function", () => {
  assert.ok(fab.includes("export async function placeRouteResult("), "placeRouteResult is exported");
  const body = fab.slice(fab.indexOf("export async function placeRouteResult("));
  assert.ok(body.includes("await addLinearElement("), "it calls addLinearElement");
  assert.ok(body.includes("Route complete:"), "and only it reports the completed route");
});

test("the Fab Parts command places its run through that function", () => {
  assert.ok(/void placeRouteResult\(result\);/.test(fab), "openAutoRouteModal hands the result to the placement function");
});

test("the ribbon Auto-Route command places the run instead of only reporting it", () => {
  const at = ribbon.indexOf('b("duct", "Auto-Route…"');
  assert.ok(at > 0, "the Auto-Route… command is still there");
  const block = ribbon.slice(at, at + 4200);
  assert.ok(block.includes('import("../features/mep-fabrication")'), "it loads the placement path");
  assert.ok(block.includes("await placeRouteResult(result)"), "and places the legs it computed");
  assert.ok(!/toast\(`Route complete: \$\{result\.legs\.length\} legs/.test(block),
    "it no longer prints the completion message itself");
});

test("a route with nothing placeable says so instead of claiming success", () => {
  const body = fab.slice(fab.indexOf("export async function placeRouteResult("));
  assert.ok(body.includes("Route computed but not placed"), "all-vertical routes are reported honestly");
  assert.ok(body.includes("Route placement failed after ${placed} of ${result.legs.length}"), "a partial failure names how much landed");
  assert.ok(body.includes("if (placed === 0)"), "the success toast is gated on at least one placed leg");
});

test("the completion message shows the run's friction, not only its length", () => {
  const body = fab.slice(fab.indexOf("export async function placeRouteResult("));
  assert.ok(body.includes("result.friction"), "it reads the friction the route computed");
  assert.ok(/friction \$\{drop\}/.test(body) || body.includes("friction ${drop}"), "the toast appends the friction");
  assert.ok(body.includes("Pa/m"), "the rate is in pascals per metre");
  // Ducts report pascals, pipes bar: the unit follows the system.
  assert.ok(body.includes('result.system.endsWith("-air")'), "the unit follows the system");
});

console.log(`\nmep-auto-route-placement: ${passed} passed`);
