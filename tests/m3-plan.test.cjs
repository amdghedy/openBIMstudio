const assert = require("assert");
const dir = process.env.OUT_DIR || "";
const X = require(dir + "/m3-plan.js");
let passed = 0;
function t(name, fn) { try { fn(); passed++; console.log("  ok  " + name); } catch (e) { console.log("  FAIL " + name + "\n       " + (e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); process.exitCode = 1; } }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);
const wall = (id, s, e, o = {}) => ({ id, type: "wall", params: { start: s, end: e, height: 3, thickness: 0.2, elevation: 0, ...o } });
const door = (id, host, o = {}) => ({ id, type: "door", hostId: host, params: { width: 0.9, height: 2.1, thickness: 0.2, elevation: 0, offsetAlongHost: 3, sillHeight: 0, ...o } });
const win = (id, host, o = {}) => ({ id, type: "window", hostId: host, params: { width: 1.2, height: 1.4, thickness: 0.2, elevation: 0, offsetAlongHost: 5, sillHeight: 0.9, ...o } });
const base = { cutElevation: 1.2, bandLow: -0.5, bandHigh: 2.4, scale: 100, kind: "plan", rooms: [] };
const run = (elements, extra = {}) => X.planExtras({ ...base, elements, ...extra });
const polys = (es) => es.filter((e) => e.kind === "polyline");
const lines = (es) => es.filter((e) => e.kind === "line");
const texts = (es) => es.filter((e) => e.kind === "text").map((e) => e.text);

// Poche is NOT emitted by planExtras any more: the base plan generator
// draws the material-aware poche fills (walls broken at openings, columns,
// footings), and the planFilter hook gates those fills when the poche
// toggle is off. Emitting M3's flat-colour poche here too double-drew the
// same spans. These tests pin the new contract: planExtras emits no poche
// fills at all, on or off — the through-generatePlanScene test in
// plan-graphics-toggles.test.cjs covers the base fills and the toggle.
t("poche: planExtras emits no poche fills — the base generator owns them", () => {
  const r = run([wall("w", [0, 0], [8, 0]), door("d", "w"), win("x", "w")]);
  assert.strictEqual(r.under.length, 0, "no M3 poche under the base fills");
  assert.strictEqual(run([wall("w", [0, 0], [8, 0]), door("d", "w"), win("x", "w")], { options: { poche: false } }).under.length, 0);
  const cols = run([{ id: "c", type: "column", params: { point: [1, 1], height: 3, thickness: 0.3, depth: 0.4, elevation: 0 } }]);
  assert.strictEqual(cols.under.length, 0, "no M3 column poche either");
  assert.ok(!("pocheWalls" in r.stats), "pocheWalls stat is gone with the emission");
});
t("stairs: riser lines up to the cut are solid, those above are dashed, arrow + UP, base geometry suppressed", () => {
  const st = { id: "st", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [0, 0], end: [5, 0], width: 1.2 } };
  const r = run([st]);
  assert.ok(r.suppressIds.has("st"));
  const rh = 3 / 18;
  const cutLines = lines(r.cut).length, overLines = lines(r.overhead).length;
  const below = Array.from({ length: 17 }, (_, i) => (i + 1) * rh).filter((h) => h <= 1.2).length;   // risers 1..17
  assert.strictEqual(cutLines, below); assert.strictEqual(overLines, 17 - below);
  assert.strictEqual(polys(r.cut).length, 1);                                                            // flight outline
  assert.ok(texts(r.symbols).includes("UP")); assert.strictEqual(lines(r.symbols).length, 3);          // arrow = shaft + 2 head strokes
  assert.strictEqual(r.stats.stairs, 1);
});
t("stairs off: the base geometry is NOT suppressed — the toggle falls back to the base thin box", () => {
  const st = { id: "st", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [0, 0], end: [5, 0], width: 1.2 } };
  const r = run([st], { options: { stairSymbols: false } });
  assert.ok(!r.suppressIds.has("st"), "stair suppressed with no symbol to replace it — it would vanish from the plan");
  assert.strictEqual(r.stats.stairs, 0);
  // Same for the other option-gated types: off means the base drawing stays.
  const rl = { id: "r", type: "railing", params: { height: 1, thickness: 0.05, elevation: 0, polygon: [[0, 0], [4, 0]] } };
  assert.ok(!run([rl], { options: { railingsAndRamps: false } }).suppressIds.has("r"));
});
t("stairs L and U: two flights + landing outlines, arrows on both", () => {
  for (const shape of ["L", "U"]) {
    const st = { id: "s" + shape, type: "stairs", params: { height: 3.2, thickness: 0.15, elevation: 0, start: [0, 0], end: [3, 0], width: 1.1 }, properties: { stairShape: shape } };
    const r = run([st]);
    assert.strictEqual(polys(r.cut).length + polys(r.overhead).length, 3, shape);
    assert.strictEqual(lines(r.symbols).length, 6, shape);
  }
});
t("stairs entirely above the cut are drawn dashed; stairs outside the view range are skipped", () => {
  const above = run([{ id: "s", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 1.5, start: [0, 0], end: [5, 0], width: 1.2 } }]);
  assert.strictEqual(polys(above.cut).length, 0); assert.strictEqual(polys(above.overhead).length, 1);
  const far = run([{ id: "s", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 9, start: [0, 0], end: [5, 0], width: 1.2 } }]);
  assert.strictEqual(far.stats.stairs, 0); assert.strictEqual(far.suppressIds.size, 0);
});
t("railing: a double line per segment (never a closed loop), ramp: outline, arrow and slope", () => {
  const rl = { id: "r", type: "railing", params: { height: 1, thickness: 0.05, elevation: 0, polygon: [[0, 0], [4, 0], [4, 3]] } };
  const r = run([rl]);
  assert.strictEqual(lines(r.cut).length, 4); assert.strictEqual(polys(r.cut).length, 0); assert.ok(r.suppressIds.has("r"));
  const rp = run([{ id: "p", type: "ramp", params: { height: 0.5, thickness: 0.2, elevation: 0, start: [0, 0], end: [6, 0], width: 1.5 } }]);
  assert.strictEqual(polys(rp.cut).length, 1); assert.ok(texts(rp.symbols).includes("1:12.0"));
  const high = run([{ ...rl, id: "rh", params: { ...rl.params, elevation: 3 } }], { bandHigh: 4 });
  assert.strictEqual(lines(high.overhead).length, 4); assert.strictEqual(lines(high.cut).length, 0);        // above the cut plane: dashed
  const spanning = run([{ ...rl, id: "rs", params: { ...rl.params, height: 1.5 } }]);
  assert.strictEqual(lines(spanning.cut).length, 4);
});
t("curtain wall: two face lines, one tick per mullion, glazing line", () => {
  const cw = { id: "c", type: "curtain-wall", params: { height: 3.6, thickness: 0.1, elevation: 0, start: [0, 0], end: [6, 0] }, properties: { uSpacing: 1.5 } };
  const r = run([cw]);
  assert.strictEqual(lines(r.cut).length, 2 + 5 + 1);
});
t("roof: dashed outline, ridge for gable only, slope label; ceilings only on reflected ceiling plans", () => {
  const roof = (type) => ({ id: "rf", type: "roof", params: { height: 0.2, thickness: 0.2, elevation: 3.0, polygon: [[0, 0], [10, 0], [10, 6], [0, 6]] }, properties: { roofType: type, slope: 25, slopeDirection: 90 } });
  const g = run([roof("gable")], { bandHigh: 4 }), s = run([roof("shed")], { bandHigh: 4 });
  assert.strictEqual(polys(g.overhead).length, 1); assert.strictEqual(lines(g.overhead).length, 1); assert.strictEqual(lines(s.overhead).length, 0);
  assert.ok(texts(g.symbols).includes("25\u00B0"));
  // the ridge of a gable with slope direction 90 deg (rising along z) runs along x at mid-depth z = 3
  const ridge = lines(g.overhead)[0]; near(ridge.z1, 3, 1e-9); near(ridge.z2, 3, 1e-9);
  const clg = { id: "cl", type: "ceiling", params: { height: 0.02, thickness: 0.02, elevation: 2.7, polygon: [[0, 0], [4, 0], [4, 3], [0, 3]] } };
  assert.strictEqual(run([clg], { bandHigh: 4 }).cut.length, 0);
  const rcp = run([clg], { bandHigh: 4, kind: "rcp" });
  assert.strictEqual(polys(rcp.cut).length, 1); assert.ok(texts(rcp.symbols).includes("CLG 2.70"));
  assert.strictEqual(polys(run([roof("gable")], { bandHigh: 4, kind: "rcp" }).overhead).length, 0);
});
t("marks: doors D1.., windows W1.., properties.mark wins; tags sit beside the opening on the wall normal", () => {
  const els = [wall("w", [0, 0], [8, 0]), door("d1", "w"), win("x1", "w"), door("d2", "w", { offsetAlongHost: 6.5, properties: undefined })];
  els[3].properties = { mark: "EX-1" };
  const m = X.autoMarks(els);
  assert.strictEqual(m.get("d1"), "D1"); assert.strictEqual(m.get("x1"), "W1"); assert.strictEqual(m.get("d2"), "EX-1");
  const r = run(els);
  assert.strictEqual(r.stats.doorTags, 3);
  const circles = r.symbols.filter((e) => e.kind === "circle");
  assert.strictEqual(circles.length, 3);
  near(circles[0].cx, 3, 1e-9); near(circles[0].cz, 0.1 + 0.0045 * 100, 1e-9);      // 4.5 mm on paper at 1:100 = 0.45 m beyond the wall face
  assert.deepStrictEqual(texts(r.symbols).sort(), ["D1", "EX-1", "W1"]);
  assert.strictEqual(run(els, { options: { doorTags: false } }).stats.doorTags, 0);
});
t("rooms: number, name and area stacked at the label point; boundaries optional; tags can be switched off", () => {
  const room = { id: "r1", name: "Office", number: "101", area: 21.456, levelId: null, boundary: [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }], labelPoint: [3, 2] };
  const r = run([], { rooms: [room] });
  assert.deepStrictEqual(texts(r.symbols), ["101", "Office", "21.5 m\u00B2"]);
  const tx = r.symbols.filter((e) => e.kind === "text");
  assert.ok(tx[0].z > tx[1].z && tx[1].z > tx[2].z); near(tx[1].z, 2, 1e-9); near(tx[0].z - tx[1].z, 0.0034 * 100, 1e-9);
  assert.strictEqual(r.stats.roomsTagged, 1); assert.strictEqual(polys(r.symbols).length, 0);
  assert.strictEqual(polys(run([], { rooms: [room], options: { roomBoundaries: true } }).symbols).length, 1);
  assert.strictEqual(run([], { rooms: [room], options: { roomTags: false } }).symbols.length, 0);
  const noLp = run([], { rooms: [{ ...room, labelPoint: undefined }] }).symbols.filter((e) => e.kind === "text")[1];
  near(noLp.x, 3, 1e-9); near(noLp.z, 2, 1e-9);
});

// Per-view VG gating (Batch 0b fix 4): tagsVisible = Tags category,
// roomsVisible = Rooms category, resolved by m3-register. PlanOptions
// remains the second, global AND gate.
t("VG Tags off: door marks + room tags removed, stair UP remains", () => {
  const els = [wall("w", [0, 0], [8, 0]), door("d", "w"),
    { id: "st", type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [0, 2], end: [5, 2], width: 1.2 } }];
  const room = { id: "r1", name: "Office", number: "101", area: 24, levelId: null, boundary: [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }], labelPoint: [3, 2] };
  const on = run(els, { rooms: [room] });
  assert.strictEqual(on.stats.doorTags, 1); assert.strictEqual(on.stats.roomsTagged, 1);
  assert.ok(texts(on.symbols).includes("D1") && texts(on.symbols).includes("UP"));
  const off = run(els, { rooms: [room], tagsVisible: false });
  assert.strictEqual(off.stats.doorTags, 0, "door mark survived Tags off");
  assert.strictEqual(off.stats.roomsTagged, 0, "room tag survived Tags off");
  assert.ok(!texts(off.symbols).includes("D1") && !texts(off.symbols).includes("101"));
  // The stair is model graphics, not annotation: symbol + UP stay, and
  // the base geometry stays suppressed (no double-draw, no vanish).
  assert.ok(texts(off.symbols).includes("UP"), "stair UP vanished with Tags off");
  assert.strictEqual(off.stats.stairs, 1); assert.ok(off.suppressIds.has("st"));
});
t("VG Rooms off: boundaries + colour fill removed only, room tag stays", () => {
  const room = { id: "r1", name: "Office", number: "101", area: 24, levelId: null, department: "Admin", boundary: [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }], labelPoint: [3, 2] };
  const opts = { rooms: [room], options: { roomBoundaries: true, colorFill: true } };
  const on = run([], opts);
  assert.strictEqual(polys(on.symbols).length, 1, "boundary missing");
  assert.strictEqual(on.under.length, 1, "colour fill missing");
  assert.strictEqual(on.stats.roomsTagged, 1);
  const off = run([], { ...opts, roomsVisible: false });
  assert.strictEqual(polys(off.symbols).length, 0, "boundary survived Rooms off");
  assert.strictEqual(off.under.length, 0, "colour fill survived Rooms off");
  assert.strictEqual(off.stats.roomsTagged, 1, "room tag is Tags, not Rooms — it must stay");
});
// Colour fill end-to-end (live-proof bug B): the ribbon called a
// non-existent ap.list() and never set PlanOptions.colorFill, and the
// fill itself lazy-required area-plans/types inside try/catch, which
// silently no-ops in the Vite bundle (require does not exist there)
// while this CommonJS harness stayed green.
t("colour fill: distinct department values get distinct colours in one batch", () => {
  const mk = (id, dept, x) => ({ id, name: id, number: id, area: 24, levelId: null, department: dept,
    boundary: [{ x, z: 0 }, { x: x + 6, z: 0 }, { x: x + 6, z: 4 }, { x, z: 4 }] });
  const r = run([], { rooms: [mk("a", "Admin", 0), mk("b", "Sales", 10), mk("c", "Admin", 20)],
    options: { colorFill: true, colorFillScheme: "by-department" } });
  assert.strictEqual(r.under.length, 3, "one fill per room");
  const colors = r.under.map((e) => e.fill.color);
  assert.strictEqual(colors[0], colors[2], "same department, same colour");
  assert.notStrictEqual(colors[0], colors[1], "different department, different colour (per-room calls made all rooms colour #1)");
  assert.ok(r.under.every((e) => e.fill.opacity > 0 && e.fill.opacity < 1), "semi-transparent");
  assert.strictEqual(run([], { rooms: [mk("a", "Admin", 0)] }).under.length, 0,
    "fill off by default (PlanOptions.colorFill gate)");
});
t("colour fill wiring: static import (no require), ribbon calls the real API and enables the fill", () => {
  const fs = require("fs"), path = require("path");
  const root = path.join(__dirname, "..");
  const m3 = fs.readFileSync(path.join(root, "src/modules/bim-gaps/m3-plan.ts"), "utf8");
  assert.ok(/import \{[^}]*generateColorFill[^}]*getScheme[^}]*\} from "..\/area-plans\/types";/.test(m3),
    "area-plans/types statically imported so Vite bundles it");
  const m3Code = m3.split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");
  assert.ok(!m3Code.includes("require("), "no lazy require left to silently fail in the browser");
  const ribbon = fs.readFileSync(path.join(root, "src/shell/ribbon.ts"), "utf8");
  const cf = ribbon.slice(ribbon.indexOf('"Color Fill"'), ribbon.indexOf('"Sun Settings"'))
    .split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  assert.ok(cf.includes("ap.listSchemeOptions()"), "ribbon calls the service method that exists");
  assert.ok(!cf.includes("ap.list()"), "the throwing ap.list() call is gone");
  assert.ok(cf.includes('setPlanOption("colorFill", true)'), "ribbon actually enables PlanOptions.colorFill");
  assert.ok(cf.includes('setPlanOption("colorFillScheme", choice)'), "chosen scheme persisted");
  assert.ok(cf.includes("refreshViews()"), "views/sheets/workspace regenerated");
  const svc = fs.readFileSync(path.join(root, "src/modules/area-plans/index.ts"), "utf8");
  assert.ok(svc.includes("listSchemeOptions"), "service really exposes listSchemeOptions");
  const reg = fs.readFileSync(path.join(root, "src/modules/bim-gaps/m3-register.ts"), "utf8");
  assert.ok(reg.includes("department: r.department") && reg.includes("occupancy: r.occupancy"),
    "roomsFor passes scheme inputs through (was stripped to name/number/boundary)");
});
console.log(`${passed} passed`);
