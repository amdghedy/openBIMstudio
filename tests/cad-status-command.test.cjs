// STATUS: AutoCAD's drawing-statistics command.
//
// The command already existed, but it was not in CAD_COMMANDS (so the palette and
// the parity document both read it as missing) and it left out the four facts a
// "why is this drawing behaving like that" question needs: the limits, the
// model-space extents, the current layer and the current view. These guards pin
// one implementation - not a second one beside it - that reports those facts and
// still changes nothing.
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const read = (p) => fs.readFileSync(p, "utf8");
const viewer = read("src/features/cad-viewer.ts");
const parity = read("src/modules/cad-viewer/acad-parity.ts");

const report = parity.slice(parity.indexOf("export function statusReport("), parity.indexOf("export function timeReport("));

t("STATUS is a command with the STAT alias", () => {
  assert.ok(/name: "STATUS", aliases: \["STAT"\]/.test(viewer), "STATUS must be in CAD_COMMANDS with its alias");
});

t("STATUS has exactly one handler, and it delegates to AcadParity.statusReport", () => {
  const dispatches = viewer.match(/cmd === "STATUS" \|\| cmd === "STAT"/g) || [];
  assert.strictEqual(dispatches.length, 1, `expected one dispatch, found ${dispatches.length}`);
  assert.ok(!/function reportStatus\b/.test(viewer), "a second local reporter must not exist beside the shared one");
  const at = viewer.indexOf('cmd === "STATUS" || cmd === "STAT"');
  const body = viewer.slice(at, at + 900);
  assert.ok(/AcadParity\.statusReport\(doc, ents,/.test(body), "the handler must call the shared formatter");
  assert.ok(/logCmd\(report\)/.test(body), "and print its report");
});

t("the handler passes limits, extents, layer and view to the formatter", () => {
  const at = viewer.indexOf('cmd === "STATUS" || cmd === "STAT"');
  const body = viewer.slice(at, at + 900);
  for (const k of ["limits: drawingLimits", "extents: bounds", "layer: currentLayer", "view: { cx: view.cx, cy: view.cy, scale: view.scale }"]) {
    assert.ok(body.includes(k), `must pass ${k}`);
  }
});

t("the report carries the AutoCAD STATUS facts", () => {
  for (const line of ["Drawing: ", "Units: ", "Model entities: ", "Layers: ", "Layouts: ", "Hidden layers: ", "Groups: ", "Xrefs: ", "Limits: ", "Extents: ", "Current layer: ", "Current view: ", "By type:"]) {
    assert.ok(report.includes("`" + line) || report.includes('"' + line), `report must print ${line}`);
  }
  assert.ok(/px\/unit/.test(report), "the view line must carry the zoom in px/unit");
  assert.ok(/Limits: not set/.test(report), "an unset LIMITS must say so, not print zeroes");
  assert.ok(/Extents: nothing drawn/.test(report), "an empty drawing must say the extents are empty");
});

t("the report counts entities by type and lists them", () => {
  assert.ok(/byType\.set\(e\.type/.test(report), "must tally entity types");
  assert.ok(/types\.slice\(0, 20\)/.test(report), "and list the top 20");
});

t("the report is a pure formatter - it changes nothing and reads no viewer state", () => {
  for (const forbidden of ["ents.push", "ents.splice", "ents =", "doc.layers.push", "logCmd", "document.", "window.", "sel.add"]) {
    assert.ok(!report.includes(forbidden), `statusReport must not touch ${forbidden}`);
  }
});

t("STATUS with no drawing says so instead of throwing", () => {
  assert.ok(/if \(!doc\) return "No drawing loaded\.";/.test(report), "must guard the no-drawing case");
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
