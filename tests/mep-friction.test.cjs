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

  t("reproduces the published Loop BIM worked example", () => {
    // tools.loopbim.com.au/mechanical/duct-friction-loss, "Worked example":
    // 1,000 L/s through 20 m of 600 x 400 mm galvanised duct. Published values:
    // velocity 4.167 m/s, Reynolds 132,450, Darcy factor 0.01809, friction rate
    // 0.3925 Pa/m, total loss 7.851 Pa. Air taken as 1.2 kg/m3 (the guide's value),
    // mu 1.81e-5, and roughness 0.09 mm - ASHRAE's galvanised value, which is what
    // reproduces the guide's own 0.01809 factor (0.15 mm, the EN table value, gives
    // 0.01874 and is the default here).
    const width = 0.6, height = 0.4, flow = 1.0, length = 20;
    const velocity = flow / (width * height);
    near(velocity, 4.167, 0.001, "velocity");
    const r = F.frictionLoss({ kind: "duct", width, height, velocity, density: 1.2, viscosity: 1.81e-5, roughness: 0.09e-3 });
    near(r.hydraulicDiameter, 0.48, 1e-9, "D_h");
    ok(Math.abs(r.reynolds - 132450) / 132450 < 0.005, `Re ${r.reynolds} vs published 132450`);
    ok(Math.abs(r.frictionFactor - 0.01809) / 0.01809 < 0.01, `f ${r.frictionFactor} vs published 0.01809`);
    ok(Math.abs(r.pascalsPerMetre - 0.3925) / 0.3925 < 0.01, `Pa/m ${r.pascalsPerMetre} vs published 0.3925`);
    ok(Math.abs(r.pascalsPerMetre * length - 7.851) / 7.851 < 0.01, `total ${r.pascalsPerMetre * length} vs published 7.851`);
  });

  t("reproduces ASHRAE Duct Systems Design Guide Example 1-4", () => {
    // ASHRAE, Duct Systems Design Guide (2020), Chapter 1, Example 1-4:
    // "Determine the friction loss of 20 ft of 22 in. diameter spiral round duct
    // with 10 ft joints at an airflow rate of 5000 cfm for Denver, Colorado, with
    // an elevation of 5400 ft above sea level." The guide states its own inputs -
    // rho 0.061 lbm/ft3, mu 0.000734 lbm/(ft min), eps 0.0003 ft - and its own
    // answers: V 1894 fpm, Re 2.89e5, f 0.0160, velocity pressure 0.18 in. of
    // water, and 0.03 in. of water over the 20 ft.
    //
    // SI conversions of exactly those inputs (1 in. = 0.0254 m, 1 ft = 0.3048 m,
    // 1 lbm/ft3 = 16.01846 kg/m3, 1 lbm/(ft min) = 0.0248028 Pa s):
    const diameter = 22 * 0.0254;          // 0.5588 m
    const velocity = 1894 * 0.00508;       // 9.6215 m/s
    const density = 0.061 * 16.01846;      // 0.97713 kg/m3
    const viscosity = 0.000734 * 0.0248028; // 1.8205e-5 Pa s
    const roughness = 0.0003 * 0.3048;     // 9.144e-5 m
    const length = 20 * 0.3048;            // 6.096 m
    const inWg = 249.089;                  // Pa per inch of water at 4 C
    // A round duct's hydraulic diameter is its diameter; the model's rectangular
    // section is given the same 0.5588 m both ways, which has the same D_h.
    const r = F.frictionLoss({ kind: "duct", width: diameter, height: diameter, velocity, density, viscosity, roughness });
    near(r.hydraulicDiameter, 0.5588, 1e-4, "D_h");
    ok(Math.abs(r.reynolds - 2.89e5) / 2.89e5 < 0.01, `Re ${Math.round(r.reynolds)} vs published 2.89e5`);
    ok(Math.abs(r.frictionFactor - 0.0160) / 0.0160 < 0.02, `f ${r.frictionFactor.toFixed(5)} vs published 0.0160`);
    const pv = density * velocity * velocity / 2;
    ok(Math.abs(pv / inWg - 0.18) < 0.005, `velocity pressure ${(pv / inWg).toFixed(3)} in. wg vs published 0.18`);
    const totalInWg = (r.pascalsPerMetre * length) / inWg;
    ok(Math.abs(totalInWg - 0.03) < 0.005, `total ${totalInWg.toFixed(4)} in. wg vs published 0.03`);
    // The same drop as the guide's own Darcy line: 12 f L / D_h * pv, in in. wg.
    const guideLine = (12 * 0.0160 * 20 / 22) * 0.18;
    ok(Math.abs(totalInWg - guideLine) / guideLine < 0.05, `module ${totalInWg.toFixed(4)} vs the guide's line ${guideLine.toFixed(4)} in. wg`);
  });

  t("reproduces the published Utilities Bunker steel-pipe worked example", () => {
    // utilitiesbunker.com/tools/pipe-pressure-drop-calculator, "Worked Example":
    // water through 100 m of 50 mm steel pipe at 5 L/s, 20 C (998.2 kg/m3,
    // 1.0016 mPa s). Published: v 2.546 m/s, Re 126,892, eps/D 0.0009,
    // f 0.02135, dp 138.2 kPa over the 100 m (1.382 bar, head 14.12 m).
    const diameter = 0.05, flow = 0.005, length = 100;
    const velocity = flow / (Math.PI * diameter * diameter / 4);
    near(velocity, 2.546, 0.002, "velocity");
    const r = F.frictionLoss({ kind: "pipe", width: diameter, velocity, density: 998.2, viscosity: 1.0016e-3, roughness: 0.045e-3 });
    ok(Math.abs(r.reynolds - 126892) / 126892 < 0.002, `Re ${r.reynolds} vs published 126892`);
    near(r.relativeRoughness, 0.0009, 1e-6, "eps/D");
    ok(Math.abs(r.frictionFactor - 0.02135) / 0.02135 < 0.01, `f ${r.frictionFactor} vs published 0.02135`);
    const totalKpa = (r.pascalsPerMetre * length) / 1000;
    ok(Math.abs(totalKpa - 138.2) / 138.2 < 0.01, `total ${totalKpa} kPa vs published 138.2`);
    ok(Math.abs(r.barPerMetre * length - 1.382) / 1.382 < 0.01, `bar ${r.barPerMetre * length} vs published 1.382`);
  });

  t("reproduces the published Utilities Bunker copper-pipe worked example", () => {
    // Same page, second example: 20 L/min in 15 m of 20 mm bore copper.
    // Published: v 1.061 m/s, Re 21,149, f 0.02570, dp 10.83 kPa over the run.
    const diameter = 0.02, flow = 20 / 60000, length = 15;
    const velocity = flow / (Math.PI * diameter * diameter / 4);
    near(velocity, 1.061, 0.002, "velocity");
    const r = F.frictionLoss({ kind: "pipe", width: diameter, velocity, density: 998.2, viscosity: 1.0016e-3, roughness: 0.0015e-3 });
    ok(Math.abs(r.reynolds - 21149) / 21149 < 0.005, `Re ${r.reynolds} vs published 21149`);
    ok(Math.abs(r.frictionFactor - 0.0257) / 0.0257 < 0.01, `f ${r.frictionFactor} vs published 0.02570`);
    const totalKpa = (r.pascalsPerMetre * length) / 1000;
    ok(Math.abs(totalKpa - 10.83) / 10.83 < 0.02, `total ${totalKpa} kPa vs published 10.83`);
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
