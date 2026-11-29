/* Fitting arm audit (fitting-arms.ts): report-only checks on fittings.
 * Run: `node tests/mep-fitting-arms.test.cjs` */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "mfa-"));
execSync(`npx tsc src/modules/mep/fitting-arms.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const { auditFittingArms } = require(find(out, "fitting-arms.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const run = (id, type, s, e) => ({ id, type, params: { start: s, end: e, elevation: 3, height: 0.3, thickness: 0.3 } });
const fit = (id, pt, kind, aIn, aOut, extra = {}) => ({ id, type: "fitting", params: { point: pt, elevation: 3, height: 0.3, thickness: 0.3, fittingKind: kind, angleIn: aIn, angleOut: aOut, parentType: "duct", bendRadius: 0.45, ...extra } });
const codes = (xs) => xs.map((i) => i.code).sort();

// Elbow at origin: incoming travels east (arm at 180deg), outgoing north (arm at 90deg).
const elbow = fit("e", [0, 0], "elbow", 0, Math.PI / 2);
t("healthy elbow with two runs: no issues", () => {
  const els = [elbow, run("a", "duct", [-3, 0], [-0.5, 0]), run("b", "duct", [0, 0.5], [0, 3])];
  // runs end near the arm tips, along the axes
  assert.deepStrictEqual(auditFittingArms(els), []);
});
t("elbow with one run: open arm reported", () => {
  const r = auditFittingArms([elbow, run("a", "duct", [-3, 0], [-0.5, 0])]);
  assert.deepStrictEqual(codes(r), ["open-arm"]);
});
t("run crossing the arm the wrong way: off-axis contact", () => {
  const r = auditFittingArms([elbow, run("a", "duct", [-3, 0], [-0.5, 0]), run("b", "duct", [-0.5, 0], [-0.5, 3])]);
  assert(codes(r).includes("off-axis-contact"));
});
t("pipe on a duct elbow: domain mismatch", () => {
  const r = auditFittingArms([elbow, run("a", "pipe", [-3, 0], [-0.5, 0]), run("b", "duct", [0, 0.5], [0, 3])]);
  assert(codes(r).includes("domain-mismatch"));
});
t("two runs on one arm: overlap", () => {
  const r = auditFittingArms([elbow, run("a", "duct", [-3, 0], [-0.5, 0]), run("a2", "duct", [-3, 0.02], [-0.5, 0.02]), run("b", "duct", [0, 0.5], [0, 3])]);
  assert(codes(r).includes("arm-overlap"));
});
t("tee uses three arms", () => {
  const tee = fit("t", [0, 0], "tee", 0, Math.PI / 2);
  const r = auditFittingArms([tee, run("a", "duct", [-3, 0], [-0.5, 0]), run("b", "duct", [0.5, 0], [3, 0])]);
  assert.deepStrictEqual(codes(r), ["open-arm"]);
});
t("run-only network: no issues", () => {
  assert.deepStrictEqual(auditFittingArms([run("a", "duct", [0, 0], [3, 0])]), []);
});
console.log(`mep-fitting-arms: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
