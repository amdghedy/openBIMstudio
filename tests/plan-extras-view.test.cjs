const assert = require("assert");
const dir = process.env.OUT_DIR || "";
// OUT_DIR is <out>/modules/bim-gaps (run-tests.mjs layout); the converter
// compiles to the sibling <out>/modules/drawings directory.
const X = require(dir + "/m3-plan.js");
const V = require(dir + "/../drawings/plan-extras-view.js");
let passed = 0;
function t(name, fn) { try { fn(); passed++; console.log("  ok  " + name); } catch (e) { console.log("  FAIL " + name + "\n       " + (e.stack || e.message).split("\n").slice(0, 3).join("\n       ")); process.exitCode = 1; } }
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);
const wall = (id, s, e, o = {}) => ({ id, type: "wall", params: { start: s, end: e, height: 3, thickness: 0.2, elevation: 0, ...o } });
const stair = (id, o = {}) => ({ id, type: "stairs", params: { height: 3, thickness: 0.15, elevation: 0, start: [0, 0], end: [5, 0], width: 1.2, ...o } });
const room = { id: "r1", name: "Office", number: "101", area: 21.456, levelId: null, boundary: [{ x: 0, z: 0 }, { x: 6, z: 0 }, { x: 6, z: 4 }, { x: 0, z: 4 }], labelPoint: [3, 2] };
const base = { cutElevation: 1.2, bandLow: -0.5, bandHigh: 2.4, scale: 100, kind: "plan", rooms: [] };
const extrasFor = (elements, extra = {}) => X.planExtras({ ...base, elements, ...extra });
const thinBox = (id, x0, z0, x1, z1, kind = "cut") => ([
  { x1: x0, z1: z0, x2: x1, z2: z0, kind, source: id },
  { x1: x1, z1: z0, x2: x1, z2: z1, kind, source: id },
  { x1: x1, z1: z1, x2: x0, z2: z1, kind, source: id },
  { x1: x0, z1: z1, x2: x0, z2: z0, kind, source: id },
]);
const basePlan = (segments = [], arcs = [], texts = [], fills = []) => ({
  level: { name: "Level 0", elevation: 0 },
  cutElevation: 1.2,
  segments, arcs, texts, fills,
  bounds: { minX: -1, minZ: -1, maxX: 10, maxZ: 10 },
  generatedAt: 0, truncated: false,
  stats: { authoredElements: 0, fragmentElements: 0, segments: segments.length, fragmentEdgeCount: 0 },
});
const textsOf = (plan) => plan.texts.map((e) => e.text);

t("stair: base thin box is suppressed, riser lines + flight outline + UP appear; input plan untouched", () => {
  const plan = basePlan([...thinBox("st", 0, 0, 5, 1.2), { x1: 0, z1: 2, x2: 8, z2: 2, kind: "cut", source: "w" }]);
  assert.strictEqual(plan.segments.filter((s) => s.source === "st").length, 4);   // fail-without-fix: the thin box is what the base generator draws
  const merged = V.mergePlanExtras(plan, extrasFor([stair("st")]), 100);
  assert.strictEqual(plan.segments.length, 5);                                     // input not mutated
  assert.strictEqual(merged.segments.filter((s) => s.source === "st").length, 0);
  assert.strictEqual(merged.segments.filter((s) => s.source === "w").length, 1);   // unrelated geometry survives
  assert.ok(textsOf(merged).includes("UP"));
  const fine = merged.segments.filter((s) => s.kind === "fine");
  assert.ok(fine.length >= 7, `expected riser lines, got ${fine.length} fine segments`);  // 7 risers at/below the 1.2 m cut
  assert.ok(merged.segments.some((s) => s.kind === "cut" && Math.abs(s.x2 - s.x1 - 5) < 1e-9)); // flight outline
  assert.strictEqual(merged.stats.segments, merged.segments.length);
});
t("rooms: number/name/area tags merge with paper-true sizes and colours", () => {
  const merged = V.mergePlanExtras(basePlan(), extrasFor([], { rooms: [room] }), 100);
  assert.deepStrictEqual(textsOf(merged), ["101", "Office", "21.5 m\u00B2"]);
  near(merged.texts[0].size, 0.28); near(merged.texts[1].size, 0.24); near(merged.texts[2].size, 0.20);
  assert.strictEqual(merged.texts[0].color, "#1d4ed8"); assert.strictEqual(merged.texts[2].color, "#374151");
  assert.strictEqual(merged.texts[1].z, 2, "name sits on the label point");
});
t("door marks: D1 text merges and the mark circle becomes 12 fine segments", () => {
  const els = [wall("w", [0, 0], [8, 0]), { id: "d1", type: "door", hostId: "w", params: { width: 0.9, height: 2.1, thickness: 0.2, elevation: 0, offsetAlongHost: 3, sillHeight: 0 } }];
  const merged = V.mergePlanExtras(basePlan(), extrasFor(els), 100);
  assert.ok(textsOf(merged).includes("D1"));
  assert.strictEqual(merged.segments.filter((s) => s.kind === "fine").length, 12);
  assert.strictEqual(merged.texts.find((e) => e.text === "D1").color, "#0f766e");
});
t("under poche is NOT duplicated: base fills survive untouched, M3 under poche is skipped", () => {
  const baseFill = { points: [[0, -0.1], [8, -0.1], [8, 0.1], [0, 0.1]], source: "w", pattern: null, color: "#d6d3d1" };
  const merged = V.mergePlanExtras(basePlan([], [], [], [baseFill]), extrasFor([wall("w", [0, 0], [8, 0])]), 100);
  assert.strictEqual(merged.fills.length, 1);
  assert.deepStrictEqual(merged.fills[0], baseFill);
});
t("colour-fill room fills DO merge (under fills with opacity < 1 have no base equivalent)", () => {
  const fake = {
    under: [{ kind: "polyline", points: [[0, 0], [6, 0], [6, 4], [0, 4]], closed: true, stroke: { color: "#000", widthPt: 0, dash: null }, fill: { color: "#f59e0b", opacity: 0.35 } }],
    cut: [], overhead: [], symbols: [], suppressIds: new Set(), stats: { stairs: 0, roomsTagged: 0, doorTags: 0, pocheWalls: 0 },
  };
  const merged = V.mergePlanExtras(basePlan(), fake, 100);
  assert.strictEqual(merged.fills.length, 1);
  assert.strictEqual(merged.fills[0].color, "#f59e0b");
  assert.deepStrictEqual(merged.fills[0].points, [[0, 0], [6, 0], [6, 4], [0, 4]]);
});
t("stairs above the cut draw dashed overhead, not solid", () => {
  const plan = basePlan(thinBox("s", 0, 0, 5, 1.2));
  const merged = V.mergePlanExtras(plan, extrasFor([stair("s", { elevation: 1.5 })]), 100);
  assert.strictEqual(merged.segments.filter((s) => s.source === "s").length, 0);
  assert.ok(merged.segments.some((s) => s.kind === "overhead"));
  assert.strictEqual(merged.segments.filter((s) => s.kind === "cut").length, 0);
});
console.log(`${passed} passed`);
