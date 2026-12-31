/* The NFPA 13 checks must have a door: reachable from the calculator's result
 * and from a command of its own. A module that only the tests import is not a
 * feature a user can open.
 */
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert");
const src = fs.readFileSync(path.join(__dirname, "..", "src/features/mep-fabrication.ts"), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("the sprinkler calculator imports the published-value checks", () => {
  assert.match(src, /from "\.\.\/modules\/mep\/fire-code-checks"/);
  assert.match(src, /fireCodeReferenceChecks/);
  assert.match(src, /layoutCoverageCheck/);
});

t("the result dialog carries the check rows", () => {
  assert.match(src, /NFPA 13 density/);
  assert.match(src, /NFPA 13 max area/);
  assert.match(src, /Layout coverage \/ spacing/);
  assert.match(src, /\.\.\.codeRows/, "the rows reach the dialog");
});

t("a failing check is surfaced as a note, not only as a row", () => {
  assert.match(src, /codeChecks\.filter\(\(c\) => !c\.passed\)/);
});

t("there is a command that opens the whole report", () => {
  assert.match(src, /id: "mep\.fire-code-check"/);
  assert.match(src, /run: \(\) => fireCodeCheckReport\(\)/);
  assert.match(src, /export function fireCodeCheckReport/);
});

t("there is a slope instrument that reads the model, not the inputs", () => {
  assert.match(src, /export function runSlopeReport/);
  assert.match(src, /id: "mep\.run-slopes"/);
  assert.match(src, /getElements/, "it reads the authored elements");
  assert.match(src, /endElevation/, "it uses the stored end elevation");
  assert.match(src, /horizontal length/, "it says how the percentage is derived");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
