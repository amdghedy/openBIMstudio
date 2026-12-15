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
  assert.ok(/if \(args\.length\) \{ dimStyleCmd\(args\); return; \}\s*openDimStyleManager\(\);/.test(cad),
    "bare DIMSTYLE no longer opens the manager, or the arguments do not route to dimStyleCmd");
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
  assert.ok(/decimals must be a whole number 0-6/.test(cad), "no precision validation");
  assert.ok(/the factor must be positive/.test(cad), "no factor validation");
  assert.ok(/give an ACI number 0-256, or BYLAYER/.test(cad), "no colour validation");
  assert.ok(/unknown field "\$\{field\}" — use TH, AR, PR, SUF, LF or COLOR/.test(cad), "an unknown field is not reported");
});

t("the change says it applies to new dimensions and points at DIMUPDATE", () => {
  assert.ok(/applies to dimensions placed from now on \(DIMUPDATE restyles a selection\)/.test(cad),
    "the command does not say what it affects");
});

t("the catalogue entry still describes DIMSTYLE", () => {
  assert.ok(/name: "DIMSTYLE", aliases: \["D", "DST", "DSTYLE"\]/.test(cad), "DIMSTYLE lost its aliases");
});

console.log(`cad-dimstyle-cli: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
