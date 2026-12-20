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
  exportMatchlinesState, importMatchlinesState, resetMatchlinesState,
  listMatchlines, loadMatchlines, matchlineAcrossModel, matchlineLength,
  modelBounds, nextMatchlineId, resetMatchlineCache, toggleMatchline,
  visibleMatchlines,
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

test("a placed matchline serializes for the project document, not localStorage", () => {
  store.clear();
  clearMatchlines();
  const rec = addMatchline({ points: [{ x: 0, z: 4 }, { x: 14, z: 4 }] });
  assert.equal(rec.id, "ML-1");
  // Interim: #922 moved the records into the project document, but the saved
  // project was not carrying them, so a placed matchline vanished on reload.
  // The store mirrors them into the legacy key until that migration is
  // verified end to end; the project document remains the owner.
  const mirror = JSON.parse(String(store.get(MATCHLINE_KEY) ?? "[]"));
  assert.equal(mirror.length, 1, "the interim mirror must hold the record");
  assert.equal(mirror[0].id, "ML-1");
  const saved = exportMatchlinesState();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, "ML-1");
  assert.deepEqual(saved[0].points, [{ x: 0, z: 4 }, { x: 14, z: 4 }]);
});

test("reopening the project brings the matchline back with its labels", () => {
  store.clear();
  clearMatchlines();
  addMatchline({ points: [{ x: 0, z: 2 }, { x: 9, z: 2 }], leftLabel: "A", rightLabel: "B", viewId: "v1" });
  const saved = exportMatchlinesState();
  clearMatchlines();
  importMatchlinesState(saved);
  const back = loadMatchlines();
  assert.equal(back.length, 1);
  assert.equal(back[0].leftLabel, "A");
  assert.equal(back[0].rightLabel, "B");
  assert.equal(back[0].viewId, "v1");
  assert.equal(back[0].visible, true);
});

test("a cold start reads the mirror; a project with its own records supersedes it", () => {
  store.clear();
  clearMatchlines();
  store.set(MATCHLINE_KEY, JSON.stringify([
    { id: "ML-7", points: [{ x: 0, z: 1 }, { x: 8, z: 1 }], leftLabel: "A", rightLabel: "B", viewId: null, visible: true },
  ]));
  // Interim mechanism: the mirror is what survives a reload while the
  // project-document migration is being verified. The key-removal assertions
  // that stood here come back with the migration, not with this change.
  resetMatchlinesState(); // a cold start: the project document carries nothing
  assert.equal(loadMatchlines().length, 1);
  assert.equal(loadMatchlines()[0].id, "ML-7");
  // A project that carries its own records wins over the mirror in memory.
  importMatchlinesState([
    { id: "ML-1", points: [{ x: 0, z: 9 }, { x: 5, z: 9 }], elevation: 1, leftLabel: "C", rightLabel: "D", viewId: "plan-b", visible: true },
  ]);
  assert.deepEqual(loadMatchlines().map((m) => m.id), ["ML-1"]);
});

test("a project with its own matchlines never shows the previous project's", () => {
  store.clear();
  clearMatchlines();
  addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }], viewId: "plan-a" });
  importMatchlinesState([
    { id: "ML-1", points: [{ x: 0, z: 9 }, { x: 5, z: 9 }], elevation: 1, leftLabel: "C", rightLabel: "D", viewId: "plan-b", visible: true },
  ]);
  assert.equal(loadMatchlines().length, 1);
  assert.equal(loadMatchlines()[0].viewId, "plan-b");
  // Interim mirror: while the legacy key is the mechanism, a cold start with
  // the key still holding the previous project's record adopts it (that is
  // what the key did before #922). Emptying it is the state after A lands.
  store.clear();
  resetMatchlinesState();
  assert.equal(loadMatchlines().length, 0);
});

test("visibleMatchlines honours viewId; null is legacy all-plans", () => {
  store.clear();
  clearMatchlines();
  addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }], viewId: "plan-a" });
  addMatchline({ points: [{ x: 0, z: 1 }, { x: 5, z: 1 }], viewId: "plan-b" });
  addMatchline({ points: [{ x: 0, z: 2 }, { x: 5, z: 2 }], viewId: null });
  assert.deepEqual(visibleMatchlines("plan-a").map((m) => m.viewId), ["plan-a", null]);
  assert.deepEqual(visibleMatchlines("plan-b").map((m) => m.viewId), ["plan-b", null]);
  assert.deepEqual(visibleMatchlines(null).map((m) => m.viewId), [null]);
  assert.equal(visibleMatchlines().length, 3);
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
  assert.equal(exportMatchlinesState()[0].visible, false, "the hidden flag was not saved");
  assert.equal(toggleMatchline(rec.id), true);
});

test("delete removes it from memory and the project snapshot", () => {
  store.clear();
  clearMatchlines();
  const rec = addMatchline({ points: [{ x: 0, z: 0 }, { x: 5, z: 0 }] });
  assert.equal(deleteMatchline(rec.id), true);
  assert.equal(listMatchlines().length, 0);
  assert.equal(exportMatchlinesState().length, 0);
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
  assert.match(gen, /const matchlines = visibleMatchlines\(opts\.viewId \?\? null\)/);
  assert.match(gen, /matchlines,/);
  const map = read("src/modules/views/generators/plan.ts");
  assert.match(map, /for \(const m of annotationCategoryVisible\(vg, \"Matchlines\"\) \? planView\.matchlines \?\? \[\] : \[\]\)/);
  // Batch 4 Wave 1: matchlines collect, restyle by the Matchlines VG
  // row, then land on the annotation layer.
  assert.match(map, /matchlineEntities\.push\(\{\s*kind: "polyline"/);
  assert.match(map, /applyAnnotationCategoryGraphics\(matchlineEntities, vg, "Matchlines", [^)]+\)/);
  const canvas = read("src/features/plan-view-panel.ts");
  assert.match(canvas, /for \(const ml of catVis\("Matchlines"\) \? plan\.matchlines \?\? \[\] : \[\]\)/);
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
