/**
 * tests/issue-deadlines.test.ts
 *
 * The issues panel's assignee and due-date controls rest on a few date
 * decisions: a date input means the end of its day, a closed issue is never
 * late, and day counts ignore the clock. Those are pure functions, so they are
 * tested directly; the panel wiring is pinned at source level so the controls
 * cannot silently disappear again.
 *
 * Run: npx tsx tests/issue-deadlines.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  daysUntilDue,
  describeDue,
  formatDueDateInput,
  isOverdue,
  parseDueDateInput,
} from "../src/modules/issues/deadlines";
import type { Issue } from "../src/modules/issues/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

const at = (y: number, mo: number, d: number, h = 12, mi = 0) =>
  new Date(y, mo - 1, d, h, mi, 0, 0).getTime();

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: "i1",
  title: "Column clashes with duct",
  status: "open",
  priority: "medium",
  author: "Eng. Abdelrahem",
  createdAt: at(2026, 12, 1),
  updatedAt: at(2026, 12, 1),
  viewpoint: { cam: [0, 0, 0], target: [0, 0, 0], projection: "perspective" },
  comments: [],
  ...over,
});

// ── parsing the date input ────────────────────────────────────────────────
test("a date input lands at the end of that local day", () => {
  const ms = parseDueDateInput("2026-12-12")!;
  const d = new Date(ms);
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 11);
  assert.equal(d.getDate(), 12);
  assert.equal(d.getHours(), 23);
  assert.equal(d.getMinutes(), 59);
  assert.equal(d.getSeconds(), 59);
});

test("an issue due today is not overdue at noon", () => {
  const due = parseDueDateInput("2026-12-07")!;
  assert.equal(isOverdue(issue({ dueDate: due }), at(2026, 12, 7, 12)), false);
  assert.equal(isOverdue(issue({ dueDate: due }), at(2026, 12, 8, 0, 1)), true);
});

test("blank, malformed and rolled-over dates are refused, not guessed", () => {
  for (const bad of ["", "   ", "12/12/2026", "2026-13-01", "2026-12-32", "2026-02-31", "2026-1-2", "abcd-ef-gh"]) {
    assert.equal(parseDueDateInput(bad), undefined, `expected undefined for ${JSON.stringify(bad)}`);
  }
});

test("a leap day is accepted", () => {
  assert.notEqual(parseDueDateInput("2028-02-29"), undefined);
  assert.equal(parseDueDateInput("2026-02-29"), undefined);
});

test("formatting round-trips through the input", () => {
  for (const iso of ["2026-12-07", "2027-01-01", "2028-02-29"]) {
    assert.equal(formatDueDateInput(parseDueDateInput(iso)), iso);
  }
  assert.equal(formatDueDateInput(undefined), "");
  assert.equal(formatDueDateInput(Number.NaN), "");
});

// ── lateness ──────────────────────────────────────────────────────────────
test("only open and active issues can be late", () => {
  const due = parseDueDateInput("2026-12-01")!;
  const now = at(2026, 12, 20);
  assert.equal(isOverdue(issue({ dueDate: due, status: "open" }), now), true);
  assert.equal(isOverdue(issue({ dueDate: due, status: "active" }), now), true);
  assert.equal(isOverdue(issue({ dueDate: due, status: "resolved" }), now), false);
  assert.equal(isOverdue(issue({ dueDate: due, status: "closed" }), now), false);
  assert.equal(isOverdue(issue({}), now), false);
});

test("day counts ignore the time of day on both sides", () => {
  const due = parseDueDateInput("2026-12-12")!;
  assert.equal(daysUntilDue(due, at(2026, 12, 12, 0, 1)), 0);
  assert.equal(daysUntilDue(due, at(2026, 12, 12, 23, 59)), 0);
  assert.equal(daysUntilDue(due, at(2026, 12, 10, 23, 0)), 2);
  assert.equal(daysUntilDue(due, at(2026, 12, 15, 0, 30)), -3);
});

// ── labels ────────────────────────────────────────────────────────────────
test("open issues read as near or late", () => {
  const due = parseDueDateInput("2026-12-12")!;
  assert.equal(describeDue(issue({ dueDate: due }), at(2026, 12, 12, 9)), "due today");
  assert.equal(describeDue(issue({ dueDate: due }), at(2026, 12, 11, 9)), "due tomorrow");
  assert.equal(describeDue(issue({ dueDate: due }), at(2026, 12, 9, 9)), "due in 3 d");
  assert.equal(describeDue(issue({ dueDate: due }), at(2026, 12, 14, 9)), "2 d overdue");
});

test("a closed issue shows the plain date, never a lateness claim", () => {
  const due = parseDueDateInput("2026-12-01")!;
  const label = describeDue(issue({ dueDate: due, status: "closed" }), at(2026, 12, 20))!;
  assert.ok(label.startsWith("due "), label);
  assert.ok(!/overdue/.test(label), label);
});

test("no deadline means no label", () => {
  assert.equal(describeDue(issue({})), null);
  assert.equal(describeDue(issue({ dueDate: Number.NaN })), null);
});

// ── wiring pins ───────────────────────────────────────────────────────────
test("the issues panel renders and edits assignee and due date", () => {
  const panel = read("src/features/issues-panel.ts");
  assert.ok(panel.includes("setAssignee"), "the panel must write the assignee");
  assert.ok(panel.includes("setDueDate"), "the panel must write the due date");
  assert.ok(panel.includes('aria-label", "Issue assignee"'), "the assignee control needs a stable label");
  assert.ok(panel.includes('aria-label", "Issue due date"'), "the due-date control needs a stable label");
  assert.ok(panel.includes("describeDue"), "the row must show the deadline");
  assert.ok(panel.includes("isOverdue"), "a late issue must be marked");
});

test("assignee and due date survive the project file", () => {
  const safeLoad = read("src/core/safeLoad.ts");
  assert.ok(/assignee:\s*z\.string\(\)\.max\(256\)\.optional\(\)/.test(safeLoad), "assignee schema");
  assert.ok(/dueDate:\s*finiteNumber\.optional\(\)/.test(safeLoad), "dueDate schema");
  const bcf = read("src/modules/issues/bcf.ts");
  assert.ok(bcf.includes("assignedTo: issue.assignee"), "BCF export keeps the assignee");
  assert.ok(bcf.includes("dueDate: issue.dueDate"), "BCF export keeps the due date");
});

console.log(`\n${passed} passed`);
