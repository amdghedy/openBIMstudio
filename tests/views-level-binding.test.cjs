/* Level binding for plan and ceiling (RCP) views.
 *
 * Ceiling plans used to be created through createView("rcp", …), which bound
 * every one of them to the literal "level-0" at elevation 0 — an id that
 * resolves to no level in a real project, so every RCP cut 1.2 m above
 * elevation 0 whichever level the user was on. This pins the level-scoped
 * builder, the name matching that repairs existing views, and the wiring that
 * makes the app use them.
 *
 * Run: node tests/views-level-binding.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-level-binding-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/views/level-binding.ts --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const lb = require(find(out, "level-binding.js"));
const src = (p) => fs.readFileSync(path.join(root, p), "utf8");

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

const level0 = { id: "lv-aaa", name: "Level 0", elevation: 0 };
const level1 = { id: "lv-bbb", name: "Level 1", elevation: 3.2 };

t("a ceiling plan binds the level it was created for", () => {
  const f = lb.levelScopedViewFields(level1, "rcp", 1000);
  assert.equal(f.kind, "rcp");
  assert.equal(f.id, "rcp-lv-bbb");
  assert.equal(f.name, "Level 1 Ceiling");
  assert.equal(f.plan.levelId, "lv-bbb");
  assert.equal(f.plan.levelElevation, 3.2);
});

t("a ceiling plan keeps the plan cut height and reaches the ceiling", () => {
  const f = lb.levelScopedViewFields(level1, "rcp", 1000);
  assert.equal(f.plan.cutHeight, lb.PLAN_CUT_HEIGHT);
  assert.equal(f.plan.topHeight, lb.RCP_TOP_HEIGHT);
  assert.equal(f.plan.bottomDepth, 0);
  assert.equal(f.plan.viewDepth, 0);
});

t("a floor plan is unchanged: same id shape, same band", () => {
  const f = lb.levelScopedViewFields(level1, "plan", 1000);
  assert.equal(f.kind, "plan");
  assert.equal(f.id, "plan-lv-bbb");
  assert.equal(f.name, "Level 1 Plan");
  assert.equal(f.plan.levelId, "lv-bbb");
  assert.equal(f.plan.topHeight, lb.PLAN_TOP_HEIGHT);
});

t("plan and ceiling views of one level never collide", () => {
  assert.notEqual(lb.levelScopedViewFields(level0, "plan", 1).id, lb.levelScopedViewFields(level0, "rcp", 1).id);
});

t("two levels never share a ceiling view id", () => {
  assert.notEqual(lb.levelScopedViewFields(level0, "rcp", 1).id, lb.levelScopedViewFields(level1, "rcp", 1).id);
});

t("an existing view is matched to its level by name, plan or ceiling", () => {
  const levels = [level0, level1];
  assert.equal(lb.matchLevelForViewName("Level 1 Plan", levels)?.id, "lv-bbb");
  assert.equal(lb.matchLevelForViewName("Level 1 Ceiling", levels)?.id, "lv-bbb");
  assert.equal(lb.matchLevelForViewName("level 0 ceiling", levels)?.id, "lv-aaa");
});

t("a name that matches no level is left alone, not guessed", () => {
  assert.equal(lb.matchLevelForViewName("New rcp", [level0, level1]), null);
  assert.equal(lb.matchLevelForViewName("", [level0]), null);
});

/* ── wiring ─────────────────────────────────────────────────────────────── */
t("the store builds level-scoped views through the shared builder", () => {
  const store = src("src/modules/views/store.ts");
  assert.match(store, /export function ensureCeilingPlanViewForLevel/);
  assert.match(store, /levelScopedViewFields\(level, "rcp", Date\.now\(\)\)/);
  // The plan path keeps its own inline defaults (pinned by plan-view-range-r10).
});

t("opening a plan adopts the level's seeded view instead of creating a second one", () => {
  const store = src("src/modules/views/store.ts");
  const fn = store.slice(store.indexOf("export function ensurePlanViewForLevel"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  // A seeded "Level 0 Plan" still carries the placeholder level id the seed
  // invented, so every id and levelId lookup below missed it and the function
  // created a SECOND plan view for the same level. Two identical entries then
  // sat in the sheet's view picker, and a matchline, tag or region bound to a
  // view landed on the one the sheet did not name: the sheet drew the walls and
  // the grid bubbles and silently lost the rest.
  const repair = body.indexOf("reconcilePlanViews([level]);");
  const create = body.indexOf("return addView({");
  assert.ok(repair >= 0, "ensurePlanViewForLevel must repair this level's seeded views first");
  assert.ok(create > repair, "the repair must run before the view is created");
});

t("reconcilePlanViews repairs ceiling plans too", () => {
  const store = src("src/modules/views/store.ts");
  const fn = store.slice(store.indexOf("export function reconcilePlanViews"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body, /v\.kind !== "plan" && v\.kind !== "rcp"/);
  assert.match(body, /matchLevelForViewName\(v\.name, levels\)/);
});

t("the Views panel creates a ceiling plan for the active level, without asking for a name", () => {
  const panel = src("src/features/views-panel.ts");
  // The RCP flow creates the level's ceiling plan directly and reports its
  // name. It must not prompt for a name first: the name it used to ask for was
  // discarded, which read as a broken prompt.
  assert.match(panel, /if \(kind === "rcp"\) \{\s*const level = activeLevelForNewView\(\);/);
  assert.match(panel, /const v = ceilingPlanView\(level\);/);
  assert.match(panel, /Ceiling plan for \$\{level\.name\}/);
  // Every other kind still asks for its own name.
  assert.match(panel, /promptLine\("New " \+ kind \+ " view"/);
  assert.match(panel, /function activeLevelForNewView\(\)/);
  assert.match(panel, /levelsStore\.getActive\(\)/);
});

t("opening a plan or ceiling view from the Views panel repairs seeded bindings", () => {
  const panel = src("src/features/views-panel.ts");
  // The repair used to run only when the plan workspace regenerated, so an old
  // RCP opened straight from the list stayed on "level-0" and cut at 0 m.
  assert.match(panel, /function setCurrentView\(viewId: string \| null\): void \{[\s\S]*?reconcilePlanViews\(levelChoices\(\)\);/);
  assert.match(panel, /if \(v && \(v\.kind === "plan" \|\| v\.kind === "rcp"\)\)/);
});

/* ── the visible repair for an unbound view ─────────────────────────────── */
t("a view bound to a level that does not exist is reported as unbound", () => {
  assert.equal(lb.isUnboundLevelView("rcp", "level-0", [level0, level1]), true);
  assert.equal(lb.isUnboundLevelView("plan", "level-0", [level0, level1]), true);
  assert.equal(lb.isUnboundLevelView("rcp", "lv-bbb", [level0, level1]), false);
  assert.equal(lb.isUnboundLevelView("rcp", null, [level0, level1]), true);
});

t("non-level-scoped views are never reported", () => {
  for (const kind of ["section", "elevation", "schedule", "legend", "3d", "detail", "drafting"]) {
    assert.equal(lb.isUnboundLevelView(kind, "level-0", [level0]), false, kind);
  }
});

t("the bound level resolves by id, not by name", () => {
  assert.equal(lb.boundLevelForView("lv-bbb", [level0, level1])?.elevation, 3.2);
  assert.equal(lb.boundLevelForView("Level 1", [level0, level1]), null);
});

t("the store exposes the repair and persists it", () => {
  const store = src("src/modules/views/store.ts");
  assert.match(store, /export function bindViewToLevel\(viewId: string, level: PlanLevelRef\)/);
  const fn = store.slice(store.indexOf("export function bindViewToLevel"));
  const body = fn.slice(0, fn.indexOf("\n}\n"));
  assert.match(body, /levelId: level\.id, levelElevation: level\.elevation/);
  assert.match(body, /persist\(\)/);
});

t("the panel shows the notice and binds on one click", () => {
  const panel = src("src/features/views-panel.ts");
  assert.match(panel, /const notice = unboundLevelNotice\(view\);/);
  assert.match(panel, /dataset\.testid = "unbound-level-notice"/);
  assert.match(panel, /not bound to a level/);
  assert.match(panel, /bindViewToLevel\(view\.id, lv\)/);
});

console.log(`views-level-binding: ${n} passed`);
