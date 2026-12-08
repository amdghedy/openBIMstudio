/**
 * tests/activity-panel-links.test.ts
 *
 * The project activity log names events that each have a screen of their own:
 * a recorded revision, an issued transmittal, a share link. The rows used to be
 * plain text, so a reader could see that a revision was recorded and had no way
 * to reach it. These assertions pin the wiring: which kinds open a screen, that
 * the panel closes before opening it (its overlay would otherwise sit on top),
 * and that the kind filters only offer kinds the log actually holds.
 *
 * Run: npx tsx tests/activity-panel-links.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = readFileSync(path.join(ROOT, "src/features/activity-panel.ts"), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};

test("each event that has a screen of its own opens it", () => {
  assert.match(src, /"revision-recorded": openRevisionHistory,/);
  assert.match(src, /"sheet-issued": openDrawingRegisterPanel,/);
  assert.match(src, /"share-link": openCollaborationPanel,/);
  assert.match(src, /import \{ openRevisionHistory \} from "\.\/revision-history-panel";/);
  assert.match(src, /import \{ openDrawingRegisterPanel \} from "\.\/drawing-register-panel";/);
  assert.match(src, /import \{ openCollaborationPanel \} from "\.\/collaboration-panel";/);
});

test("only the rows with a target are buttons", () => {
  assert.match(src, /const opens = !!OPENERS\[e\.kind\];/);
  assert.match(src, /const tag = opens \? "button" : "div";/);
  assert.match(src, /data-act-open="\$\{esc\(e\.kind\)\}"/);
});

test("the panel closes before it opens the screen", () => {
  const handler = src.slice(src.indexOf('card.querySelector("#obs-act-rows")?.addEventListener'));
  const closeAt = handler.indexOf("close();");
  const openAt = handler.indexOf("opener();");
  assert.ok(closeAt >= 0 && openAt > closeAt, "close() must come before opener()");
});

test("filters count the log and hide kinds it does not hold", () => {
  assert.match(src, /function countKinds\(\)/);
  assert.match(src, /\.filter\(\(k\) => k === "all" \|\| counts\[k\] > 0\)/);
  assert.match(src, /data-act-filter="\$\{k\}"/);
  assert.match(src, /activeKind = \(btn\.getAttribute\("data-act-filter"\) \?\? "all"\) as KindFilter;/);
});

test("the chosen filter narrows the rows", () => {
  assert.match(src, /const rows = activeKind === "all" \? all : all\.filter\(\(e\) => e\.kind === activeKind\);/);
});

console.log(`\n${passed} passed`);
