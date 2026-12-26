/**
 * tests/batch1-per-view.test.cjs
 *
 * Batch 1 (per-view slice): scale, view range and detail level belong to
 * the VIEW, not to a panel global.
 *   - two views hold different scale / range / detail and resolve
 *     differently (store, sheet transform, section/elevation generators)
 *   - Plan Workspace adopts ViewDef scale/range/detail on level switch
 *     and writes back (source wiring; the panel is DOM, the store-level
 *     behaviour is exercised directly)
 *   - duplicateView copies the VG binding (template + local VG deep copy)
 *   - section/elevation generators clip to def.crop in scene space
 *   - detail level scales stroke weights (Coarse 0.8 / Medium 1 / Fine 1.15)
 *   - annotation add/update/remove mutators mark the project dirty
 *
 * Run: `node tests/batch1-per-view.test.cjs`
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch1-per-view: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch1-"));

// Browser-ish globals the stores touch at module init / mutation time.
const lsMap = new Map();
global.localStorage = {
  getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
  setItem: (k, v) => lsMap.set(k, String(v)),
  removeItem: (k) => lsMap.delete(k),
};
const dispatched = [];
global.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
global.window = { dispatchEvent: (e) => { dispatched.push(e.type); return true; } };

const stubPlugin = (map) => ({ name: "stubs", setup(b) {
  b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
  b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
} });
const build = (entry, file, plugins = []) => esbuild.build({
  entryPoints: [path.join(root, entry)], bundle: true, platform: "node", format: "cjs",
  outfile: path.join(out, file), logLevel: "silent", plugins,
});
const buildStdin = (contents, file) => esbuild.build({
  stdin: { contents, resolveDir: root, loader: "ts" }, bundle: true, platform: "node",
  format: "cjs", outfile: path.join(out, file), logLevel: "silent",
});

let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const readSrc = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const vg = (o = {}) => ({ categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true, detailLevel: "medium", modelDisplay: "shaded", ...o });
const wall = (id, params = {}) => ({ id, type: "wall", name: id, params: { start: [0, 0], end: [4, 0], height: 3, elevation: 0, thickness: 0.2, ...params }, properties: {} });
const secDef = (o = {}) => ({ id: "s", kind: "section", name: "S", scale: 50, discipline: "COORD", crop: null, createdAt: 0, updatedAt: 0, section: { cutLine: { x1: 2, z1: -2, x2: 2, z2: 2 }, lookDir: "right", top: 5, bottom: -1, farClip: 10 }, ...o });
const elevDef = (o = {}) => ({ id: "e", kind: "elevation", name: "E", scale: 50, discipline: "COORD", crop: null, createdAt: 0, updatedAt: 0, elevation: { direction: "north", origin: [0, 0, 0], farClip: 20 }, ...o });
const entities = (scene) => Object.values(scene.layers).flat();
const strokeWidths = (scene) => entities(scene).map((e) => e.stroke && e.stroke.widthPt).filter((w) => w != null);

(async () => {
  // ── Generators with per-view VG ──────────────────────────────────────
  const genStubs = stubPlugin([
    [/features\/authoring$/, "module.exports = { getElements: () => globalThis.__els, getLevels: () => [] };"],
    [/view-templates\/view-templates-store$/, "module.exports = { viewTemplatesStore: { getEffectiveVg: (viewId) => (globalThis.__vgByView || {})[viewId] || globalThis.__vg } };"],
    [/phases\/phases$/, "module.exports = { phasesStore: { isVisible: () => true, phaseGraphicsFor: () => null } };"],
    [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true } };"],
  ]);
  await build("src/modules/views/generators/section.ts", "section.cjs", [genStubs]);
  await build("src/modules/views/generators/elevation.ts", "elevation.cjs", [genStubs]);
  await build("src/modules/views/generators/vg-resolve.ts", "vg-resolve.cjs", [genStubs]);
  await build("src/modules/views/sheet-layout.ts", "sheet-layout.cjs");
  const S = require(path.join(out, "section.cjs"));
  const E = require(path.join(out, "elevation.cjs"));
  const R = require(path.join(out, "vg-resolve.cjs"));
  const L = require(path.join(out, "sheet-layout.cjs"));
  globalThis.__els = [wall("w1")];

  await tt("detail factor: Coarse 0.8 / Medium 1 / Fine 1.15, unknown = Medium", () => {
    assert.strictEqual(R.detailStrokeFactor("coarse"), 0.8);
    assert.strictEqual(R.detailStrokeFactor("medium"), 1);
    assert.strictEqual(R.detailStrokeFactor("fine"), 1.15);
    assert.strictEqual(R.detailStrokeFactor(undefined), 1);
    const list = [{ kind: "line", x1: 0, z1: 0, x2: 1, z2: 0, stroke: { color: "#000", widthPt: 0.5, dash: null } },
                  { kind: "text", x: 0, z: 0, text: "t", anchor: "start", sizePt: 2.5, rotation: 0, color: "#000" }];
    assert.strictEqual(R.applyDetailLevelToEntities(list, "medium"), list, "medium must not copy");
    const fine = R.applyDetailLevelToEntities(list, "fine");
    assert.ok(Math.abs(fine[0].stroke.widthPt - 0.575) < 1e-9);
    assert.strictEqual(fine[1].sizePt, 2.5, "text stays paper-sized");
    assert.strictEqual(list[0].stroke.widthPt, 0.5, "input untouched");
  });

  await tt("two elevation views with different detail levels draw different stroke weights", async () => {
    globalThis.__vgByView = { "e-coarse": vg({ detailLevel: "coarse" }), "e-fine": vg({ detailLevel: "fine" }) };
    const coarse = await E.generateElevationScene(elevDef({ id: "e-coarse" }));
    const fine = await E.generateElevationScene(elevDef({ id: "e-fine" }));
    globalThis.__vgByView = { e: vg() };
    const medium = await E.generateElevationScene(elevDef());
    const max = (s) => Math.max(...strokeWidths(s));
    assert.ok(Math.abs(max(medium) - 0.25) < 1e-9, "medium outline 0.25pt, got " + max(medium));
    assert.ok(Math.abs(max(coarse) - 0.2) < 1e-9, "coarse 0.25*0.8, got " + max(coarse));
    assert.ok(Math.abs(max(fine) - 0.2875) < 1e-9, "fine 0.25*1.15, got " + max(fine));
    assert.strictEqual(entities(coarse).length, entities(fine).length, "detail changes weight, not content");
  });

  await tt("section generator applies the detail factor too", async () => {
    globalThis.__vgByView = { s: vg({ detailLevel: "coarse" }) };
    const coarse = await S.generateSectionScene(secDef());
    globalThis.__vgByView = { s: vg() };
    const medium = await S.generateSectionScene(secDef());
    const sum = (s) => strokeWidths(s).reduce((a, b) => a + b, 0);
    assert.ok(entities(medium).length > 0);
    assert.ok(Math.abs(sum(coarse) - sum(medium) * 0.8) < 1e-9, `${sum(coarse)} vs ${sum(medium)}*0.8`);
  });

  await tt("section generator clips the scene to def.crop (scene space)", async () => {
    globalThis.__vgByView = { s: vg() };
    const full = await S.generateSectionScene(secDef());
    assert.ok(full.bounds.maxZ >= 3, "uncropped section reaches the wall top");
    // Scene x = distance along the cut (wall cut at x=2), y = elevation.
    const cropped = await S.generateSectionScene(secDef({ crop: { x: 1.5, y: 0, w: 1, h: 2 } }));
    assert.ok(entities(cropped).length > 0, "cropped section still draws the wall slice");
    assert.ok(cropped.bounds.maxZ <= 2 + 1e-9, "nothing above crop top, got " + cropped.bounds.maxZ);
    assert.ok(cropped.bounds.minX >= 1.5 - 1e-9 && cropped.bounds.maxX <= 2.5 + 1e-9,
      `x inside crop, got ${cropped.bounds.minX}..${cropped.bounds.maxX}`);
    const empty = await S.generateSectionScene(secDef({ crop: { x: 100, y: 100, w: 2, h: 2 } }));
    assert.strictEqual(entities(empty).length, 0, "crop away from the model draws nothing");
    assert.deepStrictEqual([empty.bounds.minX, empty.bounds.minZ, empty.bounds.maxX, empty.bounds.maxZ],
      [100, 100, 102, 102], "empty crop bounds are the crop window, not the model");
    const invalid = await S.generateSectionScene(secDef({ crop: { x: 0, y: 0, w: 0, h: 2 } }));
    assert.strictEqual(entities(invalid).length, entities(full).length, "unusable crop clips nothing");
  });

  await tt("elevation generator clips the scene to def.crop (scene space)", async () => {
    globalThis.__vgByView = { e: vg() };
    const full = await E.generateElevationScene(elevDef());
    assert.ok(full.bounds.maxX >= 4 && full.bounds.maxZ >= 3);
    const cropped = await E.generateElevationScene(elevDef({ crop: { x: 1, y: 0, w: 2, h: 2 } }));
    assert.ok(entities(cropped).length > 0);
    assert.ok(cropped.bounds.minX >= 1 - 1e-9 && cropped.bounds.maxX <= 3 + 1e-9,
      `x inside crop, got ${cropped.bounds.minX}..${cropped.bounds.maxX}`);
    assert.ok(cropped.bounds.maxZ <= 2 + 1e-9, "nothing above crop top");
  });

  await tt("sheet scale-mode holds ViewDef.scale, not the stale viewport copy; content-fit unchanged", () => {
    const sheet = { id: "s1", number: "A-101", name: "S", size: "A1", orientation: "landscape", viewports: [], createdAt: 0, updatedAt: 0 };
    const scene = { bounds: { minX: 0, minZ: 0, maxX: 20, maxZ: 10 }, layers: {}, generatedAt: 0 };
    const vp = { id: "vp", viewId: "v", viewType: "plan", x: 20, y: 20, width: 400, height: 250, scale: "1:100", fitMode: "scale" };
    const v50 = { id: "v", kind: "plan", name: "V", scale: 50, crop: null };
    const v200 = { ...v50, scale: 200 };
    assert.strictEqual(L.computeViewportTransform(vp, sheet, v50, scene).scaleDenom, 50);
    assert.strictEqual(L.computeViewportTransform(vp, sheet, v200, scene).scaleDenom, 200,
      "same viewport, different view scale -> different drawn scale");
    const content = L.computeViewportTransform({ ...vp, fitMode: "content" }, sheet, v50, scene);
    assert.strictEqual(content.fitMode, "content");
    assert.ok(content.scaleDenom !== 50, "content-fit still recomputes from bounds");
    const noScale = L.computeViewportTransform(vp, sheet, { ...v50, scale: 0 }, scene);
    assert.strictEqual(noScale.scaleDenom, 100, "unusable view scale falls back to the viewport copy");
  });

  // ── Store-level per-view independence + duplicate binding ────────────
  await buildStdin(
    'export * from "./src/modules/views/store";\n' +
    'export { viewTemplatesStore } from "./src/modules/view-templates/view-templates-store";\n',
    "store.cjs",
  );
  const store = require(path.join(out, "store.cjs"));
  store.bootViewsStore();

  await tt("two plan views hold independent scale and view range", () => {
    const a = store.ensurePlanViewForLevel({ id: "lvl-a", name: "A", elevation: 0 });
    const b = store.ensurePlanViewForLevel({ id: "lvl-b", name: "B", elevation: 3 });
    store.updateView(a.id, { scale: 50, plan: { ...a.plan, cutHeight: 1.5, topHeight: 2.8, bottomDepth: -0.3, viewDepth: 1 } });
    store.updateView(b.id, { scale: 200, plan: { ...b.plan, cutHeight: 0.9, topHeight: 2.1, bottomDepth: 0, viewDepth: 0 } });
    const ga = store.getView(a.id), gb = store.getView(b.id);
    assert.strictEqual(ga.scale, 50); assert.strictEqual(gb.scale, 200);
    assert.strictEqual(ga.plan.cutHeight, 1.5); assert.strictEqual(gb.plan.cutHeight, 0.9);
    assert.strictEqual(ga.plan.topHeight, 2.8); assert.strictEqual(gb.plan.viewDepth, 0);
  });

  await tt("duplicateView copies template + local VG as a deep copy", () => {
    const src = store.ensurePlanViewForLevel({ id: "lvl-a", name: "A", elevation: 0 });
    // Batch 1 (templates slice): a default template includes every group,
    // so a local detail level / category row would be stripped as
    // template-controlled and there would be no local VG to copy. Use an
    // include-nothing template so the local state under test can exist;
    // include semantics themselves are covered in batch1-templates.
    const tmpl = store.viewTemplatesStore.createTemplate({
      name: "Duplicate Binding Tmpl", appliesTo: ["plan"],
      includes: { modelCategories: false, annotationCategories: false, filters: false, detailLevel: false, modelDisplay: false, underlay: false },
    });
    const local = vg({ detailLevel: "fine", categoryOverrides: { Walls: { visible: false, halftone: false, transparent: false } } });
    store.viewTemplatesStore.setViewTemplate(src.id, tmpl.id);
    store.viewTemplatesStore.setViewLocalVg(src.id, local);
    store.updateView(src.id, { templateId: tmpl.id });
    const copy = store.duplicateView(src.id);
    assert.ok(copy && copy.id !== src.id);
    assert.strictEqual(copy.templateId, tmpl.id);
    assert.strictEqual(copy.scale, src.scale, "scale travels with the copy");
    const binding = store.viewTemplatesStore.getViewBinding(copy.id);
    assert.strictEqual(binding.templateId, tmpl.id);
    assert.strictEqual(binding.localVg.detailLevel, "fine");
    assert.strictEqual(binding.localVg.categoryOverrides.Walls.visible, false);
    // Deep copy: mutating the source binding's object must not reach the copy.
    store.viewTemplatesStore.getViewBinding(src.id).localVg.detailLevel = "coarse";
    assert.strictEqual(store.viewTemplatesStore.getViewBinding(copy.id).localVg.detailLevel, "fine");
    assert.strictEqual(store.viewTemplatesStore.getEffectiveVg(copy.id).detailLevel, "fine");
  });

  await tt("duplicateView of an unbound view creates no binding", () => {
    const src = store.ensurePlanViewForLevel({ id: "lvl-b", name: "B", elevation: 3 });
    const copy = store.duplicateView(src.id);
    const binding = store.viewTemplatesStore.getViewBinding(copy.id);
    assert.strictEqual(binding.templateId, null);
    assert.strictEqual(binding.localVg, null);
  });

  // ── Annotation dirty wiring ─────────────────────────────────────────
  await buildStdin('export * from "./src/modules/views/annotations";\n', "annotations.cjs");
  const ann = require(path.join(out, "annotations.cjs"));

  await tt("annotation add/update/remove mark the project dirty; bulk set does not", () => {
    const count = () => dispatched.filter((t) => t === "obs-module-state-changed").length;
    let before = count();
    ann.addDimension({ id: "d1", viewId: "v1", kind: "aligned", styleId: "aligned-mm", ref1: {}, offsetMm: 10, createdAt: 0 });
    assert.strictEqual(count(), before + 1, "addDimension");
    ann.updateDimension("v1", "d1", { offsetMm: 20 });
    assert.strictEqual(count(), before + 2, "updateDimension");
    ann.addTag({ id: "t1", viewId: "v1", ref: {}, kind: "category", offsetMm: [0, 0], leader: false, leaderShape: "none", rotation: 0, createdAt: 0 });
    ann.updateTag("v1", "t1", { rotation: 90 });
    ann.addNote({ id: "n1", viewId: "v1", x: 0, z: 0, text: "hi", sizePt: 2.5, color: "#000", rotation: 0, anchor: "start" });
    ann.updateNote("v1", "n1", { x: 1 });
    ann.addCallout({ id: "c1", viewId: "v1", start: [0, 0], end: [1, 0], direction: "left", label: "A", color: "#000", createdAt: 0 });
    ann.updateCallout("v1", "c1", { label: "B" });
    assert.strictEqual(count(), before + 8, "tag/note/callout add+update");
    ann.removeDimension("v1", "d1");
    ann.removeTag("v1", "t1");
    ann.removeCallout("v1", "c1");
    assert.strictEqual(count(), before + 11, "removes");
    before = count();
    ann.setDimensions("v1", []);
    ann.setTags("v1", []);
    ann.setNotes("v1", []);
    ann.setCallouts("v1", []);
    assert.strictEqual(count(), before, "restore-path bulk setters must not dirty");
    assert.strictEqual(ann.updateDimension("v1", "missing", {}), false);
    assert.strictEqual(count(), before, "a failed update must not dirty");
  });

  // ── Source wiring: Plan Workspace + Views panel + generators ────────
  await tt("Plan Workspace adopts and writes back scale/range/detail per view", () => {
    const src = readSrc("src/features/plan-view-panel.ts");
    assert.ok(src.includes("function syncPerViewFromViewDef()"), "no per-view adoption");
    assert.ok(src.includes("planViewScale = Number.isFinite(def.scale)"), "scale not adopted from ViewDef");
    assert.ok(src.includes("cutHeight = range.cutHeight"), "cut not adopted from PlanConfig");
    assert.ok(src.includes("planVgFor(viewId).detailLevel"), "detail not adopted from VG");
    assert.ok(src.includes("updateView(annoViewId(), { scale: planViewScale })"), "scale write-back missing");
    assert.ok(src.includes("updateView(viewId, { plan: { ...def.plan, ...range } })"), "range write-back missing");
    assert.ok(src.includes("viewTemplatesStore.setViewLocalVg(viewId, vg)"), "detail write-back missing");
    assert.ok(src.includes("invalidateSheetSceneCache()"), "sheet cache invalidation missing");
    assert.ok(!src.includes("localStorage.setItem(PLAN_SCALE_KEY"), "global scale key written again");
    // Migration rule, exactly: seed only a still-default first view, then remove the key.
    assert.ok(src.includes("if (def.scale === 100 && seed !== 100)"), "migration seed rule changed");
    assert.ok(src.includes("localStorage.removeItem(PLAN_SCALE_KEY)"), "legacy key not consumed");
  });

  await tt("Views panel scale select writes ViewDef.scale", () => {
    const src = readSrc("src/features/views-panel.ts");
    assert.ok(src.includes("PLAN_VIEW_SCALE_OPTIONS"), "scale options not the shared list");
    assert.ok(src.includes("updateView(currentViewId, { scale })"), "scale select does not write the ViewDef");
  });

  await tt("plan generator + annotation layer apply the detail factor", () => {
    assert.ok(readSrc("src/modules/views/generators/plan.ts").includes("applyDetailLevelToScene(scene, vg.detailLevel)"));
    assert.ok(readSrc("src/modules/views/annotation-layer.ts").includes("applyDetailLevelToEntities(entities, vg.detailLevel)"));
  });

  console.log(`\nbatch1-per-view: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
