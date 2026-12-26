/**
 * Batch 3 Wave 3 — area schemes: per-view colour scheme + legend.
 *
 * Pins:
 *  1. per-view scheme beats the global PlanOptions switch; explicit
 *     null is off for that view; absent falls back to the global;
 *  2. dependent views inherit the primary's scheme live (own field
 *     wins), duplicate materialises the inherited scheme;
 *  3. by-area-type colours Areas (distinct colours, boundary-less
 *     skipped), other schemes colour Rooms;
 *  4. colour-fill legend rows match the fill colours (same source),
 *     sheet scope resolves the placed plan's scheme, project scope
 *     uses the stored scheme, empty states name their reason;
 *  5. PW merge preserves fill opacity (translucent, not solid) and
 *     the workspace paints colour fills outside the poché gate;
 *  6. colorScheme + legend config persistence round-trip, malformed
 *     values dropped with an issue;
 *  7. area boundaries/labels in plan extras, level-filtered, Areas
 *     VG-gated (all surfaces, not PW-only);
 *  8. UI wiring: PW Color Scheme select, ribbon None + per-view
 *     write, Color Fill Legend button, Views-panel legend kind.
 *
 * Behavioural: real modules bundled with esbuild (authoring stubbed;
 * levels/elements supplied through ctx like the app does).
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
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "batch3w3-"));
  const entry = `
    export * as store from "./src/modules/views/store";
    export * as m3plan from "./src/modules/bim-gaps/m3-plan";
    export * as m3reg from "./src/modules/bim-gaps/m3-register";
    export * as areaTypes from "./src/modules/area-plans/types";
    export * as legendScene from "./src/modules/area-plans/legend-scene";
    export * as legendGen from "./src/modules/views/generators/legend";
    export * as extrasView from "./src/modules/drawings/plan-extras-view";
    export * as sheets from "./src/modules/sheets/sheets";
    export * as rooms from "./src/modules/rooms/rooms";
    export * as vgStore from "./src/modules/view-templates/view-templates-store";
    export { ctx } from "./src/core/context";
  `;
  await esbuild.build({
    stdin: { contents: entry, resolveDir: ROOT, loader: "ts" },
    bundle: true, platform: "node", format: "cjs",
    outfile: path.join(out, "bundle.cjs"), logLevel: "silent",
    plugins: [stubPlugin([
      [/features\/authoring$/, "module.exports = { getElements: () => [], getGrids: () => [], getLevels: () => [], getSelectedIds: () => [], setSelectedAuthored: () => {}, rebuildAuthored: () => {}, markAuthoringDirty: () => {} };"],
      [/features\/history$/, "module.exports = { history: { push: () => {} } };"],
      [/features\/form-modal$/, "module.exports = { promptLine: async () => null };"],
      [/review\/review-state$/, "module.exports = { isReviewMode: () => false };"],
      [/collaboration\/share-session$/, "module.exports = { isViewOnly: () => false };"],
    ])],
  });
  const M = require(path.join(out, "bundle.cjs"));
  const { store, m3plan, m3reg, areaTypes, legendScene, legendGen,
    extrasView, sheets, rooms, vgStore, ctx } = M;

  const LEVELS = [
    { id: "level-0", name: "Level 0", elevation: 0 },
    { id: "level-1", name: "Level 1", elevation: 3 },
  ];
  ctx.features.authoring = { getElements: () => [], getLevels: () => LEVELS };
  rooms.roomsStore.boot();

  const rect = (x, z, w = 6, h = 4) => [
    { x, z }, { x: x + w, z }, { x: x + w, z: z + h }, { x, z: z + h },
  ];
  const reset = () => {
    store.restoreViews([]);
    sheets.loadSheetsFromProject([], []);
    rooms.roomsStore.reset();
    lsMap.delete(m3reg.PLAN_OPTIONS_STORAGE_KEY);
  };
  const planView = (id = "plan-a", extra = {}) => store.addView({
    id, kind: "plan", name: "Level 0 Plan", scale: 100, discipline: "COORD", crop: null,
    plan: { levelId: "level-0", levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0 },
    createdAt: 1, updatedAt: 1, ...extra,
  });
  const seedRooms = () => {
    const a = rooms.roomsStore.createRoom({ name: "Office", number: "101", levelId: "level-0", boundary: rect(0, 0), department: "Admin" });
    rooms.roomsStore.updateRoom(a.id, { occupancy: "Office" });
    const b = rooms.roomsStore.createRoom({ name: "Lab", number: "102", levelId: "level-0", boundary: rect(10, 0), department: "Admin" });
    rooms.roomsStore.updateRoom(b.id, { occupancy: "Lab" });
    rooms.roomsStore.createRoom({ name: "Store", number: "201", levelId: "level-1", boundary: rect(0, 10), department: "Sales" });
  };
  const seedAreas = () => {
    rooms.roomsStore.createArea({ name: "Gross A", number: "A1", levelId: "level-0", boundary: rect(0, 0, 20, 10), areaType: "gross" });
    rooms.roomsStore.createArea({ name: "Rentable B", number: "A2", levelId: "level-0", boundary: rect(30, 0, 10, 10), areaType: "rentable" });
    rooms.roomsStore.createArea({ name: "Upper", number: "A3", levelId: "level-1", boundary: rect(0, 20, 10, 10), areaType: "net" });
    rooms.roomsStore.createArea({ name: "No boundary", number: "A4", levelId: "level-0", boundary: [], areaType: "custom" });
  };
  const fillsOf = (extras) => extras.under.filter((e) => e.fill);
  const textsOf = (scene) => Object.values(scene.layers).flat()
    .filter((e) => e.kind === "text").map((e) => e.text);

  // ── 1. Per-view vs global ──────────────────────────────────────────
  reset(); seedRooms();
  const plan = planView("plan-a", { colorScheme: { schemeId: "by-occupancy" } });
  m3reg.setPlanOption("colorFill", true);
  m3reg.setPlanOption("colorFillScheme", "by-department");
  t("per-view scheme beats global: occupancy colours, not department", () => {
    const extras = m3reg.computePlanExtras(store.getView(plan.id));
    const fills = fillsOf(extras);
    assert.strictEqual(fills.length, 2, "two level-0 rooms filled");
    // Same department (Admin) but different occupancy: by-department
    // would give one colour, by-occupancy two.
    assert.notStrictEqual(fills[0].fill.color, fills[1].fill.color);
    assert.ok(fills.every((f) => f.fill.opacity > 0 && f.fill.opacity < 1));
  });
  t("explicit null: off for this view even with global on", () => {
    store.updateView(plan.id, { colorScheme: null });
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(plan.id))).length, 0);
  });
  t("absent field: global switch decides (on, then off)", () => {
    store.updateView(plan.id, { colorScheme: undefined });
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(plan.id))).length, 2);
    m3reg.setPlanOption("colorFill", false);
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(plan.id))).length, 0);
  });
  t("per-view scheme draws with global off", () => {
    store.updateView(plan.id, { colorScheme: { schemeId: "by-name" } });
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(plan.id))).length, 2);
  });
  t("effectiveColorSchemeId: the three states", () => {
    const g = { colorFill: true, colorFillScheme: "by-department" };
    assert.strictEqual(areaTypes.effectiveColorSchemeId({ schemeId: "by-name" }, g), "by-name");
    assert.strictEqual(areaTypes.effectiveColorSchemeId(null, g), null);
    assert.strictEqual(areaTypes.effectiveColorSchemeId(undefined, g), "by-department");
    assert.strictEqual(areaTypes.effectiveColorSchemeId(undefined, { ...g, colorFill: false }), null);
  });

  // ── 2. Dependent inheritance ───────────────────────────────────────
  reset(); seedRooms();
  const primary = planView("plan-p", { colorScheme: { schemeId: "by-department" } });
  const dependent = store.createDependentView(primary.id);
  t("dependent carries no scheme of its own and inherits the primary's", () => {
    assert.strictEqual(dependent.colorScheme, undefined);
    assert.deepStrictEqual(store.resolveViewColorScheme(dependent.id), { schemeId: "by-department" });
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(dependent.id))).length, 2);
  });
  t("changing the primary restyles the dependent; own null wins", () => {
    store.updateView(primary.id, { colorScheme: null });
    assert.strictEqual(store.resolveViewColorScheme(dependent.id), null);
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(dependent.id))).length, 0);
    store.updateView(primary.id, { colorScheme: { schemeId: "by-name" } });
    store.updateView(dependent.id, { colorScheme: null });
    assert.strictEqual(store.resolveViewColorScheme(dependent.id), null, "own explicit off beats inherited");
  });
  t("duplicate of a dependent materialises the inherited scheme", () => {
    store.updateView(dependent.id, { colorScheme: undefined });
    const copy = store.duplicateView(dependent.id);
    assert.deepStrictEqual(copy.colorScheme, { schemeId: "by-name" });
    assert.strictEqual(copy.primaryViewId, undefined);
  });

  // ── 3. By-area-type colours Areas ──────────────────────────────────
  reset(); seedRooms(); seedAreas();
  const areaPlan = planView("plan-area", { colorScheme: { schemeId: "by-area-type" } });
  t("by-area-type: areas filled with distinct colours, rooms not, boundary-less skipped", () => {
    const fills = fillsOf(m3reg.computePlanExtras(store.getView(areaPlan.id)));
    assert.strictEqual(fills.length, 2, "two level-0 areas with boundaries (not 2 rooms, not the level-1 area)");
    assert.notStrictEqual(fills[0].fill.color, fills[1].fill.color, "gross vs rentable differ");
  });
  t("other schemes still colour rooms, not areas", () => {
    store.updateView(areaPlan.id, { colorScheme: { schemeId: "by-department" } });
    assert.strictEqual(fillsOf(m3reg.computePlanExtras(store.getView(areaPlan.id))).length, 2);
    const spatial = m3reg.colorFillSpatialFor(store.getView(areaPlan.id), "by-department");
    assert.ok(spatial.every((r) => r.department !== undefined || r.name), "room source");
    assert.strictEqual(m3reg.colorFillSpatialFor(store.getView(areaPlan.id), "by-area-type").length, 3,
      "area source is level-filtered (incl. boundary-less, filtered at draw)");
  });

  // ── 4. Legend ──────────────────────────────────────────────────────
  reset(); seedRooms(); seedAreas();
  const legendPlan = planView("plan-l", { colorScheme: { schemeId: "by-occupancy" } });
  t("legend rows match fill colours and counts", () => {
    const scheme = areaTypes.getScheme("by-occupancy");
    const rows = legendScene.colorSchemeLegendRows(
      scheme, m3reg.colorFillSpatialFor(store.getView(legendPlan.id), scheme.id));
    assert.deepStrictEqual(rows.map((r) => [r.value, r.count]), [["Lab", 1], ["Office", 1]]);
    const fills = fillsOf(m3reg.computePlanExtras(store.getView(legendPlan.id)));
    // Fill order is room order (Office, Lab); legend is sorted (Lab, Office).
    assert.strictEqual(fills[0].fill.color, rows[1].color, "Office fill = Office swatch");
    assert.strictEqual(fills[1].fill.color, rows[0].color, "Lab fill = Lab swatch");
    assert.ok(rows.every((r) => r.opacity === scheme.opacity));
  });
  await ta("sheet-scope legend resolves the placed plan's scheme", async () => {
    const legend = store.ensureColorSchemeLegendView("sheet");
    const sheet = sheets.createSheet({ number: "A-101", name: "Plans" });
    sheets.addViewport(sheet.id, { viewId: legendPlan.id, viewType: "plan", x: 20, y: 20, width: 200, height: 150, scale: "1:100", title: legendPlan.name });
    sheets.addViewport(sheet.id, { viewId: legend.id, viewType: "legend", x: 240, y: 20, width: 140, height: 70, scale: "1:1", fitMode: "scale", title: legend.name });
    const scene = await legendGen.generateLegendScene(store.getView(legend.id));
    const texts = textsOf(scene);
    assert.ok(texts.some((x) => x.includes("By Occupancy")), "title names the scheme: " + texts.join(" | "));
    assert.ok(texts.includes("Office") && texts.includes("Lab"), "value rows drawn");
    const swatches = Object.values(scene.layers).flat()
      .filter((e) => e.kind === "polyline" && e.fill && e.fill.opacity < 1);
    assert.strictEqual(swatches.length, 2, "translucent swatches");
  });
  await ta("sheet legend with no scheme on the sheet says so", async () => {
    store.updateView(legendPlan.id, { colorScheme: null });
    const legend = store.listViews().find((v) => v.legend?.kind === "color-scheme");
    const scene = await legendGen.generateLegendScene(store.getView(legend.id));
    assert.ok(textsOf(scene).some((x) => x.includes("No colour scheme on this sheet")),
      textsOf(scene).join(" | "));
    store.updateView(legendPlan.id, { colorScheme: { schemeId: "by-occupancy" } });
  });
  await ta("project-scope legend uses its stored scheme over all rooms", async () => {
    const legend = store.createColorSchemeLegendView("Color Fill Legend", "project", "by-department");
    const scene = await legendGen.generateLegendScene(store.getView(legend.id));
    const texts = textsOf(scene);
    assert.ok(texts.some((x) => x.includes("By Department")), texts.join(" | "));
    assert.ok(texts.includes("Admin") && texts.includes("Sales"), "both levels' departments");
    assert.ok(texts.includes("2"), "Admin count spans the project");
  });
  await ta("unplaced sheet legend says to place it; keynote legend unaffected", async () => {
    const legend = store.createColorSchemeLegendView("Loose Legend", "sheet");
    const scene = await legendGen.generateLegendScene(store.getView(legend.id));
    assert.ok(textsOf(scene).some((x) => x.includes("Place this legend on a sheet")));
    const keynote = store.ensureKeynoteLegendView("sheet");
    assert.strictEqual(keynote.legend?.kind ?? "keynote", "keynote");
    assert.notStrictEqual(keynote.id, legend.id, "keynote ensure does not return the colour legend");
  });

  // ── 5. PW opacity honesty ──────────────────────────────────────────
  t("mergePlanExtras preserves colour-fill opacity", () => {
    const extras = m3plan.planExtras({
      elements: [], areas: [],
      rooms: [{ id: "r1", name: "Office", number: "101", area: 24, levelId: null, department: "Admin", boundary: rect(0, 0) }],
      cutElevation: 1.2, bandLow: -0.5, bandHigh: 2.4, scale: 100, kind: "plan",
      colorScheme: { schemeId: "by-department" },
    });
    const base = {
      level: { name: "Level 0", elevation: 0 }, cutElevation: 1.2,
      segments: [], arcs: [], texts: [], fills: [],
      bounds: { minX: -1, minZ: -1, maxX: 10, maxZ: 10 },
      generatedAt: 0, truncated: false,
      stats: { authoredElements: 0, fragmentElements: 0, segments: 0, fragmentEdgeCount: 0 },
    };
    const merged = extrasView.mergePlanExtras(base, extras, 100);
    assert.strictEqual(merged.fills.length, 1);
    assert.strictEqual(merged.fills[0].opacity, 0.35, "opacity survives the merge (was dropped: solid fill)");
  });
  t("PW paints colour fills translucent, outside the poché gate", () => {
    const pw = read("src/features/plan-view-panel.ts");
    // Batch 4 Wave 1: opacity is min(f.opacity, halftone/transparent fade).
    assert.ok(pw.includes('poly.setAttribute("fill-opacity", String(Math.min('), "fill-opacity painted");
    assert.ok(pw.includes("f.halftone || f.transparent ? VG_TRANSPARENT_OPACITY : 1"), "VG fade caps colour-fill opacity");
    assert.ok(pw.includes('data-obs-color-fill'), "colour fills identifiable");
    const colorBlock = pw.slice(pw.indexOf("Colour fill (Batch 3 Wave 3)"), pw.indexOf("Wall poché (Revit cut-fill)"));
    assert.ok(!colorBlock.includes("getPlanOptions().poche"), "colour fill not gated by poché");
    assert.ok(pw.includes("if (f.opacity !== undefined && f.opacity < 1) continue;"),
      "poché block skips colour fills (no double-draw, no solid repaint)");
  });

  // ── 6. Persistence ─────────────────────────────────────────────────
  t("colorScheme + legend config round-trip; malformed dropped with issue", () => {
    reset();
    planView("plan-s", { colorScheme: { schemeId: "by-area-type" } });
    planView("plan-off", { colorScheme: null });
    store.createColorSchemeLegendView("Legend", "project", "by-name");
    const snapshot = JSON.parse(JSON.stringify(store.serializeViews()));
    store.restoreViews([]);
    const res = store.restoreViews(snapshot);
    assert.ok(res.applied);
    assert.deepStrictEqual(store.getView("plan-s").colorScheme, { schemeId: "by-area-type" });
    assert.strictEqual(store.getView("plan-off").colorScheme, null, "explicit off survives");
    const legend = store.listViews().find((v) => v.kind === "legend");
    assert.deepStrictEqual(legend.legend, { scope: "project", kind: "color-scheme", schemeId: "by-name" });
    const bad = store.restoreViews([
      { id: "bad-1", kind: "plan", name: "Bad", scale: 100, discipline: "COORD", crop: null, colorScheme: { schemeId: 42 }, createdAt: 1, updatedAt: 1 },
      { id: "bad-2", kind: "legend", name: "Bad legend", scale: 1, discipline: "COORD", crop: null, legend: { scope: "moon", kind: "color-scheme" }, createdAt: 1, updatedAt: 1 },
    ]);
    assert.strictEqual(store.getView("bad-1").colorScheme, undefined);
    assert.strictEqual(store.getView("bad-2").legend, undefined);
    assert.ok(bad.issues.some((i) => i.includes("colorScheme")), bad.issues.join(" | "));
    assert.ok(bad.issues.some((i) => i.includes("legend")), bad.issues.join(" | "));
  });

  // ── 7. Area boundaries on all surfaces ─────────────────────────────
  reset(); seedAreas();
  const boundPlan = planView("plan-b");
  t("area boundaries + labels in extras, level-filtered", () => {
    const extras = m3reg.computePlanExtras(store.getView(boundPlan.id));
    assert.strictEqual(extras.stats.areasDrawn, 2, "level-0 areas only");
    const labels = extras.symbols.filter((e) => e.kind === "text").map((e) => e.text);
    assert.ok(labels.includes("A1 Gross A") && labels.includes("A2 Rentable B"), labels.join(" | "));
    assert.ok(!labels.some((x) => x.includes("Upper")), "level-1 area must not draw on level 0");
    assert.ok(labels.some((x) => x.startsWith("gross")), "area type labelled");
    const boundaries = extras.symbols.filter((e) => e.kind === "polyline" && e.stroke.color === "#059669");
    assert.strictEqual(boundaries.length, 2);
  });
  t("Areas VG off hides boundaries and by-area-type fill", () => {
    const vg = vgStore.viewTemplatesStore.getEffectiveVg(boundPlan.id, null);
    vg.categoryOverrides.Areas = { visible: false, halftone: false, transparent: false, lineColor: null, surfaceColor: null, lineWeight: null, surfacePattern: null, cutPattern: null, cut: "cut" };
    vgStore.viewTemplatesStore.setViewLocalVg(boundPlan.id, vg);
    store.updateView(boundPlan.id, { colorScheme: { schemeId: "by-area-type" } });
    const extras = m3reg.computePlanExtras(store.getView(boundPlan.id));
    assert.strictEqual(extras.stats.areasDrawn, 0);
    assert.strictEqual(fillsOf(extras).length, 0, "fill follows the Areas category");
    vgStore.viewTemplatesStore.setViewLocalVg(boundPlan.id, null);
  });
  t("PW no longer draws areas itself (no double-draw)", () => {
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(!pw.includes("data-obs-spatial-boundary"), "PW-only area drawing removed");
    // listAreas remains for tag picking (hit-test), which is not drawing.
  });

  // ── 8. UI wiring ───────────────────────────────────────────────────
  t("PW View Properties: Color Scheme select writes the view", () => {
    const pw = read("src/features/plan-view-panel.ts");
    assert.ok(pw.includes('row("Color Scheme", select('), "select in Graphics section");
    assert.ok(pw.includes('["none", "None"]'), "None = explicit off");
    assert.ok(pw.includes("colorScheme: v === \"inherit\" ? undefined : v === \"none\" ? null : { schemeId: v }"),
      "writes per-view field");
    assert.ok(pw.includes("listSchemeOptions()"), "schemes from the engine");
  });
  t("ribbon Color Fill: per-view write with None; Color Fill Legend button", () => {
    const ribbon = read("src/shell/ribbon.ts");
    const cf = ribbon.slice(ribbon.indexOf('"Color Fill"'), ribbon.indexOf('"Sun Settings"'));
    assert.ok(cf.includes('{ value: "none", label: "None (off for this view)" }'), "picker offers None");
    assert.ok(cf.includes("updateView(view.id, { colorScheme:"), "writes the active plan view");
    assert.ok(cf.includes('setPlanOption("colorFill", true)'), "global default kept in step");
    assert.ok(ribbon.includes('"Color Fill Legend"'), "legend button beside Keynote Legend");
    assert.ok(ribbon.includes("createColorFillLegend()"), "places on open sheet");
    const cwp = read("src/modules/bim-gaps/critical-workflow-pack.ts");
    assert.ok(cwp.includes("ensureColorSchemeLegendView"), "deduped sheet legend view");
    assert.ok(cwp.includes('fitMode: "scale"'), "paper-space 1:1 placement");
    assert.ok(cwp.includes("rg-color-legend"), "palette row");
  });
  t("Views panel legend creation asks keynote vs colour scheme", () => {
    const vp = read("src/features/views-panel.ts");
    assert.ok(vp.includes("Legend of: keynotes or color scheme"));
    assert.ok(vp.includes("createColorSchemeLegendView(name, scope, schemeId)"));
  });
  t("feature-maturity tells the truth about schemes/areas", () => {
    const fm = read("src/features/feature-maturity.ts");
    assert.ok(fm.includes("Colour schemes are per-view (Batch 3 Wave 3)"));
    assert.ok(fm.includes("area-boundary authoring/placement tool"), "deferred scope stated");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
