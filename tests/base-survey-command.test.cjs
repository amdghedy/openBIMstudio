// Base/survey command wiring: "GIS: set project base point & survey
// point" ("rg-gis-base-survey") must be registered by the main.ts boot
// step (setupGisPointPick in point-pick-mode.ts), because setupBimGaps()
// — where it was first registered — is never invoked, so the command was
// unreachable in the shipped app. Same bug class as rg-georef (PR #400).
// The registration is a static wiring concern, so this file checks the
// source the way the tool catalog gate does, instead of booting the app:
// no DOM, OBC or Three.js needed. Follows the repo test pattern: assert,
// print PASS/FAIL, exit non-zero on failure.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const pickMode = read("src/modules/gis/point-pick-mode.ts");
const boot = read("src/modules/bim-gaps/bim-gaps-boot.ts");
const main = read("src/main.ts");
const catalog = JSON.parse(read("documentation/tool-catalog.json"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

t("rg-gis-base-survey is registered in point-pick-mode.ts with the exact label and Export category", () => {
  assert.match(pickMode, /registerCommand\(\{\s*id: "rg-gis-base-survey",\s*label: "GIS: set project base point & survey point",\s*category: "Export",/);
});

t("rg-gis-base-survey handler opens the base/survey dialog and notifies like the old bim-gaps entry", () => {
  const block = pickMode.slice(pickMode.indexOf('id: "rg-gis-base-survey"'));
  assert.match(block, /import\("\.\/point-coordinate-ui"\)/);
  assert.match(block, /openBaseSurveyDialog\(\)/);
  assert.match(block, /notify\(r\.changed \? "success" : "info", r\.message, \{ timeout: 5000 \}\)/);
});

t("rg-gis-base-survey has a single registration site: no longer in setupBimGaps' command table", () => {
  assert.equal((boot.match(/rg-gis-base-survey/g) || []).length, 0, "bim-gaps-boot.ts still mentions rg-gis-base-survey");
});

t("the main.ts gis-point-pick boot step that runs the registration still exists", () => {
  assert.match(main, /step\("gis-point-pick"/);
  assert.match(main, /setupGisPointPick\(\)/);
});

t("tool catalog contains rg-gis-base-survey", () => {
  const ids = new Set(catalog.tools.map((x) => x.id));
  assert.ok(ids.has("rg-gis-base-survey"), "catalog is missing rg-gis-base-survey");
});

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
