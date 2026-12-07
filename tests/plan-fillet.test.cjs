const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-plan-fillet-"));
execFileSync("npx", ["tsc", "--rootDir", "src", "--outDir", out, "--module", "commonjs", "--target", "ES2022", "--skipLibCheck", "--noCheck", ...(process.env.TSC_IGNORE_CONFIG ? ["--ignoreConfig"] : []), "src/modules/plan/plan-fillet.ts", "src/modules/plan/plan-commands.ts"], { stdio: "inherit" });
const F = require(path.join(out, "modules/plan/plan-fillet.js"));
const C = require(path.join(out, "modules/plan/plan-commands.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// 90-degree corner: wall A (0,0)->(5,0), wall B (5,-2)->(5,3); lines cross
// at (5,0) = A's end. Picks on the kept parts, radius 1.
const corner = () => F.planFilletTwoLines(
  { ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 },
  { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 },
  1,
);

t("command table: FILLET / FI resolves to the fillet tool", () => {
  assert.strictEqual(C.resolveCommand("FILLET").command.tool, "fillet");
  assert.strictEqual(C.resolveCommand("fi").command.name, "FILLET");
  assert.strictEqual(C.resolveCommand("fillet").command.group, "Modify");
});

t("right angle: tangent points at distance r from the corner, correct ends move", () => {
  const r = corner();
  assert.ok(r.ok, r.reason);
  near(r.tanA.x, 4); near(r.tanA.z, 0);
  near(r.tanB.x, 5); near(r.tanB.z, 1);
  assert.strictEqual(r.moveA, "end");
  assert.strictEqual(r.moveB, "start");
});

t("right angle: the stored arc wall renders the true fillet arc", () => {
  const r = corner();
  assert.ok(r.ok, r.reason);
  const { sx, sz, ex, ez, arcHeight } = r.arc;
  const L = Math.hypot(ex - sx, ez - sz);
  const h = Math.abs(arcHeight);
  // Sagitta formula must give the typed radius back.
  const R = (h * h + (L / 2) * (L / 2)) / (2 * h);
  near(R, 1, 1e-9);
  // Rebuild the rendered circle (authoring convention: apex on the stored
  // chord, endpoints shifted h toward -sign * local y) and check it passes
  // through BOTH tangent points at radius r.
  const mx = (sx + ex) / 2, mz = (sz + ez) / 2;
  const dl = Math.hypot(ex - sx, ez - sz);
  const nx = (ez - sz) / dl, nz = -(ex - sx) / dl; // local +y
  const sgn = Math.sign(arcHeight);
  const ccx = mx - sgn * R * nx, ccz = mz - sgn * R * nz;
  near(Math.hypot(r.tanA.x - ccx, r.tanA.z - ccz), R, 1e-9);
  near(Math.hypot(r.tanB.x - ccx, r.tanB.z - ccz), R, 1e-9);
  // The arc bulges AWAY from the corner (5,0): apex is the stored chord
  // midpoint; it must sit past the tangent-point chord, opposite the corner.
  const tx = (r.tanA.x + r.tanB.x) / 2, tz = (r.tanA.z + r.tanB.z) / 2;
  const toApex = (mx - tx) * (tx - 5) + (mz - tz) * (tz - 0);
  assert.ok(toApex > 0, "apex must be on the far side of the chord from the corner");
});

t("pick side selects which ends move", () => {
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 },
    { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: -1 },
    1,
  );
  assert.ok(r.ok, r.reason);
  assert.strictEqual(r.moveA, "end");
  assert.strictEqual(r.moveB, "end");
  near(r.tanB.z, -1);
});

t("obtuse wedge: tangent length r / tan(alpha/2)", () => {
  // Wall B at 45 degrees through (5,0): alpha on the picked sides = 135 deg.
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 },
    { ax: 3, az: -2, bx: 7, bz: 2, pickX: 6, pickZ: 1 },
    1,
  );
  assert.ok(r.ok, r.reason);
  const tan = 1 / Math.tan((3 * Math.PI / 4) / 2);
  near(Math.hypot(r.tanA.x - 5, r.tanA.z - 0), tan, 1e-9);
});

t("walls that do not touch yet: the corner-side end extends to the tangent point", () => {
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 3, bz: 0, pickX: 2, pickZ: 0 },
    { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 },
    1,
  );
  assert.ok(r.ok, r.reason);
  near(r.tanA.x, 4); // beyond A's drawn end (3) — extended, not rejected
  assert.strictEqual(r.moveA, "end");
});

t("parallel walls are rejected, not faked", () => {
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 },
    { ax: 0, az: 2, bx: 5, bz: 2, pickX: 2, pickZ: 2 },
    1,
  );
  assert.ok(!r.ok);
  assert.match(r.reason, /[Pp]arallel/);
});

t("radius that would consume a wall is rejected", () => {
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 2, bz: 0, pickX: 0.5, pickZ: 0 },
    { ax: 2, az: -1, bx: 2, bz: 3, pickX: 2, pickZ: 2 },
    5,
  );
  assert.ok(!r.ok);
  assert.match(r.reason, /too large/);
});

t("zero / negative radius and too-small radius are rejected with a reason", () => {
  assert.ok(!F.planFilletTwoLines({ ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 }, { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 }, 0).ok);
  assert.ok(!F.planFilletTwoLines({ ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 }, { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 }, -1).ok);
  const tiny = F.planFilletTwoLines({ ax: 0, az: 0, bx: 5, bz: 0, pickX: 2, pickZ: 0 }, { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 }, 0.1);
  assert.ok(!tiny.ok);
  assert.match(tiny.reason, /too small/);
});

t("a pick on the corner itself is rejected", () => {
  const r = F.planFilletTwoLines(
    { ax: 0, az: 0, bx: 5, bz: 0, pickX: 5, pickZ: 0 },
    { ax: 5, az: -2, bx: 5, bz: 3, pickX: 5, pickZ: 2 },
    1,
  );
  assert.ok(!r.ok);
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
