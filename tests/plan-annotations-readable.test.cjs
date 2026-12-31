/**
 * A placed tag has to be readable from outside the plan panel.
 *
 * Dimensions were exposed on the feature surface (ctx.features.planDims) but
 * tags, notes and section callouts were not, so nothing - a test, a probe,
 * another panel - could say whether a tag had been placed or what it said. The
 * sheet and the PDF already read these records through planAnnotationSet(); the
 * panel now exposes the same records as plain copies.
 *
 * Run: node tests/plan-annotations-readable.test.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const src = fs.readFileSync(path.join(__dirname, "..", "src/features/plan-view-panel.ts"), "utf8");
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name} :: ${e.message}`); process.exitCode = 1; }
};

const block = () => {
  const at = src.indexOf("(ctx.features as any).planAnnotations = {");
  assert.ok(at > 0, "the panel must expose planAnnotations");
  return src.slice(at, at + 420);
};

t("the plan panel exposes its annotation records", () => {
  const b = block();
  for (const key of ["dims", "tags", "notes", "callouts"]) {
    assert.ok(new RegExp(`\\b${key}: \\(\\) =>`).test(b), `${key} must be readable`);
  }
});

t("it returns copies, not the live arrays", () => {
  const b = block();
  assert.ok(/JSON\.parse\(JSON\.stringify\(planTags\)\)/.test(b), "tags must be copied");
  assert.ok(/JSON\.parse\(JSON\.stringify\(planDims\)\)/.test(b), "dims must be copied");
});

t("it sits beside the planDims accessor, so the panel owns both", () => {
  const a = src.indexOf("(ctx.features as any).planAnnotations = {");
  const b = src.indexOf("(ctx.features as any).planDims = {");
  assert.ok(a > 0 && b > 0, "both accessors exist");
  assert.ok(Math.abs(a - b) < 2000, "they are registered together");
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
