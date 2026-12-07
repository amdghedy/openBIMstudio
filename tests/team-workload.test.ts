/**
 * Team workload: the roster joined to the issues, counted per person.
 *
 * The panel must agree with the issues panel, so the interesting cases are the
 * boundaries: a closed issue is not load, an issue due today is not late, an
 * assignee with different spacing or case is the same person, and work assigned
 * to a name the roster does not have must not vanish.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  describeMemberIssue,
  describeMemberLoad,
  describeWorkloadNotes,
  memberIssues,
  offRosterCandidates,
  summarizeWorkload,
  unassignedIssues,
} from "../src/modules/projects/workload";

const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime(); // 2026-12-07 12:00 local
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 23, 59, 59, 999).getTime();

const team = [
  { id: "m1", name: "Sara Fathy", role: "MEP engineer" },
  { id: "m2", name: "Amr Hassan", role: "Architect" },
  { id: "m3", name: "Nadia Salem", role: "Reviewer" },
] as any;

const issue = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, title: id, status: "open", priority: "medium", author: "t", createdAt: 0, updatedAt: 0, comments: [], viewpoint: {}, ...over }) as any;

const issues = [
  issue("a", { assignee: "Sara Fathy", dueDate: at(2026, 12, 1) }), // late
  issue("b", { assignee: "sara  fathy", dueDate: at(2026, 12, 20) }), // open, not late, same person
  issue("c", { assignee: "Amr Hassan", dueDate: at(2026, 12, 7) }), // due today: not late
  issue("d", { assignee: "Amr Hassan", status: "closed", dueDate: at(2026, 12, 1) }), // closed: not load
  issue("e", { dueDate: at(2026, 12, 3) }), // unassigned and late
  issue("f", {}), // unassigned, no deadline
  issue("g", { assignee: "Khaled Mostafa", dueDate: at(2026, 12, 2) }), // not on the roster
  issue("h", { assignee: "Khaled Mostafa" }),
];

const summary = summarizeWorkload(team, issues, NOW);

assert.deepEqual(
  summary.members.map((m) => [m.name, m.open, m.late]),
  [
    ["Sara Fathy", 2, 1],
    ["Amr Hassan", 1, 0],
    ["Nadia Salem", 0, 0],
  ],
  "per-member open/late counts, closed issues excluded, spacing and case folded",
);
assert.deepEqual(summary.unassigned, { open: 2, late: 1 }, "unassigned work is counted, not dropped");
assert.deepEqual(summary.offRoster, [{ name: "Khaled Mostafa", open: 2, late: 1 }], "off-roster assignees are reported");
assert.deepEqual(summary.totals, { open: 7, late: 3 }, "totals match the open issues (8 minus 1 closed), 3 of them late");

assert.equal(describeMemberLoad(summary.members[0]), "2 open · 1 late", "late work is named");
assert.equal(describeMemberLoad(summary.members[1]), "1 open", "no late suffix when nothing is late");
assert.equal(describeMemberLoad(summary.members[2]), "no open issues", "a member with no work says so");
assert.equal(
  describeWorkloadNotes(summary),
  "2 open issues assigned to nobody, 1 late; assigned to Khaled Mostafa (2), who is not on the roster.",
  "the footer names the two things the roster alone cannot show",
);
assert.equal(describeWorkloadNotes(summarizeWorkload([], [], NOW)), null, "nothing to say on an empty project");

// A roster row opens the work behind the number: the same open issues, most late first.
assert.deepEqual(
  memberIssues(issues, "Sara Fathy", NOW).map((r) => [r.id, r.daysLate]),
  [
    ["a", 6],
    ["b", null],
  ],
  "the two open issues of one person, the late one first, case and spacing folded",
);
assert.deepEqual(
  memberIssues(issues, "Amr Hassan", NOW).map((r) => r.id),
  ["c"],
  "a closed issue is not work a person is carrying",
);
assert.deepEqual(memberIssues(issues, "Nadia Salem", NOW), [], "an idle roster member has an empty list, not an error");
assert.equal(
  describeMemberIssue(memberIssues(issues, "Sara Fathy", NOW)[0]),
  "6 d late",
  "lateness is spelled out the way the row does it",
);
assert.equal(
  describeMemberIssue(memberIssues(issues, "Sara Fathy", NOW)[1]),
  "due 2026-12-20",
  "an issue that is not late shows its due date",
);
assert.equal(describeMemberIssue({ id: "x", title: "x", daysLate: null }), "no deadline", "no due date says so");

// The footer can name off-roster work; the panel offers those names as the add form's input.
assert.deepEqual(offRosterCandidates(summary), ["Khaled Mostafa"], "off-roster names are offered, most open work first");
assert.deepEqual(offRosterCandidates(summarizeWorkload(team, [issues[0]], NOW)), [], "a clean project offers nothing to add");

// The footer also counts work nobody owns; that count opens the same way.
assert.deepEqual(
  unassignedIssues(issues, NOW).map((r) => [r.id, r.daysLate]),
  [
    ["e", 4],
    ["f", null],
  ],
  "the unassigned open issues, the late one first",
);
assert.deepEqual(unassignedIssues([issues[0]], NOW), [], "work with an assignee is not unassigned");

// The panel must use this module rather than recounting for itself.
const panel = readFileSync(new URL("../src/features/team-panel.ts", import.meta.url), "utf8");
assert.ok(panel.includes("summarizeWorkload(listTeam(), getIssues()"), "the panel reads the shared summary");
assert.ok(panel.includes("data-team-load"), "each roster row carries its load");
assert.ok(panel.includes("obs-team-load-note"), "the footer shows the unassigned and off-roster lines");
assert.ok(panel.includes("data-team-toggle"), "the load number is a control, not a dead label");
assert.ok(panel.includes("data-team-issues"), "each row has somewhere to show its issues");
assert.ok(panel.includes("data-offroster-add"), "an off-roster name is a control, not just a word in the footer");
assert.ok(panel.includes("obs-team-add-names"), "the off-roster offers have their own line");
assert.ok(panel.includes("data-unassigned-toggle"), "the unassigned count is a control too");
assert.ok(panel.includes("obs-team-unassigned"), "the unassigned list has somewhere to open");
assert.ok(panel.includes("data-unassigned-assign"), "each unassigned row can be handed to somebody, not only named");
assert.ok(panel.includes("setAssignee(id, name)"), "it assigns through the issues module, not a copy of it");
assert.ok(panel.includes("unassignedOpen"), "a redraw leaves the open unassigned list open");

// Lateness is the issues panel's rule, not a second opinion.
const workloadSrc = readFileSync(new URL("../src/modules/projects/workload.ts", import.meta.url), "utf8");
assert.ok(workloadSrc.includes('from "../issues/deadlines"'), "lateness comes from the shared deadline rule");

console.log("team-workload: 30 assertions passed");
