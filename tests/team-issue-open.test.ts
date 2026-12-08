/**
 * tests/team-issue-open.test.ts
 *
 * The team panel's per-person list of open work: each row must open the issue
 * in the issues panel, where the status, deadline, assignment and comments are.
 * A row that only prints a title and a lateness figure is a dead end, so the
 * wiring is asserted here: the row is a button carrying the issue id, the click
 * goes through issues-panel's openIssueInPanel, and the team overlay closes
 * without its onClose (which would reopen the late list on top of the issue).
 *
 * Run: npx tsx tests/team-issue-open.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

const issuesPanel = read("src/features/issues-panel.ts");
const teamPanel = read("src/features/team-panel.ts");

const between = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i);
  assert.ok(j > i, `missing ${end} after ${start}`);
  return src.slice(i, j);
};

test("issues panel exposes openIssueInPanel", () => {
  assert.match(issuesPanel, /export function openIssueInPanel\(issueId: string\): boolean \{/);
});

test("an unknown id is refused before the panel is touched", () => {
  const fn = between(issuesPanel, "export function openIssueInPanel", "export function setupIssuesPanel");
  const guard = fn.indexOf('if (!id || !getIssues().some((i) => i.id === id)) return false;');
  const show = fn.indexOf('panel.style.display = "flex";');
  assert.ok(guard >= 0, "missing the existence guard");
  assert.ok(show > guard, "the panel is shown before the id is checked");
});

test("the issue is expanded and scrolled into view", () => {
  const fn = between(issuesPanel, "export function openIssueInPanel", "export function setupIssuesPanel");
  assert.match(fn, /expandedId = id;/);
  assert.match(fn, /renderAll\(\);/);
  assert.match(fn, /scrollIntoView/);
  assert.match(fn, /data-issue-head=/);
});

test("the team panel opens the issue through that function", () => {
  assert.match(teamPanel, /import \{ openIssueInPanel \} from "\.\/issues-panel";/);
});

test("each member issue row is a button carrying the issue id", () => {
  assert.match(teamPanel, /<button data-team-issue-open="/);
  assert.match(teamPanel, /esc\(r\.id\)/);
  // the old read-only row must be gone
  assert.doesNotMatch(teamPanel, /'<div style="display:flex; gap:10px; font-size:12px; color:#cbd5e1; padding:2px 0;">'/);
});

test("a row reads as clickable, not as static text", () => {
  const rows = between(teamPanel, '<button data-team-issue-open=', "</button>");
  assert.match(rows, /cursor:pointer/);
  assert.match(rows, /text-decoration:underline dotted/);
  assert.match(rows, /aria-hidden="true"/);
});

test("the click closes the team overlay without reopening the late list", () => {
  const handler = between(teamPanel, 'detail.querySelectorAll<HTMLButtonElement>("[data-team-issue-open]")', "    });");
  assert.match(handler, /overlay\.remove\(\);/);
  assert.match(handler, /openIssueInPanel\(issueId\)/);
  assert.ok(!/onClose\?\.\(\)/.test(handler), "the team overlay must close silently, or the late list reopens on top of the issue");
});

test("a deleted issue leaves the user on the roster, not on nothing", () => {
  assert.match(teamPanel, /if \(!openIssueInPanel\(issueId\)\) openTeamPanel\(\);/);
});

console.log(`\n${passed} passed`);
