// Plan-graphics toggles THROUGH generatePlanScene: the five palette
// commands (rg-pl-*) flip plan-option flags, and the M3 anchors in
// modules/views/generators/plan.ts (planFilter before the scene is built,
// plan after) are what make those flags visible. The m3-register test
// only drives the hook in isolation with fake planView data; this file
// drives the real base plan generator with the hook installed, so it
// catches the failure modes that matter:
//
//   - poche: the BASE fills must appear/disappear with the toggle, and
//     M3 must not add a second flat-colour poche on top of them
//     (fill counts with the hook installed must equal the unhooked scene);
//   - room tags / room boundaries / door-window marks: text and symbol
//     entities appear/disappear with their toggle;
//   - stair symbols: the base thin-box lines are suppressed and the
//     symbol (UP, risers, flight outline) replaces them — without the
//     planFilter anchor the stair would double-draw;
//   - the planExtras() defaults beyond the five toggles (railings/ramps,
//     curtain walls, roof outlines) come along with wiring plan(): they
//     must draw without breaking the view.
//
// Runs under tests/run-tests.mjs (test:bim-gaps, or
// test:plan-graphics-toggles for this file alone), which compiles the
// generator chain to OUT_DIR first. The authored-elements source the base
// generator reads (features/authoring) is stubbed to the same fixture the
// M3 hook reads through ctx.features.authoring — the real authoring
// module boots the whole app and cannot be required in node.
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
global.CustomEvent = class { constructor(tp, o) { this.type = tp; this.detail = o && o.detail; } };
global.window = { dispatchEvent() {}, addEventListener() {}, localStorage: global.localStorage };
global.document = {};

const wall = (id, s, e, o = {}) => ({ id, type: "wall", params: { start: s, end: e, height: 3, thickness: 0.2, elevation: 0, ...o } });
const elements = [
  wall("w1", [0, 0], [8, 0]), wall("w2", [8, 0], [8, 6]), wall("w3", [8, 6], [0, 6]), wall("w4", [0, 6], [0, 0]),
  { id: "d1", type: "door", hostId: "w1", params: { width: 0.9, height: 2.1, thickness: 0.2, elevation: 0, offsetAlongHost: 3, sillHeight: 0 } },
  { id: "x1", type: "window", hostId: "w1", params: { width: 1.2, height: 1.4, thickness: 0.2, elevation: 0, offsetAlongHost: 5, sillHeight: 0.9 } },
  { id: "st", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [1, 1], end: [5, 1], width: 1.2 } },
  { id: "r1", type: "railing", params: { height: 1, thickness: 0.05, elevation: 0, polygon: [[0.5, 0.5], [7.5, 0.5]] } },
  { id: "rf", type: "roof", params: { height: 0.2, thickness: 0.2, elevation: 3.0, polygon: [[0, 0], [8, 0], [8, 6], [0, 6]] }, properties: { roofType: "gable", slope: 25, slopeDirection: 90 } },
];
const levels = [{ id: "L0", name: "Ground", elevation: 0 }, { id: "L1", name: "First", elevation: 3.4 }];

/* The base plan generator reads authored elements from features/authoring;
 * stub that module (same fixture the M3 hook reads via ctx). The pdf-lib
 * stub is the same fake operator API m3-register.test.cjs uses: the
 * compiled output lives in a temp dir where the real package cannot be
 * resolved, and fillPolygonPdf is not under test here. */
const Module = require("module");
const origLoad = Module._load;
const pdfApi = { pushGraphicsState: () => ["q"], popGraphicsState: () => ["Q"], setFillingRgbColor: (r, g, b) => ["rg", r, g, b], moveTo: (x, y) => ["m", x, y], lineTo: (x, y) => ["l", x, y], closePath: () => ["h"], fill: () => ["f"] };
Module._load = function (request, ...rest) {
  if (request === "pdf-lib") return pdfApi;
  if (typeof request === "string" && request.replace(/\\/g, "/").endsWith("features/authoring")) {
    return { getElements: () => elements, getGrids: () => [], getLevels: () => levels };
  }
  return origLoad.call(this, request, ...rest);
};

const { ctx } = require(path.join(root, "core/context.js"));
const { roomsStore } = require(path.join(root, "modules/rooms/rooms.js"));
const reg = require(path.join(dir, "m3-register.js"));
const gen = require(path.join(root, "modules/views/generators/plan.js"));

// topHeight 4 so the roof at elevation 3.0 is inside the view band.
const planDef = () => ({ id: "p", kind: "plan", name: "Plan", scale: 100, templateId: null, plan: { levelId: "L0", levelElevation: 0, cutHeight: 1.2, topHeight: 4, bottomDepth: 1.2, viewDepth: 4 } });
const texts = (scene) => scene.layers.symbols.filter((e) => e.kind === "text").map((e) => e.text);
const cutFills = (scene) => scene.layers.cut.filter((e) => e.fill);
const cutHatches = (scene) => scene.layers.cut.filter((e) => e.kind === "hatch");
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol;
// One side line of the base stair's thin box (start [1,1] end [5,1],
// thickness 0.15): present iff planFilter did NOT suppress the stair.
const hasBaseStairSide = (scene) => scene.layers.cut.some((e) => e.kind === "line" && near(e.x1, 1) && near(e.x2, 5) && near(e.z1, 0.925) && near(e.z2, 0.925));
const setAll = (o) => { for (const [k, v] of Object.entries(o)) reg.setPlanOption(k, v); };

(async () => {
  ctx.features = { authoring: { getElements: () => elements, getLevels: () => levels } };
  ctx.fragments = { list: new Map() }; // no IFC fragments in this fixture; generatePlanView only reads .list.size / iterates it
  assert.ok(reg.setupM3().ok, "setupM3 installs the hook");
  roomsStore.boot();
  roomsStore.createRoom({ boundary: [{ x: 0.1, z: 0.1 }, { x: 7.9, z: 0.1 }, { x: 7.9, z: 5.9 }, { x: 0.1, z: 5.9 }], levelId: "L0" });
  setAll({ poche: true, roomTags: true, roomBoundaries: false, doorTags: true, stairSymbols: true });

  await t("sheet viewport clip lives on a <g> wrapper, not on the nested <svg> (a clip-path on a nested svg is evaluated in viewBox space, where the sheet-mm rect never overlaps — every viewport rendered blank)", () => {
    const src = fs.readFileSync(path.join(repo, "src/features/sheets-2d-panel.ts"), "utf8");
    const block = src.slice(src.indexOf("function drawViewport"), src.indexOf("async function getSceneForView"));
    assert.doesNotMatch(block, /inner\.setAttribute\("clip-path"/, "clip-path back on the nested <svg> — viewports render blank");
    assert.match(block, /clipWrap\.setAttribute\("clip-path"/, "viewport clip wrapper missing");
  });

  await t("sheet cache invalidation re-renders the visible sheet (a toggle changes no sheet, so the panel would otherwise never repaint)", () => {
    const src = fs.readFileSync(path.join(repo, "src/features/sheets-2d-panel.ts"), "utf8");
    const block = src.slice(src.indexOf("invalidateCache:"));
    assert.match(block, /invalidateSceneCaches\(\);/, "invalidateCache no longer clears the scene caches");
    assert.match(block, /if \(visible\) scheduleRender\(\);/, "invalidateCache clears the caches but never re-renders the visible sheet — a toggle would stay stale on screen");
  });

  await t("poche on: base fills are present and M3 adds no second poche", async () => {
    const hooked = await gen.generatePlanScene(planDef());
    assert.ok(cutFills(hooked).length > 0, "no base poche fills in the cut layer at all");
    assert.ok(!cutFills(hooked).some((e) => e.fill.color === "#4b5563"), "an M3 flat-colour (#4b5563) poche fill is present — double fill");
    // The unhooked scene is the base generator alone: identical fill and
    // hatch counts prove plan() added no poche of its own.
    const ext = window.__obsViewExt; delete window.__obsViewExt;
    const bare = await gen.generatePlanScene(planDef());
    window.__obsViewExt = ext;
    assert.strictEqual(cutFills(hooked).length, cutFills(bare).length, `hooked fills ${cutFills(hooked).length} != bare fills ${cutFills(bare).length}`);
    assert.strictEqual(cutHatches(hooked).length, cutHatches(bare).length, "hooked hatch count differs from the bare generator");
    assert.ok(!texts(bare).includes("UP") && !texts(bare).includes("D1") && !texts(bare).some((x) => /m\u00B2/.test(x)), "unhooked scene already has M3 symbols — the hook is not the source");
  });

  await t("poche off: the base fills actually disappear (not just a toast)", async () => {
    reg.setPlanOption("poche", false);
    const scene = await gen.generatePlanScene(planDef());
    assert.strictEqual(cutFills(scene).length, 0, `fills still present with poche off: ${cutFills(scene).length}`);
    assert.strictEqual(cutHatches(scene).length, 0, "patterned poche hatches still present with poche off");
    assert.ok(scene.layers.cut.some((e) => e.kind === "line"), "wall outlines must survive with poche off");
    reg.setPlanOption("poche", true);
  });

  await t("room tags appear with the toggle on and disappear with it off", async () => {
    const on = await gen.generatePlanScene(planDef());
    assert.ok(texts(on).some((x) => /m\u00B2/.test(x)), "no room area tag with roomTags on: " + texts(on).join(","));
    reg.setPlanOption("roomTags", false);
    const off = await gen.generatePlanScene(planDef());
    assert.ok(!texts(off).some((x) => /m\u00B2/.test(x)), "room area tag still present with roomTags off");
    reg.setPlanOption("roomTags", true);
  });

  await t("room boundaries appear with the toggle on and disappear with it off", async () => {
    const isBoundary = (e) => e.kind === "polyline" && e.stroke && e.stroke.color === "#2563eb";
    const off = await gen.generatePlanScene(planDef());
    assert.ok(!off.layers.symbols.some(isBoundary), "room boundary drawn while roomBoundaries is off (default)");
    reg.setPlanOption("roomBoundaries", true);
    const on = await gen.generatePlanScene(planDef());
    assert.ok(on.layers.symbols.some(isBoundary), "no blue dashed room boundary with roomBoundaries on");
    reg.setPlanOption("roomBoundaries", false);
  });

  await t("door/window marks appear with the toggle on and disappear with it off", async () => {
    const on = await gen.generatePlanScene(planDef());
    assert.ok(texts(on).includes("D1"), "no D1 mark with doorTags on: " + texts(on).join(","));
    assert.ok(texts(on).includes("W1"), "no W1 mark with doorTags on");
    assert.ok(on.layers.symbols.some((e) => e.kind === "circle"), "no mark circle with doorTags on");
    reg.setPlanOption("doorTags", false);
    const off = await gen.generatePlanScene(planDef());
    assert.ok(!texts(off).includes("D1") && !texts(off).includes("W1"), "door/window marks still present with doorTags off");
    assert.ok(!off.layers.symbols.some((e) => e.kind === "circle"), "mark circle still present with doorTags off");
    reg.setPlanOption("doorTags", true);
  });

  await t("stair symbols: base thin-box lines suppressed, UP + risers replace them; off restores the box", async () => {
    const on = await gen.generatePlanScene(planDef());
    assert.ok(!hasBaseStairSide(on), "base stair side line still present with stairSymbols on — the stair double-draws");
    assert.ok(texts(on).includes("UP"), "no UP text with stairSymbols on");
    assert.ok(on.layers.cut.some((e) => e.kind === "polyline" && e.closed && e.points.length === 4), "no stair flight outline with stairSymbols on");
    reg.setPlanOption("stairSymbols", false);
    const off = await gen.generatePlanScene(planDef());
    assert.ok(hasBaseStairSide(off), "base stair side line missing with stairSymbols off");
    assert.ok(!texts(off).includes("UP"), "UP text still present with stairSymbols off");
    reg.setPlanOption("stairSymbols", true);
  });

  await t("planExtras defaults beyond the toggles: railing and roof draw, and the view still generates", async () => {
    const scene = await gen.generatePlanScene(planDef());
    // Railing: M3 double lines at z = 0.5 +/- 0.025, x 0.5 -> 7.5; the base
    // railing lines are suppressed by planFilter, so exactly two remain.
    const rails = scene.layers.cut.filter((e) => e.kind === "line" && near(e.x1, 0.5) && near(e.x2, 7.5) && (near(e.z1, 0.475) || near(e.z1, 0.525)));
    assert.strictEqual(rails.length, 2, "railing double lines missing or duplicated: " + rails.length);
    // Roof: M3 dashed outline polyline over the roof polygon, in overhead.
    assert.ok(scene.layers.overhead.some((e) => e.kind === "polyline" && e.stroke && Array.isArray(e.stroke.dash) && e.points.length === 4
      && near(e.points[0][0], 0) && near(e.points[2][0], 8) && near(e.points[2][1], 6)), "no dashed roof outline in overhead");
    assert.ok(scene.bounds.minX <= 0 && scene.bounds.maxX >= 8 && scene.bounds.minZ <= 0 && scene.bounds.maxZ >= 6, "bounds do not cover the building: " + JSON.stringify(scene.bounds));
  });

  console.log(`${passed} passed`);
})();
