/**
 * tests/matchline.test.ts
 *
 * A matchline is a heavy dashed line with a label at each end that marks where
 * a plan breaks across sheets. Batch 0c removed the old row because the object
 * it built never reached a scene. This suite pins the replacement: a record
 * the plan and every sheet draw, a serialiser so a placed matchline survives a
 * reload, an id that does not collide, and the wiring that makes it reachable.
 *
 * Run: npx tsx tests/matchline.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MATCHLINE_KEY, addMatchline, clearMatchlines, deleteMatchline, getMatchline,
  listMatchlines, loadMatchlines, matchlineAcrossModel, matchlineLength,
  modelBounds, nextMatchlineId, resetMatchlineCache, toggleMatchline,
} from "../src/modules/matchline/matchline-store";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
};

/* A localStorage stand-in: the store must go through it, not around it. */
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => store.clear(),
};

const ELEMENTS = [
  { params: { start: [0, 0], end: [12, 0] } },
  { params: { polygon: [[0, 0], [12, 0], [12, 8], [0, 8]] } },
];

test("a placed matchline is written to storage, not just to memory", () => {
  store.clear();
  clearMatchlines();
  const rec = addMatchline({ points: [{ x: 0, z: 4 }, { x: 14, z: 4 }] });
  assert.equal(rec.id, "ML-1");
  const raw = store.get(MATCHLINE_KEY);
  assert.ok(raw, "nothing was saved");
  const saved = JSON.parse(raw!);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, "ML-1");
  assert.deepEqual(saved[0].points, [{ x: 0, z: 4 }, { x: 14, z: 4 }]);
});

test("a reload brings the matchline back with its labels", () => {
  store.clear();
  clearMatchlines();
  addMatchline({ points: [{ x: 0, z: 2 }, { x: 9, z: 2 }], leftLabel: "A", rightLabel: "B", viewId: "v1" });
  // Simulate a reload: drop the cache and read storage again.
  resetMatchlineCache();
  const back = loadMatchlines();
  assert.equal(back.length, 1);
  assert.equal(back[0].leftLabel, "A");
  assert.equal(back[0].rightLabel, "B");
  assert.equal(back[0].viewId, "v1");
  assert.equal(back[0].visible, true);
});

test("malformed saved records are dropped, not repaired", () => {
  store.set(MATCHLINE_KEY, JSON.stringify([
    { id: "ML-9", points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
    { id: "ML-10", points: [{ x: 0, z: 0 }] },
    { id: 11, points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] },
    "nope",
  ]));
  resetMatchlineCache();
  const back = loadMatchlines();
  assert.equal(back.length, 1, `expected only the usable record, got ${back.length}`);
  assert.equal(back[0].id, "ML-9");
});

test("ids do not collide with the ones already placed", () => {
  store.clear();
  clearMatchlines();
  addMatchline({ points: [{ x: 0, z: 0 }, { x: 1, z: 0 }] });
  addMatchline({ points: [{ x: 0, z: 1 }, { x: 1, z: 1 }] });
  assert.equal(nextMatchlineId(), "ML-3");
});

test("length is the polyline length", () => {
  assert.ok(Math.abs(matchlineLength({ points: [{ x: 0, z: 0 }, { x: 3, z: 4 }] }) - 5) < 1e-9);
});

test("the toggle hides a matchline in the drawing and saves that", () => {
  store.clear();
  clearMatchlines();
  const rec = addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
  assert.equal(toggleMatchline(rec.id), false);
  assert.equal(getMatchline(rec.id)!.visible, false);
  resetMatchlineCache();
  assert.equal(loadMatchlines()[0].visible, false, "the hidden flag was not saved");
  assert.equal(toggleMatchline(rec.id), true);
});

test("delete removes it from memory and storage", () => {
  store.clear();
  clearMatchlines();
  const rec = addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
  assert.equal(deleteMatchline(rec.id), true);
  assert.equal(listMatchlines().length, 0);
  assert.equal(JSON.parse(store.get(MATCHLINE_KEY)!).length, 0);
});

test("the model bounds come from the elements' own geometry", () => {
  const b = modelBounds(ELEMENTS);
  assert.deepEqual(b, { minX: 0, minZ: 0, maxX: 12, maxZ: 8 });
  assert.equal(modelBounds([]), null);
});

test("a matchline across the model spans it, with an overhang and A/B labels", () => {
  store.clear();
  clearMatchlines();
  const rec = matchlineAcrossModel(ELEMENTS, "view-1")!;
  assert.ok(rec, "no matchline was placed");
  assert.equal(rec.leftLabel, "A");
  assert.equal(rec.rightLabel, "B");
  assert.equal(rec.viewId, "view-1");
  assert.deepEqual(rec.points, [{ x: -2, z: 4 }, { x: 14, z: 4 }]);
  assert.ok(Math.abs(matchlineLength(rec) - 16) < 1e-9);
});

test("an empty model places nothing", () => {
  store.clear();
  clearMatchlines();
  assert.equal(matchlineAcrossModel([], null), null);
  assert.equal(listMatchlines().length, 0);
});

test("the plan carries the saved matchlines into every drawing surface", () => {
  const gen = read("src/modules/drawings/plan-generator.ts");
  assert.match(gen, /const matchlines = visibleMatchlines\(\)/);
  assert.match(gen, /matchlines,/);
  const map = read("src/modules/views/generators/plan.ts");
  assert.match(map, /for \(const m of planView\.matchlines \?\? \[\]\)/);
  assert.match(map, /scene\.layers\.annotation\.push\(\{\s*kind: "polyline"/);
  const canvas = read("src/features/plan-view-panel.ts");
  assert.match(canvas, /for \(const ml of plan\.matchlines \?\? \[\]\)/);
  assert.match(canvas, /data-obs-matchline/);
  assert.match(canvas, /data-obs-matchline-label/);
});

test("the palette row and the ribbon button reach the same implementation", () => {
  const pack = read("src/modules/bim-gaps/critical-workflow-pack.ts");
  assert.match(pack, /\["rg-matchline", "Matchline: create ML-1"/);
  assert.match(pack, /export function createMatchline\(\): MatchlineRecord \| null/);
  assert.match(pack, /Matchline: nothing in the model to span/);
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(!/Matchlines are not available yet/.test(ribbon), "the ribbon still says matchlines are unavailable");
  assert.match(ribbon, /workflowPack\?\.createMatchline\?\.\(\)/);
});

test("the row has left the Batch 0c lists and the gap table", () => {
  const honesty = read("tests/batch0c-palette-honesty.test.cjs");
  const packs = read("tests/critical-workflow-packs-34567.test.cjs");
  assert.ok(!/"rg-matchline"/.test(honesty), "rg-matchline is back in the Batch 0c REMOVED list");
  assert.ok(!/"rg-matchline"/.test(packs), "rg-matchline is still pinned as must-not-register");
  const docs = read("docs/BIM_GAPS_M2.md");
  assert.ok(!/Matchline: create ML-1/.test(docs), "the gap table still lists the matchline as missing");
  assert.match(docs, /Matchline split-view continuation/, "the split-view remainder is not recorded as its own row");
});

console.log(`\n${passed} passed`);
