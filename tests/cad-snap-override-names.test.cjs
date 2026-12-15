/*
 * AutoCAD's typed one-shot snap overrides: while a drafting tool is waiting for
 * a point, END / MID / CEN / ... arm a one-shot override. At the command prompt
 * the same words stay commands, so PARALLEL (PAR), TANGENT (TAN) and EXTRUDE
 * (EXT) keep their aliases - the gate is the whole point of this change.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "snapovr-"));
execSync(
  `npx tsc src/modules/cad-viewer/cad-snap-override.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --moduleResolution node${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const O = require(find(out, "cad-snap-override.js"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("AutoCAD's words resolve to their snap kind", () => {
  const pairs = {
    END: "endpoint", MID: "midpoint", CEN: "center", NOD: "node", QUA: "quadrant",
    INT: "intersection", EXT: "extension", INS: "insertion", PER: "perpendicular",
    TAN: "tangent", NEA: "nearest", APP: "apparent", PAR: "parallel", GCEN: "geometric-center",
  };
  for (const [word, kind] of Object.entries(pairs)) {
    assert.strictEqual(O.cadSnapOverrideByName(word), kind, `${word} did not resolve to ${kind}`);
    assert.strictEqual(O.cadSnapOverrideByName(word.toLowerCase()), kind, `${word} is case sensitive`);
  }
});

t("a word that is not a snap name resolves to nothing", () => {
  assert.strictEqual(O.cadSnapOverrideByName("LINE"), null);
  assert.strictEqual(O.cadSnapOverrideByName(""), null);
  assert.strictEqual(O.cadSnapOverrideByName("   "), null);
});

t("the two-letter keys still resolve exactly as before", () => {
  assert.strictEqual(O.resolveOverrideKeys("s", "e", true), "endpoint");
  assert.strictEqual(O.resolveOverrideKeys("s", "n", true), "nearest");
  assert.strictEqual(O.resolveOverrideKeys("s", "e", false), null);
});

t("the typed path is gated on a drafting tool being active", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/if \(isCadOverrideToolActive\(\)\) \{\s*const snapKind = cadSnapOverrideByName\(trimmed\);/.test(cad),
    "the typed snap name is not gated on an active tool");
  assert.ok(/if \(snapKind\) \{\s*armCadSnapOverride\(snapKind\);\s*return;\s*\}/.test(cad),
    "a resolved snap name does not arm the override");
  // The gate has to run BEFORE the command dispatch for PARALLEL / TANGENT /
  // EXTRUDE to keep their aliases at the command prompt.
  const gate = cad.indexOf("const snapKind = cadSnapOverrideByName(trimmed)");
  const tangent = cad.indexOf('if (cmd === "TANGENT" || cmd === "TAN")');
  assert.ok(gate > 0 && tangent > gate, "the snap-name gate must come before the command dispatch");
});

t("the right-click menu lists every override, not just the keyed five", () => {
  const cad = read("src/features/cad-viewer.ts");
  assert.ok(/for \(const \[kind, name\] of Object\.entries\(CAD_SNAP_OVERRIDE_NAMES\)/.test(cad),
    "the menu does not list the name-armed overrides");
});

t("every override kind has a name", () => {
  for (const kind of ["endpoint", "midpoint", "center", "intersection", "nearest", "quadrant", "node", "insertion", "extension", "perpendicular", "tangent", "parallel", "apparent", "geometric-center"]) {
    assert.ok(O.CAD_SNAP_OVERRIDE_NAMES[kind], `${kind} has no AutoCAD name`);
  }
});

console.log(`cad-snap-override-names: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
