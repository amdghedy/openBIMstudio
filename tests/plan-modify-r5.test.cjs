/**
 * tests/plan-modify-r5.test.cjs
 *
 * R5 — plan modify verbs (Copy, Mirror, Rotate, Align, Trim, Extend,
 * Split, Offset, Array) over the authored model.
 *
 * The session drives the v68 commands over the LOCAL-frame adapter and
 * returns an outcome the UI applies in one undoable step. Every verb is
 * verified against closed forms (translate / mirror / rotate / trim to a
 * boundary / split at t / offset to a side / array placements), plus the
 * honest blocks: no selection, pinned, hosted, non-linear for the
 * curve verbs, split on an endpoint, parallel trim boundary.
 *
 * Fail-without-fix: at the base commit this file's tsc compile fails —
 * src/modules/plan/plan-modify.ts does not exist — so the whole suite
 * fails there; it passes only with the R5 module present.
 *
 * Run: `node tests/plan-modify-r5.test.cjs`
 */

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("assert");

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); console.log(`  PASS ${name}`); pass++; }
  catch (e) { console.error(`  FAIL ${name}`); console.error(`    ${e.message}`); fail++; }
}
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `Expected ${a} ~ ${b} (tol ${tol})`);
const nearPt = (p, q, tol = 1e-6) => { near(p[0], q[0], tol); near(p[1], q[1], tol); };

// ── Compile ─────────────────────────────────────────────────────────────
const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "obs-plan-modify-r5-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
execSync(
  "npx tsc --rootDir src --outDir " + JSON.stringify(tmpOut) +
  " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck" +
  " src/modules/plan/plan-modify.ts",
  { cwd: root, stdio: "inherit", shell: true },
);
const P = require(path.join(tmpOut, "modules/plan/plan-modify.js"));

// ── Fixtures ────────────────────────────────────────────────────────────
const wall = (id, x1, z1, x2, z2, extra = {}) => ({
  id, type: "wall", name: "Wall",
  params: { start: [x1, z1], end: [x2, z2], height: 3, thickness: 0.2, elevation: 0 },
  ...extra,
});
const column = (id, x, z) => ({
  id, type: "column", name: "Column",
  params: { point: [x, z], width: 0.4, depth: 0.4, height: 3, thickness: 0.4, elevation: 0 },
});
const floor = (id, polygon) => ({
  id, type: "floor", name: "Floor",
  params: { polygon, height: 0.3, thickness: 0.3, elevation: 0 },
});
const door = (id, hostId) => ({
  id, type: "door", name: "Door", hostId,
  params: { point: [1, 0], width: 0.9, height: 2.1, thickness: 0.05, elevation: 0, offsetAlongHost: 1 },
});

function session(verb, elements, selectionIds) {
  let n = 0;
  return new P.PlanModifySession(verb, {
    elements,
    selectionIds,
    allocateId: () => `el_new_${n++}`,
  });
}
const feed = (s, picks) => {
  for (const p of picks) {
    const r = s.feedPick(p);
    assert.ok(r.accepted, `pick rejected: ${r.feedback}`);
  }
};

t("adapter: wall maps to local frame (position=start, rotationZ=angle, curve [0,0]->[len,0])", () => {
  const m = P.toModifyElement(wall("w1", 1, 2, 5, 5));
  assert.deepStrictEqual(m.position, [1, 2]);
  near(m.rotationZ, Math.atan2(3, 4));
  assert.deepStrictEqual(m.curve, { start: [0, 0], end: [5, 0] });
  assert.strictEqual(m.pinned, false);
  assert.strictEqual(m.editable, true);
});

t("adapter: hosted and degenerate elements have no drivable model", () => {
  assert.strictEqual(P.toModifyElement(door("d1", "w1")), null);
  assert.strictEqual(P.toModifyElement(wall("w0", 1, 1, 1, 1)), null);
  assert.strictEqual(P.toModifyElement(column("c1", 2, 2)).curve, undefined);
  assert.ok(P.toModifyElement(floor("f1", [[0, 0], [4, 0], [4, 3], [0, 3]])).polygon);
});

t("copy: base + target places a duplicate, original untouched, params survive", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("copy", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  assert.ok(s.isReady());
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed, []);
  assert.strictEqual(out.created.length, 1);
  assert.strictEqual(out.created[0].id, "el_new_0");
  assert.deepStrictEqual(out.created[0].params.start, [5, 0]);
  assert.deepStrictEqual(out.created[0].params.end, [9, 0]);
  assert.strictEqual(out.created[0].params.height, 3);
  assert.strictEqual(out.created[0].params.thickness, 0.2);
  assert.strictEqual(out.created[0].hostId, undefined);
  assert.deepStrictEqual(els[0].params.start, [0, 0]);
});

t("copy: repeat placement keeps the base armed for the next target", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("copy", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out1 = s.commit();
  assert.strictEqual(out1.ok, true);
  assert.strictEqual(s.isReady(), false);
  assert.ok(s.nextPrompt().includes("click where the copy goes"));
  feed(s, [{ point: [0, 5] }]);
  const out2 = s.commit();
  assert.strictEqual(out2.ok, true);
  assert.deepStrictEqual(out2.created[0].params.start, [0, 5]);
  assert.deepStrictEqual(out2.created[0].params.end, [4, 5]);
});

t("copy: no selection is blocked, not faked", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("copy", els, []);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "no-selection");
});

t("copy: pinned element is blocked", () => {
  const els = [wall("w1", 0, 0, 4, 0, { properties: { pinned: true } })];
  const s = session("copy", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "pinned");
});

t("copy: hosted element in the selection is blocked", () => {
  const els = [wall("w1", 0, 0, 4, 0), door("d1", "w1")];
  const s = session("copy", els, ["d1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "hosted-element");
});

t("mirror: wall mirrors about the axis as a copy, original untouched", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("mirror", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [0, 1] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed, []);
  assert.strictEqual(out.created.length, 1);
  nearPt(out.created[0].params.start, [0, 0]);
  nearPt(out.created[0].params.end, [-4, 0]);
});

t("mirror: a diagonal wall mirrors its angle (rotationZ flips sign)", () => {
  const els = [wall("w1", 0, 0, 4, 4)];
  const s = session("mirror", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [1, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  nearPt(out.created[0].params.start, [0, 0]);
  nearPt(out.created[0].params.end, [4, -4]);
});

t("rotate: two-point reference angle rotates the wall about the pivot", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("rotate", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [1, 0] }, { point: [0, 1] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.strictEqual(out.created.length, 0);
  assert.strictEqual(out.changed.length, 1);
  nearPt(out.changed[0].after.start, [0, 0]);
  nearPt(out.changed[0].after.end, [0, 4]);
  assert.deepStrictEqual(out.changed[0].before.start, [0, 0]);
});

t("rotate: the reference angle wraps to the smallest signed angle", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("rotate", els, ["w1"]);
  // ref ray points south (-90 deg), target ray points west (180 deg):
  // raw difference is +270 deg; the wrapped angle is -90 deg.
  feed(s, [{ point: [0, 0] }, { point: [0, -1] }, { point: [-1, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  nearPt(out.changed[0].after.end, [0, -4]);
});

t("rotate: a point element moves around the pivot", () => {
  const els = [column("c1", 2, 2)];
  const s = session("rotate", els, ["c1"]);
  feed(s, [{ point: [0, 0] }, { point: [1, 0] }, { point: [0, 1] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  nearPt(out.changed[0].after.point, [-2, 2]);
});

t("align: picked point on the source lands on the target point", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("align", els, []);
  feed(s, [{ point: [1, 0], elementId: "w1" }, { point: [1, 2] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed[0].after.start, [0, 2]);
  assert.deepStrictEqual(out.changed[0].after.end, [4, 2]);
});

t("align: a pick with no element is rejected, not guessed", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("align", els, []);
  const r = s.feedPick({ point: [1, 0] });
  assert.strictEqual(r.accepted, false);
});

t("trim: pick on the kept side trims to the boundary line", () => {
  const els = [wall("w1", 0, 0, 4, 0), wall("wB", 2, -1, 2, 1)];
  const s = session("trim", els, []);
  feed(s, [{ point: [2, 0], elementId: "wB" }, { point: [3, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed[0].after.start, [2, 0]);
  assert.deepStrictEqual(out.changed[0].after.end, [4, 0]);
  const s2 = session("trim", els, []);
  feed(s2, [{ point: [2, 0], elementId: "wB" }, { point: [1, 0], elementId: "w1" }]);
  const out2 = s2.commit();
  assert.strictEqual(out2.ok, true, JSON.stringify(out2));
  assert.deepStrictEqual(out2.changed[0].after.start, [0, 0]);
  assert.deepStrictEqual(out2.changed[0].after.end, [2, 0]);
});

t("trim: a boundary that never meets the element is blocked", () => {
  const els = [wall("w1", 0, 0, 4, 0), wall("wB", 6, -1, 6, 1)];
  const s = session("trim", els, []);
  feed(s, [{ point: [6, 0], elementId: "wB" }, { point: [3, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "no-intersection-in-range");
});

t("trim: a parallel boundary is blocked", () => {
  const els = [wall("w1", 0, 0, 4, 0), wall("wB", 0, 1, 4, 1)];
  const s = session("trim", els, []);
  feed(s, [{ point: [2, 1], elementId: "wB" }, { point: [3, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "no-intersection-in-range");
});

t("extend: the element reaches the boundary line beyond its end", () => {
  const els = [wall("w1", 0, 0, 1, 0), wall("wB", 2, -1, 2, 1)];
  const s = session("extend", els, []);
  feed(s, [{ point: [2, 0], elementId: "wB" }, { point: [0.5, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed[0].after.start, [0, 0]);
  assert.deepStrictEqual(out.changed[0].after.end, [2, 0]);
});

t("split: the first part keeps the id, the second is a new element", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("split", els, []);
  feed(s, [{ point: [1, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.strictEqual(out.changed.length, 1);
  assert.strictEqual(out.changed[0].id, "w1");
  assert.deepStrictEqual(out.changed[0].after.start, [0, 0]);
  assert.deepStrictEqual(out.changed[0].after.end, [1, 0]);
  assert.strictEqual(out.created.length, 1);
  assert.strictEqual(out.created[0].id, "el_new_0");
  assert.deepStrictEqual(out.created[0].params.start, [1, 0]);
  assert.deepStrictEqual(out.created[0].params.end, [4, 0]);
  assert.strictEqual(out.created[0].params.height, 3);
});

t("split: a pick on an endpoint is blocked", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("split", els, []);
  feed(s, [{ point: [0, 0], elementId: "w1" }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "split-at-endpoint");
});

t("offset: copy semantics — the original stays, the offset is a new element on the picked side", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("offset", els, []);
  feed(s, [{ point: [2, 0], elementId: "w1" }]);
  assert.strictEqual(s.needsOptions(), "offset-distance");
  s.setOptions({ distance: 0.5 });
  feed(s, [{ point: [2, -1] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.changed, []);
  assert.strictEqual(out.created.length, 1);
  assert.deepStrictEqual(out.created[0].params.start, [0, -0.5]);
  assert.deepStrictEqual(out.created[0].params.end, [4, -0.5]);
  assert.deepStrictEqual(els[0].params.start, [0, 0]);
  const s2 = session("offset", els, []);
  feed(s2, [{ point: [2, 0], elementId: "w1" }]);
  s2.setOptions({ distance: 0.5 });
  feed(s2, [{ point: [2, 1] }]);
  const out2 = s2.commit();
  assert.strictEqual(out2.ok, true, JSON.stringify(out2));
  assert.deepStrictEqual(out2.created[0].params.start, [0, 0.5]);
  assert.deepStrictEqual(out2.created[0].params.end, [4, 0.5]);
});

t("offset: a point element is blocked (no curve to offset)", () => {
  const els = [column("c1", 2, 2)];
  const s = session("offset", els, []);
  feed(s, [{ point: [2, 2], elementId: "c1" }]);
  s.setOptions({ distance: 0.5 });
  feed(s, [{ point: [2, 3] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.diagnostics[0].code, "not-linear");
});

t("array linear: count-1 copies step along the picked direction", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("array-linear", els, ["w1"]);
  feed(s, [{ point: [0, 0] }]);
  assert.strictEqual(s.needsOptions(), "array-linear");
  s.setOptions({ count: 3, spacing: 2 });
  feed(s, [{ point: [1, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.strictEqual(out.created.length, 2);
  assert.deepStrictEqual(out.created[0].params.start, [2, 0]);
  assert.deepStrictEqual(out.created[0].params.end, [6, 0]);
  assert.deepStrictEqual(out.created[1].params.start, [4, 0]);
  assert.deepStrictEqual(out.created[1].params.end, [8, 0]);
});

t("array radial: copies rotate about the centre and keep their length", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("array-radial", els, ["w1"]);
  feed(s, [{ point: [0, 0] }]);
  assert.strictEqual(s.needsOptions(), "array-radial");
  s.setOptions({ count: 3, totalAngleDeg: 90 });
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.strictEqual(out.created.length, 2);
  nearPt(out.created[0].params.start, [0, 0]);
  nearPt(out.created[0].params.end, [4 * Math.SQRT1_2, 4 * Math.SQRT1_2]);
  nearPt(out.created[1].params.start, [0, 0]);
  nearPt(out.created[1].params.end, [0, 4]);
});

t("polygon: copy translates every vertex; mirror reflects every vertex", () => {
  const poly = [[0, 0], [4, 0], [4, 3], [0, 3]];
  const els = [floor("f1", poly)];
  const s = session("copy", els, ["f1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true, JSON.stringify(out));
  assert.deepStrictEqual(out.created[0].params.polygon, [[5, 0], [9, 0], [9, 3], [5, 3]]);
  const s2 = session("mirror", els, ["f1"]);
  feed(s2, [{ point: [0, 0] }, { point: [0, 1] }]);
  const out2 = s2.commit();
  assert.strictEqual(out2.ok, true, JSON.stringify(out2));
  assert.deepStrictEqual(out2.created[0].params.polygon, [[0, 0], [-4, 0], [-4, 3], [0, 3]]);
});

t("apply: one outcome applies, records one history entry, and reverts cleanly", () => {
  const els = [wall("w1", 0, 0, 4, 0)];
  const s = session("copy", els, ["w1"]);
  feed(s, [{ point: [0, 0] }, { point: [5, 0] }]);
  const out = s.commit();
  assert.strictEqual(out.ok, true);
  const live = [...els];
  const history = [];
  const deps = {
    getElementById: (id) => live.find((e) => e.id === id),
    insertElement: (el) => live.push(el),
    removeElementById: (id) => { const i = live.findIndex((e) => e.id === id); if (i >= 0) live.splice(i, 1); },
    pushHistory: (label, apply, revert) => history.push({ label, apply, revert }),
    rebuild: () => {},
  };
  P.applyPlanModifyOutcome(out, deps);
  assert.strictEqual(live.length, 2);
  assert.strictEqual(history.length, 1);
  assert.ok(history[0].label.startsWith("Copy"));
  history[0].revert();
  assert.strictEqual(live.length, 1);
  assert.deepStrictEqual(live[0].params.start, [0, 0]);
  history[0].apply();
  assert.strictEqual(live.length, 2);
  assert.deepStrictEqual(live[1].params.start, [5, 0]);
});

t("tool map: every verb has a unique tool name; unknown tools map to null", () => {
  assert.strictEqual(P.PLAN_MODIFY_VERBS.length, 10);
  const tools = P.PLAN_MODIFY_VERBS.map((v) => v.tool);
  assert.strictEqual(new Set(tools).size, 10);
  assert.strictEqual(P.verbForTool("copy"), "copy");
  assert.strictEqual(P.verbForTool("array"), "array-linear");
  assert.strictEqual(P.verbForTool("array-radial"), "array-radial");
  assert.strictEqual(P.verbForTool("trim"), "trim");
  assert.strictEqual(P.verbForTool("nope"), null);
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
