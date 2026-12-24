// Plan-graphics toggles IN THE 2D PLAN WORKSPACE.
//
// PR #467 made the five palette toggles (rg-pl-*) live on Scene2D surfaces
// (Views panel, sheets) via the generatePlanScene anchor. The workspace
// (features/plan-view-panel.ts) already merged the M3 plan extras on every
// regeneration, so the four symbol toggles were honoured there — but only
// at regenerate time, and a toggle changes no model, so the workspace's
// live sync (model changes only) never fired. Poche was genuinely unwired:
// the workspace had its own localStorage switch (obs.bim.plan-poche.v1)
// that the palette toggle never touched.
//
// This file proves the wiring that closes the gap, in the same style as
// tests/plan-graphics-toggles.test.cjs (runs under tests/run-tests.mjs,
// test:plan-workspace-toggles for this file alone):
//
//   1. EXECUTED — refreshViews() regenerates the open workspace via the
//      ctx.features.planViewPanel handle (and still invalidates the sheet
//      cache, and never throws when no panel is present), and
//      togglePlanOption() reaches the workspace, so every palette command
//      flips the workspace live.
//   2. EXECUTED — the workspace's own data path (computePlanExtrasForPlan
//      + mergePlanExtras, exactly what withPlanExtras calls on every
//      regeneration) honours roomTags / roomBoundaries / doorTags /
//      stairSymbols, and poche fills survive the merge (the render-time
//      gate is what hides them).
//   3. SOURCE PINS — the workspace renderer itself is DOM-heavy (7k lines
//      of SVG-in-the-DOM) and no test requires it in node, so the render
//      gates are pinned as text: the poche fill block reads the shared
//      PlanOptions.poche, the Wall Poché checkbox drives that same state,
//      no second poche store remains (legacy key migrated once), the G7
//      block draws areas only (rooms come from the M3 merge — drawing them
//      here too would double the tag and the boundary), and the
//      planViewPanel handle is exposed with a visibility guard.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const dir = process.env.OUT_DIR || "";
const root = path.join(dir, "..", "..");
const repo = path.join(__dirname, "..");
let passed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log("  ok  " + name); } catch (e) { console.log("  FAIL " + name + "\n       " + (e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); process.exitCode = 1; } }

const store = new Map();
global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const toasts = [];
global.CustomEvent = class { constructor(tp, o) { this.type = tp; this.detail = o && o.detail; } };
global.window = { dispatchEvent(e) { if (e.detail && e.detail.message) toasts.push(e.detail.message); }, addEventListener() {}, localStorage: global.localStorage };
global.document = {};

/* fake pdf-lib operator API, same as m3-register.test.cjs */
const Module = require("module");
const origLoad = Module._load;
const pdfApi = { pushGraphicsState: () => ["q"], popGraphicsState: () => ["Q"], setFillingRgbColor: (r, g, b) => ["rg", r, g, b], moveTo: (x, y) => ["m", x, y], lineTo: (x, y) => ["l", x, y], closePath: () => ["h"], fill: () => ["f"] };
Module._load = function (request, ...rest) {
  if (request === "pdf-lib") return pdfApi;
  return origLoad.call(this, request, ...rest);
};

const { ctx } = require(path.join(root, "core/context.js"));
const { roomsStore } = require(path.join(root, "modules/rooms/rooms.js"));
const reg = require(path.join(dir, "m3-register.js"));
const V = require(path.join(dir, "..", "drawings", "plan-extras-view.js"));

const wall = (id, s, e, o = {}) => ({ id, type: "wall", params: { start: s, end: e, height: 3, thickness: 0.2, elevation: 0, ...o } });
const elements = [
  wall("w1", [0, 0], [8, 0]), wall("w2", [8, 0], [8, 6]), wall("w3", [8, 6], [0, 6]), wall("w4", [0, 6], [0, 0]),
  { id: "d1", type: "door", hostId: "w1", params: { width: 0.9, height: 2.1, thickness: 0.2, elevation: 0, offsetAlongHost: 3, sillHeight: 0 } },
  { id: "x1", type: "window", hostId: "w1", params: { width: 1.2, height: 1.4, thickness: 0.2, elevation: 0, offsetAlongHost: 5, sillHeight: 0.9 } },
  { id: "st", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [1, 1], end: [5, 1], width: 1.2 } },
];
const levels = [{ id: "L0", name: "Ground", elevation: 0 }, { id: "L1", name: "First", elevation: 3.4 }];

/* The workspace's withPlanExtras input, minus the crop: level 0, cut 1.2 m. */
const extrasForPlan = () => reg.computePlanExtrasForPlan({ levelElevation: 0, cutHeight: 1.2, topHeight: 2.3, bottomDepth: 0, viewDepth: 0, scale: 100 });
const thinBox = (id, x0, z0, x1, z1, kind = "cut") => ([
  { x1: x0, z1: z0, x2: x1, z2: z0, kind, source: id },
  { x1: x1, z1: z0, x2: x1, z2: z1, kind, source: id },
  { x1: x1, z1: z1, x2: x0, z2: z1, kind, source: id },
  { x1: x0, z1: z1, x2: x0, z2: z0, kind, source: id },
]);
const basePlan = () => ({
  level: { name: "Level 0", elevation: 0 },
  cutElevation: 1.2,
  segments: [...thinBox("st", 0, 0, 5, 1.2), { x1: 0, z1: 0, x2: 8, z2: 0, kind: "cut", source: "w1" }],
  arcs: [], texts: [],
  fills: [{ points: [[0, 0], [8, 0], [8, 0.2], [0, 0.2]], color: "#d6d3d1", pattern: null, source: "w1" }],
  bounds: { minX: -1, minZ: -1, maxX: 10, maxZ: 10 },
  generatedAt: 0, truncated: false,
  stats: { authoredElements: 0, fragmentElements: 0, segments: 5, fragmentEdgeCount: 0 },
});
/* Exactly what withPlanExtras does: compute the extras for the plan's level
 * and merge them into the freshly generated base plan. */
const mergedPlan = () => V.mergePlanExtras(basePlan(), extrasForPlan(), 100);
const textsOf = (plan) => plan.texts.map((e) => e.text);
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
const setAll = (o) => { for (const [k, v] of Object.entries(o)) reg.setPlanOption(k, v); };
/* One edge of the M3 room boundary (room 0.1,0.1 – 7.9,5.9): the bottom edge
 * at z = 0.1. No stair riser can match it — risers run across the flight
 * (z 0.4–1.6) — so this isolates the boundary from every other overhead
 * segment the merge emits. */
const hasRoomBottomEdge = (plan) => plan.segments.some((s) => s.kind === "overhead" && near(s.z1, 0.1) && near(s.z2, 0.1) && near(s.x1, 0.1) && near(s.x2, 7.9));

const panelSrc = fs.readFileSync(path.join(repo, "src/features/plan-view-panel.ts"), "utf8");
const g7Block = panelSrc.slice(panelSrc.indexOf("-- Area boundaries:"), panelSrc.indexOf("-- Arcs (door swings"));

(async () => {
  ctx.features = { authoring: { getElements: () => elements, getLevels: () => levels } };
  roomsStore.boot();
  roomsStore.createRoom({ boundary: [{ x: 0.1, z: 0.1 }, { x: 7.9, z: 0.1 }, { x: 7.9, z: 5.9 }, { x: 0.1, z: 5.9 }], levelId: "L0" });
  setAll({ poche: true, roomTags: true, roomBoundaries: false, doorTags: true, stairSymbols: true });

  await t("refreshViews regenerates the open workspace (and still invalidates the sheet cache)", async () => {
    let workspace = 0, sheets = 0;
    ctx.features.planViewPanel = { regenerate: () => { workspace++; return Promise.resolve(); } };
    ctx.features.sheets2dPanel = { invalidateCache: () => { sheets++; } };
    await reg.refreshViews();
    assert.strictEqual(workspace, 1, "planViewPanel.regenerate was not called — the workspace stays stale after a toggle");
    assert.strictEqual(sheets, 1, "sheets2dPanel.invalidateCache was not called");
    delete ctx.features.planViewPanel;
    delete ctx.features.sheets2dPanel;
    await reg.refreshViews(); // no panel (or panel closed): must not throw
  });

  await t("togglePlanOption reaches the workspace: every palette command flips the open plan live", async () => {
    let workspace = 0;
    ctx.features.planViewPanel = { regenerate: () => { workspace++; return Promise.resolve(); } };
    reg.togglePlanOption("poche", "Wall poche");
    assert.strictEqual(reg.getPlanOptions().poche, false, "poche flag did not flip");
    assert.strictEqual(workspace, 1, "workspace was not regenerated by the toggle");
    assert.ok(toasts.some((m) => /Wall poche: off/.test(m)), "no off toast");
    reg.togglePlanOption("poche", "Wall poche");
    assert.strictEqual(reg.getPlanOptions().poche, true);
    assert.strictEqual(workspace, 2, "workspace was not regenerated by the toggle back on");
    delete ctx.features.planViewPanel;
  });

  await t("workspace merge path honours roomTags: the 3-line tag appears and disappears", () => {
    assert.ok(textsOf(mergedPlan()).some((x) => /m\u00B2/.test(x)), "no room area tag with roomTags on");
    reg.setPlanOption("roomTags", false);
    assert.ok(!textsOf(mergedPlan()).some((x) => /m\u00B2/.test(x)), "room area tag still present with roomTags off");
    reg.setPlanOption("roomTags", true);
  });

  await t("workspace merge path honours roomBoundaries: the boundary edge appears and disappears", () => {
    assert.ok(!hasRoomBottomEdge(mergedPlan()), "room boundary drawn while roomBoundaries is off (default)");
    reg.setPlanOption("roomBoundaries", true);
    assert.ok(hasRoomBottomEdge(mergedPlan()), "no room boundary edge with roomBoundaries on");
    reg.setPlanOption("roomBoundaries", false);
  });

  await t("workspace merge path honours doorTags: D1/W1 marks appear and disappear", () => {
    const on = mergedPlan();
    assert.ok(textsOf(on).includes("D1"), "no D1 mark with doorTags on");
    assert.ok(textsOf(on).includes("W1"), "no W1 mark with doorTags on");
    reg.setPlanOption("doorTags", false);
    const off = mergedPlan();
    assert.ok(!textsOf(off).includes("D1") && !textsOf(off).includes("W1"), "door/window marks still present with doorTags off");
    reg.setPlanOption("doorTags", true);
  });

  await t("workspace merge path honours stairSymbols: UP + risers replace the base box; off restores it", () => {
    const on = mergedPlan();
    assert.strictEqual(on.segments.filter((s) => s.source === "st").length, 0, "base stair box still present with stairSymbols on");
    assert.ok(textsOf(on).includes("UP"), "no UP text with stairSymbols on");
    reg.setPlanOption("stairSymbols", false);
    const off = mergedPlan();
    assert.strictEqual(off.segments.filter((s) => s.source === "st").length, 4, "base stair box missing with stairSymbols off");
    assert.ok(!textsOf(off).includes("UP"), "UP text still present with stairSymbols off");
    reg.setPlanOption("stairSymbols", true);
  });

  await t("poche fills survive the merge with the toggle on and off — only the render-time gate hides them", () => {
    assert.strictEqual(mergedPlan().fills.length, 1, "merge dropped the base poche fill");
    reg.setPlanOption("poche", false);
    assert.strictEqual(mergedPlan().fills.length, 1, "merge dropped the poche fill with poche off — the gate must be the render, not the merge");
    reg.setPlanOption("poche", true);
  });

  await t("planViewPanel.regenerate is exposed and guarded: no-op while the workspace is closed, properties re-render after", () => {
    const setup = panelSrc.slice(panelSrc.indexOf("export function setupPlanViewPanel()"));
    assert.match(setup, /\(ctx\.features as any\)\.planViewPanel = \{/, "planViewPanel handle is not exposed in setupPlanViewPanel");
    const handle = setup.slice(setup.indexOf("(ctx.features as any).planViewPanel"));
    assert.match(handle, /if \(!isPlanViewVisible\(\)\) return Promise\.resolve\(\);/, "regenerate is not guarded by visibility — a toggle would regenerate a closed workspace");
    assert.match(handle, /return regenerate\(\)\.then\(\(\) => \{ try \{ renderPlanViewProperties\(\); \} catch/, "regenerate does not re-render the properties panel — the Wall Poché checkbox would go stale after a palette flip");
  });

  await t("poche fill block is gated on the shared PlanOptions.poche, not the old local switch", () => {
    // Batch 1b made the plan options per view: the gate reads this view's effective
    // options, which fall back to the shared PlanOptions.poche when the view set none.
    // The intent of this check is unchanged - one switch, no second source of truth.
    assert.match(panelSrc, /if \(resolveViewPlanOptions\(annoViewId\(\), getPlanOptions\(\)\)\.poche && planDisplayModel\) \{/, "poche fill gate does not read the effective PlanOptions.poche");
    assert.doesNotMatch(panelSrc, /planPocheEnabled/, "old planPocheEnabled variable still present — second source of truth");
    assert.doesNotMatch(panelSrc, /PLAN_POCHE_KEY/, "old PLAN_POCHE_KEY still present — second source of truth");
  });

  await t("Wall Poché checkbox drives the same PlanOptions.poche state as the palette toggle", () => {
    // The checkbox still drives the same poche switch and still refreshes the views; since
    // Batch 1b it writes this view's own override, and shows the effective value.
    assert.match(panelSrc, /row\("Wall Poché", check\(effective\.poche, v => setViewOption\("poche", v\)\)\);/,
      "Wall Poché checkbox does not write the effective poche option and refresh the views");
    assert.match(panelSrc, /const setViewOption = \(k: "poche" \| "roomTags" \| "doorTags" \| "roomBoundaries", v: boolean\) => \{[\s\S]{0,400}void refreshViews\(\);/, 
      "the per-view poche setter no longer refreshes the views");
  });

  await t("legacy poche key is migrated once into PlanOptions and then removed", () => {
    assert.match(panelSrc, /localStorage\.getItem\("obs\.bim\.plan-poche\.v1"\)/, "legacy key is never read — users who switched poche off in the workspace lose their setting");
    assert.match(panelSrc, /localStorage\.removeItem\("obs\.bim\.plan-poche\.v1"\)/, "legacy key is never removed — the old store lives on");
    assert.match(panelSrc, /if \(!hasExplicitPoche\) setPlanOption\("poche", legacyPoche !== "0"\);/, "legacy value does not migrate into PlanOptions.poche");
  });

  await t("area boundaries come from the M3 merge — PW draws none itself (Batch 3 Wave 3)", () => {
    // Was: a PW-only G7 block drew every area unfiltered by level
    // while sheets drew none. Areas are plan extras now (level-
    // filtered, Areas VG), so the workspace must not draw them again.
    assert.ok(g7Block.length > 0, "area-boundary note not found");
    assert.doesNotMatch(panelSrc, /data-obs-spatial-boundary/, "PW still draws area boundaries itself — double-draw with the merge");
    assert.doesNotMatch(g7Block, /listAreas|drawBoundary/, "PW area drawing block is back");
  });

  console.log(`${passed} passed`);
})();
