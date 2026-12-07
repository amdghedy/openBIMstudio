/**
 * tests/project-brief.test.ts
 *
 * Phase 4 item 6 (AI engineering assistant), slice 1: the project brief.
 * The assistant must answer "what is in this project" from the project, not
 * from a guess, so the brief is a deterministic block of facts with a stable
 * shape. The formatting is pure and is tested directly; the wiring (panel
 * command, assistant tool, boot import) is pinned at source level because the
 * modules pull in the whole store graph.
 *
 * Run: npx tsx tests/project-brief.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  BRIEF_NAMED_MEMBERS,
  BRIEF_NAMED_LEVELS,
  BRIEF_NAMED_SHEETS,
  BRIEF_NAMED_TYPES,
  briefFactsForTool,
  briefFileName,
  countElementTypes,
  formatProjectBrief,
  type ProjectBriefFacts,
} from "../src/modules/ai/project-brief-format";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

function facts(over: Partial<ProjectBriefFacts> = {}): ProjectBriefFacts {
  return {
    project: { name: "Tower A", units: "metric", status: "active" },
    model: { elements: 4, byType: [["wall", 3], ["door", 1]] },
    levels: { count: 2, names: ["Level 0", "Level 1"] },
    sheets: { count: 1, items: [{ number: "A-001", name: "Ground floor", titleblock: "A1 Standard" }] },
    revisions: { count: 2, latest: "Rev B" },
    issues: { total: 5, open: 2, overdue: 0 },
    team: { count: 2, members: [{ name: "Amr Hassan", role: "Architect" }, { name: "Sara Fathy", role: "MEP engineer" }] },
    transmittals: { count: 1, latest: { to: "Cairo Municipality", at: "2026-12-06" } },
    ...over,
  };
}

test("elements are counted per type, biggest group first", () => {
  assert.deepStrictEqual(countElementTypes([{ type: "wall" }, { type: "door" }, { type: "wall" }]), [
    ["wall", 2],
    ["door", 1],
  ]);
});

test("an untyped element still counts", () => {
  assert.deepStrictEqual(countElementTypes([{}, { type: "wall" }]), [["element", 1], ["wall", 1]]);
});

test("the brief states project, model, levels, sheets, revisions and issues", () => {
  const text = formatProjectBrief(facts());
  const lines = text.split("\n");
  assert.strictEqual(lines[0], "Project brief — Tower A");
  assert.strictEqual(lines[1], "Units: metric · Status: active");
  assert.strictEqual(lines[2], "Model: 4 elements (3 wall, 1 door)");
  assert.strictEqual(lines[3], "Levels: 2 — Level 0, Level 1");
  assert.strictEqual(lines[4], "Sheets: 1 — A-001 Ground floor [A1 Standard]");
  assert.strictEqual(lines[5], "Revisions: 2 — latest Rev B");
  assert.strictEqual(lines[6], "Issues: 5 (2 open)");
});

test("an empty project says so instead of printing zeros with no nouns", () => {
  const text = formatProjectBrief(
    facts({
      project: { name: "", units: "metric", status: "active" },
      model: { elements: 0, byType: [] },
      levels: { count: 0, names: [] },
      sheets: { count: 0, items: [] },
      revisions: { count: 0, latest: null },
      issues: { total: 0, open: 0, overdue: 0 },
      team: { count: 0, members: [] },
      transmittals: { count: 0, latest: null },
    }),
  );
  assert.ok(text.includes("Project brief — Untitled project"), text);
  assert.ok(text.includes("Model: no authored elements"), text);
  assert.ok(text.includes("Levels: none"), text);
  assert.ok(text.includes("Sheets: none"), text);
  assert.ok(text.includes("Revisions: none"), text);
  assert.ok(text.includes("Issues: none"), text);
  assert.ok(text.includes("Team: none"), text);
  assert.ok(text.includes("Transmittals: none"), text);
});

test("the brief names the team and the last transmittal", () => {
  const lines = formatProjectBrief(facts()).split("\n");
  assert.strictEqual(lines[6], "Issues: 5 (2 open)");
  assert.strictEqual(lines[7], "Team: 2 — Amr Hassan (Architect), Sara Fathy (MEP engineer)");
  assert.strictEqual(lines[8], "Transmittals: 1 — last to Cairo Municipality on 2026-12-06");
});

test("late issues are counted on the issue line", () => {
  const text = formatProjectBrief(facts({ issues: { total: 5, open: 2, overdue: 1 } }));
  assert.ok(text.includes("Issues: 5 (2 open, 1 overdue)"), text);
});

test("a long roster stops at the named-member limit", () => {
  const members = Array.from({ length: BRIEF_NAMED_MEMBERS + 2 }, (_, i) => ({ name: `P${i}`, role: "Reviewer" }));
  const text = formatProjectBrief(facts({ team: { count: members.length, members } }));
  assert.ok(text.includes("+2 more"), text);
});

test("the collaboration facts are in the tool result too", () => {
  const data: any = briefFactsForTool(facts({ issues: { total: 5, open: 2, overdue: 3 } }));
  assert.strictEqual(data.issues.overdue, 3);
  assert.deepStrictEqual(data.team.names, ["Amr Hassan", "Sara Fathy"]);
  assert.strictEqual(data.transmittals.latest.to, "Cairo Municipality");
});

test("the collector reads the roster, the deadlines and the transmittal log", () => {
  const collector = read("src/modules/ai/project-brief.ts");
  assert.ok(collector.includes('import("../projects/team")'), "team roster");
  assert.ok(collector.includes("deadlines.isOverdue"), "overdue count reuses the deadline rule");
  assert.ok(collector.includes('import("../sheets/transmittal-log")'), "transmittal log");
  assert.ok(read("src/features/ai-chat.ts").includes("past their due date"), "the assistant is told the brief has them");
});

test("a long model is summarized past the named-type limit", () => {
  const byType: Array<[string, number]> = Array.from({ length: BRIEF_NAMED_TYPES + 2 }, (_, i) => [`type${i}`, 1]);
  const text = formatProjectBrief(facts({ model: { elements: byType.length, byType } }));
  assert.ok(text.includes(`+2 other types`), text);
});

test("long sheet and level lists stop at their limits", () => {
  const items = Array.from({ length: BRIEF_NAMED_SHEETS + 3 }, (_, i) => ({ number: `A-${i}`, name: "s" }));
  const names = Array.from({ length: BRIEF_NAMED_LEVELS + 2 }, (_, i) => `L${i}`);
  const text = formatProjectBrief(facts({ sheets: { count: items.length, items }, levels: { count: names.length, names } }));
  assert.ok(text.includes("+3 more"), text);
  assert.ok(text.includes("+2 more"), text);
});

test("the tool result carries the numbers, not just the prose", () => {
  const data: any = briefFactsForTool(facts());
  assert.strictEqual(data.model.elements, 4);
  assert.deepStrictEqual(data.model.topTypes[0], ["wall", 3]);
  assert.deepStrictEqual(data.sheets.numbers, ["A-001"]);
  assert.strictEqual(data.issues.open, 2);
  assert.strictEqual(data.revisions.latest, "Rev B");
});

test("the panel is a palette command and is imported at boot", () => {
  const panel = read("src/features/project-brief-panel.ts");
  assert.ok(panel.includes('id: "project.brief"'), "palette id");
  assert.ok(panel.includes("AI — Project brief"), "palette label");
  assert.ok(panel.includes("setupProjectBriefPanel()"), "self-registers");
  assert.ok(read("src/main.ts").includes(`import "./features/project-brief-panel";`), "imported from main.ts");
});

test("the assistant has the tool and is told to use it", () => {
  const tools = read("src/features/ai-tools.ts");
  assert.ok(tools.includes('name: "get_project_brief"'), "tool is declared");
  assert.ok(tools.includes('case "get_project_brief": return await getProjectBriefTool();'), "tool is dispatched");
  assert.ok(tools.includes("collectProjectBrief()"), "tool reads the live project");
  assert.ok(read("src/features/ai-chat.ts").includes("Call get_project_brief for project-level questions"), "system prompt routes to it");
});

test("the brief never calls a model", () => {
  const collector = read("src/modules/ai/project-brief.ts");
  assert.ok(!/fetch\(|apiKey|anthropic|openai|ollama/i.test(collector), "deterministic: no network, no provider");
  assert.ok(!/markDirty|saveProject/.test(collector), "read-only: it never writes the project");
});

test("a saved brief is named after the project and the day, safely on any OS", () => {
  const at = new Date(2026, 11, 7);
  assert.strictEqual(briefFileName("Tower A", at), "tower-a-brief-2026-12-07.txt");
  assert.strictEqual(briefFileName("  Cairo  Plaza / Block #2  ", at), "cairo-plaza-block-2-brief-2026-12-07.txt");
  assert.strictEqual(briefFileName("", at), "project-brief-2026-12-07.txt", "an unnamed project still saves");
  assert.ok(!/[^a-z0-9.\-]/.test(briefFileName("مشروع برج", at)), "no character a filesystem may reject");
});

test("the panel can save the brief, not only copy it", () => {
  const panel = read("src/features/project-brief-panel.ts");
  assert.ok(panel.includes('id="obs-brief-save"'), "there is a Save control next to Copy");
  assert.ok(panel.includes("briefFileName("), "the saved name comes from the shared helper");
  assert.ok(panel.includes("a.download = name"), "it downloads the brief text as a file");
  assert.ok(panel.includes("URL.revokeObjectURL"), "the blob URL is released");
});

console.log(`\nproject-brief: ${passed} passed`);
