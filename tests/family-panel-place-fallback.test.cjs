/* Parametric Family Panel "Place instance" must not dead-end for families without an authoring tool mapping (Creator families). */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const panel = rd("src/features/parametric-family-panel.ts");
const browser = rd("src/features/family-browser.ts");
t("panel place has no toast-only fallback; both fallbacks open the Family Browser on the family", () => {
  assert(!/Use Family Browser to place - or Rebuild/.test(panel), "old dead-end toast must be gone");
  assert(!/place via Family Browser"\)/.test(panel), "old catch toast must be gone");
  const place = panel.slice(panel.indexOf('act === "place"'), panel.indexOf('act === "apply-type"'));
  assert((place.match(/openInFamilyBrowser\(fam\.id\)/g) || []).length === 2, "else and catch both route to the browser");
  assert(/fb\.openWithFamily\(familyId\)/.test(panel));
});
t("family browser API exposes openWithFamily bound to the selecting opener; built-in tool path unchanged", () => {
  assert(/openWithFamily: openFamilyBrowserWithFamily/.test(browser));
  assert(/a\.setAuthoringTool\(fam\.sourceElementType\);\s*\n\s*if \(a\.setActiveFamily\) a\.setActiveFamily\(fam\.id, selectedTypeId\)/.test(panel), "built-in placement path must still arm the tool");
});
console.log(`family-panel-place-fallback: ${n} passed`);
