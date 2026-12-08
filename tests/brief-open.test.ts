/**
 * tests/brief-open.test.ts
 *
 * The project brief reports counts (late issues, sheets, revisions, people,
 * events) as text. Each count has a screen behind it, and the brief sits above
 * those panels, so a reader had numbers with no way to reach what they count.
 * These assertions pin the "Go to" row: which screen each button opens, and
 * that the brief closes before it opens one.
 *
 * Run: npx tsx tests/brief-open.test.ts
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

test("the brief reaches every screen its counts come from", () => {
  assert.match(src, /import \{ openLateIssues \} from "\.\/late-issues-panel";/);
  assert.match(src, /import \{ openDrawingRegisterPanel \} from "\.\/drawing-register-panel";/);
  assert.match(src, /import \{ openRevisionHistory \} from "\.\/revision-history-panel";/);
  assert.match(src, /import \{ openTeamPanel \} from "\.\/team-panel";/);
  assert.match(src, /import \{ openActivityPanel \} from "\.\/activity-panel";/);
});

test("each button names its target", () => {
  for (const t of ["late", "register", "revisions", "team", "activity"]) {
    assert.match(src, new RegExp(`data-brief-open="${t}"`));
  }
});

test("the brief closes before the target opens", () => {
  const handler = src.slice(src.indexOf('root.querySelectorAll<HTMLButtonElement>("[data-brief-open]")'));
  const closeAt = handler.indexOf("closeProjectBrief();");
  const openAt = handler.indexOf('if (target === "late")');
  assert.ok(closeAt >= 0 && openAt > closeAt, "closeProjectBrief() must run before any target opens");
});

test("the late issues target is awaited, since that panel loads asynchronously", () => {
  assert.match(src, /if \(target === "late"\) void openLateIssues\(\);/);
});

test("an unknown target opens nothing", () => {
  const handler = src.slice(src.indexOf('root.querySelectorAll<HTMLButtonElement>("[data-brief-open]")'));
  const chain = handler.slice(0, handler.indexOf("};"));
  assert.match(chain, /else if \(target === "activity"\) openActivityPanel\(\);/);
  assert.doesNotMatch(chain, /else\s*\{/);
});

console.log(`\n${passed} passed`);
