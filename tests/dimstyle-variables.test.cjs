/**
 * Dimension variables typed on their own: `DIMBLK` asks, `DIMBLK DOT` sets.
 *
 * The report has to use the same words as the DIMSTYLE SET confirmation, so a
 * user who reads "heads dot" in one and "heads tick" in the other is looking at
 * a real difference and not two spellings of the same field.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dimvars-"));
execSync(`npx tsc src/modules/cad-viewer/dimstyle-variables.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit" });
function findJs(dir, name) { const r = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) r.push(...findJs(p, name)); else if (e.name === name) r.push(p); } return r; }
const artifact = findJs(out, "dimstyle-variables.js")[0];
assert.ok(artifact, "dimstyle-variables.js not produced by tsc");
const m = require(artifact);
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const STYLE = { name: "ISO-25", textHeight: 2.5, arrowSize: 2.5, precision: 2, suffix: "", linearScale: 1 };

t("a bare variable reports that field, in the DIMSTYLE SET words", () => {
  const r = m.stepDimVariable("DIMBLK", [], STYLE);
  assert.deepStrictEqual(r, { kind: "report", text: "ISO-25: heads tick" });
  const r2 = m.stepDimVariable("dimtxt", [], { ...STYLE, textHeight: 4 });
  assert.deepStrictEqual(r2, { kind: "report", text: "ISO-25: text 4" });
});

t("a value sets the same field DIMSTYLE SET would", () => {
  assert.deepStrictEqual(m.stepDimVariable("DIMBLK", ["DOT"], STYLE), { kind: "set", args: ["SET", "ISO-25", "ARROW", "dot"] });
  assert.deepStrictEqual(m.stepDimVariable("DIMTXT", ["4"], STYLE), { kind: "set", args: ["SET", "ISO-25", "TH", "4"] });
  assert.deepStrictEqual(m.stepDimVariable("DIMDEC", ["3"], STYLE), { kind: "set", args: ["SET", "ISO-25", "PR", "3"] });
  assert.deepStrictEqual(m.stepDimVariable("DIMPOST", [" mm"], STYLE), { kind: "set", args: ["SET", "ISO-25", "SUF", " mm"] });
  assert.deepStrictEqual(m.stepDimVariable("DIMLFAC", ["2.5"], STYLE), { kind: "set", args: ["SET", "ISO-25", "LF", "2.5"] });
});

t("every variable in the list resolves to a field the SET line knows", () => {
  const labels = ["text", "tick", "dec", "suffix", "factor", "colour", "heads", "heads1", "heads2", "separate", "exo", "exe", "gap"];
  for (const name of Object.keys(m.DIM_VARIABLES)) {
    const f = m.dimVariableField(name);
    assert.ok(f, `${name} does not resolve to a field`);
    assert.ok(labels.includes(f.label), `${name} reports as "${f.label}", which DIMSTYLE SET does not use`);
  }
});

t("a value the field cannot take is refused and changes nothing", () => {
  const r = m.stepDimVariable("DIMTXT", ["wide"], STYLE);
  assert.strictEqual(r.kind, "reject");
  assert.match(r.text, /DIMTXT/);
  assert.strictEqual(m.stepDimVariable("DIMTXT", ["0"], STYLE).kind, "reject", "a text height of zero is not a height");
  assert.strictEqual(m.stepDimVariable("DIMLFAC", ["-1"], STYLE).kind, "reject", "a negative factor is not a factor");
});

t("with no drawing open it says so instead of reporting a default", () => {
  const r = m.stepDimVariable("DIMBLK", [], null);
  assert.strictEqual(r.kind, "reject");
  assert.match(r.text, /no drawing open/);
});

t("a command that is not a dimension variable is left to the dispatcher", () => {
  assert.strictEqual(m.stepDimVariable("LINE", [], STYLE), null);
  assert.strictEqual(m.stepDimVariable("DIMSTYLE", [], STYLE), null);
});

console.log(`dimstyle-variables: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
