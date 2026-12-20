/**
 * Batch 3 Wave 1 — missing view types: detail, drafting, legend.
 *
 * Pins:
 *  1. shared dispatch (generators/index.ts) used by all five surfaces;
 *  2. detail view creation (callout-only), generator crop/bounds,
 *     parent-missing / non-plan-parent explanatory scenes, delete
 *     refusal for a detail parent;
 *  3. detail callouts: canonical record, cross-reference label
 *     placed ("N / SHEETNO") / unplaced (view name) / deleted,
 *     sheet detail numbering + caption, VG Callouts category,
 *     Duplicate-with-Detailing cloning;
 *  4. drafting views: generator items (line + mm component) + empty
 *     frame/hint, hand creation at 1:20;
 *  5. annotation gate allowlist per kind (detail/drafting get
 *     notes+regions+detail items; dims/tags/keynotes stay plan/rcp;
 *     legacy plan records never draw in a detail);
 *  6. legend hand-creation uniqueness/scope, detail-items +
 *     detail-callout persistence round-trip;
 *  7. tools: detail-callout two clicks, drafting authoring tools,
 *     per-tool kind refusals.
 *
 * Behavioural: the real modules bundled with esbuild (authoring and
 * the plan generator stubbed — the detail generator only needs the
 * plan generator to honour the crop it is handed). Static scan for
 * dispatch parity across the five DOM/export surfaces.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); process.exit(1); }
const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const ta = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: () => true, addEventListener: () => {} };

const stubPlugin = (map) => ({ name: "stubs", setup(b) {
  b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
  b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
} });

(async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch3w1-"));
  const entry = `
    export * as store from "./src/modules/views/store";
    export * as annotations from "./src/modules/views/annotations";
    export * as annoStore from "./src/modules/views/annotation-store";
    export * as detailItems from "./src/modules/views/detail-items";
    export * as layer from "./src/modules/views/annotation-layer";
    export * as dispatch from "./src/modules/views/generators/index";
    export * as sheets from "./src/modules/sheets/sheets";
    export * as furniture from "./src/modules/sheets/sheet-furniture";
    export * as detailing from "./src/modules/views/duplicate-detailing";
    export * as tools from "./src/modules/views/tools";
    export * as regions from "./src/modules/filled-regions/types";
    export * as vgTypes from "./src/modules/view-templates/types";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [stubPlugin([
      [/features\/authoring$/, "module.exports = { getElements: () => globalThis.__els || [], getGrids: () => [], getLevels: () => [], getSelectedIds: () => [], setSelectedAuthored: () => {}, rebuildAuthored: () => {}, markAuthoringDirty: () => {} };"],
      [/drawings\/plan-generator$/, `module.exports = {
        listAvailableLevels: () => [],
        generatePlanView: async (opts) => {
          globalThis.__planOpts = opts;
          return {
            bounds: { minX: -10, minZ: -10, maxX: 10, maxZ: 10 },
            segments: [{ kind: "cut", x1: 0, z1: 0, x2: 4, z2: 0, source: "w1" }],
            arcs: [], texts: [], fills: [], matchlines: [],
          };
        },
      };`],
      [/features\/history$/, "module.exports = { history: { push: () => {} } };"],
      [/features\/form-modal$/, "module.exports = { promptLine: async () => globalThis.__prompt ?? null };"],
      [/review\/review-state$/, "module.exports = { isReviewMode: () => false };"],
      [/collaboration\/share-session$/, "module.exports = { isViewOnly: () => false };"],
    ])],
  });
  const M = require(path.join(out, "bundle.cjs"));
  const { store, annotations, annoStore, detailItems, layer, dispatch,
    sheets, furniture, detailing, tools, regions, vgTypes } = M;

  const reset = () => {
    store.restoreViews([]);
    annoStore.deserializeAll(null);
    regions.loadRegions([]);
    sheets.loadSheetsFromProject([], []);
    globalThis.__els = [];
  };
  const planView = (id = "plan-a", name = "Level 0 Plan") => store.addView({
    id, kind: "plan", name, scale: 100, discipline: "COORD", crop: null,
    plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
    createdAt: 1, updatedAt: 1,
  });
  const texts = (scene) => Object.values(scene.layers).flat()
    .filter((e) => e.kind === "text").map((e) => e.text);

  // ── 1. Dispatch parity ─────────────────────────────────────────────
  t("all five surfaces call the shared dispatch, none copy-pastes the chain", () => {
    for (const f of [
      "src/features/views-panel.ts",
      "src/features/sheets-2d-panel.ts",
      "src/modules/sheets/sheet-composer.ts",
      "src/modules/export/sheet-pdf.ts",
      "src/modules/export/batch-plotter.ts",
    ]) {
      const src = read(f);
      assert.ok(/generateSceneForView\(/.test(src), f + " uses generateSceneForView");
      assert.ok(!/generatePlanScene\(|generateLegendScene\(/.test(src),
        f + " must not dispatch per-kind itself");
    }
    const idx = read("src/modules/views/generators/index.ts");
    for (const kind of ["plan", "section", "elevation", "schedule", "legend", "detail", "drafting"]) {
      assert.ok(idx.includes(`case "${kind}"`), "dispatch covers " + kind);
    }
  });

  // ── 2. Detail creation + generator ─────────────────────────────────
  reset();
  const plan = planView();
  const region = { x: 1, y: 2, w: 3, h: 2 };
  const detail = store.createDetailView(plan.id, region);
  t("createDetailView: Detail 1 at 1:20, crop + detail config set", () => {
    assert.ok(detail, "created");
    assert.strictEqual(detail.kind, "detail");
    assert.strictEqual(detail.name, "Detail 1");
    assert.strictEqual(detail.scale, 20);
    assert.deepStrictEqual(detail.crop, region);
    assert.deepStrictEqual(detail.detail.region, region);
    assert.strictEqual(detail.detail.parentViewId, plan.id);
    const second = store.createDetailView(plan.id, region);
    assert.strictEqual(second.name, "Detail 2", "names number up");
    store.deleteView(second.id);
  });
  t("createDetailView refuses non-plan parents and empty regions, creating nothing", () => {
    const section = store.createView("section", "Section X");
    const before = store.listViews().length;
    assert.strictEqual(store.createDetailView(section.id, region), null);
    assert.strictEqual(store.createDetailView("missing", region), null);
    assert.strictEqual(store.createDetailView(plan.id, { x: 0, y: 0, w: 0, h: 2 }), null);
    assert.strictEqual(store.listViews().length, before, "nothing created");
  });
  await ta("detail generator crops the parent plan to the region and frames to it", async () => {
    const scene = await dispatch.generateSceneForView(detail);
    assert.deepStrictEqual(globalThis.__planOpts.crop,
      { minX: 1, minZ: 2, maxX: 4, maxZ: 4 },
      "plan generator handed the callout region as crop");
    assert.deepStrictEqual(scene.bounds, { minX: 1, minZ: 2, maxX: 4, maxZ: 4 },
      "bounds forced to the region");
    assert.ok(scene.layers.cut.length >= 1, "model linework inside the crop draws");
  });
  await ta("detail generator: parent missing / non-plan parent explain themselves", async () => {
    const orphan = {
      id: "detail-orphan", kind: "detail", name: "Detail 9", scale: 20,
      discipline: "COORD", crop: region,
      detail: { parentViewId: "gone", region, zoom: 5 },
      createdAt: 1, updatedAt: 1,
    };
    store.addView(orphan);
    let scene = await dispatch.generateSceneForView(orphan);
    assert.ok(texts(scene).some((x) => /parent view is missing/.test(x)), texts(scene).join());
    const section = store.listViews().find((v) => v.kind === "section");
    const wrong = { ...orphan, id: "detail-wrong", detail: { parentViewId: section.id, region, zoom: 5 } };
    store.addView(wrong);
    scene = await dispatch.generateSceneForView(wrong);
    assert.ok(texts(scene).some((x) => /details crop a plan/.test(x)), texts(scene).join());
    store.deleteView(orphan.id);
    store.deleteView(wrong.id);
  });
  t("deleteView refuses a detail parent; deleting the detail itself works", () => {
    assert.strictEqual(store.deleteView(plan.id), false, "parent refused");
    assert.ok(store.getView(plan.id), "parent kept");
    assert.deepStrictEqual(store.detailViewsOf(plan.id).map((v) => v.id), [detail.id]);
  });

  // ── 3. Callouts + cross-reference ──────────────────────────────────
  const callout = annotations.addDetailCallout({
    id: "dc-1", viewId: plan.id, region, linkedViewId: detail.id,
    color: "#7c3aed", createdAt: 1,
  });
  t("callout label: unplaced reads the detail name", () => {
    const label = annotations.detailCalloutLabel(callout, sheets.listSheets(),
      (id) => store.getView(id)?.name ?? null);
    assert.deepStrictEqual(label, { text: "Detail 1", placed: false, deleted: false });
  });
  const sheet = sheets.createSheet({ number: "A-501", name: "Details" });
  const vp1 = sheets.addViewport(sheet.id, {
    viewId: "plan-a", viewType: "plan", x: 20, y: 20, width: 200, height: 150,
    scale: "1:100", title: "Level 0 Plan",
  });
  const vp2 = sheets.addViewport(sheet.id, {
    viewId: detail.id, viewType: "detail", x: 240, y: 20, width: 150, height: 100,
    scale: "1:20", title: detail.name,
  });
  t("addViewport assigns next-free detail numbers; caption carries the number", () => {
    assert.strictEqual(vp1.detailNumber, 1);
    assert.strictEqual(vp2.detailNumber, 2);
    assert.strictEqual(
      furniture.viewTitleText(vp2, detail.name, 20), "2 · Detail 1 · 1:20");
    // A freed number is the next free one again.
    sheets.removeViewport(sheet.id, vp1.id);
    const vp3 = sheets.addViewport(sheet.id, {
      viewId: "plan-a", viewType: "plan", x: 20, y: 200, width: 100, height: 80,
      scale: "1:100", title: "Level 0 Plan",
    });
    assert.strictEqual(vp3.detailNumber, 1);
  });
  t("callout label: placed reads N / SHEETNO; layer draws region + bubble", () => {
    const label = annotations.detailCalloutLabel(callout, sheets.listSheets(),
      (id) => store.getView(id)?.name ?? null);
    assert.deepStrictEqual(label, { text: "2 / A-501", placed: true, deleted: false });
    const ann = layer.buildAnnotationLayer(plan.id, 100, []);
    assert.strictEqual(ann.stats.detailCallouts, 1);
    assert.ok(ann.entities.some((e) => e.kind === "text" && e.text === "2 / A-501"),
      "bubble text on the parent plan");
    assert.ok(ann.entities.some((e) => e.kind === "polyline" && e.closed
      && e.points.length === 4), "region frame drawn");
    assert.ok(ann.entities.some((e) => e.kind === "circle"), "bubble drawn");
  });
  t("VG has a Callouts annotation category", () => {
    assert.ok(vgTypes.ANNOTATION_CATEGORIES.includes("Callouts"));
  });
  t("callout label: deleted detail reads 'detail deleted', dashed", () => {
    assert.strictEqual(store.deleteView(detail.id), true, "detail itself deletable");
    const label = annotations.detailCalloutLabel(callout, sheets.listSheets(),
      (id) => store.getView(id)?.name ?? null);
    assert.deepStrictEqual(label, { text: "detail deleted", placed: false, deleted: true });
    const ann = layer.buildAnnotationLayer(plan.id, 100, []);
    const frame = ann.entities.find((e) => e.kind === "polyline" && e.closed);
    assert.ok(frame && frame.stroke.dash, "dashed frame for a deleted detail");
    assert.ok(ann.entities.some((e) => e.kind === "text" && e.text === "detail deleted"));
  });

  // ── 4. Drafting ────────────────────────────────────────────────────
  reset();
  const drafting = store.createView("drafting", "Wall Detail");
  t("drafting hand-creation defaults to 1:20", () => {
    assert.strictEqual(drafting.scale, 20);
  });
  await ta("empty drafting view draws a faint frame + hint, bounds are the min frame", async () => {
    const scene = await dispatch.generateSceneForView(drafting);
    assert.deepStrictEqual(scene.bounds, { minX: 0, minZ: 0, maxX: 0.5, maxZ: 0.35 });
    assert.ok(texts(scene).some((x) => /Empty drafting view/.test(x)));
    assert.ok(scene.layers.detail.some((e) => e.kind === "polyline" && e.stroke.dash));
  });
  await ta("drafting generator: line + component items, mm art at true size", async () => {
    detailItems.addDetailItem({
      id: "di-line", viewId: drafting.id, kind: "line",
      points: [[0, 0], [0.4, 0]], style: { ...detailItems.DEFAULT_DETAIL_LINE_STYLE },
      createdAt: 1,
    });
    detailItems.addDetailItem({
      id: "di-brick", viewId: drafting.id, kind: "component",
      componentId: "brick-running-bond", at: [0, 0.1], rotation: 0, scale: 1,
      createdAt: 2,
    });
    const scene = await dispatch.generateSceneForView(drafting);
    const lines = scene.layers.detail.filter((e) => e.kind === "line");
    assert.ok(lines.length >= 5, "brick line-art present: " + lines.length);
    // Brick is 210 mm wide -> 0.21 m at scale 1.
    const brick = detailItems.detailItemBounds(detailItems.getDetailItems(drafting.id)[1]);
    assert.ok(Math.abs((brick.maxX - brick.minX) - 0.21) < 1e-9, "210mm = 0.21m");
    assert.ok(scene.bounds.maxX - scene.bounds.minX >= 0.5, "min frame honoured");
    assert.ok(!texts(scene).some((x) => /Empty drafting/.test(x)), "hint gone once drawn on");
  });

  // ── 5. Gate allowlist ──────────────────────────────────────────────
  reset();
  const plan2 = planView();
  const detail2 = store.createDetailView(plan2.id, region);
  const drafting2 = store.createView("drafting", "Drafting 2");
  annotations.addNote({ id: "n-plan", viewId: plan2.id, x: 1, z: 1, text: "plan note", sizePt: 3, color: "#000", rotation: 0, anchor: "start" });
  annotations.addNote({ id: "n-detail", viewId: detail2.id, x: 2, z: 3, text: "detail note", sizePt: 3, color: "#000", rotation: 0, anchor: "start" });
  annotations.addNote({ id: "n-draft", viewId: drafting2.id, x: 0.1, z: 0.1, text: "draft note", sizePt: 3, color: "#000", rotation: 0, anchor: "start" });
  const ref = { id: "r1", kind: "element-endpoint", elementId: "w1", endpointIndex: 0, valid: true };
  annotations.addDimension({ id: "dim-draft", viewId: drafting2.id, kind: "aligned", styleId: "aligned-mm", ref1: ref, ref2: ref, offsetMm: 400, createdAt: 1 });
  annotations.addTag({ id: "tag-detail", viewId: detail2.id, ref, kind: "category", offsetMm: [10, 10], leader: true, leaderShape: "straight", rotation: 0, createdAt: 1 });
  detailItems.addDetailItem({ id: "di-d", viewId: detail2.id, kind: "line", points: [[1, 2], [2, 2]], style: { ...detailItems.DEFAULT_DETAIL_LINE_STYLE }, createdAt: 1 });
  detailItems.addDetailItem({ id: "di-dr", viewId: drafting2.id, kind: "line", points: [[0, 0], [0.3, 0]], style: { ...detailItems.DEFAULT_DETAIL_LINE_STYLE }, createdAt: 1 });
  regions.addRegion({ viewId: drafting2.id, type: "filled", boundary: [[0, 0], [0.2, 0], [0.2, 0.2]], pattern: "ANSI31", lineWeightMm: 0.35, lineColor: "#111" });
  regions.addRegion({ viewId: detail2.id, type: "filled", boundary: [[1, 2], [2, 2], [2, 3]], pattern: "ANSI31", lineWeightMm: 0.35, lineColor: "#111" });
  t("gate: drafting gets notes+regions, dims stay plan-only, items not double-drawn", () => {
    const ann = layer.buildAnnotationLayer(drafting2.id, 20, []);
    assert.strictEqual(ann.stats.notes, 1);
    assert.strictEqual(ann.stats.dimensions, 0, "dim bound to drafting does not draw");
    assert.ok(ann.entities.some((e) => e.kind === "text" && e.text === "draft note"));
    assert.ok(ann.detailEntities.length >= 1, "region on detail layer");
    assert.ok(!ann.detailEntities.some((e) => e.source === "di-dr"),
      "drafting items are the base scene, not the annotation layer");
  });
  t("gate: detail gets its own notes+regions+items; plan records never leak in", () => {
    const ann = layer.buildAnnotationLayer(detail2.id, 20, []);
    assert.strictEqual(ann.stats.notes, 1, "only the detail's note");
    assert.strictEqual(ann.stats.tags, 0, "tag bound to detail does not draw");
    assert.ok(ann.entities.some((e) => e.kind === "text" && e.text === "detail note"));
    assert.ok(!ann.entities.some((e) => e.kind === "text" && e.text === "plan note"),
      "legacy/plan-bound note must not draw in the detail");
    assert.ok(ann.detailEntities.some((e) => e.source === "di-d"), "detail item drawn");
    assert.ok(ann.detailEntities.length > 1, "region drawn too");
  });
  t("gate: legend/schedule draw no layer annotation; section/elevation draw bound notes (Wave 4)", () => {
    for (const kind of ["legend", "schedule"]) {
      const v = store.createView(kind, "Gate " + kind);
      annotations.addNote({ id: "n-" + kind, viewId: v.id, x: 0, z: 0, text: "x", sizePt: 3, color: "#000", rotation: 0, anchor: "start" });
      const ann = layer.buildAnnotationLayer(v.id, 100, []);
      assert.strictEqual(ann.entities.length + ann.detailEntities.length, 0, kind);
    }
    // Batch 5 Wave 4 scope item 7: a note bound to a section or
    // elevation view renders in that view (and on its sheet).
    for (const kind of ["section", "elevation"]) {
      const v = store.createView(kind, "Gate " + kind);
      annotations.addNote({ id: "n-" + kind, viewId: v.id, x: 0, z: 0, text: "x", sizePt: 3, color: "#000", rotation: 0, anchor: "start" });
      const ann = layer.buildAnnotationLayer(v.id, 100, []);
      assert.ok(ann.entities.length > 0, kind + " draws its bound note");
    }
  });

  // ── 6. Legend hand-creation + persistence ──────────────────────────
  reset();
  t("legend hand-creation: always a new uniquified view, scope honoured", () => {
    const a = store.createLegendView("Keynote Legend", "sheet");
    const b = store.createLegendView("Keynote Legend", "sheet");
    const c = store.createLegendView("Keynote Legend", "project");
    assert.strictEqual(a.name, "Keynote Legend");
    assert.strictEqual(b.name, "Keynote Legend 2");
    assert.strictEqual(c.name, "Keynote Legend 3");
    assert.strictEqual(a.legend.scope, "sheet");
    assert.strictEqual(c.legend.scope, "project");
    assert.strictEqual(a.scale, 1, "paper-space 1:1");
    assert.strictEqual(store.listViews().filter((v) => v.kind === "legend").length, 3);
  });
  await ta("legend dispatch renders its table scene (not blank)", async () => {
    const legend = store.listViews().find((v) => v.kind === "legend");
    const scene = await dispatch.generateSceneForView(legend);
    assert.ok(texts(scene).some((x) => /Keynote Legend/.test(x)), texts(scene).join());
  });
  t("detail items + detail callouts persist through serialize/deserialize", () => {
    const plan3 = planView("plan-p", "Persist Plan");
    const det = store.createDetailView(plan3.id, region);
    const draft = store.createView("drafting", "Persist Drafting");
    annotations.addDetailCallout({ id: "dc-p", viewId: plan3.id, region, linkedViewId: det.id, color: "#7c3aed", createdAt: 1 });
    detailItems.addDetailItem({ id: "di-p1", viewId: draft.id, kind: "line", points: [[0, 0], [1, 1]], style: { ...detailItems.DEFAULT_DETAIL_LINE_STYLE }, createdAt: 1 });
    detailItems.addDetailItem({ id: "di-p2", viewId: det.id, kind: "component", componentId: "anchor-bolt-16", at: [2, 3], rotation: 90, scale: 2, createdAt: 2 });
    const saved = JSON.parse(JSON.stringify(annoStore.serializeAll()));
    annoStore.deserializeAll(null);
    assert.strictEqual(detailItems.allDetailItems().length, 0, "cleared");
    assert.strictEqual(annotations.allDetailCallouts().length, 0, "cleared");
    annoStore.deserializeAll(saved);
    assert.strictEqual(detailItems.getDetailItems(draft.id).length, 1);
    assert.strictEqual(detailItems.getDetailItems(det.id)[0].componentId, "anchor-bolt-16");
    assert.strictEqual(annotations.getDetailCallouts(plan3.id)[0].linkedViewId, det.id);
  });

  // ── 7. Tools ───────────────────────────────────────────────────────
  reset();
  const plan4 = planView();
  await ta("detail-callout tool: two clicks create detail + canonical callout", async () => {
    tools.toolState.setTool("detail-callout");
    let r = await tools.toolState.click(1, 2, plan4.id, 100, 0.1, "plan");
    assert.ok(!r.newDetailViewId, "first click arms the region");
    r = await tools.toolState.click(4, 4, plan4.id, 100, 0.1, "plan");
    assert.ok(r.newDetailViewId, "second click creates");
    const det = store.getView(r.newDetailViewId);
    assert.strictEqual(det.kind, "detail");
    assert.deepStrictEqual(det.detail.region, { x: 1, y: 2, w: 3, h: 2 });
    const callouts = annotations.getDetailCallouts(plan4.id);
    assert.strictEqual(callouts.length, 1);
    assert.strictEqual(callouts[0].linkedViewId, det.id);
    // Refused outside a plan.
    tools.toolState.setTool("detail-callout");
    r = await tools.toolState.click(0, 0, det.id, 20, 0.1, "detail");
    assert.ok(/plan or ceiling plan/.test(r.feedback), r.feedback);
  });
  await ta("drafting authoring tools: line chain, text, component, filled region", async () => {
    const draft = store.createView("drafting", "Authoring");
    tools.toolState.setTool("detail-line");
    await tools.toolState.click(0, 0, draft.id, 20, 0.05, "drafting");
    await tools.toolState.click(0.3, 0, draft.id, 20, 0.05, "drafting");
    const r = await tools.toolState.click(0.3, 0.2, draft.id, 20, 0.05, "drafting");
    assert.ok(r.modelChanged);
    assert.strictEqual(detailItems.getDetailItems(draft.id).length, 2, "chained segments");
    tools.toolState.setPendingNoteText("Typical wall");
    tools.toolState.setTool("detail-text");
    await tools.toolState.click(0.1, 0.1, draft.id, 20, 0.05, "drafting");
    assert.strictEqual(annotations.getNotes(draft.id)[0].text, "Typical wall");
    tools.toolState.setPendingComponent("l-angle-50x50x5");
    tools.toolState.setTool("detail-component");
    await tools.toolState.click(0.2, 0.2, draft.id, 20, 0.05, "drafting");
    assert.ok(detailItems.getDetailItems(draft.id).some((i) => i.kind === "component"));
    tools.toolState.setTool("filled-region");
    await tools.toolState.click(0, 0, draft.id, 20, 0.05, "drafting");
    await tools.toolState.click(0.2, 0, draft.id, 20, 0.05, "drafting");
    await tools.toolState.click(0.2, 0.2, draft.id, 20, 0.05, "drafting");
    const closed = await tools.toolState.click(0.01, 0.01, draft.id, 20, 0.05, "drafting");
    assert.ok(closed.modelChanged, "clicking the first corner closes");
    assert.strictEqual(regions.getRegions(draft.id).length, 1);
    assert.strictEqual(regions.getRegions(draft.id)[0].type, "filled");
  });
  await ta("per-tool kind refusals place nothing", async () => {
    const draft = store.listViews().find((v) => v.kind === "drafting");
    tools.toolState.setTool("dim-aligned");
    let r = await tools.toolState.click(0, 0, draft.id, 20, 0.05, "drafting");
    assert.ok(/plan views only/.test(r.feedback), r.feedback);
    // Batch 5 Wave 4: detail lines author plan frames too; filled
    // regions remain the drafting/detail-only refusal in a plan.
    tools.toolState.setTool("filled-region");
    const before = detailItems.allDetailItems().length;
    r = await tools.toolState.click(0, 0, plan4.id, 100, 0.1, "plan");
    assert.ok(/drafting and detail views/.test(r.feedback), r.feedback);
    assert.strictEqual(detailItems.allDetailItems().length, before, "nothing placed");
    tools.toolState.setTool("select");
  });
  t("Duplicate with Detailing clones detail callouts (linked view kept) + detail items", () => {
    const det = store.listViews().find((v) => v.kind === "detail");
    detailItems.addDetailItem({ id: "di-det", viewId: det.id, kind: "line", points: [[1, 2], [2, 2]], style: { ...detailItems.DEFAULT_DETAIL_LINE_STYLE }, createdAt: 1 });
    const res = detailing.duplicateViewWithDetailing(plan4.id);
    assert.strictEqual(res.counts.detailCallouts, 1);
    const cloned = annotations.getDetailCallouts(res.view.id);
    assert.strictEqual(cloned.length, 1);
    assert.strictEqual(cloned[0].linkedViewId, det.id,
      "copy's callout still references the original detail");
    assert.notStrictEqual(cloned[0].id, annotations.getDetailCallouts(plan4.id)[0].id);
    const res2 = detailing.duplicateViewWithDetailing(det.id);
    assert.strictEqual(res2.counts.detailItems, 1);
    assert.strictEqual(detailItems.getDetailItems(res2.view.id).length, 1);
  });
  t("detail item delete via annotation selection machinery", () => {
    const draft = store.listViews().find((v) => v.kind === "drafting");
    const item = detailItems.getDetailItems(draft.id)[0];
    annoStore.setSelection({ kind: "detail-item", id: item.id, viewId: draft.id });
    assert.strictEqual(annoStore.deleteAnnotation(annoStore.getSelection()), true);
    assert.ok(!detailItems.getDetailItems(draft.id).some((i) => i.id === item.id));
    assert.strictEqual(annoStore.getSelection(), null, "selection cleared");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
