#!/usr/bin/env node
// A restore that stops moving must not leave the overlay up. Reported on the
// deployed build: reopening a project saved by an earlier build sat at 82%
// ("Restoring project data…") for ever - no error, no workspace, nothing to
// click - and the only way out was editing localStorage by hand.
//
// Two things are pinned here: the overlay is released by a watchdog that names
// the stage it stopped at, and each hydration in that stretch owns its failure
// so one bad legacy value costs that store instead of the whole open.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "modules", "projects", "projects.ts"), "utf8");
const open = src.slice(src.indexOf("export async function openProject"), src.indexOf("function showMissingModelsBanner"));

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); }
};

t("every stage is recorded through stage()", () => {
  assert.ok(/const stage = \(text: string, pct: number\)/.test(src), "stage() must exist");
  const direct = open.match(/loader\?\.set\?\.\(/g) || [];
  assert.equal(direct.length, 1, "the only direct loader.set in openProject must be inside stage(), so every stage is recorded");
  assert.ok(/stage\("Restoring project data…", 0\.82\)/.test(open), "the 82% stage must still be reported");
});

t("a watchdog releases the overlay and names the stage", () => {
  assert.ok(/RESTORE_WATCHDOG_MS = 60_000/.test(open), "the watchdog must be bounded");
  assert.ok(/restoreWatchdog = window\.setTimeout\(/.test(open), "the watchdog must be armed on open");
  assert.ok(/restore stalled at "\$\{lastStage\}"/.test(open), "it must log the stage it stopped at");
  assert.ok(/loader\?\.finish\?\.\(\)/.test(open), "it must release the overlay");
  assert.ok(/stopped at "\$\{lastStage\}"/.test(open), "the user must be told which stage");
});

t("the watchdog is cleared when the restore finishes", () => {
  assert.ok(/if \(restoreWatchdog != null\) \{ clearTimeout\(restoreWatchdog\); restoreWatchdog = null; \}/.test(open), "finally must clear it");
});

t("each hydration in the 0.82-0.96 stretch owns its failure", () => {
  for (const call of ["setIssues(doc.issues", "setCostData(doc.cost", "setGrids(doc.grids", "setLevels(doc.levels", 'hydrateKind("authored"', "computeSceneBounds()"]) {
    const re = new RegExp("try \\{ " + call.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^}]*\\} catch");
    assert.ok(re.test(open), call + " must be wrapped");
  }
});

t("a failed store is reported as a load issue, not swallowed", () => {
  assert.ok(/load\.issues\.push\(`issues did not restore/.test(open));
  assert.ok(/load\.issues\.push\(`elements did not restore/.test(open));
  assert.ok(/load\.issues\.push\(`scene bounds not recomputed/.test(open));
});

t("the watchdog is armed before the first await, and re-armed on progress", () => {
  const armAt = open.indexOf("armWatchdog();");
  const firstAwait = open.search(/await\s/);
  assert.ok(armAt > 0 && firstAwait > 0 && armAt < firstAwait, "armed before the open does any work, so a stall upstream is caught too");
  assert.ok(/const stage = \(text: string, pct: number\): void => \{\s*lastStage = text;\s*armWatchdog\(\);/.test(open), "every stage re-arms it");
  assert.ok(/if \(restoreWatchdog != null\) \{ clearTimeout\(restoreWatchdog\); restoreWatchdog = null; \}/.test(open), "re-arming clears the previous timer");
});

t("a step that never settles cannot hold the open", () => {
  assert.ok(/async function bounded<T>\(label: string, work: Promise<T>\)/.test(open), "bounded() must exist");
  assert.ok(/Promise\.race\(\[settled, expired\]\)/.test(open), "a step must race a deadline");
  assert.ok(/RESTORE_TAIL_BUDGET_MS/.test(open), "the tail must have an overall budget");
  assert.ok(/did not finish within \$\{Math\.round\(ms \/ 1000\)\}s/.test(open), "an overrunning step must be named");
  assert.ok(/was skipped: the restore ran out of time/.test(open), "a step past the budget must be named");
});

t("no awaited hydration in the restore tail is left unbounded", () => {
  // The overlay and the document-transition lock are released by the finally;
  // an await that never settles never reaches it. So every await in the tail
  // runs inside bounded().
  const tail = open.slice(open.indexOf('stage("Restoring project data…", 0.82)'));
  const bare = [];
  for (const m of tail.matchAll(/await\s+([^;\n]{0,120})/g)) {
    const expr = m[1];
    if (/^bounded\(/.test(expr)) continue;
    if (/^saveProject\(/.test(expr)) continue; // the outgoing save predates the overlay
    bare.push(expr.trim());
  }
  assert.deepEqual(bare, [], "unbounded awaits in the tail: " + bare.join(" | "));
});

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
