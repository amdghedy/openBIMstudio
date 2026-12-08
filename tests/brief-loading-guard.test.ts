/**
 * tests/brief-loading-guard.test.ts
 *
 * Reading the project takes a few seconds (measured about 3.5 s on the deployed
 * build). Until it finishes, the project brief shows the placeholder
 * "Reading the project…". Copy and Save used to stay enabled during that
 * window, so a reader who clicked early got that placeholder in the clipboard
 * or in the .txt file instead of the brief — a plausible-looking wrong answer.
 *
 * These assertions pin the guard: the buttons are disabled while the read runs,
 * re-enabled when it settles, and both handlers refuse while no facts are held.
 *
 * Run: npx tsx tests/brief-loading-guard.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(path.join(ROOT, "src/features/project-brief-panel.ts"), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

test("the guard covers the two buttons that can hand out the text", () => {
  assert.match(src, /root\.querySelector\("#obs-brief-copy"\) as HTMLButtonElement \| null/);
  assert.match(src, /root\.querySelector\("#obs-brief-save"\) as HTMLButtonElement \| null/);
});

test("the buttons are disabled before the read starts and re-enabled when it settles", () => {
  const load = src.slice(src.indexOf("const load = async () => {"));
  const busyOn = load.indexOf("setBusy(true);");
  const read = load.indexOf("await collectProjectBrief()");
  const busyOff = load.indexOf("setBusy(false);");
  assert.ok(busyOn >= 0, "load() must call setBusy(true)");
  assert.ok(read > busyOn, "setBusy(true) must run before the project is read");
  assert.ok(busyOff > read, "setBusy(false) must run after the read settles");
  assert.match(load, /finally \{\s*setBusy\(false\);\s*\}/);
});

test("a new read drops the facts it held, so stale facts cannot pass the guard", () => {
  const load = src.slice(src.indexOf("const load = async () => {"));
  const reset = load.indexOf("lastFacts = null;");
  const read = load.indexOf("await collectProjectBrief()");
  assert.ok(reset >= 0 && reset < read, "lastFacts must be cleared before the read");
});

test("save refuses while the project has not been read", () => {
  const handler = src.slice(src.indexOf('root.querySelector("#obs-brief-save")'));
  const body = handler.slice(0, handler.indexOf("const name = briefFileName"));
  assert.match(body, /if \(lastFacts === null \|\| !text\.trim\(\)\) \{/);
  assert.match(body, /return;/);
});

test("copy refuses while the project has not been read", () => {
  const handler = src.slice(src.indexOf('root.querySelector("#obs-brief-copy")'));
  const body = handler.slice(0, handler.indexOf("navigator.clipboard.writeText"));
  assert.match(body, /if \(lastFacts === null\) \{/);
  assert.match(body, /return;/);
});

test("the placeholder itself is never treated as content", () => {
  // The guard is on facts, not on the rendered string, so a project whose brief
  // legitimately begins with the same words cannot be blocked by a text match.
  assert.doesNotMatch(src, /text\.includes\("Reading the project/);
});

console.log(`\n${passed} passed`);
