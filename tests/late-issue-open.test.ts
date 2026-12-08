/**
 * tests/late-issue-open.test.ts
 *
 * The late-issues panel names the work that is past its deadline and lets it be
 * handed out, but each row used to be a title with nowhere to go: the status,
 * the deadline and the comment thread live on the issue card in the issues
 * panel. This pins the row -> issue wiring, and that the panel closes first so
 * the late list cannot sit on top of the issue it opened.
 *
 * Run: npx tsx tests/late-issue-open.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(path.join(ROOT, "src/features/late-issues-panel.ts"), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

test("the panel opens issues through the issues panel's own function", () => {
  assert.match(src, /import \{ openIssueInPanel \} from "\.\/issues-panel";/);
});

test("each row's title is a button carrying the issue id", () => {
  assert.match(src, /<button data-late-open="/);
  assert.match(src, /escAttr\(r\.id\)/);
  assert.match(src, /text-decoration:underline dotted/);
  assert.match(src, /aria-hidden="true"/);
});

test("the row keeps its assignee picker", () => {
  assert.match(src, /data-late-assign="' \+ escAttr\(r\.id\)/);
});

test("the panel closes before the issue opens", () => {
  const handler = src.slice(src.indexOf('actionsEl.querySelectorAll<HTMLButtonElement>("[data-late-open]")'));
  const closeAt = handler.indexOf("closeLateIssues();");
  const openAt = handler.indexOf("openIssueInPanel(id)");
  assert.ok(closeAt >= 0 && openAt > closeAt, "closeLateIssues() must come before openIssueInPanel()");
});

test("a vanished issue puts the reader back on the late list", () => {
  assert.match(src, /if \(!openIssueInPanel\(id\)\) void openLateIssues\(\);/);
});

console.log(`\n${passed} passed`);
