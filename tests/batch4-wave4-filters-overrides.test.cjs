/**
 * Batch 4 Wave 4 — richer filters, element overrides, phase and
 * linked graphics.
 *
 * Behavioural where the modules are pure or generator-driven (real
 * TypeScript via the esbuild/stub harness the earlier waves use, one
 * bundle so store instances are shared):
 *  A. Filter operators + named-filter matching (multi-category,
 *     AND/OR, no-rules).
 *  B. Legacy migration: per-view rules → named filters losslessly,
 *     dedupe/conflict, store restore, template filters group.
 *  C. Precedence cascade: object style < phase < VG category <
 *     subcategory < linked < filter (priority order) < element;
 *     tri-state halftone/transparency, graded opacity, hide rules.
 *  D. Element overrides: persistence, duplicate copies, dependent
 *     inherits, template strip survival, plan/section/elevation.
 *  E. Phase graphics: status, defaults (existing halftone,
 *     demolished dashed), Show All stands down, settings persist,
 *     plan + section scene output.
 *  F. Linked fragments: category VG + per-link override hide /
 *     halftone / colour in the plan scene; model-level gate.
 *  G. Legacy registry shim: vocabulary/override conversion, sink
 *     writes into views, delete removes applications.
 *  H. SVG/PDF opacity; DOM surfaces source-pinned.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch4-wave4: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch4w4-"));

const ls = new Map();
global.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.__els = [];
globalThis.__levels = [];
globalThis.__grids = [];
globalThis.__fragments = new Map();
globalThis.__tris = {};

const entry = path.join(out, "entry.ts");
fs.writeFileSync(entry, `
export { generatePlanScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/plan.ts"))};
export { generateSectionScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/section.ts"))};
export { generateElevationScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/elevation.ts"))};
export * as vgApply from ${JSON.stringify(path.join(root, "src/modules/view-templates/vg-apply.ts"))};
export * as vgTypes from ${JSON.stringify(path.join(root, "src/modules/view-templates/types.ts"))};
export * as filterEdit from ${JSON.stringify(path.join(root, "src/modules/view-templates/filter-edit.ts"))};
export * as filters from ${JSON.stringify(path.join(root, "src/modules/view-filters/view-filters.ts"))};
export { viewTemplatesStore } from ${JSON.stringify(path.join(root, "src/modules/view-templates/view-templates-store.ts"))};
export * as viewsStore from ${JSON.stringify(path.join(root, "src/modules/views/store.ts"))};
export { phasesStore, defaultPhaseGraphics } from ${JSON.stringify(path.join(root, "src/modules/phases/phases.ts"))};
export { objectStylesStore } from ${JSON.stringify(path.join(root, "src/modules/object-styles/store.ts"))};
export * as elementOverride from ${JSON.stringify(path.join(root, "src/modules/view-templates/element-override-dialog.ts"))};
export { visibilityFilter } from ${JSON.stringify(path.join(root, "src/modules/visibility/visibility-filter.ts"))};
export { renderSceneToSvg } from ${JSON.stringify(path.join(root, "src/modules/views/renderers/svg.ts"))};
export { drawScene2DToPdf, createPdfDocument } from ${JSON.stringify(path.join(root, "src/modules/export/pdf.ts"))};
`);

const STUBS = [
  [/^three$/, `
    class Vector3 { constructor(x=0,y=0,z=0){this.x=x;this.y=y;this.z=z;} }
    class Box3 {
      constructor(min,max){ this.min=min||new Vector3(); this.max=max||new Vector3(); }
      clone(){ return new Box3({...this.min},{...this.max}); }
      applyMatrix4(){ return this; }
      isEmpty(){ return false; }
    }
    class Matrix4 { clone(){ return new Matrix4(); } }
    module.exports = { Box3, Matrix4, Vector3 };
  `],
  [/core\/context$/, "module.exports = { ctx: { fragments: { get list(){ return globalThis.__fragments; } }, features: {} } };"],
  [/features\/authoring$/, `module.exports = {
    getElements: () => globalThis.__els, getGrids: () => globalThis.__grids,
    getLevels: () => globalThis.__levels,
    getSelectedIds: () => [], setSelectedAuthored: () => {},
    rebuildAuthored: () => {}, markAuthoringDirty: () => {},
  };`],
  [/clash\/geometry$/, "module.exports = { getElementTriangles: (obj, id) => globalThis.__tris[id] ?? null, modelHasItemRanges: () => true };"],
  [/native-twin\/geometry-extract$/, "module.exports = { extractElementGeometry: async () => ({ ok: false, tris: [] }) };"],
  [/scope-box\/scope-box$/, "module.exports = { scopeBoxesForView: () => [], applyToView: () => false };"],
  [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true, boot: () => {} } };"],
  [/region-migration$/, "module.exports = { migrateLegacyRegionsNow: () => {} };"],
];

let pass = 0, fail = 0;
const tt = async (n, f) => {
  try { await f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); }
};

const vg = (o = {}) => ({
  categoryOverrides: {}, filters: [], appliedFilters: [],
  elementOverrides: {}, linkedOverrides: {},
  showAnnotations: true, showModel: true,
  detailLevel: "medium", modelDisplay: "shaded", ...o,
});
const ov = (o = {}) => ({
  visible: true, halftone: false, transparent: false,
  lineColor: null, surfaceColor: null, lineWeight: null, ...o,
});
const wall = (id, start, end, extra = {}) => ({
  id, type: "wall", name: id,
  params: { start, end, height: 3, elevation: 0, thickness: 0.2 },
  properties: {}, ...extra,
});
const planDef = (id = "p", scale = 50) => ({
  id, kind: "plan", name: "P", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  plan: { levelId: "L0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0.5, viewDepth: 1 },
});
const secDef = (id = "s", scale = 50) => ({
  id, kind: "section", name: "S", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  section: { cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right", top: 6, bottom: -1, farClip: 30 },
});
const elevDef = (id = "e", scale = 50) => ({
  id, kind: "elevation", name: "E", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  elevation: { direction: "north", origin: [0, 3, -15], farClip: 60 },
});
const allEntities = (scene) => Object.values(scene.layers).flat();
const bySource = (scene, id) => allEntities(scene).filter((e) => e.source === id);

/** Axis-aligned box as 12 triangles, [x,y,z]×3 per tri. */
function boxTris(x0, y0, z0, x1, y1, z1) {
  const v = [
    [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
    [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
  ];
  const faces = [
    [0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1],
    [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0],
  ];
  const tris = [];
  for (const [a, b, c, d] of faces) {
    tris.push([...v[a], ...v[b], ...v[c]]);
    tris.push([...v[a], ...v[c], ...v[d]]);
  }
  return tris;
}

(async () => {
  await esbuild.build({
    entryPoints: [entry], bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [{ name: "stubs", setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        for (const [re] of STUBS) if (re.test(a.path)) return { path: a.path, namespace: "stub" };
      });
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
        for (const [re, code] of STUBS) if (re.test(a.path)) return { contents: code, loader: "js" };
      });
    } }],
  });
  const M = require(path.join(out, "bundle.cjs"));

  const resetAll = () => {
    M.filters.resetViewFilters();
    M.objectStylesStore.reset();
    M.viewTemplatesStore.resetToSeeds();
    M.phasesStore.importState(null);
    M.phasesStore.resetGraphics();
    globalThis.__els = [];
    globalThis.__grids = [];
    globalThis.__levels = [];
    globalThis.__fragments = new Map();
    globalThis.__tris = {};
  };
  const bindVg = (viewId, state) =>
    M.viewTemplatesStore.setViewLocalVg(viewId, state);

  // ── A. Operators + matching ─────────────────────────────────────
  await tt("A: every operator, incl. new ones; missing parameter rules", () => {
    const el = { id: "w1", type: "wall", properties: { "Fire Rating": "60", Mark: "W-101" } };
    const m = (parameter, operator, value) =>
      M.vgApply.filterConditionMatches({ parameter, operator, value }, el);
    assert.strictEqual(m("Mark", "equals", "w-101"), true);
    assert.strictEqual(m("Mark", "notEquals", "W-102"), true);
    assert.strictEqual(m("Mark", "contains", "10"), true);
    assert.strictEqual(m("Mark", "notContains", "99"), true);
    assert.strictEqual(m("Mark", "notContains", "10"), false);
    assert.strictEqual(m("Mark", "beginsWith", "W-"), true);
    assert.strictEqual(m("Mark", "beginsWith", "X"), false);
    assert.strictEqual(m("Mark", "endsWith", "101"), true);
    assert.strictEqual(m("Fire Rating", "greater", 30), true);
    assert.strictEqual(m("Fire Rating", "greaterOrEqual", 60), true);
    assert.strictEqual(m("Fire Rating", "less", 90), true);
    assert.strictEqual(m("Fire Rating", "lessOrEqual", 60), true);
    assert.strictEqual(m("Fire Rating", "exists", ""), true);
    assert.strictEqual(m("Nope", "exists", ""), false);
    assert.strictEqual(m("Nope", "notExists", ""), true);
    assert.strictEqual(m("Nope", "notContains", "x"), false, "missing never matches a value test");
    assert.strictEqual(m("Category", "equals", "Walls"), true);
  });

  await tt("A: named filter multi-category, AND/OR, no-rules, canonical ids", () => {
    resetAll();
    const f = M.filters.createViewFilter({
      name: "Rated", categories: ["walls", "doors"],
      rules: [
        { parameter: "Fire Rating", operator: "greaterOrEqual", value: 60 },
        { parameter: "Mark", operator: "beginsWith", value: "W" },
      ],
      override: { lineColor: "#dc2626" },
    });
    assert.deepStrictEqual(f.categories, ["Walls", "Doors"], "legacy vocab canonicalised");
    const wallEl = { id: "1", type: "wall", properties: { "Fire Rating": 60, Mark: "W1" } };
    const doorEl = { id: "2", type: "door", properties: { "Fire Rating": 30, Mark: "D1" } };
    const ductEl = { id: "3", type: "duct", properties: { "Fire Rating": 60, Mark: "W1" } };
    assert.strictEqual(M.vgApply.namedFilterMatches(f, wallEl), true);
    assert.strictEqual(M.vgApply.namedFilterMatches(f, doorEl), false, "AND: both must hold");
    assert.strictEqual(M.vgApply.namedFilterMatches(f, ductEl), false, "category gate");
    const orF = M.filters.updateViewFilter(f.id, { ruleLogic: "or" });
    assert.strictEqual(M.vgApply.namedFilterMatches(orF, doorEl), false, "OR: neither holds");
    const door2 = { id: "4", type: "door", properties: { "Fire Rating": 90, Mark: "D1" } };
    assert.strictEqual(M.vgApply.namedFilterMatches(orF, door2), true, "OR: one holds");
    const bare = M.filters.createViewFilter({ name: "All walls", categories: ["Walls"] });
    assert.strictEqual(M.vgApply.namedFilterMatches(bare, wallEl), true, "no rules = category match");
    assert.strictEqual(M.vgApply.namedFilterMatches(bare, doorEl), false);
  });

  // ── B. Migration ────────────────────────────────────────────────
  await tt("B: legacy rules migrate losslessly, dedupe, conflict suffix", () => {
    resetAll();
    const rules = [
      { id: "r1", name: "Hide ducts", category: "Ducts", parameter: "System", operator: "equals", value: "Exhaust", hide: true, enabled: true },
      { id: "r2", name: "Emphasize doors", category: "Doors", parameter: "Category", operator: "exists", value: "", hide: false, enabled: false, override: { lineWeight: 2.5, lineColor: "#b45309" } },
    ];
    const applied = M.filters.migrateLegacyFilterRules(rules);
    assert.strictEqual(applied.length, 2);
    assert.strictEqual(applied[1].enabled, false, "enabled carries over");
    const hide = M.filters.getViewFilter(applied[0].filterId);
    assert.strictEqual(hide.name, "Hide ducts");
    assert.deepStrictEqual(hide.categories, ["Ducts"]);
    assert.deepStrictEqual(hide.rules, [{ parameter: "System", operator: "equals", value: "Exhaust" }]);
    assert.strictEqual(hide.override.visible, false, "hide becomes visible=false");
    const emph = M.filters.getViewFilter(applied[1].filterId);
    assert.strictEqual(emph.override.lineColor, "#b45309");
    assert.strictEqual(emph.override.lineWeight, 2.5);
    // Same rule again (another view / reopened file): one entry.
    const again = M.filters.migrateLegacyFilterRules(rules);
    assert.deepStrictEqual(again.map((a) => a.filterId), applied.map((a) => a.filterId));
    assert.strictEqual(M.filters.listViewFilters().length, 2);
    // Same id, different content: suffixed, not merged.
    const conflict = M.filters.migrateLegacyFilterRules([
      { ...rules[0], name: "Different", value: "Supply" },
    ]);
    assert.notStrictEqual(conflict[0].filterId, applied[0].filterId);
    assert.strictEqual(M.filters.getViewFilter(conflict[0].filterId).name, "Different");
  });

  await tt("B: store restore migrates legacy localVg + template filters", () => {
    resetAll();
    const legacyVg = {
      categoryOverrides: {}, showAnnotations: true, showModel: true,
      detailLevel: "medium", modelDisplay: "shaded",
      filters: [
        { id: "old1", name: "Old hide", category: "Pipes", parameter: "Mark", operator: "contains", value: "X", hide: true, enabled: true },
      ],
    };
    const issues = M.viewTemplatesStore.restoreSnapshot({
      templates: [{
        id: "t1", name: "T", appliesTo: ["plan"], locked: false,
        includes: {}, vg: legacyVg, createdAt: "", updatedAt: "",
      }],
      bindings: { v1: { templateId: null, localVg: legacyVg } },
    });
    assert.deepStrictEqual(issues, []);
    const eff = M.viewTemplatesStore.getEffectiveVg("v1");
    assert.deepStrictEqual(eff.filters, [], "legacy list cleared");
    assert.strictEqual(eff.appliedFilters.length, 1);
    assert.strictEqual(M.filters.getViewFilter(eff.appliedFilters[0].filterId).name, "Old hide");
    const tmpl = M.viewTemplatesStore.getTemplate("t1");
    assert.strictEqual(tmpl.vg.appliedFilters.length, 1, "template migrated too");
    assert.strictEqual(tmpl.vg.appliedFilters[0].filterId, eff.appliedFilters[0].filterId,
      "same rule, one registry entry");
    // Template applied to a view: filters group carries applications.
    M.viewTemplatesStore.setViewBinding("v2", "t1", null);
    assert.strictEqual(M.viewTemplatesStore.getEffectiveVg("v2").appliedFilters.length, 1);
  });

  await tt("B: module-state reset after documentation restore keeps migrated filters", () => {
    resetAll();
    const stray = M.filters.createViewFilter({ name: "Previous project", categories: ["Walls"] });
    const legacyVg = {
      categoryOverrides: {}, showAnnotations: true, showModel: true,
      detailLevel: "medium", modelDisplay: "shaded",
      filters: [
        { id: "old9", name: "Migrated", category: "Walls", parameter: "Mark", operator: "equals", value: "X", hide: true, enabled: true },
      ],
    };
    // Project open order: documentation first, module state second.
    M.viewTemplatesStore.restoreSnapshot({
      templates: [], bindings: { v1: { templateId: null, localVg: legacyVg } },
    });
    const applied = M.viewTemplatesStore.getEffectiveVg("v1").appliedFilters;
    assert.strictEqual(applied.length, 1);
    M.filters.importViewFiltersState(null); // no viewFilters key: reset
    assert.ok(M.filters.getViewFilter(applied[0].filterId),
      "migrated definition survives the reset");
    assert.strictEqual(M.filters.getViewFilter(stray.id), undefined,
      "unreferenced previous-project filter does not leak");
    // Snapshot without the migrated filter: still preserved.
    M.filters.importViewFiltersState({ filters: [], bindings: [] });
    assert.ok(M.filters.getViewFilter(applied[0].filterId));
  });

  // ── C. Precedence ───────────────────────────────────────────────
  await tt("C: cascade object<phase<VG<sub<linked<filter<element", () => {
    resetAll();
    const [existing, current] = M.phasesStore.list();
    M.phasesStore.setCurrent(current.id);
    M.phasesStore.setFilter("show-complete");
    M.phasesStore.setGraphics("existing", { lineColor: "#phase0" });
    M.objectStylesStore.setObjectStyleField("Walls", "projection", "color", "#object");
    const filter = M.filters.createViewFilter({
      name: "F", categories: ["Walls"], override: { lineColor: "#filter" },
    });
    const el = {
      id: "w1", type: "wall", linkId: "model-a",
      phaseCreated: existing.id, properties: {},
    };
    const base = {
      categoryOverrides: {
        Walls: ov({ lineColor: "#vgcat" }),
        "Walls.CommonEdges": ov({ lineColor: "#vgsub" }),
      },
      linkedOverrides: { "model-a": { lineColor: "#linked" } },
      appliedFilters: [{ filterId: filter.id, enabled: true, visible: true }],
      elementOverrides: { w1: { lineColor: "#element" } },
    };
    const resolve = (state, sub) =>
      M.vgApply.resolveElementVisibility(el, vg(state), {}, sub === undefined ? "CommonEdges" : sub);
    assert.strictEqual(resolve(base).lineColor, "#element");
    assert.strictEqual(resolve({ ...base, elementOverrides: {} }).lineColor, "#filter");
    assert.strictEqual(resolve({ ...base, elementOverrides: {}, appliedFilters: [] }).lineColor, "#linked");
    assert.strictEqual(resolve({ ...base, elementOverrides: {}, appliedFilters: [], linkedOverrides: {} }).lineColor, "#vgsub");
    assert.strictEqual(resolve({ ...base, elementOverrides: {}, appliedFilters: [], linkedOverrides: {} }, null).lineColor, "#vgcat");
    assert.strictEqual(resolve({ categoryOverrides: {} }, null).lineColor, "#phase0",
      "phase above object style");
    M.phasesStore.setGraphics("existing", {});
    assert.strictEqual(resolve({ categoryOverrides: {} }, null).lineColor, "#object");
  });

  await tt("C: filter priority order, per-view override, hide rules", () => {
    resetAll();
    const red = M.filters.createViewFilter({ name: "Red", categories: ["Walls"], override: { lineColor: "#ff0000", lineWeight: 5 } });
    const blue = M.filters.createViewFilter({ name: "Blue", categories: ["Walls"], override: { lineColor: "#0000ff" } });
    const el = { id: "w1", type: "wall", properties: {} };
    const applied = (list) => vg({ appliedFilters: list });
    const entry = (f, o = {}) => ({ filterId: f.id, enabled: true, visible: true, ...o });
    let r = M.vgApply.resolveElementVisibility(el, applied([entry(red), entry(blue)]));
    assert.strictEqual(r.lineColor, "#0000ff", "later wins per field");
    assert.strictEqual(r.lineWeight, 5, "earlier field survives");
    r = M.vgApply.resolveElementVisibility(el, applied([entry(blue), entry(red)]));
    assert.strictEqual(r.lineColor, "#ff0000", "reorder changes the winner");
    r = M.vgApply.resolveElementVisibility(el, applied([
      entry(red, { override: { lineColor: "#00ff00" } }),
    ]));
    assert.strictEqual(r.lineColor, "#00ff00", "per-view override over filter's own");
    r = M.vgApply.resolveElementVisibility(el, applied([entry(red, { enabled: false })]));
    assert.strictEqual(r.lineColor, undefined, "disabled application does nothing");
    r = M.vgApply.resolveElementVisibility(el, applied([entry(red, { visible: false })]));
    assert.strictEqual(r.visible, false, "application visibility hides");
    const hideF = M.filters.createViewFilter({ name: "Hide", categories: ["Walls"], override: { visible: false } });
    const showF = M.filters.createViewFilter({ name: "Show", categories: ["Walls"], override: { visible: true } });
    r = M.vgApply.resolveElementVisibility(el, applied([entry(hideF), entry(showF)]));
    assert.strictEqual(r.visible, false, "later filter cannot un-hide");
  });

  await tt("C: tri-state halftone/transparency, graded opacity, element hide", () => {
    resetAll();
    const el = { id: "w1", type: "wall", properties: {} };
    const catHalf = { categoryOverrides: { Walls: ov({ halftone: true }) } };
    let r = M.vgApply.resolveElementVisibility(el, vg(catHalf));
    assert.strictEqual(r.halftone, true);
    r = M.vgApply.resolveElementVisibility(el, vg({
      ...catHalf, elementOverrides: { w1: { halftone: false } },
    }));
    assert.strictEqual(r.halftone, false, "element override un-halftones");
    r = M.vgApply.resolveElementVisibility(el, vg({
      elementOverrides: { w1: { transparency: 60 } },
    }));
    assert.ok(Math.abs(r.opacity - 0.4) < 1e-9, `opacity ${r.opacity}`);
    r = M.vgApply.resolveElementVisibility(el, vg({
      categoryOverrides: { Walls: ov({ transparent: true }) },
      elementOverrides: { w1: { transparency: 10 } },
    }));
    assert.ok(Math.abs(r.opacity - 0.35) < 1e-9, "fainter wins");
    r = M.vgApply.resolveElementVisibility(el, vg({
      categoryOverrides: { Walls: ov({ transparent: true }) },
      elementOverrides: { w1: { transparent: false } },
    }));
    assert.strictEqual(r.opacity, undefined, "element un-transparents");
    r = M.vgApply.resolveElementVisibility(el, vg({
      elementOverrides: { w1: { visible: false } },
    }));
    assert.strictEqual(r.visible, false, "element hide");
    r = M.vgApply.resolveElementVisibility(el, vg({
      categoryOverrides: { Walls: ov({ visible: false }) },
      elementOverrides: { w1: { visible: true } },
    }));
    assert.strictEqual(r.visible, false, "element cannot resurrect hidden category");
  });

  // ── D. Element overrides ────────────────────────────────────────
  await tt("D: element override persists, duplicates, dependent inherits", () => {
    resetAll();
    const def = planDef("plan-a");
    M.viewsStore.addView(def);
    M.elementOverride.setElementOverridesInView("plan-a", ["w1"], { lineColor: "#123456" });
    assert.strictEqual(
      M.elementOverride.elementOverrideInView("plan-a", "w1").lineColor, "#123456");
    const snap = M.viewTemplatesStore.serialize();
    const copy = M.viewsStore.duplicateView("plan-a");
    assert.ok(copy, "duplicated");
    assert.strictEqual(
      M.elementOverride.elementOverrideInView(copy.id, "w1").lineColor, "#123456",
      "duplicate copies element overrides");
    const dep = M.viewsStore.createDependentView("plan-a");
    assert.ok(dep, "dependent created");
    assert.strictEqual(
      M.elementOverride.elementOverrideInView(dep.id, "w1").lineColor, "#123456",
      "dependent inherits primary's");
    // Editing through the dependent writes the primary.
    M.elementOverride.setElementOverridesInView(dep.id, ["w2"], { halftone: true });
    assert.strictEqual(
      M.elementOverride.elementOverrideInView("plan-a", "w2").halftone, true);
    // Serialize/restore round-trip.
    M.viewTemplatesStore.resetToSeeds();
    assert.strictEqual(M.elementOverride.elementOverrideInView("plan-a", "w1"), undefined);
    M.viewTemplatesStore.restoreSnapshot(snap);
    assert.strictEqual(
      M.elementOverride.elementOverrideInView("plan-a", "w1").lineColor, "#123456",
      "round-trips through the project snapshot");
    // Reset clears.
    M.elementOverride.setElementOverridesInView("plan-a", ["w1"], {});
    assert.strictEqual(M.elementOverride.elementOverrideInView("plan-a", "w1"), undefined);
  });

  await tt("D: template controlling every group cannot strip element/linked overrides", () => {
    resetAll();
    const tmpl = M.viewTemplatesStore.createTemplate({
      name: "All", appliesTo: ["plan"], locked: true,
      vg: vg({ elementOverrides: { w9: { lineColor: "#999999" } } }),
    });
    assert.deepStrictEqual(tmpl.vg.elementOverrides, {},
      "template never carries element overrides");
    M.viewsStore.addView(planDef("plan-t"));
    M.viewTemplatesStore.setViewBinding("plan-t", tmpl.id, null);
    M.elementOverride.setElementOverridesInView("plan-t", ["w1"], { lineColor: "#123456" });
    assert.strictEqual(
      M.elementOverride.elementOverrideInView("plan-t", "w1").lineColor, "#123456",
      "survives commit-strip under a locked template");
    const eff = M.viewTemplatesStore.getEffectiveVg("plan-t");
    eff.linkedOverrides = { "model-a": { halftone: true } };
    M.viewTemplatesStore.setViewLocalVg("plan-t", eff);
    assert.strictEqual(
      M.viewTemplatesStore.getEffectiveVg("plan-t").linkedOverrides["model-a"].halftone,
      true, "linked override survives too");
  });

  await tt("D: element override + filter paint in plan/section/elevation scenes", async () => {
    resetAll();
    const filter = M.filters.createViewFilter({
      name: "Hide marked", categories: ["Walls"],
      rules: [{ parameter: "Mark", operator: "equals", value: "HIDE-ME" }],
      override: { visible: false },
    });
    const state = vg({
      appliedFilters: [{ filterId: filter.id, enabled: true, visible: true }],
      elementOverrides: { w1: { lineColor: "#123456", transparency: 50 } },
    });
    for (const [def, gen, els] of [
      [planDef("plan-a"), M.generatePlanScene, [
        wall("w1", [0, 0], [6, 0], { properties: { Mark: "KEEP" } }),
        wall("w2", [0, 3], [6, 3], { properties: { Mark: "HIDE-ME" } })]],
      [secDef("sec-a"), M.generateSectionScene, [
        wall("w1", [0, -3], [0, 3], { properties: { Mark: "KEEP" } }),
        wall("w2", [3, -3], [3, 3], { properties: { Mark: "HIDE-ME" } })]],
      [elevDef("elev-a"), M.generateElevationScene, [
        wall("w1", [0, -2], [6, -2], { properties: { Mark: "KEEP" } }),
        wall("w2", [0, 2], [6, 2], { properties: { Mark: "HIDE-ME" } })]],
    ]) {
      globalThis.__els = els;
      bindVg(def.id, vg());
      const baseline = await gen(def);
      bindVg(def.id, state);
      const scene = await gen(def);
      // Section/elevation entities carry no source id (pre-existing),
      // so hiding is proven by entity count, colour by ink.
      assert.ok(allEntities(scene).length < allEntities(baseline).length,
        `${def.kind}: filter hides matching wall (${allEntities(baseline).length} -> ${allEntities(scene).length})`);
      if (def.kind === "plan") {
        assert.strictEqual(bySource(scene, "w2").length, 0, "plan: w2 gone");
        assert.ok(bySource(scene, "w1").length > 0, "plan: w1 draws");
      }
      const coloured = allEntities(scene).some((e) =>
        (e.stroke && e.stroke.color === "#123456")
        || (e.kind === "hatch" && e.color === "#123456"));
      assert.ok(coloured, `${def.kind}: element colour paints`);
      const faded = allEntities(scene).some((e) =>
        (e.stroke && e.stroke.opacity !== undefined && e.stroke.opacity <= 0.5)
        || (e.opacity !== undefined && e.opacity <= 0.5)
        || (e.fill && e.fill.opacity <= 0.5));
      assert.ok(faded, `${def.kind}: element transparency paints`);
    }
  });

  // ── E. Phase graphics ───────────────────────────────────────────
  await tt("E: phase status + defaults + Show All stands down", () => {
    resetAll();
    const [existing, current] = M.phasesStore.list();
    M.phasesStore.setCurrent(current.id);
    M.phasesStore.setFilter("show-complete");
    const st = (a) => M.phasesStore.statusOf(a);
    assert.strictEqual(st({ phaseCreated: current.id, phaseDemolished: null }), "new");
    assert.strictEqual(st({ phaseCreated: existing.id, phaseDemolished: null }), "existing");
    assert.strictEqual(st({ phaseCreated: existing.id, phaseDemolished: current.id }), "demolished");
    assert.strictEqual(st({ phaseCreated: current.id, phaseDemolished: current.id }), "temporary");
    assert.strictEqual(st({ phaseCreated: null, phaseDemolished: null }), "none");
    assert.deepStrictEqual(
      M.phasesStore.phaseGraphicsFor({ phaseCreated: existing.id, phaseDemolished: null }),
      { halftone: true }, "existing halftones by default");
    assert.deepStrictEqual(
      M.phasesStore.phaseGraphicsFor({ phaseCreated: existing.id, phaseDemolished: current.id }),
      { linePattern: "dash", cutLinePattern: "dash" }, "demolished dashes by default");
    assert.strictEqual(
      M.phasesStore.phaseGraphicsFor({ phaseCreated: null, phaseDemolished: null }),
      null, "unassigned untouched");
    M.phasesStore.setFilter("show-all");
    assert.strictEqual(
      M.phasesStore.phaseGraphicsFor({ phaseCreated: existing.id, phaseDemolished: null }),
      null, "Show All makes no status distinction");
    // 3D role numbers unchanged under defaults.
    M.phasesStore.setFilter("show-complete");
    assert.deepStrictEqual(
      M.phasesStore.graphicOverride({ phaseCreated: existing.id, phaseDemolished: null }),
      { role: "existing", opacity: 0.7, dashed: false });
    assert.deepStrictEqual(
      M.phasesStore.graphicOverride({ phaseCreated: existing.id, phaseDemolished: current.id }),
      { role: "demo", opacity: 0.45, dashed: true });
  });

  await tt("E: phase graphics paint in plan + section; settings persist", async () => {
    resetAll();
    const [existing, current] = M.phasesStore.list();
    M.phasesStore.setCurrent(current.id);
    M.phasesStore.setFilter("show-complete");
    globalThis.__els = [
      wall("old", [0, 0], [6, 0], { phaseCreated: existing.id }),
      wall("new", [0, 3], [6, 3], { phaseCreated: current.id }),
      wall("plain", [0, 6], [6, 6]),
    ];
    bindVg("plan-a", vg());
    const scene = await M.generatePlanScene(planDef("plan-a"));
    const oldSegs = bySource(scene, "old").filter((e) => e.kind === "line");
    assert.ok(oldSegs.length && oldSegs.every((e) => e.stroke.color === "#9ca3af"),
      "existing wall halftone grey in plan");
    const newSegs = bySource(scene, "new").filter((e) => e.kind === "line");
    assert.ok(newSegs.length && newSegs.some((e) => e.stroke.color !== "#9ca3af"),
      "new wall not halftoned");
    const plainSegs = bySource(scene, "plain").filter((e) => e.kind === "line");
    assert.ok(plainSegs.length && plainSegs.some((e) => e.stroke.color !== "#9ca3af"),
      "unassigned wall untouched");
    globalThis.__els = [wall("old", [0, -3], [0, 3], { phaseCreated: existing.id })];
    bindVg("sec-a", vg());
    const sec = await M.generateSectionScene(secDef("sec-a"));
    assert.ok(allEntities(sec).some((e) =>
      (e.stroke && e.stroke.color === "#9ca3af") || e.color === "#9ca3af"),
      "existing wall halftone in section");
    // Demolished dashed under Show Demolished.
    M.phasesStore.setFilter("show-demo");
    globalThis.__els = [
      wall("demo", [0, 0], [6, 0], { phaseCreated: existing.id, phaseDemolished: current.id }),
    ];
    const demoScene = await M.generatePlanScene(planDef("plan-a"));
    const demoSegs = bySource(demoScene, "demo").filter((e) => e.kind === "line");
    assert.ok(demoSegs.length && demoSegs.some((e) => Array.isArray(e.stroke.dash) && e.stroke.dash.length),
      "demolished wall dashed in plan");
    // Settings persist through export/import; custom settings reach 2D.
    M.phasesStore.setFilter("show-complete");
    M.phasesStore.setGraphics("existing", { lineColor: "#7c3aed" });
    const snap = M.phasesStore.exportState();
    M.phasesStore.importState(null);
    assert.deepStrictEqual(M.phasesStore.getGraphics().existing, { halftone: true });
    M.phasesStore.importState(snap);
    assert.deepStrictEqual(M.phasesStore.getGraphics().existing, { lineColor: "#7c3aed" });
    globalThis.__els = [wall("old", [0, 0], [6, 0], { phaseCreated: existing.id })];
    const custom = await M.generatePlanScene(planDef("plan-a"));
    assert.ok(bySource(custom, "old").some((e) => e.stroke && e.stroke.color === "#7c3aed"),
      "custom existing colour paints");
  });

  // ── F. Linked fragments ─────────────────────────────────────────
  const fragmentModel = (id, items) => ({
    name: id,
    getItemsIdsWithGeometry: async () => items.map((i) => i.id),
    getBoxes: async (ids) => ids.map((itemId) => {
      const it = items.find((i) => i.id === itemId);
      return {
        isEmpty: () => false,
        clone() { return this; },
        applyMatrix4() { return this; },
        min: { x: it.box[0], y: it.box[1], z: it.box[2] },
        max: { x: it.box[3], y: it.box[4], z: it.box[5] },
      };
    }),
    getItemsOfCategories: async () => {
      const byCat = {};
      for (const it of items) (byCat[it.category] ??= []).push(it.id);
      return byCat;
    },
    object: { updateMatrixWorld: () => {}, matrixWorld: { clone: () => ({}) } },
  });

  await tt("F: linked fragment category VG + link override in plan scene", async () => {
    resetAll();
    globalThis.__tris = {
      11: boxTris(0, 0, 0, 4, 3, 0.2),
      12: boxTris(0, 0, 3, 4, 3, 3.3),
    };
    globalThis.__fragments = new Map([["model-a", fragmentModel("model-a", [
      { id: 11, category: "IFCWALL", box: [0, 0, 0, 4, 3, 0.2] },
      { id: 12, category: "IFCBEAM", box: [0, 0, 3, 4, 3, 3.3] },
    ])]]);
    const fragSegs = (scene) =>
      allEntities(scene).filter((e) => e.kind === "line" && (e.source === "11" || e.source === "12"));

    bindVg("plan-a", vg());
    let scene = await M.generatePlanScene(planDef("plan-a"));
    assert.ok(fragSegs(scene).length > 0, "fragments draw by default");

    bindVg("plan-a", vg({ categoryOverrides: { Walls: ov({ visible: false }) } }));
    scene = await M.generatePlanScene(planDef("plan-a"));
    assert.strictEqual(
      allEntities(scene).filter((e) => e.source === "11").length, 0,
      "hiding Walls hides the linked wall");
    assert.ok(allEntities(scene).some((e) => e.source === "12"),
      "linked beam still draws");

    bindVg("plan-a", vg({ linkedOverrides: { "model-a": { visible: false } } }));
    scene = await M.generatePlanScene(planDef("plan-a"));
    assert.strictEqual(fragSegs(scene).length, 0, "link hidden in this view");

    bindVg("plan-a", vg({ linkedOverrides: { "model-a": { halftone: true } } }));
    scene = await M.generatePlanScene(planDef("plan-a"));
    const half = fragSegs(scene);
    assert.ok(half.length && half.every((e) => e.stroke.color === "#9ca3af"),
      "link halftone greys fragment ink");

    bindVg("plan-a", vg({ linkedOverrides: { "model-a": { lineColor: "#0ea5e9", cutLineColor: "#0ea5e9" } } }));
    scene = await M.generatePlanScene(planDef("plan-a"));
    assert.ok(fragSegs(scene).some((e) => e.stroke.color === "#0ea5e9"),
      "link line colour stamps fragments");

    // Direct resolver: model-level gate + element override key.
    const gate = M.vgApply.resolveFragmentVisibility(
      vg({ linkedOverrides: { "model-a": { visible: false } } }), "model-a", "", null);
    assert.strictEqual(gate.visible, false);
    const item = M.vgApply.resolveFragmentVisibility(
      vg({ elementOverrides: { "model-a:11": { visible: false } } }),
      "model-a", "11", "Walls");
    assert.strictEqual(item.visible, false, "element override keyed model:item");
  });

  // ── G. Legacy shim ──────────────────────────────────────────────
  await tt("G: legacy registry shim converts and writes through the sink", () => {
    resetAll();
    const f = M.filters.createViewFilter({
      name: "Legacy", categories: ["beams"],
      rules: [{ parameter: "Mark", operator: "not-equals", value: "X" }],
      overrides: {
        projectionColor: 0xff0000, cutColor: 0x00ff00, lineWeight: 3,
        surfacePattern: null, cutPattern: null, transparency: 0,
        halftone: false, visible: true,
      },
    });
    assert.deepStrictEqual(f.categories, ["StructuralFraming"]);
    assert.strictEqual(f.rules[0].operator, "notEquals");
    assert.strictEqual(f.override.lineColor, "#ff0000");
    assert.strictEqual(f.override.cutLineColor, "#00ff00");
    assert.strictEqual(M.filters.matchesFilter(f, "beams", { Mark: "Y" }), true);
    assert.strictEqual(M.filters.matchesFilter(f, "walls", { Mark: "Y" }), false);
    assert.strictEqual(M.filters.evaluateRule(
      { parameter: "Mark", operator: "between", value: 1, upper: 5 }, { Mark: 3 }), true);
    // Sink: applying writes the view's local VG.
    M.viewsStore.addView(planDef("plan-g"));
    assert.strictEqual(M.filters.addFilterToView("plan-g", f.id), true);
    const eff = M.viewTemplatesStore.getEffectiveVg("plan-g");
    assert.strictEqual(eff.appliedFilters.length, 1);
    assert.strictEqual(eff.appliedFilters[0].filterId, f.id);
    assert.deepStrictEqual(M.filters.getViewBinding("plan-g").filterIds, [f.id]);
    assert.strictEqual(M.filters.toggleFilterInView("plan-g", f.id), false);
    assert.strictEqual(
      M.viewTemplatesStore.getEffectiveVg("plan-g").appliedFilters[0].enabled, false);
    // Delete removes the application everywhere.
    assert.strictEqual(M.filters.deleteViewFilter(f.id), true);
    assert.strictEqual(
      M.viewTemplatesStore.getEffectiveVg("plan-g").appliedFilters.length, 0);
    // Legacy persisted shape imports.
    M.filters.importViewFiltersState({
      filters: [{
        id: "vf-7", name: "Old", categories: ["walls"],
        rules: [{ parameter: "FireRating", operator: "equals", value: "60" }],
        overrides: {
          projectionColor: 0xff0000, cutColor: 0xff0000, lineWeight: 3,
          surfacePattern: null, cutPattern: null, transparency: 0,
          halftone: true, visible: true,
        },
      }],
      bindings: [{ viewId: "plan-g", filterIds: ["vf-7"], enabled: { "vf-7": true } }],
    });
    const imported = M.filters.getViewFilter("vf-7");
    assert.deepStrictEqual(imported.categories, ["Walls"]);
    assert.strictEqual(imported.override.halftone, true);
    assert.strictEqual(
      M.viewTemplatesStore.getEffectiveVg("plan-g").appliedFilters[0].filterId, "vf-7",
      "legacy binding applied to the view");
  });

  await tt("G: 3D visibility filter reads named filters + element overrides", () => {
    resetAll();
    const f = M.filters.createViewFilter({
      name: "Hide marked", categories: ["Walls"],
      rules: [{ parameter: "Mark", operator: "equals", value: "X" }],
      override: { visible: false },
    });
    M.visibilityFilter.setAppliedFilters([{ filterId: f.id, enabled: true, visible: true }]);
    M.visibilityFilter.setElementOverrides({ w9: { visible: false } });
    const el = (id, mark) => ({ id, category: "Walls", properties: { Mark: mark } });
    assert.strictEqual(M.visibilityFilter.isVisible(el("w1", "X")), false);
    assert.strictEqual(M.visibilityFilter.isVisible(el("w2", "Y")), true);
    assert.strictEqual(M.visibilityFilter.isVisible(el("w9", "Y")), false);
    M.visibilityFilter.setAppliedFilters([]);
    M.visibilityFilter.setElementOverrides({});
  });

  // ── H. SVG/PDF + wiring pins ────────────────────────────────────
  await tt("H: graded transparency reaches SVG and PDF", async () => {
    resetAll();
    globalThis.__els = [wall("w1", [0, 0], [6, 0])];
    bindVg("plan-a", vg({ elementOverrides: { w1: { transparency: 50 } } }));
    const scene = await M.generatePlanScene(planDef("plan-a"));
    class FakeEl {
      constructor(tag) { this.tagName = tag; this.attrs = {}; this.children = []; }
      setAttribute(k, v) { this.attrs[k] = v; }
      appendChild(c) { this.children.push(c); return c; }
    }
    global.document = { createElementNS: (ns, tag) => new FakeEl(tag) };
    const svg = M.renderSceneToSvg(scene, { scale: 50, padding: 1, widthPx: 100, heightPx: 100 });
    const all = [];
    const walk = (el) => { all.push(el); (el.children || []).forEach(walk); };
    walk(svg);
    delete global.document;
    assert.ok(all.some((e) => String(e.attrs["stroke-opacity"]) === "0.5"),
      "SVG stroke opacity 0.5");
    const { doc, regular, bold } = await M.createPdfDocument();
    const page = doc.addPage([400, 400]);
    M.drawScene2DToPdf(page, regular, bold, scene, 50, 50, 200);
    const bytes = await doc.save({ useObjectStreams: false });
    const zlib = require("zlib");
    let raw = Buffer.from(bytes).toString("latin1");
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try { raw += zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { /* not flate */ }
    }
    assert.ok(/\/GS\d+ gs/.test(raw) || raw.includes("/ca 0.5"),
      "PDF carries 0.5 alpha graphics state");
  });

  await tt("H: dialogs, panels, ribbon and maturity are wired", () => {
    const dialog = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(dialog.includes('data-tab="linked"'), "Linked Models tab");
    assert.ok(dialog.includes("renderFiltersTab") && dialog.includes("appliedFilters"),
      "Filters tab edits applications");
    assert.ok(dialog.includes("openFilterEditor"), "filter definition editor reachable");
    assert.ok(dialog.includes("Priority"), "priority reorder UI");
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(pw.includes("Override Graphics in View"), "PW selection override button");
    assert.ok(pw.includes("cadLinkOv"), "PW CAD link override");
    assert.ok(pw.includes("resolveFragmentVisibility"), "PW fragment VG parity");
    const views = read("src/features/views-panel.ts");
    assert.ok(views.includes("openElementOverrideDialog"), "Views panel override button");
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(ribbon.includes('"Phase Graphics"'), "Manage ▸ Phase Graphics");
    assert.ok(ribbon.includes('openVgDialog(tab ? { tab } : undefined)'),
      "ribbon opens VG on the Filters tab directly");
    const maturity = read("src/features/feature-maturity.ts");
    assert.ok(maturity.includes("DEFAULT APPEARANCE CHANGE"),
      "default appearance change documented in maturity");
    assert.ok(maturity.includes("section/elevation do not draw linked fragments"),
      "linked divergence named");
    const pkg = JSON.parse(read("package.json"));
    assert.strictEqual(pkg.scripts["test:batch4-wave4"],
      "node tests/batch4-wave4-filters-overrides.test.cjs");
  });

  console.log(`batch4-wave4: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log("  FAIL harness: " + (e.stack || e.message));
  console.log(`batch4-wave4: ${pass} passed, ${fail + 1} failed`);
  process.exit(1);
});
