/**
 * The plan must be reopenable from the View tab.
 *
 * The Plan toggle lived only on the Documentation tab. Close the plan and the
 * View tab - the place anyone looks for a view - had no way back to it, which
 * breaks the rule this repo holds to: every change has a visible entry point a
 * person can reach without being told where it is.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
const ribbon = rd("src/shell/ribbon.ts");
const dict = rd("src/core/i18n-dicts.ts");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

const viewTab = () => {
  const i = ribbon.indexOf('id: "view"');
  assert.ok(i > 0, "the View tab exists");
  const next = ribbon.indexOf('id: "manage"', i);
  return ribbon.slice(i, next > i ? next : i + 12000);
};

t("the plan toggle sits in the View tab's Windows group", () => {
  const v = viewTab();
  const g = v.indexOf('groupLabel("Windows")');
  assert.ok(g > 0, "the Windows group exists on the View tab");
  const after = v.slice(g, g + 400);
  assert.ok(/planButton\(\),/.test(after), "inside it, beside the other window toggles");
});

t("it carries the plan toggle itself, not a duplicate implementation", () => {
  const v = viewTab();
  assert.ok(/planButton\(\),/.test(v), "uses the shared planButton()");
  const def = ribbon.indexOf("function planButton()");
  assert.ok(def > 0 && /togglePlanView\(\)/.test(ribbon.slice(def, def + 220)), "which toggles the plan view");
});

t("it sits beside the other window toggles", () => {
  const v = viewTab();
  const g = v.indexOf('groupLabel("Windows")');
  const group = v.slice(g, g + 900);
  for (const id of ["projectBrowserButton()", "treeButton()", "propertiesButton()"]) {
    assert.ok(group.includes(id), `same group as ${id}`);
  }
});

t("the label is translated, not left English", () => {
  assert.ok(/"Plan":/.test(dict), "the Plan label has a dictionary entry");
});

console.log(`\nribbon-view-plan-toggle: ${n} passed, 0 failed`);
