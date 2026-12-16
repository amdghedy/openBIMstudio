/**
 * The HATCHEDIT report: what a selected hatch is, in the words the prompt uses.
 *
 * A bare HATCHEDIT used to restyle every selected hatch to the palette's stored
 * pattern, which lost the pattern the user had. The command reports instead,
 * and this suite pins the words of that report — including that several
 * hatches with different patterns are all named, never just the first.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "hatchreport-"));
execSync(`npx tsc src/modules/cad-viewer/hatch-report.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit" });
function findJs(dir, name) { const r = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) r.push(...findJs(p, name)); else if (e.name === name) r.push(p); } return r; }
const artifact = findJs(out, "hatch-report.js")[0];
assert.ok(artifact, "hatch-report.js not produced by tsc");
const m = require(artifact);

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const ANSI31 = { pattern: "ANSI31", scale: 1, angle: 0 };
const ANSI37 = { pattern: "ANSI37", scale: 2, angle: 45 };

t("one hatch reads as its pattern, scale and angle", () => {
  assert.strictEqual(m.hatchLabel(ANSI31), "ANSI31 scale 1 angle 0°");
  assert.strictEqual(m.describeHatches([ANSI31]), "1 hatch — ANSI31 scale 1 angle 0°");
});

t("a hatch with no stored scale or angle reads as the defaults the drawing uses", () => {
  assert.strictEqual(m.hatchLabel({ pattern: "ANSI31" }), "ANSI31 scale 1 angle 0°");
});

t("solid, gradient and wipeout say what they are", () => {
  assert.strictEqual(m.hatchLabel({ solid: true }), "solid");
  assert.strictEqual(m.hatchLabel({ pattern: "SOLID", solid: true }), "solid");
  assert.strictEqual(m.hatchLabel({ solid: true, gradient: true, gradientName: "LINEAR" }), "gradient LINEAR");
  assert.strictEqual(m.hatchLabel({ solid: true, gradient: true }), "gradient");
  assert.strictEqual(m.hatchLabel({ wipeout: true }), "wipeout");
});

t("several hatches with the same pattern report once with the count", () => {
  assert.strictEqual(m.describeHatches([ANSI31, { ...ANSI31 }]), "2 hatches — ANSI31 scale 1 angle 0°");
});

t("several hatches with different patterns name every one of them", () => {
  assert.strictEqual(m.describeHatches([ANSI31, ANSI37]), "2 hatches, ANSI31 and ANSI37");
  assert.strictEqual(
    m.describeHatches([ANSI31, ANSI37, { pattern: "ANSI32", scale: 1, angle: 0 }]),
    "3 hatches, ANSI31, ANSI37 and ANSI32",
  );
});

t("the same pattern at different settings is not flattened to the pattern name", () => {
  const text = m.describeHatches([ANSI31, { ...ANSI31, scale: 2 }]);
  assert.strictEqual(text, "2 hatches — ANSI31 scale 1 angle 0°; ANSI31 scale 2 angle 0°");
});

t("a mixed selection says each kind rather than claiming one pattern", () => {
  const text = m.describeHatches([ANSI31, { solid: true }]);
  assert.strictEqual(text, "2 hatches — ANSI31 scale 1 angle 0°; solid");
});

t("nothing selected says so instead of reporting a default", () => {
  assert.strictEqual(m.describeHatches([]), "no hatches selected");
});

t("the report line says nothing changed and names the ways to change it", () => {
  const line = m.hatchReportLine([ANSI31]);
  assert.match(line, /^HATCHEDIT: 1 hatch — ANSI31 scale 1 angle 0°\./);
  assert.match(line, /Nothing changed/);
  assert.match(line, /HATCHEDIT <pattern> \[scale\] \[angle\]/);
  assert.match(line, /HATCHEDIT APPLY/);
  assert.match(line, /HATCHEDIT REMOVE/);
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\nhatchedit report: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
