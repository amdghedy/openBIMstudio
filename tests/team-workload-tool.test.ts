/**
 * The assistant's team-workload tool.
 *
 * The project brief names the team but never says who is carrying what, so a
 * question like "who is overloaded?" had no grounded answer. This asserts the
 * tool exists, is dispatched, is read-only, answers from the same summary the
 * team panel draws, and that its text form actually says the useful things.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describeTeamWorkload, summarizeWorkload } from "../src/modules/projects/workload";

const tools = readFileSync(new URL("../src/features/ai-tools.ts", import.meta.url), "utf8");
const chat = readFileSync(new URL("../src/features/ai-chat.ts", import.meta.url), "utf8");

assert.ok(tools.includes('name: "get_team_workload"'), "the tool is offered to the model");
assert.ok(tools.includes('case "get_team_workload": return await getTeamWorkloadTool();'), "it is dispatched");
assert.ok(/async function getTeamWorkloadTool\(\)/.test(tools), "it has an implementation");

const impl = tools.slice(
  tools.indexOf("async function getTeamWorkloadTool()"),
  tools.indexOf("async function listOverdueIssuesTool()"),
);
assert.ok(impl.includes("summarizeWorkload(teamMod.listTeam(), issues)"), "it reads the shared workload summary");
assert.ok(impl.includes("describeTeamWorkload(summary, issues)"), "its answer is the shared text, not a second wording");
assert.ok(!/addMember|removeMember|setMemberRole|clearTeam/.test(impl), "it cannot change the roster");
assert.ok(!/createIssue|setAssignee|setDueDate|closeIssue/.test(impl), "it cannot change an issue");
assert.ok(impl.includes("try {") && impl.includes("catch (e)"), "a missing store returns an error instead of throwing");
assert.ok(chat.includes("get_team_workload"), "the prompt routes load questions to the tool");
assert.ok(chat.includes("get_project_brief names the team but never their load"), "the prompt says why the tool exists");

// The text form is what the model reads, so it has to carry the facts, not just counts.
const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
const team = [
  { id: "m1", name: "Sara Fathy", role: "MEP engineer" },
  { id: "m2", name: "Amr Hassan", role: "Architect" },
] as any;
const issue = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, title: id, status: "open", priority: "medium", author: "t", createdAt: 0, updatedAt: 0, comments: [], viewpoint: {}, ...over }) as any;
const issues = [
  issue("Handrail height short", { assignee: "Sara Fathy", dueDate: at(2026, 12, 1) }),
  issue("Door swing hits partition", { assignee: "sara fathy", dueDate: at(2026, 12, 20) }),
  issue("Missing fire damper", { dueDate: at(2026, 12, 3) }),
  issue("Column clashes with duct", { assignee: "Khaled Mostafa", dueDate: at(2026, 12, 2) }),
];
const text = describeTeamWorkload(summarizeWorkload(team, issues, NOW), issues, NOW);
assert.ok(text.includes("Team workload — 2 people on the roster"), "it opens with the roster size");
assert.ok(text.includes("Sara Fathy (MEP engineer): 2 open · 1 late"), "each person carries their load");
assert.ok(text.includes("  - Handrail height short — 6 d late"), "the late issue is named with how late");
assert.ok(text.includes("  - Door swing hits partition — due 2026-12-20"), "an open issue that is not late shows its due date");
assert.ok(text.includes("Amr Hassan (Architect): no open issues"), "an idle member says so instead of vanishing");
assert.ok(text.includes("Assigned to nobody: 1 open, 1 late"), "unowned work is reported with its lateness");
assert.ok(text.includes("Not on the roster: Khaled Mostafa (1 open, 1 late)"), "off-roster work is reported with its owner");
assert.ok(text.includes("Totals: 4 open, 3 late"), "the totals close the answer");

const many = [0, 1, 2].map((i) => issue(`Extra ${i}`, { assignee: "Sara Fathy" }));
const capped = describeTeamWorkload(summarizeWorkload(team, many, NOW), many, NOW, 2);
assert.ok(capped.includes("… 1 more not listed"), "a long list says how much it left out");
assert.ok(
  describeTeamWorkload(summarizeWorkload([], [], NOW), [], NOW).includes("Nobody is on the roster yet."),
  "an empty roster says so rather than printing nothing",
);

console.log("team-workload-tool: 20 assertions passed");
