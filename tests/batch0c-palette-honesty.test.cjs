/**
 * tests/batch0c-palette-honesty.test.cjs
 *
 * Batch 0c — "No command may claim success and do nothing" (palette slice).
 * Static pins over the pack sources + schedule-templates:
 *   1. removed false-success command ids no longer register in pack files
 *   2. rg-autotag assigns marks only — no obs.plan.autoTags write, label and
 *      toast say marks / Plan Workspace Tag All
 *   3. pack-1 schedule/takeoff commands apply a real template definition to
 *      the Schedules panel (setDefinition), no unread localStorage/console
 *   4. schedule.template.* / schedule.saved.* apply the definition and open
 *      the panel (never toggle-close, never discard the result)
 *   5. rg-vt-arch is idempotent and writes no unread localStorage
 *
 * Run: `node tests/batch0c-palette-honesty.test.cjs`
 */

const fs = require("node:fs");
const path = require("node:path");

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); console.log(`  PASS ${name}`); pass++; }
  catch (e) { console.error(`  FAIL ${name}\n    ${e.message}`); fail++; }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }

const repoRoot = path.resolve(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), "utf8");

const pack1 = read("src/modules/bim-gaps/critical-workflow-pack.ts");
const pack3 = read("src/modules/bim-gaps/critical-workflow-pack-3.ts");
const pack4 = read("src/modules/bim-gaps/critical-workflow-pack-4.ts");
const pack5 = read("src/modules/bim-gaps/critical-workflow-pack-5.ts");
const pack6 = read("src/modules/bim-gaps/critical-workflow-pack-6.ts");
const pack7 = read("src/modules/bim-gaps/critical-workflow-pack-7.ts");
const templates = read("src/modules/schedules/schedule-templates.ts");
const packs = { pack1, pack3, pack4, pack5, pack6, pack7 };

/* ── 1. Removed ids ─────────────────────────────────────────────────── */
// Scoped removals + sweep removals in the same packs. Catalogue entries for
// these ids are reconciled by the coordinator; here we pin the source side.
const REMOVED = [
  "rg-filled",        // pack-7: fixed rect to unread localStorage
  "rg-matchline",     // pack-5: object never added to scene
  "rg-details",       // pack-6: seed catalog to unread localStorage
  "rg-filter-doors",  // pack-4: dead legacy filter store
  "rg-grid-bubbles",  // pack-4: undrawn records, duplicates each run
  "rg-lw-print",      // pack-4: line-weight store no renderer reads
  "rg-keynotes",      // pack-3: sample set + demo codes on all doors/windows
  "rg-gis-origin",    // pack-6 sweep: unread store + hardcoded demo lat/lon
  "rg-plugins",       // pack-6 sweep: console.table-only marketplace list
];

t("removed command ids no longer appear in any touched pack file", () => {
  for (const id of REMOVED) {
    for (const [name, src] of Object.entries(packs)) {
      assert(!src.includes(`"${id}"`), `${id} still registered in ${name}`);
    }
  }
});

t("unread localStorage keys from the removed/fixed commands are gone", () => {
  const all = Object.values(packs).join("\n");
  for (const key of [
    "obs.plan.autoTags", "obs.schedule.", "obs.keynotes.legend",
    "obs.filledRegion", "obs.matchline", "obs.details.catalog",
    "obs.viewFilter.doors", "obs.viewTemplate.Architectural",
    "obs.gis.origin", "obs.issues.local", "obs.revisions.local",
    "obs.designOptions", "obs.energy.gbxml", "obs.copyMonitor.rules",
    "obs.groups.local", "obs.families.builtin",
  ]) {
    assert(!all.includes(key), `unread key ${key} still written`);
  }
});

/* ── 2. rg-autotag honesty ──────────────────────────────────────────── */

t("rg-autotag label says assign marks, toast points at Tag All", () => {
  assert(pack1.includes('"rg-autotag", "Assign marks to doors/windows/columns/rooms"'),
    "rg-autotag label must say it assigns marks");
  assert(/Assigned \$\{marked\} mark\(s\) — use Plan Workspace Tag All/.test(pack1),
    "toast must say marks assigned + Tag All for drawn tags");
  assert(!/Tagged \$\{/.test(pack1), "must not toast 'Tagged N' for undrawn tags");
});

/* ── 3. Pack-1 schedules/takeoff wired to the panel ─────────────────── */

t("pack-1 schedule commands apply real templates via setDefinition", () => {
  for (const tpl of ["tpl-door", "tpl-window", "tpl-wall", "tpl-material"]) {
    assert(pack1.includes(`"${tpl}"`), `pack-1 must open ${tpl}`);
  }
  assert(/panel\.setDefinition\(cloneTemplate\(tpl\)\)/.test(pack1),
    "pack-1 must setDefinition(cloneTemplate(tpl)) on the panel");
  assert(!pack1.includes("console.table"), "pack-1 must not dump results to console.table");
});

/* ── 4. schedule.template.* / schedule.saved.* wiring ───────────────── */

t("schedule template handler calls setDefinition and opens, never toggle-closes", () => {
  assert(/applyToSchedulesPanel\(cloneTemplate\(tpl\)\)/.test(templates),
    "template command must apply cloneTemplate(tpl)");
  assert(/panel\.setDefinition\(def\)/.test(templates),
    "applyToSchedulesPanel must call setDefinition");
  assert(/!panel\.isVisible\(\)\) panel\.toggle/.test(templates),
    "panel must be opened only when closed");
  assert(!templates.includes('tryUse("schedulesPanel")?.toggle()'),
    "must not blind-toggle the panel (closes it when open)");
  assert(!templates.includes("runSchedule"),
    "must not run the schedule and discard the result");
});

t("saved schedule handler loads by id or applies the definition", () => {
  assert(/panel\.load\(s\.id\)/.test(templates), "saved command must load(s.id)");
  assert(/applyToSchedulesPanel\(s\)/.test(templates),
    "saved command must fall back to applying the definition");
});

/* ── 5. rg-vt-arch idempotent ───────────────────────────────────────── */

t("rg-vt-arch checks for an existing Architectural template before creating", () => {
  assert(/listTemplates\(\)\.find\(\(t: Any\) => \/\^architectural\/i/.test(pack4),
    "must look for an existing Architectural template first");
  assert(pack4.includes("already exists"), "must say so when it already exists");
  assert(!/createTemplate\(\{\s*name: "Architectural",\s*discipline/.test(pack4),
    "must not pass ignored discipline/scale args");
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
