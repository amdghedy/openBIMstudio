/**
 * Batch 4 Wave 2 — object styles, subcategories, line patterns,
 * line weights by scale.
 *
 * Behavioural where the modules are pure or generator-driven (real
 * TypeScript via the esbuild/stub harness the earlier waves use, one
 * bundle so store instances are shared):
 *  A. Subcategory taxonomy + precedence cascade (object style <
 *     VG category < VG subcategory < filter), visibility AND.
 *  B. Line-weight-by-scale table values at several scales; the 1:50
 *     column is the historical ladder exactly.
 *  C. Line pattern/style registry; detail lines resolve a named
 *     line style live.
 *  D. Store persistence (serialize/restore/reset) and the absorbed
 *     line-weights shim writing through to object styles.
 *  E. Plan scene: defaults reproduce current ink exactly; an object
 *     style change reaches the plan; Doors.Swing hides only the
 *     swing; Doors hides the hosted door; VG pattern dashes; pen
 *     weight resolves by view scale.
 *  F. Section/elevation: object style + subcategory reach opening
 *     parts; level datum subcategories.
 *  G. SVG/PDF dash arrays; PDF pen floor removed (weights 1-2 print).
 * DOM surfaces (VG dialog, Object Styles dialog, ribbon, Plan
 * Workspace paint) are source-pinned, as in the earlier waves.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch4-wave2: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch4w2-"));

const ls = new Map();
global.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};
globalThis.__els = [];
globalThis.__levels = [];
globalThis.__grids = [];
globalThis.__vg = null;

const entry = path.join(out, "entry.ts");
fs.writeFileSync(entry, `
export { generatePlanScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/plan.ts"))};
export { generateSectionScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/section.ts"))};
export { generateElevationScene } from ${JSON.stringify(path.join(root, "src/modules/views/generators/elevation.ts"))};
export { buildAnnotationLayer } from ${JSON.stringify(path.join(root, "src/modules/views/annotation-layer.ts"))};
export * as annotations from ${JSON.stringify(path.join(root, "src/modules/views/annotations.ts"))};
export * as vgApply from ${JSON.stringify(path.join(root, "src/modules/view-templates/vg-apply.ts"))};
export * as osTypes from ${JSON.stringify(path.join(root, "src/modules/object-styles/types.ts"))};
export { objectStylesStore } from ${JSON.stringify(path.join(root, "src/modules/object-styles/store.ts"))};
export * as lineWeights from ${JSON.stringify(path.join(root, "src/modules/line-weights/types.ts"))};
export * as detailItems from ${JSON.stringify(path.join(root, "src/modules/views/detail-items.ts"))};
export { renderSceneToSvg } from ${JSON.stringify(path.join(root, "src/modules/views/renderers/svg.ts"))};
export { drawScene2DToPdf, createPdfDocument, pdfStrokeThickness } from ${JSON.stringify(path.join(root, "src/modules/export/pdf.ts"))};
export { emptyScene } from ${JSON.stringify(path.join(root, "src/modules/views/scene.ts"))};
`);

const STUBS = [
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
  [/scope-box\/scope-box$/, "module.exports = { scopeBoxesForView: () => [], applyToView: () => false };"],
  [/views\/store$/, `module.exports = {
    getView: () => null, listViews: () => [],
    annotationSourceViewId: (id) => id, vgSourceViewId: (id) => id,
  };`],
  [/view-templates\/view-templates-store$/, `module.exports = { viewTemplatesStore: {
    getEffectiveVg: () => globalThis.__vg, hasViewBinding: () => false,
    getViewBinding: () => ({ templateId: null, localVg: null }),
    setViewTemplate: () => {}, setViewLocalVg: () => {},
  } };`],
  [/phases\/phases$/, "module.exports = { phasesStore: { isVisible: () => true, phaseGraphicsFor: () => null } };"],
  [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true } };"],
  [/filled-regions\/types$/, `module.exports = {
    getRegions: () => [], addRegion: () => {},
    planRegionCutPlaneAt: () => null, planRegionHighestCut: () => null,
  };`],
  [/filled-regions\/scene-entities$/, "module.exports = { regionSceneEntities: () => [] };"],
  [/region-migration$/, "module.exports = { migrateLegacyRegionsNow: () => {} };"],
  [/revisions\/model$/, "module.exports = { listAllRevisions: () => [], listCloudsVisibleInView: () => [] };"],
  [/keynotes\/types$/, "module.exports = { getAssignments: () => [], getKeynoteTagMode: () => 'code', assignKeynote: () => {} };"],
  [/keynotes\/render$/, "module.exports = { keynoteAnchorFromElements: () => null, keynoteTagSceneEntities: () => [], keynoteTagsFromAssignments: () => [], KEYNOTE_TAG_INK: '#111827' };"],
  [/sheets\/sheets$/, "module.exports = { listSheets: () => [] };"],
];

let pass = 0, fail = 0;
const tt = async (n, f) => {
  try { await f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); }
};

const vg = (o = {}) => ({
  categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true,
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
const door = (id, hostId) => ({
  id, type: "door", name: id, hostId,
  params: { width: 0.9, height: 2.1, elevation: 0, offsetAlongHost: 3 },
  properties: {},
});
const planDef = (scale = 50) => ({
  id: "p", kind: "plan", name: "P", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  plan: { levelId: "L0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0.5, viewDepth: 1 },
});
const secDef = (scale = 50) => ({
  id: "s", kind: "section", name: "S", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  section: {
    cutLine: { x1: -5, z1: 0, x2: 5, z2: 0 }, lookDir: "right",
    top: 6, bottom: -1, farClip: 30,
  },
});
const elevDef = (scale = 50) => ({
  id: "e", kind: "elevation", name: "E", scale, discipline: "COORD",
  crop: null, createdAt: 0, updatedAt: 0,
  elevation: { direction: "north", origin: [0, 3, -15], farClip: 60 },
});
const allEntities = (scene) => Object.values(scene.layers).flat();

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
  const store = M.objectStylesStore;
  const resetAll = () => { store.reset(); globalThis.__vg = vg(); globalThis.__grids = []; globalThis.__levels = []; };

  // ── A. Taxonomy + precedence ────────────────────────────────────
  await tt("A: taxonomy covers the scoped categories with tagged parts", () => {
    const T = M.osTypes.SUBCATEGORIES;
    for (const [cat, subs] of Object.entries({
      Doors: ["Panel", "Swing"], Windows: ["Frame", "Glass"],
      Grids: ["Line", "Bubble"], Levels: ["Line", "Head"],
      Walls: ["CommonEdges"], Sections: ["Line", "Head"],
    })) {
      for (const sub of subs) {
        assert.ok(T[cat]?.some((x) => x.id === sub), `${cat}.${sub} in taxonomy`);
      }
    }
    assert.deepStrictEqual(M.osTypes.parseCategoryKey("Doors.Swing"),
      { category: "Doors", subcategory: "Swing" });
    assert.deepStrictEqual(M.osTypes.parseCategoryKey("Walls"),
      { category: "Walls", subcategory: null });
  });
  await tt("A: precedence object < VG category < VG subcategory < filter", () => {
    resetAll();
    store.setObjectStyleField("Doors", "cut", "color", "#100000");
    store.setObjectStyleField("Doors.Swing", "cut", "color", "#200000");
    const el = { id: "d1", type: "door" };
    // Object style subcategory wins over category.
    let r = M.vgApply.resolveElementVisibility(el, vg(), {}, "Swing");
    assert.strictEqual(r.cutLineColor, "#200000");
    // VG category beats object style.
    r = M.vgApply.resolveElementVisibility(el,
      vg({ categoryOverrides: { Doors: ov({ cutLineColor: "#300000" }) } }), {}, "Swing");
    assert.strictEqual(r.cutLineColor, "#300000");
    // VG subcategory beats VG category.
    r = M.vgApply.resolveElementVisibility(el, vg({ categoryOverrides: {
      Doors: ov({ cutLineColor: "#300000" }),
      "Doors.Swing": ov({ cutLineColor: "#400000" }),
    } }), {}, "Swing");
    assert.strictEqual(r.cutLineColor, "#400000");
    // Filter beats all.
    r = M.vgApply.resolveElementVisibility(el, vg({
      categoryOverrides: { "Doors.Swing": ov({ cutLineColor: "#400000" }) },
      filters: [{
        id: "f", name: "f", category: "Doors", parameter: "Category",
        operator: "exists", value: "", hide: false,
        override: { cutLineColor: "#500000" }, enabled: true,
      }],
    }), {}, "Swing");
    assert.strictEqual(r.cutLineColor, "#500000");
    // Panel (no subcategory object style) inherits the category one.
    r = M.vgApply.resolveElementVisibility(el, vg(), {}, "Panel");
    assert.strictEqual(r.cutLineColor, "#100000");
  });
  await tt("A: visibility AND — parent hides parts, part hides only itself", () => {
    resetAll();
    const el = { id: "d1", type: "door" };
    const parentHidden = vg({ categoryOverrides: { Doors: ov({ visible: false }) } });
    assert.strictEqual(M.vgApply.resolveElementVisibility(el, parentHidden, {}, "Swing").visible, false);
    assert.strictEqual(M.vgApply.resolveElementVisibility(el, parentHidden).visible, false);
    const swingHidden = vg({ categoryOverrides: { "Doors.Swing": ov({ visible: false }) } });
    assert.strictEqual(M.vgApply.resolveElementVisibility(el, swingHidden, {}, "Swing").visible, false);
    assert.strictEqual(M.vgApply.resolveElementVisibility(el, swingHidden, {}, "Panel").visible, true);
    assert.strictEqual(M.vgApply.resolveElementVisibility(el, swingHidden).visible, true);
    // Legacy VG row (projection fields only) paints both bands.
    const legacy = vg({ categoryOverrides: { Doors: ov({ lineColor: "#123456", lineWeight: 7 }) } });
    const r = M.vgApply.resolveElementVisibility(el, legacy, {}, "Panel");
    assert.strictEqual(r.lineColor, "#123456");
    assert.strictEqual(r.cutLineColor, "#123456");
    assert.strictEqual(r.cutLineWeight, 7);
  });

  // ── B. Line weights by scale ────────────────────────────────────
  await tt("B: 1:50 column is the historical ladder; other scales differ", () => {
    resetAll();
    const ladder = [0.10, 0.13, 0.18, 0.25, 0.35, 0.50, 0.70, 0.90,
      1.20, 1.50, 1.80, 2.10, 2.50, 3.00, 3.50, 4.00];
    ladder.forEach((pt, i) => {
      assert.ok(Math.abs(M.vgApply.lineWeightToPt(i + 1, 50) - pt) < 1e-9,
        `weight ${i + 1} at 1:50 = ${pt}pt`);
      assert.ok(Math.abs(M.vgApply.lineWeightToPt(i + 1) - pt) < 1e-9,
        "no scale = 1:50");
    });
    // Smaller scale (1:200) heavier, larger scale (1:10) lighter.
    assert.ok(M.vgApply.lineWeightToPt(5, 200) > M.vgApply.lineWeightToPt(5, 50));
    assert.ok(M.vgApply.lineWeightToPt(5, 10) < M.vgApply.lineWeightToPt(5, 50));
    assert.ok(M.vgApply.lineWeightToPt(1, 500) > M.vgApply.lineWeightToPt(1, 50));
    // Band lookup: 1:75 reads the 1:100 column, 1:1000 the 1:500.
    assert.strictEqual(M.vgApply.lineWeightToPt(5, 75), M.vgApply.lineWeightToPt(5, 100));
    assert.strictEqual(M.vgApply.lineWeightToPt(5, 1000), M.vgApply.lineWeightToPt(5, 500));
    // Editable: a table edit moves the resolved width.
    store.setLineWeightMm(5, M.osTypes.LINE_WEIGHT_SCALE_BANDS.indexOf(50), 0.5);
    assert.ok(Math.abs(M.vgApply.lineWeightToPt(5, 50) - 0.5 * 72 / 25.4) < 1e-9);
    store.resetLineWeightTable();
    assert.ok(Math.abs(M.vgApply.lineWeightToPt(5, 50) - 0.35) < 1e-9);
  });

  // ── C. Patterns / line styles / detail lines ────────────────────
  await tt("C: pattern registry carries the historical band dashes", () => {
    resetAll();
    const state = store.getState();
    assert.deepStrictEqual(M.osTypes.patternDash(state, "overhead"), [1.2, 0.8]);
    assert.deepStrictEqual(M.osTypes.patternDash(state, "beyond"), [0.4, 1.0]);
    assert.deepStrictEqual(M.osTypes.patternDash(state, "grid"), [3, 0.6, 0.6, 0.6]);
    assert.strictEqual(M.osTypes.patternDash(state, "solid"), null);
    assert.strictEqual(M.osTypes.patternDash(state, "no-such-pattern"), undefined);
    for (const id of ["hidden", "center", "phantom", "dash", "dot", "dash-dot"]) {
      assert.ok(M.osTypes.findLinePattern(state, id), `${id} pattern exists`);
    }
    for (const id of ["thin-lines", "medium-lines", "wide-lines", "hidden-lines",
      "centerline", "overhead", "demolition"]) {
      assert.ok(M.osTypes.findLineStyle(state, id), `${id} line style exists`);
    }
    // User pattern round-trips through the store.
    assert.strictEqual(store.addLinePattern(
      { id: "mine", name: "Mine", dash: [2, 1], builtin: false }), true);
    assert.deepStrictEqual(M.osTypes.patternDash(store.getState(), "mine"), [2, 1]);
    assert.strictEqual(store.removeLinePattern("mine"), true);
  });
  await tt("C: detail line resolves its named line style live", () => {
    resetAll();
    const item = {
      id: "dl1", viewId: "v", kind: "line",
      points: [[0, 0], [1, 0]],
      style: { color: "#111827", widthPt: 0.25, dash: null },
      lineStyleId: "hidden-lines", createdAt: 0,
    };
    const [e] = M.detailItems.detailItemEntities(item, 50);
    assert.strictEqual(e.stroke.color, "#6b7280");
    assert.deepStrictEqual(e.stroke.dash, [1.6, 0.8]);
    assert.ok(Math.abs(e.stroke.widthPt - 0.18) < 1e-9, "weight 3 at 1:50");
    // Editing the style restyles the line; unknown id keeps baked ink.
    const cur = M.osTypes.findLineStyle(store.getState(), "hidden-lines");
    store.upsertLineStyle({ ...cur, color: "#dc2626" });
    assert.strictEqual(M.detailItems.detailItemEntities(item, 50)[0].stroke.color, "#dc2626");
    store.removeLineStyle("hidden-lines");
    assert.strictEqual(M.detailItems.detailItemEntities(item, 50)[0].stroke.color, "#6b7280",
      "revert restores the built-in");
    const orphan = { ...item, lineStyleId: "gone" };
    assert.strictEqual(M.detailItems.detailItemEntities(orphan, 50)[0].stroke.color, "#111827");
  });

  // ── D. Persistence + line-weights shim ──────────────────────────
  await tt("D: state persists only when non-default; restore validates", () => {
    resetAll();
    assert.strictEqual(store.serialize(), undefined, "defaults do not bloat the project file");
    store.setObjectStyleField("Walls", "cut", "weight", 8);
    const snap = store.serialize();
    assert.ok(snap && snap.objectStyles.Walls.cut.weight === 8);
    store.reset();
    assert.strictEqual(store.serialize(), undefined);
    store.restore(snap);
    assert.strictEqual(store.getState().objectStyles.Walls.cut.weight, 8);
    store.restore({ objectStyles: { "__proto__": { cut: { weight: 9 } }, Walls: { cut: { weight: "x" } } } });
    assert.strictEqual(store.getState().objectStyles.Walls, undefined, "malformed rows dropped");
    assert.strictEqual({}.polluted, undefined);
    store.restore(null);
    assert.strictEqual(store.serialize(), undefined, "malformed snapshot resets");
  });
  await tt("D: line-weights shim reads/writes object styles", () => {
    resetAll();
    const before = M.lineWeights.getLineWeight("wall");
    assert.strictEqual(before.color, "#111827");
    M.lineWeights.setLineWeight("wall", 0.25, "#dc2626");
    const row = store.getState().objectStyles.Walls.projection;
    assert.strictEqual(row.color, "#dc2626");
    assert.strictEqual(row.weight, 7, "0.25mm at 1:50 is pen 7 (0.70pt)");
    assert.strictEqual(M.lineWeights.getLineWeight("wall").color, "#dc2626");
    assert.ok(M.lineWeights.listLineWeights().length >= 10);
  });

  // ── E. Plan scene ───────────────────────────────────────────────
  const planEls = () => [wall("w1", [-3, 0], [3, 0]), door("d1", "w1")];
  await tt("E: plan defaults reproduce current ink exactly", async () => {
    resetAll();
    globalThis.__els = planEls();
    const scene = await M.generatePlanScene(planDef(50));
    const wallSegs = scene.layers.cut.filter((e) => e.source === "w1" && e.kind === "line");
    assert.ok(wallSegs.length > 0, "wall cut segments drawn");
    assert.ok(wallSegs.every((e) => e.stroke.color === "#111827"
      && Math.abs(e.stroke.widthPt - 0.35) < 1e-9 && e.stroke.dash === null),
      "plan cut ink unchanged");
    assert.ok(wallSegs.every((e) => e.subcategory === "CommonEdges"), "wall edges tagged");
    const swing = scene.layers.cut.find((e) => e.kind === "arc");
    assert.ok(swing && swing.subcategory === "Swing", "swing arc tagged");
    assert.strictEqual(swing.stroke.color, "#111827");
    const panel = scene.layers.cut.find((e) => e.subcategory === "Panel");
    assert.ok(panel, "door panel tagged");
  });
  await tt("E: object style change reaches the plan scene", async () => {
    resetAll();
    globalThis.__els = planEls();
    store.setObjectStyleField("Walls", "cut", "color", "#dc2626");
    store.setObjectStyleField("Walls", "cut", "weight", 8);
    store.setObjectStyleField("Doors.Swing", "cut", "patternId", "hidden");
    const scene = await M.generatePlanScene(planDef(50));
    const wallSegs = scene.layers.cut.filter((e) => e.source === "w1" && e.kind === "line");
    assert.ok(wallSegs.every((e) => e.stroke.color === "#dc2626"
      && Math.abs(e.stroke.widthPt - 0.9) < 1e-9),
      "Walls cut object style paints the plan");
    const swing = scene.layers.cut.find((e) => e.kind === "arc");
    assert.deepStrictEqual(swing.stroke.dash, [1.6, 0.8], "swing pattern from object style");
    const panel = scene.layers.cut.find((e) => e.subcategory === "Panel");
    assert.strictEqual(panel.stroke.dash, null, "panel keeps solid");
    // VG subcategory beats the object style.
    globalThis.__vg = vg({ categoryOverrides: {
      "Doors.Swing": ov({ cutLinePattern: "center" }),
    } });
    const scene2 = await M.generatePlanScene(planDef(50));
    assert.deepStrictEqual(
      scene2.layers.cut.find((e) => e.kind === "arc").stroke.dash,
      [6, 1.2, 1.2, 1.2], "VG subcategory pattern wins");
  });
  await tt("E: Doors.Swing hides only the swing; Doors hides the hosted door", async () => {
    resetAll();
    globalThis.__els = planEls();
    globalThis.__vg = vg({ categoryOverrides: { "Doors.Swing": ov({ visible: false }) } });
    let scene = await M.generatePlanScene(planDef(50));
    assert.ok(!scene.layers.cut.some((e) => e.kind === "arc"), "swing hidden");
    assert.ok(scene.layers.cut.some((e) => e.subcategory === "Panel"), "panel still draws");
    globalThis.__vg = vg({ categoryOverrides: { Doors: ov({ visible: false }) } });
    scene = await M.generatePlanScene(planDef(50));
    assert.ok(!allEntities(scene).some((e) => e.source === "d1"),
      "hosted door parts gated by the Doors row");
    assert.ok(scene.layers.cut.some((e) => e.source === "w1"), "wall still draws");
  });
  await tt("E: pen weight resolves by view scale in the plan scene", async () => {
    resetAll();
    globalThis.__els = planEls();
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ cutLineWeight: 5 }) } });
    const at50 = await M.generatePlanScene(planDef(50));
    const at200 = await M.generatePlanScene(planDef(200));
    const w50 = at50.layers.cut.find((e) => e.source === "w1" && e.kind === "line").stroke.widthPt;
    const w200 = at200.layers.cut.find((e) => e.source === "w1" && e.kind === "line").stroke.widthPt;
    assert.ok(Math.abs(w50 - 0.35) < 1e-9);
    assert.ok(w200 > w50, `1:200 pen heavier than 1:50 (${w200} > ${w50})`);
    assert.ok(Math.abs(w200 - M.vgApply.lineWeightToPt(5, 200)) < 1e-9);
  });
  await tt("E: grid line/bubble subcategories gate separately in plan", async () => {
    resetAll();
    globalThis.__els = planEls();
    globalThis.__grids = [{ id: "g1", label: "A", start: [0, -4], end: [0, 4] }];
    let scene = await M.generatePlanScene(planDef(50));
    assert.ok(scene.layers.grid.length > 0, "grid line draws");
    assert.ok(scene.layers.annotation.some((e) => e.subcategory === "Bubble"),
      "grid bubble tagged");
    globalThis.__vg = vg({ categoryOverrides: { "Grids.Bubble": ov({ visible: false }) } });
    scene = await M.generatePlanScene(planDef(50));
    assert.ok(scene.layers.grid.length > 0, "grid line survives bubble hide");
    assert.ok(!scene.layers.annotation.some((e) => e.subcategory === "Bubble"),
      "bubbles hidden");
    globalThis.__vg = vg({ categoryOverrides: { "Grids.Line": ov({ lineColor: "#dc2626" }) } });
    scene = await M.generatePlanScene(planDef(50));
    assert.ok(scene.layers.grid.every((e) => e.stroke.color === "#dc2626"),
      "Grids.Line colour paints the line");
  });

  // ── F. Section / elevation ──────────────────────────────────────
  await tt("F: object style + subcategory reach section/elevation openings", async () => {
    resetAll();
    // Wall behind the cut (z=-3) with a hosted door projects in section.
    globalThis.__els = [wall("w1", [-3, -3], [3, -3]), door("d1", "w1")];
    let scene = await M.generateSectionScene(secDef(50));
    const panel = scene.layers.project.find((e) => e.subcategory === "Panel");
    assert.ok(panel, "projected door panel tagged in section");
    assert.strictEqual(panel.stroke.color, "#6b7280", "section projection ink unchanged by default");
    store.setObjectStyleField("Doors", "projection", "color", "#dc2626");
    scene = await M.generateSectionScene(secDef(50));
    assert.strictEqual(
      scene.layers.project.find((e) => e.subcategory === "Panel").stroke.color,
      "#dc2626", "Doors object style reaches the section");
    globalThis.__vg = vg({ categoryOverrides: { "Doors.Panel": ov({ visible: false }) } });
    scene = await M.generateSectionScene(secDef(50));
    assert.ok(!scene.layers.project.some((e) => e.subcategory === "Panel"),
      "Doors.Panel hides the projected panel");
    // Elevation: same door on the facade.
    resetAll();
    globalThis.__els = [wall("w1", [-3, 0], [3, 0]), door("d1", "w1")];
    store.setObjectStyleField("Doors.Panel", "projection", "color", "#16a34a");
    scene = await M.generateElevationScene(elevDef(50));
    assert.strictEqual(
      scene.layers.project.find((e) => e.subcategory === "Panel").stroke.color,
      "#16a34a", "Doors.Panel object style reaches the elevation");
  });
  await tt("F: level datum Line/Head subcategories gate separately", async () => {
    resetAll();
    globalThis.__els = [wall("w1", [-2, -3], [2, -3])];
    globalThis.__levels = [{ id: "l0", name: "Level 0", elevation: 0 }];
    globalThis.__vg = vg({ categoryOverrides: { "Levels.Head": ov({ visible: false }) } });
    const scene = await M.generateSectionScene(secDef(50));
    assert.ok(scene.layers.annotation.some((e) => e.subcategory === "Line"),
      "datum line draws");
    assert.ok(!scene.layers.annotation.some((e) => e.subcategory === "Head"),
      "datum head hidden");
  });

  // ── G. SVG / PDF ────────────────────────────────────────────────
  await tt("G: pattern dash reaches SVG and PDF; pen floor removed", async () => {
    resetAll();
    assert.strictEqual(M.pdfStrokeThickness(0.1), 0.1, "weight 1 prints at 0.1pt");
    assert.strictEqual(M.pdfStrokeThickness(0.13), 0.13, "weight 2 prints at 0.13pt");
    assert.strictEqual(M.pdfStrokeThickness(0), 0.25, "invalid width falls back");
    class FakeEl {
      constructor(tag) { this.tagName = tag; this.attrs = {}; this.children = []; }
      setAttribute(k, v) { this.attrs[k] = v; }
      appendChild(c) { this.children.push(c); return c; }
    }
    global.document = { createElementNS: (ns, tag) => new FakeEl(tag) };
    const scene = M.emptyScene();
    scene.layers.cut.push({ kind: "line", x1: 0, z1: 0, x2: 2, z2: 0,
      stroke: { color: "#111827", widthPt: 0.1, dash: [1.6, 0.8] } });
    const svg = M.renderSceneToSvg(scene, { scale: 50, padding: 1, widthPx: 100, heightPx: 100 });
    const all = [];
    const walk = (el) => { all.push(el); (el.children || []).forEach(walk); };
    walk(svg);
    const line = all.find((e) => e.tagName === "line");
    assert.ok(line.attrs["stroke-dasharray"], "SVG carries the dash array");
    delete global.document;
    const { doc, regular, bold } = await M.createPdfDocument();
    const page = doc.addPage([400, 400]);
    M.drawScene2DToPdf(page, regular, bold, scene, 50, 50, 200);
    const bytes = await doc.save({ useObjectStreams: false });
    const zlib = require("zlib");
    let raw = Buffer.from(bytes).toString("latin1");
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try { raw += zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { /* not flate */ }
    }
    assert.ok(/0\.1[0-9.]* w/.test(raw), "PDF line width operator is the authored 0.1pt");
    assert.ok(!/0\.18 w/.test(raw), "the old 0.18pt floor is gone");
    assert.ok(raw.includes(" d"), "PDF dash operator present");
  });

  // ── H. DOM surfaces (source pins) ───────────────────────────────
  await tt("H: VG dialog expands subcategories, pattern + cut columns wired", () => {
    const dlg = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(/data-expand/.test(dlg), "subcategory expander");
    assert.ok(/subcategoriesOf\(c\.id\)/.test(dlg), "taxonomy drives rows");
    assert.ok(/data-field="linePattern"/.test(dlg), "pattern column");
    assert.ok(/data-field="cutLinePattern"/.test(dlg), "cut pattern column");
    assert.ok(/colourCell\("cutLineColor"/.test(dlg), "cut colour column");
    assert.ok(/select\.vg-pattern/.test(dlg), "pattern select wired");
  });
  await tt("H: Object Styles dialog, ribbon, palette, persistence wired", () => {
    const dlg = read("src/modules/object-styles/dialog.ts");
    for (const tab of ["object-styles", "line-patterns", "line-styles", "line-weights"]) {
      assert.ok(dlg.includes(`"${tab}"`), `${tab} tab present`);
    }
    assert.ok(/setObjectStyleField/.test(dlg), "object style edits write the store");
    assert.ok(/setLineWeightMm/.test(dlg), "weight table editable");
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(/"Object Styles"/.test(ribbon), "Manage ribbon button");
    assert.ok(/openObjectStylesDialog\("line-weights"\)/.test(ribbon),
      "Annotate Line Weights opens the table");
    const providers = read("src/modules/projects/module-state-providers.ts");
    assert.ok(/registerModuleState\("objectStyles"/.test(providers),
      "project-document persistence registered");
    const catalog = read("documentation/tool-catalog.json");
    assert.ok(catalog.includes('"view.objectStyles"'), "palette command catalogued");
  });
  await tt("H: Plan Workspace paints the same stamp (subcategory/pattern/scale)", () => {
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(/partVisible: \(el: any, subcategory/.test(pw), "part visibility parity");
    assert.ok(/cutLinePattern: r\.cutLinePattern/.test(pw), "pattern stamped");
    assert.ok(/annotationCategoryGraphics\(vg, "Grids", "Line"\)/.test(pw),
      "grid line subcategory");
    assert.ok(/applyAnnoGraphics\(g, gridTextMark, "Grids", "Bubble"\)/.test(pw),
      "grid bubble subcategory");
    assert.ok(/lineWeightToPt\(weight, planViewScale\)/.test(pw),
      "screen ratio from the weight-by-scale table");
    const viewsPanel = read("src/features/views-panel.ts");
    assert.ok(/setPendingLineStyle/.test(viewsPanel), "detail-line style picker");
  });

  console.log(`batch4-wave2: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
