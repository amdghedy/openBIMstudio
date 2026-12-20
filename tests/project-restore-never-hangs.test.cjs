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

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
