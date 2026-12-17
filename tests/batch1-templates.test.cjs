/**
 * tests/batch1-templates.test.cjs
 *
 * Batch 1 (view templates slice): assignment + Include is the control.
 *   - include-aware resolve per group (model/annotation categories,
 *     filters, detail level, model display, underlay)
 *   - controlled groups ignore + strip local state; template edits
 *     propagate after local edits of non-included groups
 *   - locked:true migrates to all-includes; releasing a group
 *     materialises the shown values into the view's local VG
 *   - one assign helper: binding + ViewDef.templateId, keep/clear local,
 *     appliesTo refusal, multi-view apply with one vg-changed event
 *   - unassign never resurrects through the ViewDef fallback; delete
 *     clears ViewDefs and keeps the view's appearance
 *
 * Run: `node tests/batch1-templates.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1-templates-"));
execSync(
  `npx tsc src/modules/view-templates/assign.ts src/modules/view-templates/types.ts ` +
  `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit", cwd: root },
);
globalThis.localStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); },
  clear() { this._m.clear(); },
};
const dispatched = [];
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
globalThis.window = { dispatchEvent: (e) => { dispatched.push(e); return true; } };

const types = require(path.join(out, "modules/view-templates/types.js"));
const store = require(path.join(out, "modules/view-templates/view-templates-store.js")).viewTemplatesStore;
const assign = require(path.join(out, "modules/view-templates/assign.js"));
const views = require(path.join(out, "modules/views/store.js"));
const { createDefaultVg } = types;

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const row = (o = {}) => ({ visible: true, halftone: false, transparent: false, ...o });
const filter = (id) => ({ id, name: id, category: "Walls", parameter: "Type Name", operator: "contains", value: "x", hide: true, enabled: true });
const ALL_OFF = { modelCategories: false, annotationCategories: false, filters: false, detailLevel: false, modelDisplay: false, underlay: false };
let viewSeq = 0;
const addView = (kind, name) => {
  const v = { id: `bt-view-${++viewSeq}`, kind, name: name || `View ${viewSeq}`, scale: 100, discipline: "COORD", crop: null, createdAt: 0, updatedAt: 0 };
  views.addView(v);
  return v;
};
// Distinctive template VG vs local VG, one marker per include group.
const tmplVg = () => ({
  ...createDefaultVg(),
  categoryOverrides: { Walls: row({ visible: false }), Dimensions: row({ visible: false }) },
  filters: [filter("tmpl-filter")],
  showModel: false, showAnnotations: false,
  detailLevel: "fine", modelDisplay: "realistic",
  underlay: { levelId: "level-9", orientation: "lookUp" },
});
const localVg = () => ({
  ...createDefaultVg(),
  categoryOverrides: { Walls: row({ halftone: true }), Dimensions: row({ halftone: true }) },
  filters: [filter("local-filter")],
  showModel: true, showAnnotations: true,
  detailLevel: "coarse", modelDisplay: "wireframe",
  underlay: { levelId: "level-1", orientation: "lookDown" },
});

// ── include-aware resolve ───────────────────────────────────────────────
t("resolve: no groups included → local VG stands whole", () => {
  const tmpl = store.createTemplate({ name: "Inc None", appliesTo: ["plan"], vg: tmplVg(), includes: ALL_OFF });
  const eff = types.resolveTemplateVg(store.getTemplate(tmpl.id), localVg());
  assert.strictEqual(eff.categoryOverrides.Walls.visible, true);
  assert.strictEqual(eff.categoryOverrides.Walls.halftone, true);
  assert.strictEqual(eff.categoryOverrides.Dimensions.halftone, true);
  assert.strictEqual(eff.showModel, true);
  assert.strictEqual(eff.showAnnotations, true);
  assert.strictEqual(eff.filters[0].id, "local-filter");
  assert.strictEqual(eff.detailLevel, "coarse");
  assert.strictEqual(eff.modelDisplay, "wireframe");
  assert.deepStrictEqual(eff.underlay, { levelId: "level-1", orientation: "lookDown" });
});
t("resolve: all groups included → template stands whole, local ignored", () => {
  const tmpl = store.createTemplate({ name: "Inc All", appliesTo: ["plan"], vg: tmplVg() });
  const eff = types.resolveTemplateVg(store.getTemplate(tmpl.id), localVg());
  assert.strictEqual(eff.categoryOverrides.Walls.visible, false);
  assert.strictEqual(eff.categoryOverrides.Dimensions.visible, false);
  assert.strictEqual(eff.showModel, false);
  assert.strictEqual(eff.showAnnotations, false);
  assert.strictEqual(eff.filters[0].id, "tmpl-filter");
  assert.strictEqual(eff.detailLevel, "fine");
  assert.strictEqual(eff.modelDisplay, "realistic");
  assert.deepStrictEqual(eff.underlay, { levelId: "level-9", orientation: "lookUp" });
});
t("resolve: each group toggles independently", () => {
  const checks = {
    modelCategories: (e) => e.categoryOverrides.Walls.visible === false && e.showModel === false && e.detailLevel === "coarse",
    annotationCategories: (e) => e.categoryOverrides.Dimensions.visible === false && e.showAnnotations === false && e.categoryOverrides.Walls.halftone === true,
    filters: (e) => e.filters[0].id === "tmpl-filter" && e.detailLevel === "coarse",
    detailLevel: (e) => e.detailLevel === "fine" && e.modelDisplay === "wireframe",
    modelDisplay: (e) => e.modelDisplay === "realistic" && e.detailLevel === "coarse",
    underlay: (e) => e.underlay.levelId === "level-9" && e.detailLevel === "coarse",
  };
  for (const [group, check] of Object.entries(checks)) {
    const tmpl = store.createTemplate({
      name: `Inc Only ${group}`, appliesTo: ["plan"], vg: tmplVg(),
      includes: { ...ALL_OFF, [group]: true },
    });
    const eff = types.resolveTemplateVg(store.getTemplate(tmpl.id), localVg());
    assert.ok(check(eff), `${group} did not toggle independently: ${JSON.stringify(eff)}`);
    store.deleteTemplate(tmpl.id);
  }
});
t("resolve: model/annotation category rows do not leak across groups", () => {
  // Template carries both rows; including only model must leave the local
  // annotation row (and master switch) in charge, and vice versa.
  const tmpl = store.createTemplate({
    name: "Inc Model Only", appliesTo: ["plan"], vg: tmplVg(),
    includes: { ...ALL_OFF, modelCategories: true },
  });
  const eff = types.resolveTemplateVg(store.getTemplate(tmpl.id), localVg());
  assert.strictEqual(eff.categoryOverrides.Walls.visible, false);
  assert.strictEqual(eff.categoryOverrides.Dimensions.visible, true);
  assert.strictEqual(eff.categoryOverrides.Dimensions.halftone, true);
  assert.strictEqual(eff.showAnnotations, true);
});

// ── commit-strip + propagation ──────────────────────────────────────────
t("commit-strip: stored local keeps only non-included groups", () => {
  const tmpl = store.createTemplate({
    name: "Strip Tmpl", appliesTo: ["plan"], vg: tmplVg(),
    includes: { ...types.allTemplateIncludes(), detailLevel: false },
  });
  const v = addView("plan");
  assign.assignTemplateToViews(tmpl.id, [v.id], { local: "clear" });
  store.setViewLocalVg(v.id, localVg());
  const stored = store.getViewBinding(v.id).localVg;
  assert.ok(stored, "detail level is local, so a local record remains");
  assert.strictEqual(stored.detailLevel, "coarse");
  assert.deepStrictEqual(stored.categoryOverrides, {}, "included category rows stripped");
  assert.deepStrictEqual(stored.filters, [], "included filters stripped");
  assert.strictEqual(stored.showModel, false, "scalar placeholder = template value");
  // All-included: nothing local remains at all.
  const all = store.createTemplate({ name: "Strip All", appliesTo: ["plan"], vg: tmplVg() });
  const v2 = addView("plan");
  assign.assignTemplateToViews(all.id, [v2.id], { local: "clear" });
  store.setViewLocalVg(v2.id, localVg());
  assert.strictEqual(store.getViewBinding(v2.id).localVg, null);
});
t("template edit propagates after a local edit of a non-included group", () => {
  const tmpl = store.createTemplate({
    name: "Propagate Tmpl", appliesTo: ["plan"],
    vg: { ...createDefaultVg(), categoryOverrides: { Walls: row({ visible: false }) } },
    includes: { ...ALL_OFF, modelCategories: true },
  });
  const v = addView("plan");
  assign.assignTemplateToViews(tmpl.id, [v.id], { local: "clear" });
  // Local edit of a non-included group (the old freeze trigger: the VG
  // dialog committed the whole effective snapshot as local VG).
  const eff1 = store.getEffectiveVg(v.id);
  eff1.detailLevel = "coarse";
  store.setViewLocalVg(v.id, eff1);
  assert.strictEqual(store.getEffectiveVg(v.id).categoryOverrides.Walls.visible, false);
  // Template edit must still reach the view.
  const nextVg = { ...createDefaultVg(), categoryOverrides: { Walls: row({ visible: true, halftone: true }) } };
  store.updateTemplate(tmpl.id, { vg: nextVg });
  const eff2 = store.getEffectiveVg(v.id);
  assert.strictEqual(eff2.categoryOverrides.Walls.visible, true);
  assert.strictEqual(eff2.categoryOverrides.Walls.halftone, true);
  assert.strictEqual(eff2.detailLevel, "coarse", "local group untouched by template edit");
});
t("empty local filters clear template filters only when filters not included", () => {
  const open = store.createTemplate({
    name: "Filters Open", appliesTo: ["plan"], vg: tmplVg(),
    includes: { ...ALL_OFF, filters: false },
  });
  const v = addView("plan");
  assign.assignTemplateToViews(open.id, [v.id], { local: "clear" });
  store.setViewLocalVg(v.id, { ...createDefaultVg(), filters: [] });
  assert.deepStrictEqual(store.getEffectiveVg(v.id).filters, []);
  const shut = store.createTemplate({
    name: "Filters Shut", appliesTo: ["plan"], vg: tmplVg(),
    includes: { ...ALL_OFF, filters: true },
  });
  const v2 = addView("plan");
  assign.assignTemplateToViews(shut.id, [v2.id], { local: "clear" });
  store.setViewLocalVg(v2.id, { ...createDefaultVg(), filters: [] });
  assert.strictEqual(store.getEffectiveVg(v2.id).filters[0].id, "tmpl-filter");
});

// ── locked migration + release ──────────────────────────────────────────
t("locked:true migrates to all-includes on create and on restore", () => {
  const tmpl = store.createTemplate({
    name: "Locked Tmpl", appliesTo: ["plan"], vg: tmplVg(),
    locked: true, includes: { detailLevel: false },
  });
  assert.deepStrictEqual(store.getTemplate(tmpl.id).includes, types.allTemplateIncludes());
  const eff = types.resolveTemplateVg(store.getTemplate(tmpl.id), localVg());
  assert.strictEqual(eff.detailLevel, "fine", "locked ignores local detail");
  // Restore: legacy file, locked with partial includes and no underlay key.
  const snap = JSON.parse(JSON.stringify(store.serialize()));
  snap.templates.push({
    id: "legacy-locked", name: "Legacy Locked", appliesTo: ["plan"],
    vg: tmplVg(), locked: true,
    includes: { modelCategories: true, detailLevel: false },
    createdAt: "", updatedAt: "",
  });
  const issues = store.restoreSnapshot(snap);
  assert.deepStrictEqual(issues, []);
  const restored = store.getTemplate("legacy-locked");
  assert.strictEqual(restored.locked, true, "flag kept for file compat");
  assert.deepStrictEqual(restored.includes, types.allTemplateIncludes());
  assert.strictEqual(types.resolveTemplateVg(restored, localVg()).underlay.levelId, "level-9");
});
t("editing includes clears the legacy lock and releases groups with shown values", () => {
  const tmpl = store.createTemplate({
    name: "Release Tmpl", appliesTo: ["plan"],
    vg: { ...createDefaultVg(), detailLevel: "fine", categoryOverrides: { Walls: row({ visible: false }) } },
    locked: true,
  });
  const v = addView("plan");
  assign.assignTemplateToViews(tmpl.id, [v.id], { local: "clear" });
  assert.strictEqual(store.getEffectiveVg(v.id).detailLevel, "fine");
  store.updateTemplate(tmpl.id, { includes: { detailLevel: false } });
  const after = store.getTemplate(tmpl.id);
  assert.strictEqual(after.locked, false, "include edit ends the legacy lock");
  assert.strictEqual(after.includes.detailLevel, false);
  assert.strictEqual(after.includes.modelCategories, true);
  // Released group keeps the value the view was showing, now locally.
  assert.strictEqual(store.getViewBinding(v.id).localVg.detailLevel, "fine");
  assert.strictEqual(store.getEffectiveVg(v.id).detailLevel, "fine");
  assert.strictEqual(store.getEffectiveVg(v.id).categoryOverrides.Walls.visible, false);
  // And it is editable now.
  const local = store.getEffectiveVg(v.id);
  local.detailLevel = "coarse";
  store.setViewLocalVg(v.id, local);
  assert.strictEqual(store.getEffectiveVg(v.id).detailLevel, "coarse");
  assert.strictEqual(store.isIncludeGroupControlled(v.id, "detailLevel"), false);
  assert.strictEqual(store.isIncludeGroupControlled(v.id, "modelCategories"), true);
});

// ── assign helper ───────────────────────────────────────────────────────
t("multi-apply: count, bindings, ViewDef ids, one event, incompatible refused", () => {
  const tmpl = store.createTemplate({
    name: "Multi Tmpl", appliesTo: ["plan", "ceiling"],
    vg: { ...createDefaultVg(), categoryOverrides: { Ducts: row({ visible: false }) } },
    includes: { ...types.allTemplateIncludes(), detailLevel: false },
  });
  const p1 = addView("plan", "Multi P1"), p2 = addView("plan", "Multi P2");
  const rcp = addView("rcp", "Multi RCP"), sec = addView("section", "Multi Sec");
  // Pre-existing local detail on p1 must survive a keep-local multi-apply.
  store.setViewLocalVg(p1.id, { ...createDefaultVg(), detailLevel: "coarse" });
  const before = dispatched.filter((e) => e.type === "obs:vg-changed").length;
  const result = assign.assignTemplateToViews(tmpl.id, [p1.id, p2.id, rcp.id, sec.id], { local: "keep" });
  assert.deepStrictEqual(result.applied.sort(), [p1.id, p2.id, rcp.id].sort());
  assert.strictEqual(result.refused.length, 1);
  assert.strictEqual(result.refused[0].viewId, sec.id);
  for (const v of [p1, p2, rcp]) {
    assert.strictEqual(store.getViewBinding(v.id).templateId, tmpl.id);
    assert.strictEqual(views.getView(v.id).templateId, tmpl.id);
    assert.strictEqual(store.getEffectiveVg(v.id).categoryOverrides.Ducts.visible, false);
  }
  assert.strictEqual(store.getEffectiveVg(p1.id).detailLevel, "coarse", "keep-local retained");
  assert.strictEqual(store.hasViewBinding(sec.id), false, "refused view untouched");
  assert.strictEqual(views.getView(sec.id).templateId, undefined);
  const events = dispatched.filter((e) => e.type === "obs:vg-changed");
  assert.strictEqual(events.length, before + 1, "exactly one vg-changed for the batch");
  assert.deepStrictEqual(events[events.length - 1].detail.viewIds.sort(), [p1.id, p2.id, rcp.id].sort());
});
t("appliesTo: dropdown filter maps rcp↔ceiling; refusal changes nothing", () => {
  const ceiling = store.createTemplate({ name: "Ceiling Only", appliesTo: ["ceiling"] });
  const section = store.createTemplate({ name: "Section Only", appliesTo: ["section"] });
  const forRcp = assign.templatesForViewKind("rcp").map((x) => x.id);
  assert.ok(forRcp.includes(ceiling.id));
  assert.ok(!forRcp.includes(section.id));
  const plan = addView("plan", "Refusal Plan");
  const result = assign.assignTemplateToViews(section.id, [plan.id], { local: "keep" });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.applied.length, 0);
  assert.ok(/does not|applies to/.test(result.message), result.message);
  assert.strictEqual(store.hasViewBinding(plan.id), false);
  assert.strictEqual(views.getView(plan.id).templateId, undefined);
});
t("assign keep vs clear: both write binding + ViewDef", () => {
  const tmpl = store.createTemplate({
    name: "Keep Clear Tmpl", appliesTo: ["plan"], vg: tmplVg(),
    includes: { ...ALL_OFF, modelCategories: true },
  });
  const keep = addView("plan"), clear = addView("plan");
  store.setViewLocalVg(keep.id, localVg());
  store.setViewLocalVg(clear.id, localVg());
  assign.assignTemplateToViews(tmpl.id, [keep.id], { local: "keep" });
  assign.assignTemplateToViews(tmpl.id, [clear.id], { local: "clear" });
  assert.strictEqual(store.getEffectiveVg(keep.id).detailLevel, "coarse", "kept local group");
  assert.strictEqual(store.getEffectiveVg(clear.id).detailLevel, "medium", "cleared to defaults");
  assert.strictEqual(store.getEffectiveVg(keep.id).categoryOverrides.Walls.visible, false);
  assert.strictEqual(store.getEffectiveVg(clear.id).categoryOverrides.Walls.visible, false);
  assert.strictEqual(views.getView(keep.id).templateId, tmpl.id);
  assert.strictEqual(views.getView(clear.id).templateId, tmpl.id);
});
t("unassign does not resurrect; appearance kept as local", () => {
  const tmpl = store.createTemplate({
    name: "Unassign Tmpl", appliesTo: ["plan"],
    vg: { ...createDefaultVg(), detailLevel: "fine", categoryOverrides: { Walls: row({ visible: false }) } },
  });
  const v = addView("plan");
  assign.assignTemplateToViews(tmpl.id, [v.id], { local: "clear" });
  assert.strictEqual(store.getEffectiveVg(v.id).detailLevel, "fine");
  const result = assign.assignTemplateToViews(null, [v.id], { local: "keep" });
  assert.strictEqual(result.applied.length, 1);
  assert.strictEqual(store.getViewBinding(v.id).templateId, null);
  assert.strictEqual(views.getView(v.id).templateId, undefined);
  // Even a renderer still passing the stale ViewDef id as fallback must
  // not resurrect the template: the explicit-null binding wins.
  const eff = store.getEffectiveVg(v.id, tmpl.id);
  assert.strictEqual(eff.detailLevel, "fine", "appearance materialised, not template-driven");
  assert.strictEqual(eff.categoryOverrides.Walls.visible, false);
  // Template edits no longer reach the view.
  store.updateTemplate(tmpl.id, { vg: { ...createDefaultVg(), detailLevel: "coarse" } });
  assert.strictEqual(store.getEffectiveVg(v.id, tmpl.id).detailLevel, "fine");
  // Store-level explicit null behaves the same; no binding still falls back.
  store.setViewTemplate("bt-store-level", null);
  assert.strictEqual(store.getEffectiveVg("bt-store-level", tmpl.id).detailLevel, "medium");
  assert.strictEqual(store.getEffectiveVg("bt-no-binding", tmpl.id).detailLevel, "coarse");
});
t("setViewLocalVg adopts the ViewDef template instead of detaching it", () => {
  const tmpl = store.createTemplate({
    name: "Adopt Tmpl", appliesTo: ["plan"],
    vg: { ...createDefaultVg(), categoryOverrides: { Walls: row({ visible: false }) } },
    includes: { ...ALL_OFF, modelCategories: true },
  });
  const v = addView("plan");
  views.updateView(v.id, { templateId: tmpl.id }); // ViewDef only, no binding
  assert.strictEqual(store.hasViewBinding(v.id), false);
  store.setViewLocalVg(v.id, { ...createDefaultVg(), detailLevel: "coarse" });
  assert.strictEqual(store.getViewBinding(v.id).templateId, tmpl.id);
  const eff = store.getEffectiveVg(v.id, tmpl.id);
  assert.strictEqual(eff.categoryOverrides.Walls.visible, false, "template still drives model");
  assert.strictEqual(eff.detailLevel, "coarse", "local detail kept");
});
t("delete clears ViewDefs and keeps appearance (helper and store paths)", () => {
  const tmpl = store.createTemplate({
    name: "Delete Tmpl", appliesTo: ["plan"],
    vg: { ...createDefaultVg(), categoryOverrides: { Walls: row({ visible: false }) } },
  });
  const bound = addView("plan"), viewDefOnly = addView("plan");
  assign.assignTemplateToViews(tmpl.id, [bound.id], { local: "clear" });
  views.updateView(viewDefOnly.id, { templateId: tmpl.id });
  assert.strictEqual(assign.deleteTemplateEverywhere(tmpl.id), true);
  for (const v of [bound, viewDefOnly]) {
    assert.strictEqual(views.getView(v.id).templateId, undefined);
    assert.strictEqual(store.getViewBinding(v.id).templateId, null);
    assert.strictEqual(store.getEffectiveVg(v.id).categoryOverrides.Walls.visible, false,
      "appearance kept as local after delete");
  }
  // Direct store delete also clears ViewDefs via the registered hook.
  const tmpl2 = store.createTemplate({ name: "Delete Tmpl 2", appliesTo: ["plan"] });
  const v2 = addView("plan");
  assign.assignTemplateToViews(tmpl2.id, [v2.id], { local: "keep" });
  assert.strictEqual(store.deleteTemplate(tmpl2.id), true);
  assert.strictEqual(views.getView(v2.id).templateId, undefined);
});
t("duplicate preserves includes and locked; create accepts includes", () => {
  const src = store.createTemplate({
    name: "Dup Src", appliesTo: ["plan", "section"],
    includes: { ...ALL_OFF, filters: true, detailLevel: true },
  });
  const dup = store.duplicateTemplate(src.id);
  assert.deepStrictEqual(dup.includes, src.includes);
  assert.deepStrictEqual(dup.appliesTo, ["plan", "section"]);
  const lockedSrc = store.createTemplate({ name: "Dup Locked", appliesTo: ["plan"], locked: true });
  const lockedDup = store.duplicateTemplate(lockedSrc.id);
  assert.strictEqual(lockedDup.locked, true);
  assert.deepStrictEqual(lockedDup.includes, types.allTemplateIncludes());
});

// ── source wiring (entry points cannot drift back) ──────────────────────
t("wiring: dialog Include UI, controlled banner, multi-apply entry points", () => {
  const dialog = readSrc("src/modules/view-templates/vg-dialog.ts");
  assert.ok(dialog.includes("data-include="), "Include checkboxes in template-edit mode");
  assert.ok(dialog.includes("Controlled by template"), "controlled-group indication");
  assert.ok(dialog.includes("openApplyTemplateToViewsDialog"), "multi-apply checklist");
  assert.ok(dialog.includes("assignTemplateToViews"), "dialog assigns through the helper");
  assert.ok(!dialog.includes('return "default"'), "no placeholder default view");
  const panel = readSrc("src/features/views-panel.ts");
  assert.ok(panel.includes("assignTemplateToViews"), "dropdown assigns through the helper");
  assert.ok(panel.includes("templatesForViewKind"), "dropdown filtered by appliesTo");
  assert.ok(panel.includes("openApplyTemplateToViewsDialog"), "multi-apply from views panel");
  const setup = readSrc("src/modules/view-templates/setup.ts");
  assert.ok(!setup.includes('= "default"') && !setup.includes('["default"]'),
    "palette never targets a default view");
  assert.ok(setup.includes("resolveActiveViewId"), "palette applies to the active view");
  const exp = readSrc("src/features/bim-experience.ts");
  assert.ok(/function openViewTemplates\(\): void \{\s*\n\s*void import\("\.\.\/modules\/view-templates\/vg-dialog"\)/.test(exp),
    "ribbon/toolbox View Templates opens the real store dialog");
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
