/**
 * tests/overdue-issues.test.ts
 *
 * The assistant's list_overdue_issues tool: which issues count as late, what
 * order they come back in, how the cap is reported, and that the tool is wired
 * and read-only. The lateness rule is shared with the issues panel, so the two
 * are tested to agree.
 *
 * Run: npx tsx tests/overdue-issues.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  OVERDUE_MAX_ROWS,
  describeOverdue,
  summarizeOverdue,
} from "../src/modules/issues/deadlines-summary";
import type { Issue } from "../src/modules/issues/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

const at = (y: number, mo: number, d: number) => new Date(y, mo - 1, d, 12, 0, 0, 0).getTime();
const NOW = at(2026, 12, 20);

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: "i",
  title: "t",
  status: "open",
  priority: "medium",
  author: "Eng. Abdelrahem",
  createdAt: NOW,
  updatedAt: NOW,
  viewpoint: { cam: [0, 0, 0], target: [0, 0, 0], projection: "perspective" },
  comments: [],
  ...over,
});

// ── what counts as late ───────────────────────────────────────────────────
test("only open and active issues past their deadline are listed", () => {
  const list = [
    issue({ id: "open", dueDate: at(2026, 12, 10) }),
    issue({ id: "active", status: "active", dueDate: at(2026, 12, 11) }),
    issue({ id: "closed", status: "closed", dueDate: at(2026, 12, 10) }),
    issue({ id: "resolved", status: "resolved", dueDate: at(2026, 12, 10) }),
    issue({ id: "future", dueDate: at(2027, 1, 5) }),
    issue({ id: "none" }),
  ];
  assert.deepStrictEqual(summarizeOverdue(list, NOW).rows.map((r) => r.id), ["open", "active"]);
});

test("lateness is counted in whole days past the deadline", () => {
  const summary = summarizeOverdue([issue({ id: "a", dueDate: at(2026, 12, 19) })], NOW);
  assert.strictEqual(summary.rows[0].daysLate, 1);
  const ten = summarizeOverdue([issue({ id: "b", dueDate: at(2026, 12, 10) })], NOW);
  assert.strictEqual(ten.rows[0].daysLate, 10);
});

test("the most late issue comes first", () => {
  const summary = summarizeOverdue(
    [
      issue({ id: "a", dueDate: at(2026, 12, 15) }),
      issue({ id: "b", dueDate: at(2026, 12, 1) }),
      issue({ id: "c", dueDate: at(2026, 12, 18) }),
    ],
    NOW,
  );
  assert.deepStrictEqual(summary.rows.map((r) => r.id), ["b", "a", "c"]);
});

test("the rows carry what the assistant must quote", () => {
  const summary = summarizeOverdue(
    [issue({ id: "a", title: "Column clashes with duct", assignee: "Amr Hassan", dueDate: at(2026, 12, 1) })],
    NOW,
  );
  assert.deepStrictEqual(summary.rows[0], {
    id: "a",
    title: "Column clashes with duct",
    assignee: "Amr Hassan",
    daysLate: 19,
  });
  const unassigned = summarizeOverdue([issue({ id: "b", dueDate: at(2026, 12, 1) })], NOW);
  assert.strictEqual(unassigned.rows[0].assignee, null);
});

// ── the cap ───────────────────────────────────────────────────────────────
test("the list is capped and says so", () => {
  const many = Array.from({ length: OVERDUE_MAX_ROWS + 5 }, (_, i) =>
    issue({ id: `i${i}`, dueDate: at(2026, 12, 1 + (i % 10)) }),
  );
  const summary = summarizeOverdue(many, NOW);
  assert.strictEqual(summary.rows.length, OVERDUE_MAX_ROWS);
  assert.strictEqual(summary.total, OVERDUE_MAX_ROWS + 5);
  assert.strictEqual(summary.truncated, true);
});

test("nothing late means nothing truncated", () => {
  assert.deepStrictEqual(summarizeOverdue([], NOW), { total: 0, rows: [], truncated: false });
  assert.strictEqual(describeOverdue(summarizeOverdue([], NOW)), null);
});

// ── the sentence ──────────────────────────────────────────────────────────
test("the sentence names the issues and their owners", () => {
  const summary = summarizeOverdue(
    [
      issue({ id: "a", title: "Missing fire damper", assignee: "Sara Fathy", dueDate: at(2026, 12, 19) }),
      issue({ id: "b", title: "Door swing", dueDate: at(2026, 12, 1) }),
    ],
    NOW,
  );
  const text = describeOverdue(summary)!;
  assert.ok(text.startsWith("2 issues past the due date: "), text);
  assert.ok(text.includes("Door swing (unassigned, 19 d late)"), text);
  assert.ok(text.includes("Missing fire damper (Sara Fathy, 1 d late)"), text);
});

test("one late issue is singular, and a capped list admits the rest", () => {
  const one = describeOverdue(summarizeOverdue([issue({ dueDate: at(2026, 12, 19) })], NOW))!;
  assert.ok(one.startsWith("1 issue past the due date: "), one);
  const many = Array.from({ length: OVERDUE_MAX_ROWS + 2 }, (_, i) => issue({ id: `i${i}`, title: `T${i}`, dueDate: at(2026, 12, 1) }));
  const text = describeOverdue(summarizeOverdue(many, NOW))!;
  assert.ok(text.includes("+2 more"), text);
});

// ── wiring ────────────────────────────────────────────────────────────────
test("the assistant has the tool, it is dispatched, and it is read-only", () => {
  const tools = read("src/features/ai-tools.ts");
  assert.ok(tools.includes('name: "list_overdue_issues"'), "tool is declared");
  assert.ok(tools.includes('case "list_overdue_issues": return await listOverdueIssuesTool();'), "tool is dispatched");
  assert.ok(tools.includes("summarizeOverdue(issuesMod.getIssues())"), "the tool reads the live issue list");
  assert.ok(!/DESTRUCTIVE_TOOLS[\s\S]{0,200}list_overdue_issues/.test(tools), "listing issues is not destructive");
  assert.ok(!/WRITE_TOOLS[\s\S]{0,200}list_overdue_issues/.test(tools), "listing issues does not write");
  assert.ok(read("src/features/ai-chat.ts").includes("list_overdue_issues"), "the prompt routes to it");
  const panel = read("src/features/late-issues-panel.ts");
  assert.ok(panel.includes('id: "issues.late"'), "a palette command shows the list without a model");
  assert.ok(panel.includes("summarizeOverdue"), "the panel and the tool share one rule");
  assert.ok(read("documentation/tool-catalog.json").includes('"issues.late"'), "the command is catalogued");
});

test("late work can be handed out from the list itself", () => {
  const panel = read("src/features/late-issues-panel.ts");
  assert.ok(panel.includes("data-late-assign"), "each row carries an assignment control");
  assert.ok(panel.includes("issuesMod.setAssignee(id, name)"), "it assigns through the issues module, not a copy of it");
  assert.ok(panel.includes("listTeam()"), "the picker is filled from the project roster");
  assert.ok(panel.includes("renderText(summary)"), "the text the assistant reads is still rendered from the shared summary");
  assert.ok(panel.includes("Project — Team &amp; roles"), "an empty roster points at where to add people");
});

test("an empty roster opens the team panel instead of telling the user to go there", () => {
  const panel = read("src/features/late-issues-panel.ts");
  assert.ok(panel.includes('id="obs-late-open-team"'), "the empty state carries a control, not just an instruction");
  assert.ok(panel.includes("closeLateIssues();"), "this panel steps aside so the team panel is not hidden behind it");
  assert.ok(panel.includes("openTeamPanel(() => { void openLateIssues(); })"), "it reopens this list, with the pickers, when the team panel closes");
  assert.ok(read("src/features/team-panel.ts").includes("onClose?.()"), "the team panel tells its caller it closed");
});

test("the tool and the panel share one lateness rule", () => {
  const summary = read("src/modules/issues/deadlines-summary.ts");
  assert.ok(summary.includes("isOverdue"), "uses the panel's rule");
  assert.ok(summary.includes("daysUntilDue"), "counts with the panel's day arithmetic");
});

console.log(`\n${passed} passed`);
