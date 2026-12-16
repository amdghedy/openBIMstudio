/*
 * -DIMSTYLE on the command line: list the styles, make one current, edit a
 * field. Bare DIMSTYLE still opens the manager. The fields are the ones the
 * DimStyle model already carries, so this adds reach, not a second model.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const cad = read("src/features/cad-viewer.ts");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("bare DIMSTYLE still opens the manager", () => {
  assert.ok(/if \(!args\.length\) \{\s*openDimStyleManager\(\);/.test(cad),
    "bare DIMSTYLE no longer opens the manager");
  assert.ok(/if \(step\.kind === "owe"\) \{ pendingDimStyle = step\.args; logCmd\(step\.prompt, true\); return; \}\s*dimStyleCmd\(args\);/.test(cad),
    "DIMSTYLE with arguments no longer routes them to dimStyleCmd");
});

t("bare DIMSTYLE keeps the prompt open so a split line still lands", () => {
  assert.ok(/pendingDimStyle = \[\];/.test(cad), "bare DIMSTYLE does not keep the -DIMSTYLE prompt open");
  assert.ok(/stepDimStyle\(pendingDimStyle, imp\.text, \{/.test(cad), "the open prompt does not consume the next line");
  assert.ok(/if \(step\.kind === "run"\) \{ pendingDimStyle = null; dimStyleCmd\(step\.args\); return; \}/.test(cad),
    "a completed continuation does not reach dimStyleCmd");
  assert.ok(/from "\.\.\/modules\/cad-viewer\/dimstyle-continuation"/.test(cad),
    "the continuation helpers are not imported");
});

t("DIMSTYLE ? lists every style with its fields", () => {
  assert.ok(/function dimStyleCmd\(args: string\[\]\): void \{/.test(cad), "no dimStyleCmd");
  assert.ok(/if \(head === "\?"\) \{/.test(cad), "DIMSTYLE ? is not handled");
  assert.ok(/st\.name === currentDimStyleName \? "\* " : "  "/.test(cad), "the current style is not marked");
});

t("DIMSTYLE <name> makes an existing style current and refuses an unknown one", () => {
  assert.ok(/currentDimStyleName = style\.name;/.test(cad), "the current style is never set");
  assert.ok(/DIMSTYLE: no style "\$\{wanted\}"/.test(cad), "an unknown style is not reported");
});

t("DIMSTYLE SET edits each field the model carries", () => {
  for (const [field, prop] of [
    ["TH", "textHeight"], ["AR", "arrowSize"], ["PR", "precision"], ["SUF", "suffix"], ["LF", "linearScale"], ["COLOR", "colorAci"],
  ]) {
    assert.ok(new RegExp(`case "${field}"`).test(cad), `field ${field} is not accepted`);
    assert.ok(new RegExp(`style\\.${prop} = `).test(cad), `${field} does not write style.${prop}`);
  }
});

t("bad values are refused with a reason", () => {
  assert.ok(/text height must be a positive number/.test(cad), "no text-height validation");
  assert.ok(/decimals must be a whole number 0-\$\{DIM\.MAX_DIM_PRECISION\}/.test(cad), "no precision validation");
  assert.ok(/the factor must be positive/.test(cad), "no factor validation");
  assert.ok(/give an ACI number 0-256, or BYLAYER/.test(cad), "no colour validation");
  assert.ok(cad.includes('unknown field "${field}". Use ${fields}.'), "an unknown field is not reported");
});

t("the change says it applies to new dimensions and points at DIMUPDATE", () => {
  assert.ok(/applies to dimensions placed from now on \(DIMUPDATE restyles a selection\)/.test(cad),
    "the command does not say what it affects");
});

t("a file with no DIMSTYLE table says which styles are in use", () => {
  assert.ok(/r\.format === "dxf" && !Object\.keys\(doc\.dimStyleTable \?\? \{\}\)\.length/.test(cad),
    "opening a DXF without a DIMSTYLE table does not say so");
  assert.ok(/carries no DIMSTYLE table — using the built-in \$\{dimStyleList\[0\]\.name\}/.test(cad),
    "the notice does not name the built-in style in use");
});

t("the catalogue entry still describes DIMSTYLE", () => {
  assert.ok(/name: "DIMSTYLE", aliases: \["D", "DST", "DSTYLE"\]/.test(cad), "DIMSTYLE lost its aliases");
});

// Run the actual command handler in a small harness with drawing-local styles.
const vm = require("node:vm");
const ts = require("typescript");
const { execSync } = require("child_process");
const os = require("os");
// The report's heads1/heads2 come from the same resolver the drawing uses
// (dimension-system.dimArrowEnds), so the harness loads the real one instead
// of a copy that could drift from what the ends actually draw.
const dimOut = fs.mkdtempSync(path.join(os.tmpdir(), "dimcli-"));
execSync(`npx tsc src/modules/cad-viewer/dimension-system.ts --outDir ${dimOut} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "pipe", cwd: root });
const findJs = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = findJs(p, n); if (r) return r; } else if (f.name === n) return p; } };
const dimSystem = require(findJs(dimOut, "dimension-system.js"));
const cmdStart = cad.indexOf("  function dimStyleCmd(");
const cmdEnd = cad.indexOf("  function openDimStyleManager(", cmdStart);
assert.ok(cmdStart >= 0 && cmdEnd > cmdStart);
const handler = new vm.Script(ts.transpile(cad.slice(cmdStart, cmdEnd)));
function commandHarness() {
  const style = {name: "Style", textHeight: 2.5, arrowSize: 2.5, precision: 2, suffix: "", linearScale: 1};
  const lines = [];
  const ctx = vm.createContext({DIM: {MAX_DIM_PRECISION: 8, dimArrowEnds: dimSystem.dimArrowEnds}, dimStyleList: [style], currentDimStyleName: style.name, logCmd: (s) => lines.push(s)});
  handler.runInContext(ctx);
  return {style, lines, set: (field, ...args) => ctx.dimStyleCmd(["SET", "Style", field, ...args]), list: () => ctx.dimStyleCmd(["?"])};
}

t("DIMBLK, BLK and ARROW set visible forms and reject unknown forms", () => {
  const {style, set, lines} = commandHarness();
  for (const [alias, input, expected] of [
    ["ARROW", ["closed", "filled"], "arrow"], ["DIMBLK", ["."], "arrow"], ["BLK", ["_DOT"], "dot"],
    ["DIMBLK", ["_OPEN"], "open"], ["BLK", ["_CLOSEDBLANK"], "closed-blank"], ["ARROW", ["NONE"], "none"], ["ARROW", ["TICK"], "tick"],
  ]) {
    set(alias, ...input);
    assert.strictEqual(style.arrowType, expected);
  }
  set("ARROW", "unsupported");
  assert.strictEqual(style.arrowType, "tick");
  assert.match(lines.at(-1), /use TICK, ARROW, DOT, OPEN, CLOSED-BLANK or NONE/);
});

t("DIMEXO, DIMEXE and DIMGAP distinguish zero, AUTO and invalid input", () => {
  const {style, set, list, lines} = commandHarness();
  set("DIMEXO", ",5"); set("EXE", "2.25"); set("DIMGAP", "0");
  assert.strictEqual(style.extOffset, 0.5);
  assert.strictEqual(style.extExtend, 2.25);
  assert.strictEqual(style.textGap, 0);
  list();
  assert.ok(lines.some(l => /heads tick, exo 0.5, exe 2.25, gap 0/.test(l)));
  for (const [field, input] of [["EXO", "-1"], ["EXE", ""], ["GAP", "Infinity"], ["EXO", "12mm"]]) {
    set(field, input);
    assert.match(lines.at(-1), /non-negative number.*AUTO/);
  }
  assert.strictEqual(style.extOffset, 0.5);
  assert.strictEqual(style.extExtend, 2.25);
  assert.strictEqual(style.textGap, 0);
  set("EXO", "0"); set("DIMEXE", "AUTO"); set("GAP", "auto");
  assert.strictEqual(style.extOffset, 0);
  assert.strictEqual(style.extExtend, undefined);
  assert.strictEqual(style.textGap, undefined);
  list();
  assert.ok(lines.some(l => /exo 0, exe auto, gap auto/.test(l)));
});

t("DIMTOL and DIMLIM select display, and DIMTP/DIMTM retain signed values", () => {
  const {style, set, list, lines} = commandHarness();
  set("DIMTP", "0.2"); set("DIMTM", "0.2"); set("DIMTOL", "1");
  assert.strictEqual(style.tolerance.mode, "symmetrical");
  set("DIMTM", "-0.1");
  assert.strictEqual(style.tolerance.mode, "deviation");
  assert.strictEqual(style.tolerance.lower, -0.1);
  set("DIMLIM", "ON");
  assert.strictEqual(style.tolerance.mode, "limits");
  list();
  assert.ok(lines.some(l => /tol limits, upper 0.2, lower -0.1/.test(l)));
  set("DIMTOL", "OFF");
  assert.strictEqual(style.tolerance.mode, "limits", "disabling tolerances does not disable limits");
  set("DIMLIM", "0");
  assert.strictEqual(style.tolerance.mode, "none");
  set("DIMTP", "NaN");
  assert.strictEqual(style.tolerance.upper, 0.2);
  assert.match(lines.at(-1), /enter a signed number/);
  set("TOL", "SYMMETRICAL");
  assert.strictEqual(style.tolerance.mode, "symmetrical");
  assert.strictEqual(style.tolerance.lower, 0.2);
});

t("DIMALT, DIMALTF, DIMALTD, DIMALTU and DIMAPOST configure the alternate reading", () => {
  const {style, set, list, lines} = commandHarness();
  set("DIMALTF", "0,0393700787");
  assert.strictEqual(style.alternate.factor, 0.0393700787);
  assert.strictEqual(style.alternate.enabled, false, "setting the multiplier does not turn the reading on");
  set("DIMALT", "1");
  assert.strictEqual(style.alternate.enabled, true);
  set("DIMALTD", "3");
  assert.strictEqual(style.alternate.precision, 3);
  set("DIMAPOST", " in");
  assert.strictEqual(style.alternate.suffix, " in");
  set("DIMALTU", "DECIMAL");
  list();
  assert.ok(lines.some(l => l.includes('alt on decimal ×0.0393700787 @3 " in"')), "the listing omits the alternate settings");
  set("DIMALTU", "ARCHITECTURAL");
  assert.strictEqual(style.alternate.format, "architectural", "DIMALTU picks the alternate format");
  set("DIMALTU", "WINDOWS");
  assert.match(lines.at(-1), /Windows desktop form 8 is not carried/);
  set("DIMALTU", "7");
  assert.strictEqual(style.alternate.format, "fractional", "the numeric DIMALTU codes work too");
  set("ALTZ", "BOTH");
  assert.strictEqual(style.alternate.zeroSuppress, 4);
  set("DIMALTRND", "0.25");
  assert.strictEqual(style.alternate.rounding, 0.25);
  set("DIMALTRND", "-1");
  assert.match(lines.at(-1), /rounding value must be zero or positive/);
  set("DIMALTF", "0");
  assert.match(lines.at(-1), /alternate multiplier must be positive/);
  set("DIMALTD", "9");
  assert.match(lines.at(-1), /decimals must be a whole number 0-8/);
  set("DIMAPOST", ".");
  assert.strictEqual(style.alternate.suffix, "", "a single period clears the suffix");
  set("DIMALT", "OFF");
  assert.strictEqual(style.alternate.enabled, false);
  assert.strictEqual(style.alternate.factor, 0.0393700787, "turning the reading off keeps the settings");
});

console.log(`cad-dimstyle-cli: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
