/**
 * tests/detail-ribbon-route.test.ts
 *
 * The Annotate tab's "Detail Comp…" button used to dead-end: it toasted
 * "Detail components cannot be placed yet - nothing was armed" and the only
 * route to the catalogue was the palette row with a drawing already open.
 * This suite pins the replacement route: seed the open drawing, or open one
 * and seed that - one button, one behaviour, no dead end.
 *
 * Run: npx tsx tests/detail-ribbon-route.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DETAIL_COMMAND, placeDetailCatalog } from "../src/modules/cad-viewer/detail-route";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
};

/** Runs scheduled callbacks inline, so the retry loop is deterministic. */
function inlineScheduler(): { schedule: (fn: () => void, ms: number) => void; runs: number[] } {
  const runs: number[] = [];
  return {
    runs,
    schedule: (fn, ms) => { runs.push(ms); fn(); },
  };
}

test("with a drawing open it seeds that drawing and says so", () => {
  const calls: string[] = [];
  const notes: Array<[string, string]> = [];
  const out = placeDetailCatalog({
    cadRun: (line) => { calls.push(line); return true; },
    openEditor: () => { throw new Error("must not open an editor when one is already open"); },
    notify: (kind, msg) => notes.push([kind, msg]),
    schedule: () => { throw new Error("must not schedule when the first run took"); },
  });
  assert.equal(out, "placed");
  assert.deepEqual(calls, [DETAIL_COMMAND]);
  assert.equal(notes.length, 1);
  assert.equal(notes[0][0], "success");
  assert.match(notes[0][1], /placed in the drawing/);
});

test("with no drawing open it opens one, seeds it, and says that is what happened", () => {
  let opened = 0;
  let ready = false;
  const notes: Array<[string, string]> = [];
  const { schedule, runs } = inlineScheduler();
  const out = placeDetailCatalog({
    // The hook only exists once the editor is open - exactly the served-build
    // case that a captured value got wrong.
    cadRun: (line) => (ready ? line === DETAIL_COMMAND : false),
    openEditor: () => { opened += 1; ready = true; },
    notify: (kind, msg) => notes.push([kind, msg]),
    schedule,
  });
  assert.equal(out, "opened");
  assert.equal(opened, 1, "the editor was not opened");
  assert.equal(notes.length, 1);
  assert.equal(notes[0][0], "success");
  assert.match(notes[0][1], /placed in a new drawing/);
  assert.ok(runs.length >= 1, "the re-check was not scheduled");
});

test("a drawing that never takes the command ends in a warning, not a false success", () => {
  const notes: Array<[string, string]> = [];
  const { schedule, runs } = inlineScheduler();
  const out = placeDetailCatalog({
    cadRun: () => false,
    openEditor: () => {},
    notify: (kind, msg) => notes.push([kind, msg]),
    schedule,
    maxTries: 3,
  });
  assert.equal(out, "opened");
  assert.equal(notes.length, 1);
  assert.equal(notes[0][0], "warn");
  assert.match(notes[0][1], /did not take the command/);
  assert.equal(runs.length, 3, `expected 3 re-checks, got ${runs.length}`);
});

test("no cadRun hook at all still opens an editor rather than dead-ending", () => {
  const notes: Array<[string, string]> = [];
  let opened = 0;
  const { schedule } = inlineScheduler();
  placeDetailCatalog({
    cadRun: () => false,
    openEditor: () => { opened += 1; },
    notify: (kind, msg) => notes.push([kind, msg]),
    schedule,
    maxTries: 2,
  });
  assert.equal(opened, 1);
  assert.equal(notes[0][0], "warn");
});

test("the ribbon button goes through this route and no longer warns that it cannot place", () => {
  const ribbon = read("src/shell/ribbon.ts");
  assert.ok(!/Detail components cannot be placed yet/.test(ribbon),
    "the ribbon still says detail components cannot be placed");
  assert.match(ribbon, /placeDetailCatalog\(\{/);
  assert.match(ribbon, /const run = \(ctx\.features as any\)\.cadRun;/);
  assert.match(ribbon, /m\.openCadViewer\(\)/);
});

test("the workspace File tab has its own New Drawing entry that opens the editor empty", () => {
  const ribbon = read("src/shell/ribbon.ts");
  assert.match(ribbon, /b\("detail-component", "New Drawing"/);
  assert.match(ribbon, /m\.openCadViewer\(\)/);
  // openCadViewer is idempotent: ensureShell() returns early when the shell
  // exists and a blank tab is only created when there is none, so the File row
  // and the detail button can be clicked in a row without a second drawing.
  const cad = read("src/features/cad-viewer.ts");
  assert.match(cad, /function ensureShell\(\): void \{\n  if \(shell\) return;/);
  assert.match(cad, /else if \(!tabs\.length\) openBlank\(\);/);
});

test("Ctrl+S in a drawing saves the drawing, not a project", () => {
  const sc = read("src/shell/default-shortcuts.ts");
  assert.match(sc, /features\?\.cadOwnsKeys/);
  assert.match(sc, /run\("QSAVE"\)/);
  assert.match(sc, /void saveProject\(\);/);
  const cad = read("src/features/cad-viewer.ts");
  assert.match(cad, /void recordRecentDrawing\(\{ name: fn, format: "DXF"/);
});

test("the palette row and the button run the same drawing command", () => {
  const pack = read("src/modules/bim-gaps/critical-workflow-pack.ts");
  assert.match(pack, /cadRun\?\.\("DETAILCATALOG"\)/);
  const route = read("src/modules/cad-viewer/detail-route.ts");
  assert.match(route, /export const DETAIL_COMMAND = "DETAILCATALOG"/);
});

console.log(`\n${passed} passed`);
