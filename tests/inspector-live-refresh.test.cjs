// Inspector live refresh: the point inspector's report must update as
// the user types X/Y/Z, not only when the "Inspect" button is clicked.
// The live check on merged main 1d2310a found the report stayed at
// 0.000 after typing, and only recomputed on Inspect. The behaviour is
// a static wiring concern in openPointInspectorDialog()
// (src/modules/gis/point-coordinate-ui.ts), so this file checks the
// source the way the georef-command test does, instead of booting the
// app: no DOM, OBC or Three.js needed.
// Follows the repo test pattern: assert, print PASS/FAIL, exit non-zero
// on failure.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const ui = read("src/modules/gis/point-coordinate-ui.ts");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

// The dialog function, for order checks below.
const fn = ui.slice(ui.indexOf("export function openPointInspectorDialog"));

t("X, Y and Z inputs each have a live 'input' listener", () => {
  for (const id of ["pc-x", "pc-y", "pc-z"]) {
    assert.match(fn, new RegExp(`querySelector\\("#${id}"\\)!\\.addEventListener\\("input", live\\)`),
      `${id} has no live input listener`);
  }
});

t("the live listeners recompute the report without applying the WKT box", () => {
  assert.match(fn, /const live = \(\) => inspect\(false\);/);
});

t("the WKT box is applied on change (blur) and on Inspect, not on every keystroke", () => {
  assert.match(fn, /querySelector\("#pc-wkt"\)!\.addEventListener\("change", \(\) => inspect\(true\)\)/);
  assert.doesNotMatch(fn, /querySelector\("#pc-wkt"\)!\.addEventListener\("input"/,
    "WKT on input would throw on every half-typed keystroke");
});

t("the Inspect button still applies the WKT box and recomputes", () => {
  assert.match(fn, /querySelector\("#pc-inspect"\)!\.addEventListener\("click", \(\) => inspect\(true\)\)/);
});

t("a WKT parse failure never returns early: the point report still recomputes", () => {
  const setIdx = fn.indexOf("setCrsWkt(wkt || undefined)");
  const pointIdx = fn.indexOf("inspectPoint(setupFromLiveState(), point)");
  assert.ok(setIdx > 0 && pointIdx > setIdx, "inspect() no longer reads the WKT box then the point");
  const between = fn.slice(setIdx, pointIdx);
  assert.doesNotMatch(between, /\breturn;/, "inspect() still returns early on a WKT failure");
  assert.match(between, /wktError =/, "a WKT failure is not captured separately from the point error");
});

t("a WKT error survives a live X/Y/Z refresh until the WKT box applies cleanly", () => {
  const declIdx = fn.indexOf("let wktError");
  const inspectIdx = fn.indexOf("const inspect = ");
  assert.ok(declIdx > 0 && declIdx < inspectIdx, "wktError is not held in the closure outside inspect()");
  assert.match(fn, /wktError = null;/, "a successful WKT apply does not clear the stored error");
});

t("a bad point keeps the last good report visible and only sets the error line", () => {
  assert.doesNotMatch(fn, /report\.textContent = ""/, "something clears the report on error");
  const catchIdx = fn.indexOf("} catch (e) {\n        // Keep the last good report visible");
  assert.ok(catchIdx > 0, "the point-error catch does not say it keeps the last good report");
});

console.log(`  ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
