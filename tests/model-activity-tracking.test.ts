/**
 * tests/model-activity-tracking.test.ts
 *
 * Continuous model-change tracking writes the project activity log's
 * "model-change" rows. The bounds are the point of the module: a burst of
 * authoring changes must collapse into one row, and a long editing session
 * must not append a row per burst. These are the pure decisions plus the real
 * store's in-place update, so they are tested directly rather than pinned at
 * source level.
 *
 * Run: npx tsx tests/model-activity-tracking.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACTIVITY_MAX_ENTRIES,
  MODEL_ACTIVITY_NAMED_TYPES,
  MODEL_ACTIVITY_QUIET_MS,
  MODEL_ACTIVITY_WINDOW_MS,
  countByType,
  describeModelEdit,
  shouldCoalesce,
} from "../src/features/model-activity-tracking";
import {
  clearActivity,
  listActivity,
  recordActivity,
  updateActivity,
} from "../src/modules/collaboration/activity-log";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

test("the debounce is shorter than the rate window", () => {
  assert.ok(MODEL_ACTIVITY_QUIET_MS >= 250, "a burst is allowed to settle, not written on the first change");
  assert.ok(MODEL_ACTIVITY_QUIET_MS < MODEL_ACTIVITY_WINDOW_MS, "the window is the longer bound");
  assert.strictEqual(MODEL_ACTIVITY_WINDOW_MS, 60_000, "one model-change row per minute of editing at most");
});

test("elements are counted per type, biggest group first", () => {
  const groups = countByType([{ type: "wall" }, { type: "door" }, { type: "wall" }, { type: "wall" }]);
  assert.deepStrictEqual(groups, [["wall", 3], ["door", 1]]);
});

test("an element with no type still counts", () => {
  assert.deepStrictEqual(countByType([{}, { type: "wall" }]), [["element", 1], ["wall", 1]]);
});

test("a summary names the model size and its makeup", () => {
  const s = describeModelEdit(4, [["wall", 3], ["door", 1]], 1);
  assert.strictEqual(s, "Model edited — 4 elements (3 wall, 1 door)");
});

test("a burst of changes reports the change count", () => {
  const s = describeModelEdit(1, [["wall", 1]], 7);
  assert.strictEqual(s, "Model edited — 7 changes, 1 element (1 wall)");
});

test("the summary stops naming types past the limit", () => {
  const groups: Array<[string, number]> = [["wall", 5], ["door", 2], ["window", 2], ["slab", 1], ["duct", 1]];
  const s = describeModelEdit(11, groups, 1);
  assert.ok(s.includes("+2 other types"), `names the remainder: ${s}`);
  assert.strictEqual(
    s.split(", ").filter((p) => /wall|door|window/.test(p)).length,
    MODEL_ACTIVITY_NAMED_TYPES,
    "only the named types are listed",
  );
});

test("an empty model says so instead of printing nothing", () => {
  assert.strictEqual(describeModelEdit(0, [], 1), "Model edited — 0 elements (empty)");
});

test("coalescing holds inside the window and releases at it", () => {
  const now = 1_000_000;
  assert.strictEqual(shouldCoalesce(now, 0), false, "no previous row: append");
  assert.strictEqual(shouldCoalesce(now, now - 1), true);
  assert.strictEqual(shouldCoalesce(now, now - (MODEL_ACTIVITY_WINDOW_MS - 1)), true);
  assert.strictEqual(shouldCoalesce(now, now - MODEL_ACTIVITY_WINDOW_MS), false, "the window has passed: a new row");
  assert.strictEqual(shouldCoalesce(now, now + 5000), false, "a clock that went backwards must not coalesce forever");
});

test("updateActivity rewrites the row in place instead of adding one", () => {
  clearActivity();
  const first = recordActivity("model-change", "Model edited — 1 element (1 wall)");
  assert.strictEqual(updateActivity(first.id, "Model edited — 3 changes, 1 element (1 wall)"), true);
  const rows = listActivity();
  assert.strictEqual(rows.length, 1, "still one row");
  assert.strictEqual(rows[0].summary, "Model edited — 3 changes, 1 element (1 wall)");
  assert.strictEqual(rows[0].id, first.id);
});

test("a row that is gone reports false so the caller writes a fresh one", () => {
  clearActivity();
  const first = recordActivity("model-change", "Model edited — 1 element (1 wall)");
  clearActivity();
  assert.strictEqual(updateActivity(first.id, "anything"), false);
});

test("the log stays capped", () => {
  clearActivity();
  for (let i = 0; i < ACTIVITY_MAX_ENTRIES + 25; i++) recordActivity("model-change", `edit ${i}`);
  assert.strictEqual(listActivity().length, ACTIVITY_MAX_ENTRIES);
  assert.strictEqual(listActivity()[0].summary, `edit ${ACTIVITY_MAX_ENTRIES + 24}`, "newest kept");
  clearActivity();
});

test("the tracker is wired into boot and skips non-edits", () => {
  assert.ok(read("src/main.ts").includes(`import "./features/model-activity-tracking";`), "imported for its subscription at boot");
  const src = read("src/features/model-activity-tracking.ts");
  assert.ok(src.includes("if (deps.isTransitioning()) return;"), "open/create/adopt hydration is not an edit");
  assert.ok(src.includes("if (!doc) return;"), "no project open, no entry (the log travels in the project file)");
  assert.ok(src.includes("if (doc.id !== trackedProjectId) resetFor(doc.id);"), "a project change starts fresh counters");
  assert.ok(src.includes("deps.onAuthoringChange(onChange)"), "subscribes to the authoring change stream");
  assert.ok(!/setInterval/.test(src), "no polling: the stream drives it");
});

console.log(`\nmodel-activity-tracking: ${passed} passed`);
