/**
 * tests/batch1b2b-wave3.test.cjs
 *
 * Batch 2b wave 3: Plan Workspace opens duplicate/dependent plan
 * views; per-view grid-bubble visibility.
 *   - plan-workspace-view binding resolution: canonical fallback,
 *     duplicate override, dependent -> primary annotation source,
 *     stale/non-plan override fallback, refusals, level sync index,
 *     manual level change clears, header titles
 *   - grid bubble keys: set/unset, unknown keys preserved
 *   - store: dependent carries its own hiddenGridBubbles list;
 *     editing it never touches the primary (and vice versa)
 *   - scene generation (Views panel / sheet / PDF surface): hidden
 *     bubble drops ring+label, grid line stays; dependent's own list
 *     applies; VG Grids category still gates the whole grid
 *   - Project Browser menu: plan/RCP get "Open in Plan Workspace",
 *     other kinds do not; tree carries viewKind
 *   - source wiring: PW stamps annotation with the source id, view
 *     properties resolve from the bound view, old honesty toasts gone
 *
 * Run: `node tests/batch1b2b-wave3.test.cjs`
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch1b2b-wave3: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1b2b-w3-"));
const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true, addEventListener: () => {} };
globalThis.__els = [];
globalThis.__levels = [{ id: "level-0", name: "Level 0", elevation: 0 }];
globalThis.__grids = [
  { id: "g-a", label: "A", start: [0, 0], end: [0, 12] },
  { id: "g-1", label: "1", start: [0, 0], end: [18, 0] },
];

const stubPlugin = (map) => ({ name: "stubs", setup(b) {
  b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
  b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
} });

let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

(async () => {
  const entry = path.join(out, "entry.ts");
  fs.writeFileSync(entry, `
export * as ws from ${JSON.stringify(path.join(root, "src/modules/views/plan-workspace-view.ts"))};
export * as bubbles from ${JSON.stringify(path.join(root, "src/modules/grid-bubbles/types.ts"))};
export * as store from ${JSON.stringify(path.join(root, "src/modules/views/store.ts"))};
export { generatePlanScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/plan.ts"))};
export * as menu from ${JSON.stringify(path.join(root, "src/features/project-browser-menu.ts"))};
export * as tree from ${JSON.stringify(path.join(root, "src/features/project-browser-tree.ts"))};
export { viewTemplatesStore } from ${JSON.stringify(path.join(root, "src/modules/view-templates/view-templates-store.ts"))};
export { createDefaultVg } from ${JSON.stringify(path.join(root, "src/modules/view-templates/types.ts"))};
`);
  await esbuild.build({
    entryPoints: [entry], bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [stubPlugin([
      [/^three$/, "class Box3 {} class Matrix4 {} module.exports = { Box3, Matrix4 };"],
      [/core\/context$/, "module.exports = { ctx: { fragments: { list: new Map() }, features: {} } };"],
      [/features\/authoring$/, `module.exports = {
        getElements: () => globalThis.__els, getGrids: () => globalThis.__grids,
        getLevels: () => globalThis.__levels,
        getSelectedIds: () => [], setSelectedAuthored: () => {},
        rebuildAuthored: () => {}, markAuthoringDirty: () => {},
      };`],
      [/clash\/geometry$/, "module.exports = { getElementTriangles: () => null, modelHasItemRanges: () => false };"],
      [/native-twin\/geometry-extract$/, "module.exports = { extractElementGeometry: () => null };"],
      [/scope-box\/scope-box$/, "module.exports = { scopeBoxesForView: () => [], applyToView: () => false, listScopeBoxes: () => [] };"],
      [/phases\/phases$/, "module.exports = { phasesStore: { isVisible: () => true, phaseGraphicsFor: () => null } };"],
      [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true } };"],
    ])],
  });
  const M = require(path.join(out, "bundle.cjs"));
  const { ws, bubbles, store, menu, tree } = M;

  const planCfg = { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 };
  const views = [
    { id: "plan-level-0", kind: "plan", name: "Level 0 Plan", plan: planCfg },
    { id: "plan-copy", kind: "plan", name: "Level 0 Plan (copy)", plan: planCfg },
    { id: "plan-dep", kind: "plan", name: "Level 0 Plan (dependent)", plan: planCfg, primaryViewId: "plan-level-0" },
    { id: "rcp-0", kind: "rcp", name: "Level 0 Ceiling", plan: planCfg },
    { id: "section-a", kind: "section", name: "Section A-A" },
  ];

  await tt("refusals: non-plan kinds, missing view, no plan config", () => {
    assert.strictEqual(ws.planWorkspaceRefusal(views[0]), null);
    assert.strictEqual(ws.planWorkspaceRefusal(views[3]), null, "RCP opens");
    assert.match(ws.planWorkspaceRefusal(views[4]), /only floor plans and ceiling plans/);
    assert.match(ws.planWorkspaceRefusal(null), /no longer exists/);
    assert.match(ws.planWorkspaceRefusal({ id: "x", kind: "plan", name: "X" }), /no plan configuration/);
  });

  await tt("binding: no override = canonical plan, annotation is its own", () => {
    const b = ws.resolvePlanWorkspaceBinding({ overrideViewId: null, canonicalViewId: "plan-level-0", views });
    assert.strictEqual(b.viewId, "plan-level-0");
    assert.strictEqual(b.annotationViewId, "plan-level-0");
    assert.strictEqual(b.isOverride, false);
    assert.strictEqual(b.isDependent, false);
  });

  await tt("binding: duplicate override binds itself, own annotation", () => {
    const b = ws.resolvePlanWorkspaceBinding({ overrideViewId: "plan-copy", canonicalViewId: "plan-level-0", views });
    assert.strictEqual(b.viewId, "plan-copy");
    assert.strictEqual(b.annotationViewId, "plan-copy");
    assert.strictEqual(b.isOverride, true);
    assert.strictEqual(b.primary, null);
  });

  await tt("binding: dependent binds itself, annotation resolves to primary", () => {
    const b = ws.resolvePlanWorkspaceBinding({ overrideViewId: "plan-dep", canonicalViewId: "plan-level-0", views });
    assert.strictEqual(b.viewId, "plan-dep", "view properties are the dependent's");
    assert.strictEqual(b.annotationViewId, "plan-level-0", "annotation records are the primary's");
    assert.strictEqual(b.isDependent, true);
    assert.strictEqual(b.primary.name, "Level 0 Plan");
  });

  await tt("binding: stale or non-plan override falls back to canonical", () => {
    for (const bad of ["gone", "section-a"]) {
      const b = ws.resolvePlanWorkspaceBinding({ overrideViewId: bad, canonicalViewId: "plan-level-0", views });
      assert.strictEqual(b.viewId, "plan-level-0", bad);
      assert.strictEqual(b.isOverride, false, bad);
    }
  });

  await tt("level sync index + manual level change clears the binding", () => {
    const levels = [{ id: "level-0" }, { id: "level-1" }];
    assert.strictEqual(ws.levelIndexForPlanView(views[2], levels), 0);
    assert.strictEqual(ws.levelIndexForPlanView(
      { ...views[0], plan: { ...planCfg, levelId: "level-9" } }, levels), -1);
    assert.strictEqual(ws.workspaceOverrideAfterLevelChange("plan-dep"), null);
    assert.strictEqual(ws.workspaceOverrideAfterLevelChange(null), null);
  });

  await tt("titles name the view, dependent sharing, RCP unreflected", () => {
    assert.match(ws.planWorkspaceTitle(views[2], views[0]), /dependent of "Level 0 Plan" — annotation shared with primary/);
    assert.match(ws.planWorkspaceTitle(views[3], null), /Ceiling Plan · "Level 0 Ceiling".*unreflected/);
    assert.strictEqual(ws.planWorkspaceTitle(null), "Floor Plan");
  });

  await tt("bubble keys: set/unset round-trip, unknown keys preserved", () => {
    assert.strictEqual(bubbles.gridBubbleKey("g-a", "start"), "g-a:start");
    let hidden = bubbles.setGridBubbleHidden(undefined, "g-a", "start", true);
    assert.deepStrictEqual(hidden, ["g-a:start"]);
    assert.strictEqual(bubbles.isGridBubbleHidden(hidden, "g-a", "start"), true);
    assert.strictEqual(bubbles.isGridBubbleHidden(hidden, "g-a", "end"), false);
    hidden = bubbles.setGridBubbleHidden([...hidden, "gone:end"], "g-a", "start", false);
    assert.deepStrictEqual(hidden, ["gone:end"], "unhiding one keeps the rest");
    assert.strictEqual(bubbles.setGridBubbleHidden(hidden, "gone", "end", false), undefined,
      "empty list clears back to absent");
  });

  // ── Store integration ──────────────────────────────────────────────
  store.restoreViews([]);
  const primary = store.ensurePlanViewForLevel({ id: "level-0", name: "Level 0", elevation: 0 });
  const dependent = store.createDependentView(primary.id);

  await tt("dependent carries its own bubble list, edits stay its own", () => {
    store.updateView(dependent.id, { hiddenGridBubbles: ["g-a:start"] });
    assert.deepStrictEqual(store.getView(dependent.id).hiddenGridBubbles, ["g-a:start"]);
    assert.strictEqual(store.getView(primary.id).hiddenGridBubbles, undefined,
      "primary untouched by dependent's hide");
    store.updateView(primary.id, { hiddenGridBubbles: ["g-1:end"] });
    assert.deepStrictEqual(store.getView(dependent.id).hiddenGridBubbles, ["g-a:start"],
      "dependent untouched by primary's hide");
    store.updateView(primary.id, { hiddenGridBubbles: undefined });
  });

  await tt("scene: hidden bubble drops ring+label, grid line stays", async () => {
    const scene = await M.generatePlanScene(store.getView(dependent.id));
    const texts = scene.layers.annotation.filter((e) => e.kind === "text");
    const aTexts = texts.filter((e) => e.text === "A");
    const oneTexts = texts.filter((e) => e.text === "1");
    assert.strictEqual(aTexts.length, 1, "A start bubble hidden, end remains");
    assert.strictEqual(oneTexts.length, 2, "grid 1 bubbles both show");
    const rings = scene.layers.annotation.filter((e) => e.kind === "circle");
    assert.strictEqual(rings.length, 3, "one ring per visible bubble");
    assert.strictEqual(scene.layers.grid.length, 2, "both grid lines still draw");
  });

  await tt("scene: primary shows every bubble (dependent list does not leak)", async () => {
    const scene = await M.generatePlanScene(store.getView(primary.id));
    const texts = scene.layers.annotation.filter((e) => e.kind === "text");
    assert.strictEqual(texts.filter((e) => e.text === "A").length, 2);
    assert.strictEqual(texts.filter((e) => e.text === "1").length, 2);
  });

  await tt("scene: VG Grids category still gates line and bubbles together", async () => {
    const vg = M.createDefaultVg();
    vg.categoryOverrides.Grids = { visible: false, halftone: false, transparent: false, lineColor: null, surfaceColor: null, lineWeight: null };
    M.viewTemplatesStore.setViewLocalVg(primary.id, vg);
    try {
      const scene = await M.generatePlanScene(store.getView(primary.id));
      assert.strictEqual(scene.layers.grid.length, 0, "grid lines gated");
      const texts = scene.layers.annotation.filter((e) => e.kind === "text" && (e.text === "A" || e.text === "1"));
      assert.strictEqual(texts.length, 0, "bubbles gated with the category");
    } finally {
      M.viewTemplatesStore.setViewLocalVg(primary.id, M.createDefaultVg());
    }
  });

  await tt("menu: plan/RCP get Open in Plan Workspace, section/3d do not", () => {
    const node = (viewKind) => ({ id: "viewdef-x", kind: "view-def", label: "X", icon: "", meta: { viewId: "x", viewKind } });
    for (const kind of ["plan", "rcp"]) {
      const items = menu.menuItemsForNode(node(kind));
      const open = items.find((i) => i.id === "open-plan-workspace");
      assert.ok(open, kind + " offered");
      assert.strictEqual(open.label, "Open in Plan Workspace");
    }
    for (const kind of ["section", "elevation", "3d", "legend", "drafting", "detail"]) {
      const items = menu.menuItemsForNode(node(kind));
      assert.ok(!items.some((i) => i.id === "open-plan-workspace"), kind + " not offered");
    }
  });

  await tt("tree: stored view nodes carry viewKind for the menu", () => {
    const built = tree.buildProjectBrowserTree({
      links: [], savedViews: [], sheets: [], materials: [], families: [],
      groups: [], phases: [],
      views: [
        { id: "plan-a", kind: "plan", name: "Level 0 Plan" },
        { id: "plan-dep", kind: "plan", name: "Dep", primaryViewId: "plan-a" },
        { id: "sec-a", kind: "section", name: "Section A-A" },
      ],
    });
    const find = (nodes, id) => {
      for (const n of nodes) {
        if (n.meta && n.meta.viewId === id) return n;
        const f = n.children && find(n.children, id);
        if (f) return f;
      }
      return null;
    };
    assert.strictEqual(find(built, "plan-a").meta.viewKind, "plan");
    assert.strictEqual(find(built, "plan-dep").meta.viewKind, "plan", "dependent node too");
    assert.strictEqual(find(built, "sec-a").meta.viewKind, "section");
    const depItems = menu.menuItemsForNode(find(built, "plan-dep"));
    assert.ok(depItems.some((i) => i.id === "open-plan-workspace"), "dependent can open in PW");
  });

  await tt("source wiring: PW binds, stamps source, clears on level change", () => {
    const pw = read("src/features/plan-view-panel.ts");
    assert.match(pw, /export function openPlanViewInWorkspace\(viewId: string\): boolean/);
    assert.match(pw, /workspaceOverrideViewId = view\.id;/);
    assert.match(pw, /levelSelect\.value = String\(levelIndex\);/, "level control syncs");
    assert.match(pw, /function annoSourceViewId\(\): string/);
    assert.match(pw, /toolState\.click\(w\.x, w\.z, annoSourceViewId\(\),/, "canonical tools write to source");
    assert.ok((pw.match(/viewId: annoSourceViewId\(\),/g) || []).length >= 10,
      "record stamps use the source id");
    assert.match(pw, /clearWorkspaceOverride\(\)/, "manual level change clears");
    assert.match(pw, /annotation shared with primary/, "dependent labelled in UI");
    assert.match(pw, /section\("Grid Bubbles"\)/, "bubble UI present");
    assert.match(pw, /Unhide All Bubbles/);
    assert.match(pw, /isGridBubbleHidden\(hiddenBubbles, t\.gridId, t\.gridEnd\)/,
      "canvas filters hidden bubbles");
  });

  await tt("source wiring: scene filter + generator stamps bubble identity", () => {
    const gen = read("src/modules/views/generators/plan.ts");
    assert.match(gen, /isGridBubbleHidden\(def\.hiddenGridBubbles, t\.gridId, t\.gridEnd\)/);
    const planGen = read("src/modules/drawings/plan-generator.ts");
    assert.match(planGen, /gridId: b\.gridId,/);
    assert.match(planGen, /gridEnd: b\.end,/);
  });

  await tt("source wiring: browser action wired, old honesty toasts gone", () => {
    const pb = read("src/features/project-browser.ts");
    assert.match(pb, /case "open-plan-workspace":/);
    assert.match(pb, /openPlanViewInWorkspace\(String\(node\.meta\?\.viewId/);
    assert.ok(!/plan workspace edits the/.test(pb), "old PB toast gone");
    assert.ok(!/plan workspace edits the/.test(read("src/shell/ribbon.ts")), "old ribbon toast gone");
    assert.match(pb, /Open in Plan Workspace to edit this copy's own annotation/);
  });

  console.log(`\nbatch1b2b-wave3: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
