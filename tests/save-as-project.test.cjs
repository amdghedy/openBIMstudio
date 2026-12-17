/**
 * tests/save-as-project.test.cjs
 *
 * A session with authored work but no project open must offer "Save as
 * project" instead of only warning that the work is unsaved. The action has to
 * adopt the live scene (never createProject, which clears it), stay hidden on
 * an empty workspace, and never create a project on its own.
 *
 * The module pulls in the authoring store and the project store, so it is
 * pinned at source level (house pattern from ifc-link-limits).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { isWired } = require("../scripts/ci-battery-rules.cjs");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const mod = read("src/features/save-as-project.ts");
const ribbon = read("src/shell/ribbon.ts");
const css = read("src/style.css");

test("the action adopts the live scene, it never creates an empty project", () => {
  assert.ok(mod.includes("adoptSceneAsProject"), "uses adoptSceneAsProject");
  assert.ok(!/createProject\s*\(/.test(mod), "must not call createProject (it clears the scene)");
  assert.ok(mod.includes("if (getCurrentProject()) return false;"), "no-op when a project is already open");
  assert.ok(mod.includes("if (!hasAuthoredWork()) return false;"), "no-op on an empty session");
});

test("authored work means elements, levels, grids or plan work", () => {
  assert.ok(mod.includes("getElements().length > 0"), "elements count");
  assert.ok(mod.includes("getGrids().length > 0"), "grids count");
  assert.ok(mod.includes("levelsAreSeededOnly(getLevels()"), "levels count only past the seeded defaults");
  assert.ok(mod.includes("const SEEDED_LEVELS = ["), "the seeded defaults are named");
  assert.ok(mod.includes("levels.length !== SEEDED_LEVELS.length"), "a different level count is authored work");
  assert.ok(mod.includes("obs.session.plandims.v1"), "plan dimensions mirror");
  assert.ok(mod.includes("mirrorHasWork(localStorage.getItem(key))"), "mirrors are parsed, not measured by length");
  assert.ok(!mod.includes("raw && raw.length > 2"), "a boot-written empty mirror must not count as work");
  assert.ok(mod.includes("obs.session.plananno.v1"), "plan annotations mirror");
});

test("the ribbon offers the button only when there is work and no project", () => {
  assert.ok(ribbon.includes('import { hasAuthoredWork, saveSessionAsProject } from "../features/save-as-project";'), "wired into the ribbon");
  assert.ok(ribbon.includes("if (!p && hasAuthoredWork()) {"), "guarded on no project + authored work");
  assert.ok(ribbon.includes('saveAsProject.textContent = "Save as project";'), "plain label");
  assert.ok(ribbon.includes("void saveSessionAsProject()"), "click runs the action");
  assert.ok(css.includes(".obs-ribbon__project-save"), "the button is styled");
});

test("suite registered in package.json and the CI manifest", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.strictEqual(pkg.scripts["test:save-as-project"], "node tests/save-as-project.test.cjs");
  assert.ok(isWired("test:save-as-project"), "battery entry");
});

console.log(`\n save-as-project: ${passed} passed`);
