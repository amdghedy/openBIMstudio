/**
 * tests/project-activity.test.cjs
 *
 * Collaboration shows who is connected right now; nothing showed what changed
 * while you were away. This suite pins the project activity log that fixes it:
 *
 *  - a bounded store (500 newest), persisted in the session mirror and carried
 *    inside the project file, with malformed rows repaired rather than thrown,
 *  - the events that matter are recorded by the modules that own them: project
 *    open, project save, revision recorded, share link created (the drawing
 *    register records issued transmittals),
 *  - a visible entry point: a palette command, a list, an actor name, CSV
 *    export and a clear action.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const store = read("src/modules/collaboration/activity-log.ts");
const types = read("src/modules/projects/types.ts");
const projects = read("src/modules/projects/projects.ts");
const currency = read("src/modules/revisions/currency.ts");
const collab = read("src/features/collaboration-panel.ts");
const panel = read("src/features/activity-panel.ts");

test("the log is bounded, ordered and deep-copied", () => {
  assert.ok(store.includes('"obs.activity.v1"'), "session mirror key");
  assert.ok(store.includes("const MAX_ENTRIES = 500;"), "bounded");
  assert.ok(store.includes("entries.slice(entries.length - MAX_ENTRIES)"), "drops the oldest, keeps the newest");
  assert.ok(store.includes("return entries.slice().reverse();"), "newest first");
  assert.ok(store.includes("return entries.map((e) => ({ ...e }));"), "save hands out copies");
});

test("the log travels inside the project file and survives junk", () => {
  assert.ok(types.includes("export type ActivityKind ="), "kind union lives with the project types");
  assert.ok(types.includes("export interface ActivityEntry {"), "entry type");
  assert.ok(types.includes("activity?: ActivityEntry[];"), "ProjectDoc carries the log");
  assert.ok(projects.includes("current.activity = act.serializeActivity();"), "save snapshots the log");
  assert.ok(projects.includes("act.loadActivityFromProject((doc as any).activity);"), "load restores it");
  assert.ok(store.includes('.filter((e) => e && typeof e.id === "string" && typeof e.at === "string")'), "junk rows dropped, not thrown");
});

test("the events that matter are recorded where they happen", () => {
  assert.ok(projects.includes('act.recordActivity("project-save"'), "project save");
  assert.ok(projects.includes('act.recordActivity("project-open"'), "project open");
  assert.ok(currency.includes('m.recordActivity("revision-recorded"'), "revision recorded");
  assert.ok(collab.includes('act.recordActivity("share-link"'), "share link created");
});

test("an actor name is recorded with each entry", () => {
  assert.ok(store.includes("export function activityActor()"), "reads the actor");
  assert.ok(store.includes('return "This session";'), "honest default when no name is set");
  assert.ok(store.includes("export function setActivityActor("), "can be set");
  assert.ok(panel.includes('id="obs-act-actor"'), "the panel exposes it");
});

test("the panel is reachable and does something useful", () => {
  assert.ok(panel.includes('id: "project.activity"'), "palette command");
  assert.ok(panel.includes("Nothing recorded yet."), "empty state explains what gets recorded");
  assert.ok(panel.includes('id="obs-act-csv"'), "CSV export");
  assert.ok(panel.includes('id="obs-act-clear"'), "clear action");
  assert.ok(panel.includes("onActivityChange(redraw)"), "live updates while open");
});

console.log(`\nproject-activity: ${passed} passed`);
