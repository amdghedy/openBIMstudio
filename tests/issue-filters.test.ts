/**
 * tests/issue-filters.test.ts
 *
 * The issues panel's filter row: All / Open / Mine / Overdue, with the counts
 * behind each chip. The decisions are pure (which issue passes a filter, what
 * each chip counts), so they are tested directly; the panel wiring is pinned at
 * source level so the row cannot silently disappear.
 *
 * Run: npx tsx tests/issue-filters.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ISSUE_FILTERS,
  ISSUE_FILTER_LABEL,
  filterIssues,
  issueCounts,
  matchesFilter,
} from "../src/modules/issues/filters";
import type { Issue } from "../src/modules/issues/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

const at = (y: number, mo: number, d: number, h = 12) => new Date(y, mo - 1, d, h, 0, 0, 0).getTime();
const NOW = at(2026, 12, 7);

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

const LATE = at(2026, 12, 1);
const SOON = at(2026, 12, 20);

// ── the filter set ────────────────────────────────────────────────────────
test("the four filters are all, open, mine and overdue, each with a label", () => {
  assert.deepStrictEqual(ISSUE_FILTERS, ["all", "open", "mine", "overdue"]);
  for (const f of ISSUE_FILTERS) assert.ok(ISSUE_FILTER_LABEL[f].length > 0, f);
});

// ── one issue against each filter ─────────────────────────────────────────
test("all keeps everything, open drops resolved and closed", () => {
  assert.equal(matchesFilter(issue(), "all", "nobody", NOW), true);
  assert.equal(matchesFilter(issue({ status: "closed" }), "all", "nobody", NOW), true);
  assert.equal(matchesFilter(issue({ status: "open" }), "open", "nobody", NOW), true);
  assert.equal(matchesFilter(issue({ status: "active" }), "open", "nobody", NOW), true);
  assert.equal(matchesFilter(issue({ status: "resolved" }), "open", "nobody", NOW), false);
  assert.equal(matchesFilter(issue({ status: "closed" }), "open", "nobody", NOW), false);
});

test("mine compares the assignee to the author name, ignoring case and padding", () => {
  assert.equal(matchesFilter(issue({ assignee: "Amr Hassan" }), "mine", "  amr hassan ", NOW), true);
  assert.equal(matchesFilter(issue({ assignee: "Sara Fathy" }), "mine", "Amr Hassan", NOW), false);
  assert.equal(matchesFilter(issue({}), "mine", "Amr Hassan", NOW), false);
});

test("an empty author name never claims every unassigned issue as mine", () => {
  assert.equal(matchesFilter(issue({}), "mine", "", NOW), false);
  assert.equal(matchesFilter(issue({}), "mine", "   ", NOW), false);
  assert.equal(matchesFilter(issue({ assignee: "" }), "mine", "", NOW), false);
});

test("overdue is the issues panel's own lateness rule", () => {
  assert.equal(matchesFilter(issue({ dueDate: LATE }), "overdue", "x", NOW), true);
  assert.equal(matchesFilter(issue({ dueDate: SOON }), "overdue", "x", NOW), false);
  assert.equal(matchesFilter(issue({ dueDate: LATE, status: "closed" }), "overdue", "x", NOW), false);
  assert.equal(matchesFilter(issue({ dueDate: LATE, status: "resolved" }), "overdue", "x", NOW), false);
});

// ── the list ──────────────────────────────────────────────────────────────
const project: Issue[] = [
  issue({ id: "a", assignee: "Amr Hassan", dueDate: LATE }),
  issue({ id: "b", assignee: "Sara Fathy", dueDate: SOON }),
  issue({ id: "c", status: "closed", assignee: "Amr Hassan", dueDate: LATE }),
  issue({ id: "d" }),
];

test("filtering keeps the original order", () => {
  assert.deepStrictEqual(filterIssues(project, "all", "Amr Hassan", NOW).map((i) => i.id), ["a", "b", "c", "d"]);
  assert.deepStrictEqual(filterIssues(project, "open", "Amr Hassan", NOW).map((i) => i.id), ["a", "b", "d"]);
  assert.deepStrictEqual(filterIssues(project, "mine", "Amr Hassan", NOW).map((i) => i.id), ["a", "c"]);
  assert.deepStrictEqual(filterIssues(project, "overdue", "Amr Hassan", NOW).map((i) => i.id), ["a"]);
});

test("counts are over the whole list, not over the filtered view", () => {
  assert.deepStrictEqual(issueCounts(project, "Amr Hassan", NOW), { all: 4, open: 3, mine: 2, overdue: 1 });
});

test("an empty project counts zero everywhere", () => {
  assert.deepStrictEqual(issueCounts([], "Amr Hassan", NOW), { all: 0, open: 0, mine: 0, overdue: 0 });
});

// ── wiring pins ───────────────────────────────────────────────────────────
test("the panel renders the filter row and shows which one is active", () => {
  const panel = read("src/features/issues-panel.ts");
  assert.ok(panel.includes("data-issue-filter"), "each chip is addressable");
  assert.ok(panel.includes("issueCounts(all, getAuthor())"), "chips carry counts");
  assert.ok(panel.includes("filterIssues(all, activeFilter, getAuthor())"), "the list is filtered");
  assert.ok(panel.includes("of ${counts.all}"), "the header says how much of the list is shown");
  assert.ok(panel.includes("No issues are assigned to this author name."), "an empty view explains itself");
});

console.log(`\n${passed} passed`);
