/**
 * Darcy-Weisbach friction for MEP runs.
 *
 * The router used to estimate pressure drop as v^2/16 per metre for ducts and
 * v^2/10000 for pipes - no diameter, no roughness, no fluid. These cases pin the
 * standard calculation that replaces it: the hydraulic diameter, the Reynolds
 * number, the Colebrook-White friction factor (exact 64/Re in the laminar
 * regime), and Darcy-Weisbach itself.
 *
 * Run: node tests/mep-friction.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name} :: ${e.message}`); process.exitCode = 1; }
};
const near = (a, b, tol, what = "") => {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`${what} expected ${b} +/- ${tol}, got ${a}`);
};
const ok = (cond, msg) => { if (!cond) throw new Error(msg || "assertion failed"); };

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "friction-"));
try {
  execSync(`npx tsc src/modules/mep/friction.ts --outDir ${out} --rootDir src --module commonjs --target es2020 --strict --skipLibCheck`, { cwd: root, stdio: "pipe" });
  const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
  const F = require(find(out, "friction.js"));

  t("a square duct's hydraulic diameter is its side", () => {
    near(F.hydraulicDiameter(0.35, 0.35), 0.35, 1e-9, "D_h");
  });

  t("a rectangular duct's hydraulic diameter is 2ab/(a+b)", () => {
    // 0.6 x 0.4 -> 2*0.6*0.4/1.0 = 0.48
    near(F.hydraulicDiameter(0.6, 0.4), 0.48, 1e-9, "D_h");
  });

  t("the friction factor satisfies Colebrook-White", () => {
    for (const [re, relRough] of [[4e4, 7.5e-4], [9.5e4, 4.3e-4], [5e5, 1e-4], [2e6, 2e-3]]) {
      const { f, laminar } = F.frictionFactor(re, relRough);
      ok(!laminar, "turbulent branch expected");
      const residual = F.colebrookResidual(re, relRough, f);
      ok(Math.abs(residual) < 1e-6, `Colebrook residual ${residual} at Re=${re}`);
      ok(f > 0.005 && f < 0.1, `f ${f} outside the physical band at Re=${re}`);
    }
  });

  t("the Swamee-Jain start is within 1.5% of the Colebrook answer", () => {
    for (const [re, relRough] of [[4e4, 7.5e-4], [9.5e4, 4.3e-4], [3e5, 1e-3]]) {
      const start = F.swameeJain(re, relRough);
      const { f } = F.frictionFactor(re, relRough);
      ok(Math.abs(start - f) / f < 0.015, `Swamee-Jain ${start} vs Colebrook ${f} at Re=${re}`);
    }
  });

  t("laminar flow uses f = 64/Re exactly", () => {
    const { f, laminar } = F.frictionFactor(1500, 1e-3);
    ok(laminar, "laminar branch expected below 2300");
    near(f, 64 / 1500, 1e-12, "f");
  });

  t("a 0.35 m square duct at 4.08 m/s gives the hand-computed drop", () => {
    // D_h 0.35, Re = 1.204*4.08*0.35/1.81e-5 = 94 990, eps/D = 4.29e-4,
    // f ~ 0.0202, dp/L = f*rho*v^2/(2 D_h) ~ 0.573 Pa/m.
    const r = F.frictionLoss({ kind: "duct", width: 0.35, height: 0.35, velocity: 4.08 });
    near(r.hydraulicDiameter, 0.35, 1e-9, "D_h");
    near(r.reynolds, 94990, 300, "Re");
    near(r.frictionFactor, 0.0202, 0.0008, "f");
    near(r.pascalsPerMetre, 0.573, 0.03, "Pa/m");
    ok(!r.laminar, "turbulent");
  });

  t("pressure drop grows with the square of velocity at a fixed size", () => {
    const slow = F.frictionLoss({ kind: "duct", width: 0.4, height: 0.4, velocity: 3 }).pascalsPerMetre;
    const fast = F.frictionLoss({ kind: "duct", width: 0.4, height: 0.4, velocity: 6 }).pascalsPerMetre;
    // f falls slightly with Re, so the ratio is just under 4.
    ok(fast / slow > 3.6 && fast / slow < 4.05, `ratio ${fast / slow}`);
  });

  t("a bigger duct drops less at the same flow", () => {
    const small = F.frictionLoss({ kind: "duct", width: 0.3, height: 0.3, velocity: 5 }).pascalsPerMetre;
    const large = F.frictionLoss({ kind: "duct", width: 0.6, height: 0.6, velocity: 5 }).pascalsPerMetre;
    ok(large < small / 2, `large ${large} vs small ${small}`);
  });

  t("a water pipe reports bar per metre as well as pascals", () => {
    const r = F.frictionLoss({ kind: "pipe", width: 0.05, velocity: 1.5 });
    ok(r.reynolds > 2300, `Re ${r.reynolds} should be turbulent`);
    ok(r.pascalsPerMetre > 0, "positive drop");
    near(r.barPerMetre, r.pascalsPerMetre / 1e5, 1e-12, "bar/m");
    // A 50 mm water pipe at 1.5 m/s is roughly 300-600 Pa/m in steel.
    ok(r.pascalsPerMetre > 150 && r.pascalsPerMetre < 900, `Pa/m ${r.pascalsPerMetre}`);
  });

  t("a rougher duct drops more than a smooth one", () => {
    const smooth = F.frictionLoss({ kind: "duct", width: 0.4, height: 0.4, velocity: 5, roughness: 0.05e-3 }).pascalsPerMetre;
    const rough = F.frictionLoss({ kind: "duct", width: 0.4, height: 0.4, velocity: 5, roughness: 0.9e-3 }).pascalsPerMetre;
    ok(rough > smooth * 1.2, `rough ${rough} vs smooth ${smooth}`);
  });

  t("zero velocity or zero size is a zero drop, not NaN", () => {
    const a = F.frictionLoss({ kind: "duct", width: 0.4, height: 0.4, velocity: 0 });
    const b = F.frictionLoss({ kind: "pipe", width: 0, velocity: 2 });
    ok(a.pascalsPerMetre === 0 && b.pascalsPerMetre === 0, "zero drop expected");
    ok(Number.isFinite(a.pascalsPerMetre) && Number.isFinite(b.pascalsPerMetre), "no NaN");
  });
} finally {
  try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ }
}
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
