/**
 * tests/mep-router.test.cjs
 *
 * Unit tests for the MEP auto-routing module.
 *
 * Approach: write a minimal tsconfig.json that includes only the mep/
 * directory + compile to CommonJS in a temp dir. Then require() the
 * compiled output and run the tests.
 *
 * Run: `node tests/mep-router.test.cjs`
 */

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

let pass = 0;
let fail = 0;

function t(name, fn) {
  try {
    fn();
    console.log(`  PASS ${name}`);
    pass++;
  } catch (e) {
    console.error(`  FAIL ${name}`);
    console.error(`    ${e.message}`);
    fail++;
  }
}

function near(a, b, tol = 0.001) {
  if (Math.abs(a - b) > tol) {
    throw new Error(`Expected ${a} ~ ${b} (tol ${tol})`);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

const repoRoot = path.resolve(__dirname, "..");
const tmpOut = path.join(os.tmpdir(), "obs-mep-test-" + Date.now());

try {
  fs.mkdirSync(tmpOut, { recursive: true });

  // Write a minimal tsconfig that includes ONLY the pure mep files
  // (types.ts, sizing.ts, router.ts - no ctx/window imports).
  // Skip index.ts because it pulls in the full ServiceMap which transitively
  // imports clash-worker-client.ts (which uses import.meta).
  const tsconfigPath = path.join(tmpOut, "tsconfig-mep.json");
  fs.writeFileSync(tsconfigPath, JSON.stringify({
    compilerOptions: {
      target: "ES2022",
      module: "commonjs",
      moduleResolution: "node",
      strict: true,
      skipLibCheck: true,
      esModuleInterop: true,
      outDir: tmpOut,
      rootDir: path.join(repoRoot, "src"),
    },
    include: [
      path.join(repoRoot, "src/modules/mep/types.ts"),
      path.join(repoRoot, "src/modules/mep/sizing.ts"),
      path.join(repoRoot, "src/modules/mep/router.ts"),
    ],
  }, null, 2));

  execSync(`npx tsc -p "${tsconfigPath}"`, { cwd: repoRoot, stdio: "pipe" });

  const mepRouter = require(path.join(tmpOut, "modules/mep/router.js"));
  const mepSizing = require(path.join(tmpOut, "modules/mep/sizing.js"));
  const mepTypes = require(path.join(tmpOut, "modules/mep/types.js"));

  console.log("\n=== MEP Auto-Routing tests ===\n");

  // ─── Sizing tests ──────────────────────────────────────────────────────

  console.log("Sizing (ASHRAE rules):");

  t("sizeDuct picks the smallest standard size for low flow", () => {
    const r = mepSizing.sizeForSystem("supply-air", 0.1, 4.5);
    assert(r.size.thickness >= 0.1, "width too small");
    assert(r.size.height >= 0.1, "height too small");
    assert(r.size.area >= 0.0222, "area too small");
    near(r.size.velocity, 0.1 / r.size.area, 0.01);
  });

  t("sizeDuct escalates to larger size for high flow", () => {
    const r = mepSizing.sizeForSystem("supply-air", 1.0, 4.5);
    // 1.0 m^3/s at 4.5 m/s = 0.222 m^2 required.
    // Sizing picks 0.45 x 0.5 = 0.225 m^2 (or similar).
    assert(r.size.area >= 0.222, "area too small");
    assert(r.size.thickness >= 0.4, "expected larger duct");
  });

  t("sizePipe picks the smallest DN for low flow", () => {
    const r = mepSizing.sizeForSystem("domestic-cold", 0.5, 1.5);
    assert(r.size.thickness >= 0.02, "diameter too small");
    assert(r.size.area >= 0.000333, "area too small");
  });

  t("sizePipe escalates to larger DN for high flow", () => {
    const r = mepSizing.sizeForSystem("chilled-water", 50, 2.0);
    assert(r.size.thickness >= 0.15, "expected larger pipe");
    assert(r.size.area >= 0.025, "area too small");
  });

  t("validateSize warns when velocity exceeds max", () => {
    const size = {
      thickness: 0.1, height: 0.1, area: 0.01,
      velocity: 8.0, rule: "test",
    };
    const warnings = mepSizing.validateSize(size, "supply-air");
    assert(warnings.length > 0, "expected warnings");
    assert(/exceeds/.test(warnings[0]), "expected 'exceeds' in warning");
  });

  t("validateSize passes when velocity is below max", () => {
    const size = {
      thickness: 0.3, height: 0.3, area: 0.09,
      velocity: 3.0, rule: "test",
    };
    const warnings = mepSizing.validateSize(size, "supply-air");
    assert(warnings.length === 0, "expected no warnings, got: " + JSON.stringify(warnings));
  });

  // ─── Routing tests ─────────────────────────────────────────────────────

  console.log("\nRouting (A* over 3D voxel grid):");

  t("routeSimple finds a straight-line path with no obstacles", () => {
    const r = mepRouter.routeSimple(
      { x: 0, y: 2.7, z: 0 },
      { x: 5, y: 2.7, z: 0 },
      "supply-air",
      0.5,
    );
    assert(r !== null, "expected route");
    assert(r.legs.length >= 1, "expected at least 1 leg");
    near(r.totalLength, 5.0, 0.5);
    assert(r.bendCount === 0, "expected 0 bends on straight path, got " + r.bendCount);
  });

  t("routeSimple finds an L-shaped path around an obstacle", () => {
    const obstacle = {
      min: { x: 2, y: 2.0, z: -1 },
      max: { x: 3, y: 3.4, z: 1 },
    };
    const r = mepRouter.routeSimple(
      { x: 0, y: 2.7, z: 0 },
      { x: 5, y: 2.7, z: 0 },
      "supply-air",
      0.5,
      [obstacle],
    );
    assert(r !== null, "expected route");
    assert(r.bendCount >= 1, "expected at least 1 bend to go around obstacle");
    assert(r.totalLength > 5.0, "expected path longer than straight line");
  });

  t("the picker offers every system the router can place", () => {
    // The Auto-Route picker was a hand-written list of 8 systems while
    // elementTypeFor() could place 16, so exhaust air, outside air, domestic hot
    // water, sanitary, condensate, sprinkler and both medical gases could not be
    // routed from the ribbon - the form sent an empty system and placement
    // answered "This system () has no linear element type to place".
    const { ROUTABLE_SYSTEMS, elementTypeFor } = mepTypes;
    const ids = ROUTABLE_SYSTEMS.map((s) => s.id);
    assert(new Set(ids).size === ids.length, "a system must not be listed twice");
    for (const sys of ids) assert(elementTypeFor(sys), `${sys} must have a linear element type`);
    const placcable = ["supply-air", "return-air", "exhaust-air", "outside-air", "chilled-water", "hot-water",
      "domestic-cold", "domestic-hot", "sanitary", "condensate", "gas", "sprinkler",
      "medical-vacuum", "medical-oxygen", "cable-tray", "conduit"];
    for (const sys of placcable) {
      assert(ids.includes(sys), `${sys} can be placed but the picker cannot reach it`);
    }
    for (const sys of placcable) assert(elementTypeFor(sys), `${sys} must resolve to an element type`);
  });

  t("the Auto-Route picker is built from the router's list", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "src/shell/ribbon.ts"), "utf8");
    assert(/options: ROUTABLE_SYSTEMS\.map\(/.test(src),
      "the picker must be built from ROUTABLE_SYSTEMS, not a hand-written array that can drift");
  });

  t("a 10 m diagonal routes instead of failing on the search budget", () => {
    // The old flat 5000-step budget could not reach the end of a 56-voxel span,
    // so the ribbon said "No route found" over an empty corridor. The budget now
    // scales with the span; this route needs ~12 000 steps and must come back
    // with the two legs and one bend the geometry implies.
    const r = mepRouter.route({
      start: { x: 0, y: 2.7, z: 0 },
      end: { x: 8, y: 2.7, z: 6 },
      system: "supply-air",
      flowRate: 0.5,
    });
    assert(r !== null, "expected a route for a clear 8,6 diagonal");
    assert(r.legs.length === 2, "expected 2 legs, got " + r.legs.length);
    assert(r.bendCount === 1, "expected 1 bend, got " + r.bendCount);
    near(r.totalLength, 14, 0.3);
  });

  t("the search budget scales with the span and keeps its floor and ceiling", () => {
    const budget = mepRouter.routeSearchBudget;
    assert(budget([0, 11, 0], [32, 11, 24]) > 5000, "a 56-voxel span must exceed the old flat budget");
    assert(budget([0, 11, 0], [4, 11, 0]) === 5000, "a short span keeps the 5000 floor");
    assert(budget([0, 11, 0], [2000, 11, 2000]) === 60000, "a huge span stops at the 60000 ceiling");
    assert(budget([0, 11, 0], [32, 11, 24], 777) === 777, "an explicit request wins");
  });

  t("a route's pressure drop is Darcy-Weisbach, not a v^2 rule of thumb", () => {
    const r = mepRouter.route({
      start: { x: 0, y: 2.7, z: 0 },
      end: { x: 12, y: 2.7, z: 0 },
      system: "supply-air",
      flowRate: 0.5,
    });
    assert(r !== null, "expected a route");
    assert(r.friction, "the result must carry the friction calculation behind pressureDrop");
    near(r.friction.pascalsPerMetre * r.totalLength, r.pressureDrop, 0.5);
    // 0.35 m square duct at 4.08 m/s: hydraulic diameter 0.35, f around 0.02,
    // about 0.57 Pa/m - the old rule of thumb gave 1.04 Pa/m.
    near(r.friction.hydraulicDiameter, 0.35, 0.02);
    assert(r.friction.factor > 0.015 && r.friction.factor < 0.03, "f " + r.friction.factor);
    assert(r.friction.pascalsPerMetre > 0.4 && r.friction.pascalsPerMetre < 0.8, "Pa/m " + r.friction.pascalsPerMetre);
    assert(r.friction.reynolds > 50000, "Re " + r.friction.reynolds);
    assert(r.friction.straightRunOnly === true, "fitting losses are excluded and the result must say so");
  });

  t("routeSimple respects via waypoints", () => {
    const r = mepRouter.route({
      start: { x: 0, y: 2.7, z: 0 },
      end: { x: 5, y: 2.7, z: 5 },
      system: "supply-air",
      flowRate: 0.5,
      via: [{ x: 2.5, y: 2.7, z: 2.5 }],
    });
    assert(r !== null, "expected route");
    assert(r.legs.length >= 2, "expected at least 2 legs with via waypoint, got " + (r ? r.legs.length : 0));
  });

  t("route includes sized dimensions in result", () => {
    const r = mepRouter.routeSimple(
      { x: 0, y: 2.7, z: 0 },
      { x: 3, y: 2.7, z: 0 },
      "supply-air",
      0.5,
    );
    assert(r !== null, "expected route");
    assert(typeof r.size.thickness === "number", "expected thickness");
    assert(typeof r.size.height === "number", "expected height");
    assert(typeof r.size.velocity === "number", "expected velocity");
    assert(r.size.thickness > 0, "expected positive thickness");
  });

  t("routeSimple respects voxelSize parameter", () => {
    const r1 = mepRouter.routeSimple(
      { x: 0, y: 2.7, z: 0 },
      { x: 2, y: 2.7, z: 0 },
      "supply-air",
      0.5,
    );
    const r2 = mepRouter.route({
      start: { x: 0, y: 2.7, z: 0 },
      end: { x: 2, y: 2.7, z: 0 },
      system: "supply-air",
      flowRate: 0.5,
      voxelSize: 0.5,
    });
    assert(r1 !== null && r2 !== null, "expected both routes");
    assert(r1.voxelSize === 0.25, "expected default voxel size");
    assert(r2.voxelSize === 0.5, "expected 0.5 voxel size");
  });

  console.log(`\n=== Result: ${pass} passed, ${fail} failed ===\n`);
  process.exitCode = fail > 0 ? 1 : 0;

} catch (e) {
  console.error("Test setup failed:", e.message);
  console.error(e.stack);
  process.exitCode = 2;
} finally {
  try {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  } catch { /* */ }
}
