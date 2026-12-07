/**
 * tests/project-team.test.ts
 *
 * The project roster: what is accepted onto it, what is refused, and that it
 * travels with the project file. The store itself is a thin shell over these
 * pure decisions (localStorage mirror + project doc), so the decisions are
 * tested directly and the wiring is pinned at source level.
 *
 * Run: npx tsx tests/project-team.test.ts
 */
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  TEAM_MAX_MEMBERS,
  TEAM_MAX_NAME,
  TEAM_ROLES,
  nextTeamAfterAdd,
  normalizeRole,
  sanitizeMember,
  sanitizeTeam,
} from "../src/modules/projects/team";
import type { TeamMember } from "../src/modules/projects/types";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

const member = (name: string, role = "Architect"): TeamMember => ({ id: `id-${name}`, name, role: role as any });

// ── roles ─────────────────────────────────────────────────────────────────
test("the role list is the professional set and is not empty", () => {
  assert.deepEqual(TEAM_ROLES, ["Architect", "Structural", "MEP engineer", "Contractor", "Reviewer", "Client"]);
});

test("a role is matched case-insensitively and unknown roles fall back", () => {
  assert.equal(normalizeRole("structural"), "Structural");
  assert.equal(normalizeRole("  MEP ENGINEER "), "MEP engineer");
  assert.equal(normalizeRole("Wizard"), "Architect");
  assert.equal(normalizeRole(undefined), "Architect");
  assert.equal(normalizeRole(42), "Architect");
});

// ── one row ───────────────────────────────────────────────────────────────
test("a usable row keeps its id, trims the name and normalizes the role", () => {
  const m = sanitizeMember({ id: "abc", name: "  Amr Hassan  ", role: "reviewer" })!;
  assert.equal(m.id, "abc");
  assert.equal(m.name, "Amr Hassan");
  assert.equal(m.role, "Reviewer");
});

test("a row without a name is dropped, not repaired", () => {
  assert.equal(sanitizeMember({ id: "abc", name: "   " }), null);
  assert.equal(sanitizeMember({ id: "abc" }), null);
  assert.equal(sanitizeMember(null), null);
  assert.equal(sanitizeMember("Amr"), null);
});

test("a row without an id gets one; a huge name is cut to the cap", () => {
  const m = sanitizeMember({ name: "x".repeat(TEAM_MAX_NAME + 40) })!;
  assert.ok(m.id.length > 0);
  assert.equal(m.name.length, TEAM_MAX_NAME);
});

// ── the list ──────────────────────────────────────────────────────────────
test("a non-array roster restores empty instead of throwing", () => {
  for (const bad of [undefined, null, {}, "team", 7]) assert.deepEqual(sanitizeTeam(bad), []);
});

test("malformed rows are dropped and duplicate ids keep the first", () => {
  const list = sanitizeTeam([
    { id: "a", name: "Amr", role: "Architect" },
    { id: "a", name: "Duplicate id", role: "Client" },
    { id: "b", name: "  " },
    { id: "c", name: "Sara", role: "MEP engineer" },
    null,
  ]);
  assert.deepEqual(list.map((m) => m.name), ["Amr", "Sara"]);
});

test("the roster is capped", () => {
  const many = Array.from({ length: TEAM_MAX_MEMBERS + 25 }, (_, i) => ({ id: `m${i}`, name: `Person ${i}` }));
  assert.equal(sanitizeTeam(many).length, TEAM_MAX_MEMBERS);
});

// ── adding ────────────────────────────────────────────────────────────────
test("adding appends with the chosen role", () => {
  const next = nextTeamAfterAdd([member("Amr")], "  Sara  ", "Reviewer", "id-sara")!;
  assert.equal(next.length, 2);
  assert.deepEqual(next[1], { id: "id-sara", name: "Sara", role: "Reviewer" });
});

test("a blank name is refused", () => {
  assert.equal(nextTeamAfterAdd([], "   ", "Architect"), null);
  assert.equal(nextTeamAfterAdd([], "", "Architect"), null);
});

test("a name already on the roster is refused, whatever its case", () => {
  assert.equal(nextTeamAfterAdd([member("Amr Hassan")], "amr hassan", "Client"), null);
  assert.equal(nextTeamAfterAdd([member("Amr Hassan")], "  AMR   HASSAN ", "Client"), null);
});

test("a full roster is refused rather than silently trimmed", () => {
  const full = Array.from({ length: TEAM_MAX_MEMBERS }, (_, i) => member(`P${i}`));
  assert.equal(nextTeamAfterAdd(full, "One More", "Client"), null);
});

test("adding never mutates the list it was given", () => {
  const before = [member("Amr")];
  const next = nextTeamAfterAdd(before, "Sara", "Client", "id-sara")!;
  assert.equal(before.length, 1);
  assert.equal(next.length, 2);
});

// ── wiring pins ───────────────────────────────────────────────────────────
test("the roster travels with the project file", () => {
  const types = read("src/modules/projects/types.ts");
  assert.ok(/team\?:\s*TeamMember\[\]/.test(types), "the project document must carry the team");
  const projects = read("src/modules/projects/projects.ts");
  assert.ok(projects.includes("team.serializeTeam()"), "saving a project must snapshot the roster");
  assert.ok(projects.includes("team.loadTeamFromProject"), "opening a project must restore the roster");
});

test("the panel is registered and reachable from the palette", () => {
  const panel = read("src/features/team-panel.ts");
  assert.ok(panel.includes('id: "project.team"'), "palette command id");
  assert.ok(panel.includes('aria-label="Team member name"'), "name field needs a stable label");
  assert.ok(panel.includes('aria-label="Team member role"'), "role field needs a stable label");
  assert.ok(panel.includes("data-team-remove"), "members must be removable");
  assert.ok(panel.includes("data-team-role"), "a role must be changeable");
  assert.ok(read("src/main.ts").includes('import "./features/team-panel"'), "the panel must be loaded at boot");
  assert.ok(read("documentation/tool-catalog.json").includes('"project.team"'), "the command must be in the catalog");
});

console.log(`\n${passed} passed`);
