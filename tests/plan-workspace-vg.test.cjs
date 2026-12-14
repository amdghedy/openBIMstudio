/**
 * The plan workspace draws the view the sheet draws.
 *
 * View Graphics (category visibility, halftone, line/surface colour, line
 * weight, and the cut-as-projection column) reached the sheet and the Views
 * panel, because modules/views/generators/plan.ts passes a visibility resolver
 * into the plan generator. The workspace never passed one, so a wall whose
 * category was set to Projection kept drawing cut with poche in the workspace
 * while the sheet drew it dashed - the served build showed exactly that.
 *
 * These are source pins: the workspace must resolve the view's VG and pass it
 * to every plan generation it runs.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const panel = fs.readFileSync(path.join(root, "src/features/plan-view-panel.ts"), "utf8");
const sheet = fs.readFileSync(path.join(root, "src/modules/views/generators/plan.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

t("the workspace builds a visibility resolver from the view's effective VG", () => {
  assert.ok(panel.includes("function planVisibilityFor(viewId: string): PlanVisibility | undefined"), "planVisibilityFor must exist");
  assert.ok(panel.includes("viewTemplatesStore.getEffectiveVg(viewId, def?.templateId ?? null)"), "it must read the view's effective VG");
  assert.ok(panel.includes("resolveElementVisibility(el, vg,"), "it must resolve per element");
});

t("the cut-as-projection column reaches the workspace", () => {
  assert.ok(panel.includes('cut: (el: AuthoredElement) => res(el).cut !== "projection"'), "the resolver must answer the cut question");
  assert.ok(sheet.includes("cut:"), "the sheet resolver answers it too, so both surfaces agree");
});

t("every plan generation in the workspace passes it", () => {
  const calls = panel.match(/generatePlanView\(\{/g) ?? [];
  const withVg = panel.match(/visibility: planVisibilityFor\(currentPlanCropViewId\(\)\)/g) ?? [];
  assert.ok(calls.length >= 2, `expected at least two generation sites, found ${calls.length}`);
  assert.strictEqual(withVg.length, 2, `both generation sites must pass the view's VG (found ${withVg.length})`);
});

t("with no template the resolver is the default: everything visible, nothing halftone", () => {
  const vg = fs.readFileSync(path.join(root, "src/modules/view-templates/vg-apply.ts"), "utf8");
  assert.ok(vg.includes("if (!vg.showModel) return { visible: false, halftone: false };"), "a missing model flag hides everything");
  assert.ok(/return \{\s*visible: true,\s*halftone: !!ov\?\.halftone \|\| fx\.halftone,/.test(vg), "no override means visible and not halftone");
});

console.log(`\nplan-workspace-vg: ${pass} passed, ${fail} failed`);
