/**
 * Batch 4 Wave 3 — material graphics, fill patterns, VG pattern
 * overrides.
 *
 * Behavioural where the modules are pure or generator-driven (real
 * TypeScript via the esbuild/stub harness the earlier waves use, one
 * bundle so store instances are shared):
 *  A. Fill-pattern registry: built-ins unified, drafting/model
 *     picker contexts, user-pattern validation, line generation
 *     (drafting paper-true vs model-true, dash families).
 *  B. Material graphics resolution: heuristic default exact,
 *     field-by-field material overlay, surface style null/solid.
 *  C. Plan scene: defaults unchanged, material cut FG/BG reach the
 *     hatch, slab cut poché + surface fill, VG/object-style/filter
 *     fill-pattern precedence.
 *  D. Section/elevation: material cut + surface, slab section
 *     poché, VG cut/surface fill overrides.
 *  E. Persistence: user patterns + materials (graphics included)
 *     serialize/restore/reset with no cross-project leak; filled
 *     regions fill from the registry.
 *  F. SVG/PDF: background layer + user pattern lines print.
 * DOM surfaces (dialogs, VG columns, ribbon, Plan Workspace paint)
 * are source-pinned, as in the earlier waves.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required"); console.log("batch4-wave3: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch4w3-"));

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
export * as vgApply from ${JSON.stringify(path.join(root, "src/modules/view-templates/vg-apply.ts"))};
export * as fpTypes from ${JSON.stringify(path.join(root, "src/modules/fill-patterns/types.ts"))};
export { fillPatternsStore } from ${JSON.stringify(path.join(root, "src/modules/fill-patterns/store.ts"))};
export * as materials from ${JSON.stringify(path.join(root, "src/modules/materials/materials.ts"))};
export * as matGfx from ${JSON.stringify(path.join(root, "src/modules/materials/material-graphics.ts"))};
export * as poche from ${JSON.stringify(path.join(root, "src/modules/drawings/plan-poche.ts"))};
export { objectStylesStore } from ${JSON.stringify(path.join(root, "src/modules/object-styles/store.ts"))};
export * as regions from ${JSON.stringify(path.join(root, "src/modules/filled-regions/types.ts"))};
export { renderSceneToSvg } from ${JSON.stringify(path.join(root, "src/modules/views/renderers/svg.ts"))};
export { drawScene2DToPdf, createPdfDocument } from ${JSON.stringify(path.join(root, "src/modules/export/pdf.ts"))};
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
  [/region-migration$/, "module.exports = { migrateLegacyRegionsNow: () => {} };"],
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
const slab = (id, elevation, height, extra = {}) => ({
  id, type: "slab", name: id,
  params: {
    polygon: [[0, 0], [6, 0], [6, 4], [0, 4]],
    height, elevation, thickness: height,
  },
  properties: {}, ...extra,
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
const hatches = (scene) => allEntities(scene).filter((e) => e.kind === "hatch");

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
    M.objectStylesStore.reset();
    M.fillPatternsStore.reset();
    M.materials.loadMaterialsFromProject(undefined);
    globalThis.__vg = vg();
    globalThis.__els = [];
    globalThis.__grids = [];
    globalThis.__levels = [];
  };
  const addMat = (name, graphics) =>
    M.materials.addMaterial({ name, category: "other", color: "#888888", graphics });

  // ── A. Registry ─────────────────────────────────────────────────
  await tt("A: registry unifies tile + detail built-ins, all drafting", () => {
    const all = M.fpTypes.allFillPatterns([]);
    const ids = all.map((p) => p.id);
    for (const id of ["concrete", "brick", "poche", "ANSI31", "CONCRETE", "BRICK"]) {
      assert.ok(ids.includes(id), `${id} in registry`);
    }
    assert.ok(all.every((p) => p.kind === "drafting" && p.builtin));
  });
  await tt("A: drafting context excludes model patterns, surface offers both", () => {
    const user = [
      { id: "draft-x", name: "Draft X", kind: "drafting", lines: [{ angleDeg: 0, spacingMm: 3 }] },
      { id: "model-x", name: "Model X", kind: "model", lines: [{ angleDeg: 0, spacingMm: 300 }] },
    ];
    const drafting = M.fpTypes.fillPatternsForContext("drafting", user).map((p) => p.id);
    const surface = M.fpTypes.fillPatternsForContext("surface", user).map((p) => p.id);
    assert.ok(drafting.includes("draft-x") && !drafting.includes("model-x"));
    assert.ok(surface.includes("draft-x") && surface.includes("model-x"));
  });
  await tt("A: user pattern validation names every problem", () => {
    const bad = M.fpTypes.validateUserFillPattern({
      name: "", kind: "weird",
      lines: [{ angleDeg: "x", spacingMm: 0.01, dashMm: [1, 2, 3] }],
    });
    assert.strictEqual(bad.ok, false);
    assert.ok(bad.errors.length >= 4, bad.errors.join("; "));
    const builtin = M.fpTypes.validateUserFillPattern({
      id: "concrete", name: "Mine", lines: [{ angleDeg: 0, spacingMm: 3 }],
    });
    assert.strictEqual(builtin.ok, false);
    assert.ok(builtin.errors.some((e) => /built-in/.test(e)));
    const good = M.fpTypes.validateUserFillPattern({
      name: "My Cross", kind: "model",
      lines: [{ angleDeg: 45, spacingMm: 300, dashMm: [100, 50] }],
    });
    assert.strictEqual(good.ok, true, good.errors.join("; "));
    assert.strictEqual(good.pattern.id, "my-cross");
  });
  await tt("A: drafting spacing is paper-true, model spacing is model-true", () => {
    const poly = [[0, 0], [2, 0], [2, 2], [0, 2]];
    const drafting = { id: "d", name: "D", kind: "drafting", lines: [{ angleDeg: 0, spacingMm: 10 }] };
    const model = { id: "m", name: "M", kind: "model", lines: [{ angleDeg: 0, spacingMm: 500 }] };
    // Drafting 10mm paper: at 1:50 spacing 0.5m world, at 1:100 1m.
    const d50 = M.fpTypes.userPatternLines(drafting, poly, 50).length;
    const d100 = M.fpTypes.userPatternLines(drafting, poly, 100).length;
    assert.ok(d50 > d100, `drafting lines shrink with scale (${d50} > ${d100})`);
    // Model 500mm: 0.5m world at any scale.
    const m50 = M.fpTypes.userPatternLines(model, poly, 50).length;
    const m100 = M.fpTypes.userPatternLines(model, poly, 100).length;
    assert.strictEqual(m50, m100);
    assert.strictEqual(m50, d50);
  });
  await tt("A: dash families segment lines; detail/tile geometry generates", () => {
    const poly = [[0, 0], [2, 0], [2, 2], [0, 2]];
    const dashed = {
      id: "dash", name: "Dash", kind: "drafting",
      lines: [{ angleDeg: 0, spacingMm: 20, dashMm: [10, 10] }],
    };
    const solid = {
      id: "solid", name: "Solid", kind: "drafting",
      lines: [{ angleDeg: 0, spacingMm: 20 }],
    };
    assert.ok(
      M.fpTypes.userPatternLines(dashed, poly, 50).length
        > M.fpTypes.userPatternLines(solid, poly, 50).length,
      "dash splits each line into segments",
    );
    assert.ok(M.fpTypes.generateFillPatternGeometry("ANSI31", poly, 50, []).lines.length > 0);
    assert.ok(M.fpTypes.generateFillPatternGeometry("concrete", poly, 50, []).lines.length > 0);
    assert.ok(M.fpTypes.generateFillPatternGeometry("sand", poly, 50, []).dots.length > 0);
    assert.deepStrictEqual(
      M.fpTypes.generateFillPatternGeometry("none", poly, 50, []),
      { lines: [], dots: [] },
    );
    assert.deepStrictEqual(
      M.fpTypes.generateFillPatternGeometry("missing-id", poly, 50, []),
      { lines: [], dots: [] },
    );
  });
  await tt("A: editor preview frames are bounded at true spacing (no dialog hang)", () => {
    // Regression: previews generated over a 1040x480 world polygon at
    // scale 50, tiling ~6.2M concrete segments and freezing the Fill
    // Patterns / Materials dialogs. The shared frame is paper-true:
    // 260x120 px = 52x24 paper mm at 1:50 = 2.6x1.2 m world.
    const fp = M.fpTypes.fillPatternPreviewFrame(260, 120);
    assert.strictEqual(fp.viewScale, 50);
    assert.strictEqual(fp.pxPerWorldUnit, 100);
    assert.ok(Math.abs(fp.polygon[2][0] - 2.6) < 1e-9
      && Math.abs(fp.polygon[2][1] - 1.2) < 1e-9,
      `frame is 2.6x1.2 m world (${JSON.stringify(fp.polygon[2])})`);
    const mat = M.fpTypes.fillPatternPreviewFrame(180, 84);
    for (const frame of [fp, mat]) {
      for (const id of ["concrete", "brick", "steel", "earth", "sand", "ANSI31"]) {
        const geo = M.fpTypes.generateFillPatternGeometry(
          id, frame.polygon, frame.viewScale, []);
        assert.ok(geo.lines.length + geo.dots.length > 0, `${id} preview draws`);
        assert.ok(geo.lines.length < 500 && geo.dots.length < 500,
          `${id} preview bounded (${geo.lines.length} lines, ${geo.dots.length} dots)`);
      }
      // Default new-pattern draft (45°, 3 mm drafting) and a model
      // pattern (300 mm coursing) both preview recognisably.
      const draft = { id: "draft", name: "Draft", kind: "drafting",
        lines: [{ angleDeg: 45, spacingMm: 3 }] };
      const model = { id: "model", name: "Model", kind: "model",
        lines: [{ angleDeg: 0, spacingMm: 300 }] };
      for (const p of [draft, model]) {
        const geo = M.fpTypes.generateFillPatternGeometry(
          p.id, frame.polygon, frame.viewScale, [p]);
        assert.ok(geo.lines.length > 0 && geo.lines.length < 500,
          `${p.id} preview bounded (${geo.lines.length})`);
      }
    }
    // Both dialogs (and the hatch panel preview) use the shared
    // frame; the inflated *20 polygon must not come back.
    for (const f of ["src/modules/fill-patterns/dialog.ts",
      "src/modules/materials/dialog.ts", "src/features/hatch-panel.ts"]) {
      const src = read(f);
      assert.ok(/fillPatternPreviewFrame/.test(src), `${f} uses preview frame`);
      assert.ok(!/\* 20/.test(src), `${f} has no inflated preview polygon`);
    }
  });
  await tt("A: tile path truncates at the documented cap; normal scales unaffected", () => {
    const cap = M.fpTypes.MAX_HATCH_PATTERN_LINES;
    assert.strictEqual(cap, 8000);
    // The exact polygon that hung the Fill Patterns dialog.
    const huge = [[0, 0], [1040, 0], [1040, 480], [0, 480]];
    const geo = M.fpTypes.generateFillPatternGeometry("concrete", huge, 50, []);
    assert.strictEqual(geo.lines.length, cap, "concrete truncates at cap");
    const sand = M.fpTypes.generateFillPatternGeometry("sand", huge, 50, []);
    assert.strictEqual(sand.dots.length, cap, "dots truncate at cap");
    // Normal view geometry is exact, not truncated: 2x2 m at 1:50.
    const poly = [[0, 0], [2, 0], [2, 2], [0, 2]];
    assert.strictEqual(
      M.fpTypes.generateFillPatternGeometry("concrete", poly, 50, []).lines.length, 72);
    assert.strictEqual(
      M.fpTypes.generateFillPatternGeometry("brick", poly, 50, []).lines.length, 60);
  });

  // ── B. Material resolution ──────────────────────────────────────
  await tt("B: no material graphics reproduces the heuristic exactly", () => {
    resetAll();
    const el = wall("w1", [0, 0], [6, 0], { properties: { material: "Brick" } });
    assert.deepStrictEqual(M.matGfx.cutStyleForElement(el),
      M.poche.pocheStyleFor("wall", "w1", "", "Brick"));
    assert.strictEqual(M.matGfx.surfaceStyleForElement(el), null);
    const plain = wall("w2", [0, 0], [6, 0]);
    assert.deepStrictEqual(M.matGfx.cutStyleForElement(plain),
      { pattern: null, color: "#6b7280" });
  });
  await tt("B: material layers overlay field-by-field", () => {
    resetAll();
    addMat("Test Brick", {
      cutForeground: { color: "#ff0000" },
      cutBackground: { pattern: "sand", color: "#00ff00" },
    });
    const el = wall("w1", [0, 0], [6, 0], { properties: { material: "Test Brick" } });
    const style = M.matGfx.cutStyleForElement(el);
    assert.strictEqual(style.pattern, "brick", "heuristic pattern kept");
    assert.strictEqual(style.patternColor, "#ff0000", "FG colour from material");
    assert.strictEqual(style.backgroundPattern, "sand");
    assert.strictEqual(style.backgroundColor, "#00ff00");
    assert.strictEqual(style.fromMaterial, true);
    // Explicit none = solid in the FG colour.
    addMat("Solid Red", { cutForeground: { pattern: null, color: "#aa0000" } });
    const el2 = wall("w2", [0, 0], [6, 0], { properties: { material: "Solid Red" } });
    const solid = M.matGfx.cutStyleForElement(el2);
    assert.strictEqual(solid.pattern, null);
    assert.strictEqual(solid.color, "#aa0000");
  });
  await tt("B: materialId resolves; unknown name still feeds heuristic", () => {
    resetAll();
    const mat = addMat("By Id", { cutForeground: { pattern: "steel" } });
    const el = wall("w1", [0, 0], [6, 0], { properties: { materialId: mat.id } });
    assert.strictEqual(M.matGfx.cutStyleForElement(el).pattern, "steel");
    const unknown = wall("w2", [0, 0], [6, 0], { properties: { material: "Timber" } });
    assert.strictEqual(M.matGfx.cutStyleForElement(unknown).pattern, "wood");
  });

  // ── C. Plan scene ───────────────────────────────────────────────
  await tt("C: default plan poché unchanged (solid grey, brick ink, no bg)", async () => {
    resetAll();
    globalThis.__els = [
      wall("w1", [0, 0], [6, 0]),
      wall("w2", [0, 3], [6, 3], { properties: { material: "Brick" } }),
    ];
    const scene = await M.generatePlanScene(planDef());
    const solid = allEntities(scene).find((e) => e.kind === "polyline" && e.fill);
    assert.ok(solid && solid.fill.color === "#6b7280", "generic wall solid grey");
    const brick = hatches(scene).find((e) => e.pattern === "brick");
    assert.ok(brick, "brick hatch");
    assert.strictEqual(brick.color, "#374151", "classic poché ink");
    assert.strictEqual(brick.backgroundColor, undefined, "no explicit background by default");
  });
  await tt("C: material cut FG/BG reach plan hatch", async () => {
    resetAll();
    addMat("Fancy", {
      cutForeground: { pattern: "steel", color: "#ff0000" },
      cutBackground: { pattern: "sand", color: "#00ff00" },
    });
    globalThis.__els = [wall("w1", [0, 0], [6, 0], { properties: { material: "Fancy" } })];
    const scene = await M.generatePlanScene(planDef());
    const hatch = hatches(scene)[0];
    assert.ok(hatch, "hatch emitted");
    assert.strictEqual(hatch.pattern, "steel");
    assert.strictEqual(hatch.color, "#ff0000");
    assert.strictEqual(hatch.backgroundPattern, "sand");
    assert.strictEqual(hatch.backgroundColor, "#00ff00");
    assert.strictEqual(hatch.fromMaterial, true);
  });
  await tt("C: slab cut poché in plan; below-cut slab surface fill only when defined", async () => {
    resetAll();
    // Cut plane 1.2 passes through a 1.5m slab at level 0.
    globalThis.__els = [slab("s1", 0, 1.5)];
    let scene = await M.generatePlanScene(planDef());
    assert.ok(hatches(scene).some((e) => e.pattern === "concrete"),
      "cut slab fills concrete");
    // Ordinary floor below the cut: no fill by default.
    globalThis.__els = [slab("s1", -0.2, 0.2)];
    scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene).length, 0, "no surface fill by default");
    assert.ok(!allEntities(scene).some((e) => e.kind === "polyline" && e.fill),
      "outline only");
    // With material surface graphics: surface fill on project layer.
    addMat("Floor Finish", {
      surfaceForeground: { pattern: "brick", color: "#123456" },
      surfaceBackground: { color: "#abcdef" },
    });
    globalThis.__els = [slab("s1", -0.2, 0.2, { properties: { material: "Floor Finish" } })];
    scene = await M.generatePlanScene(planDef());
    const surf = scene.layers.project.find((e) => e.kind === "hatch");
    assert.ok(surf, "surface hatch on project layer");
    assert.strictEqual(surf.pattern, "brick");
    assert.strictEqual(surf.color, "#123456");
    assert.strictEqual(surf.backgroundColor, "#abcdef");
  });
  await tt("C: precedence object style < material < VG category < filter", async () => {
    resetAll();
    addMat("Mat Steel", { cutForeground: { pattern: "steel" } });
    globalThis.__els = [wall("w1", [0, 0], [6, 0], { properties: { material: "Mat Steel" } })];
    M.objectStylesStore.setObjectStyleField("Walls", "cut", "fillPattern", "brick");
    let scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene)[0].pattern, "steel",
      "material beats object style");
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ cutPattern: "wood" }) } });
    scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene)[0].pattern, "wood", "VG category beats material");
    globalThis.__vg = vg({
      categoryOverrides: { Walls: ov({ cutPattern: "wood" }) },
      filters: [{
        id: "f", name: "f", category: "Walls", parameter: "Category",
        operator: "exists", value: "", hide: false,
        override: { cutPattern: "glass" }, enabled: true,
      }],
    });
    scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene)[0].pattern, "glass", "filter beats VG category");
    // Object style alone beats the heuristic.
    resetAll();
    globalThis.__els = [wall("w1", [0, 0], [6, 0], { properties: { material: "Brick" } })];
    M.objectStylesStore.setObjectStyleField("Walls", "cut", "fillPattern", "earth");
    scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene)[0].pattern, "earth",
      "object style beats heuristic");
    // VG "none" clears the pattern to a solid fill.
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ cutPattern: "none" }) } });
    scene = await M.generatePlanScene(planDef());
    assert.strictEqual(hatches(scene).length, 0, "none clears hatch");
    assert.ok(allEntities(scene).some((e) => e.kind === "polyline" && e.fill),
      "solid fill remains");
  });
  await tt("C: VG surfacePattern creates slab surface fill; subcategory wins", async () => {
    resetAll();
    globalThis.__els = [slab("s1", -0.2, 0.2)];
    globalThis.__vg = vg({ categoryOverrides: { Floors: ov({ surfacePattern: "sand" }) } });
    let scene = await M.generatePlanScene(planDef());
    assert.ok(scene.layers.project.some((e) => e.kind === "hatch" && e.pattern === "sand"),
      "VG surface pattern fills the floor");
    const r = M.vgApply.resolveElementVisibility(
      { id: "w", type: "wall" },
      vg({ categoryOverrides: {
        Walls: ov({ cutPattern: "brick" }),
        "Walls.CommonEdges": ov({ cutPattern: "steel" }),
      } }),
      {}, "CommonEdges",
    );
    assert.strictEqual(r.cutPattern, "steel", "subcategory beats category");
  });

  // ── D. Section / elevation ──────────────────────────────────────
  await tt("D: section material cut FG/BG + slab section poché", async () => {
    resetAll();
    addMat("Sec Mat", {
      cutForeground: { pattern: "wood", color: "#ff0000" },
      cutBackground: { color: "#00ff00" },
    });
    globalThis.__els = [
      wall("w1", [0, -3], [0, 3], { properties: { material: "Sec Mat" } }),
    ];
    let scene = await M.generateSectionScene(secDef());
    const hatch = hatches(scene)[0];
    assert.ok(hatch, "section hatch");
    assert.strictEqual(hatch.pattern, "wood");
    assert.strictEqual(hatch.color, "#ff0000");
    assert.strictEqual(hatch.backgroundColor, "#00ff00");
    globalThis.__els = [slab("s1", 0, 0.3)];
    scene = await M.generateSectionScene(secDef());
    assert.ok(hatches(scene).some((e) => e.pattern === "concrete"),
      "slab cuts concrete in section");
  });
  await tt("D: section/elevation surface hatch + VG fill overrides", async () => {
    resetAll();
    addMat("Face Mat", {
      surfaceForeground: { pattern: "brick", color: "#123456" },
    });
    // Wall behind the section cut plane projects with its surface.
    globalThis.__els = [
      wall("w1", [-3, -2], [3, -2], { properties: { material: "Face Mat" } }),
    ];
    let scene = await M.generateSectionScene(secDef());
    assert.ok(scene.layers.project.some((e) => e.kind === "hatch" && e.pattern === "brick"),
      "section projection surface hatch");
    scene = await M.generateElevationScene(elevDef());
    assert.ok(scene.layers.project.some((e) => e.kind === "hatch" && e.pattern === "brick"),
      "elevation surface hatch");
    // VG surfacePattern override replaces it; VG cutPattern in section.
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ surfacePattern: "glass" }) } });
    scene = await M.generateElevationScene(elevDef());
    assert.ok(scene.layers.project.some((e) => e.kind === "hatch" && e.pattern === "glass"),
      "VG surface fill override");
    resetAll();
    globalThis.__els = [wall("w1", [0, -3], [0, 3], { properties: { material: "Brick" } })];
    globalThis.__vg = vg({ categoryOverrides: { Walls: ov({ cutPattern: "earth" }) } });
    scene = await M.generateSectionScene(secDef());
    assert.ok(hatches(scene).some((e) => e.pattern === "earth"),
      "VG cut fill override in section");
  });

  // ── E. Persistence + filled regions ─────────────────────────────
  await tt("E: user patterns persist, restore, reset without leak", () => {
    resetAll();
    assert.deepStrictEqual(M.fillPatternsStore.add({
      name: "Cross 45", kind: "drafting",
      lines: [
        { angleDeg: 45, spacingMm: 3 },
        { angleDeg: 135, spacingMm: 3, dashMm: [2, 1] },
      ],
    }), []);
    assert.ok(M.fillPatternsStore.add({
      name: "Cross 45", lines: [{ angleDeg: 0, spacingMm: 3 }],
    }).length > 0, "duplicate name refused");
    const saved = M.fillPatternsStore.serialize();
    assert.ok(saved && saved.length === 1);
    M.fillPatternsStore.reset();
    assert.strictEqual(M.fillPatternsStore.list().length, 0);
    assert.strictEqual(M.fillPatternsStore.serialize(), undefined);
    M.fillPatternsStore.restore(saved);
    assert.strictEqual(M.fillPatternsStore.list()[0].id, "cross-45");
    M.fillPatternsStore.restore([{ name: "Bad", lines: [] }, null, 42]);
    assert.strictEqual(M.fillPatternsStore.list().length, 0,
      "malformed stored patterns drop");
  });
  await tt("E: materials persist with graphics; foreign project reseeds", () => {
    resetAll();
    const mat = addMat("Persisted", {
      cutForeground: { pattern: "brick", color: "#ff0000" },
      surfaceBackground: { color: "#00ff00" },
    });
    const saved = M.materials.getMaterialsForSave();
    const found = saved.find((m) => m.id === mat.id);
    assert.deepStrictEqual(JSON.parse(JSON.stringify(found.graphics)),
      JSON.parse(JSON.stringify(mat.graphics)));
    M.materials.loadMaterialsFromProject(undefined);
    assert.ok(!M.materials.findMaterial("Persisted"),
      "no leak into a document without materials");
    assert.ok(M.materials.findMaterial("Concrete C25/30"), "defaults reseeded");
    M.materials.loadMaterialsFromProject(saved);
    assert.ok(M.materials.findMaterial("Persisted"), "restored from document");
    // Malformed entries drop, valid ones survive.
    M.materials.loadMaterialsFromProject([
      { id: "x", name: "Kept", category: "bogus", color: "#fff",
        graphics: { cutForeground: { pattern: "brick", color: 42 } } },
      { name: "No Id" }, null,
    ]);
    const kept = M.materials.findMaterial("Kept");
    assert.ok(kept && kept.category === "other");
    assert.strictEqual(kept.graphics.cutForeground.pattern, "brick");
    assert.strictEqual(kept.graphics.cutForeground.color, undefined);
  });
  await tt("E: filled regions fill from registry (user + tile patterns)", () => {
    resetAll();
    M.fillPatternsStore.add({
      name: "Region Cross", kind: "drafting",
      lines: [{ angleDeg: 45, spacingMm: 3 }, { angleDeg: 135, spacingMm: 3 }],
    });
    M.regions.loadRegions([]);
    M.regions.addRegion({
      viewId: "v1", type: "filled",
      boundary: [[0, 0], [4, 0], [4, 3], [0, 3]],
      pattern: "region-cross", patternScale: 1, patternRotation: 0,
      color: "#111111", lineWeightMm: 0.25, lineColor: "#111111",
    });
    M.regions.addRegion({
      viewId: "v1", type: "filled",
      boundary: [[5, 0], [9, 0], [9, 3], [5, 3]],
      pattern: "brick", patternScale: 1, patternRotation: 0,
      color: "#111111", lineWeightMm: 0.25, lineColor: "#111111",
    });
    const entities = M.regions.regionsToEntities("v1", 50 / 1000);
    assert.strictEqual(entities.length, 2);
    assert.ok(entities[0].patternLines.length > 0, "user pattern fills region");
    assert.ok(entities[1].patternLines.length > 0, "tile pattern fills region");
    M.regions.loadRegions([]);
  });

  // ── F. SVG / PDF ────────────────────────────────────────────────
  await tt("F: SVG + PDF carry background layer and user pattern lines", async () => {
    resetAll();
    M.fillPatternsStore.add({
      name: "Print Cross", kind: "drafting",
      lines: [{ angleDeg: 45, spacingMm: 4 }],
    });
    const scene = M.emptyScene();
    scene.bounds = { minX: 0, minZ: 0, maxX: 4, maxZ: 3 };
    scene.layers.cut.push({
      kind: "hatch",
      polygon: [[0, 0], [4, 0], [4, 3], [0, 3]],
      pattern: "print-cross", color: "#ff0000", scale: 50,
      backgroundPattern: "sand", backgroundColor: "#00ff00",
    });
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
    assert.ok(all.some((e) => e.tagName === "pattern"
      && String(e.attrs.id).startsWith("sand-")), "background tile pattern defined");
    assert.ok(all.some((e) => e.tagName === "line" && e.attrs.stroke === "#ff0000"),
      "user pattern lines in FG colour");
    const { doc, regular, bold } = await M.createPdfDocument();
    const page = doc.addPage([400, 400]);
    M.drawScene2DToPdf(page, regular, bold, scene, 50, 50, 200);
    const bytes = await doc.save({ useObjectStreams: false });
    const zlib = require("zlib");
    let raw = Buffer.from(bytes).toString("latin1");
    for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try { raw += zlib.inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { /* not flate */ }
    }
    assert.ok(raw.includes("1 0 0 rg") || raw.includes("1 0 0 RG"),
      "PDF carries FG red");
    assert.ok(raw.includes("0 1 0 rg") || raw.includes("0 1 0 RG"),
      "PDF carries BG green");
  });

  // ── G. DOM surfaces (source pins) ───────────────────────────────
  await tt("G: VG dialog surface/cut fill columns wired to registry", () => {
    const dlg = read("src/modules/view-templates/vg-dialog.ts");
    assert.ok(/data-field="surfacePattern"/.test(dlg), "surface fill column");
    assert.ok(/data-field="cutPattern"/.test(dlg), "cut fill column");
    assert.ok(/fillPatternsForContext/.test(dlg), "registry pickers");
    assert.ok(/fillPatternOptions\(ov\.cutPattern, "drafting"\)/.test(dlg),
      "cut picker drafting-only");
  });
  await tt("G: editors, palette, ribbon, browser, persistence wired", () => {
    const matDlg = read("src/modules/materials/dialog.ts");
    for (const layer of ["surfaceForeground", "surfaceBackground", "cutForeground", "cutBackground"]) {
      assert.ok(matDlg.includes(layer), `${layer} layer editor`);
    }
    const fpDlg = read("src/modules/fill-patterns/dialog.ts");
    assert.ok(/data-fam="angleDeg"/.test(fpDlg) && /data-fam="spacingMm"/.test(fpDlg)
      && /data-fam="dashMm"/.test(fpDlg), "line family editor");
    const providers = read("src/modules/projects/module-state-providers.ts");
    assert.ok(/registerModuleState\("fillPatterns"/.test(providers), "fill patterns persist");
    assert.ok(/registerModuleState\("materials"/.test(providers), "materials persist");
    const catalog = read("documentation/tool-catalog.json");
    assert.ok(catalog.includes('"view.fillPatterns"'), "fill patterns catalogued");
    assert.ok(catalog.includes('"view.materials"'), "materials catalogued");
    const ribbon = read("src/shell/ribbon.ts");
    assert.ok(/"Fill Patterns"/.test(ribbon) && /"Materials"/.test(ribbon),
      "Manage ribbon buttons");
    const browser = read("src/features/project-browser.ts");
    assert.ok(/openMaterialsDialog\(/.test(browser), "browser material rows open editor");
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(/surfacePattern: r\.surfacePattern/.test(pw), "PW stamps fill pattern");
    assert.ok(/backgroundPattern/.test(pw), "PW paints background layer");
    assert.ok(/generateFillPatternGeometry/.test(pw), "PW registry patterns");
    const boot = read("src/critical-gaps-boot.ts");
    assert.ok(/setupFillPatterns/.test(boot) && /setupMaterials/.test(boot),
      "boot registers both modules");
  });

  console.log(`batch4-wave3: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
