// VG Filters tab editor helpers: edited rules must drive the real resolver (hide / halftone / transparent).
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "vfe-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc src/modules/view-templates/filter-edit.ts src/modules/view-templates/vg-apply.ts src/modules/view-templates/category-map.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const E = require(find("filter-edit.js"));
const V = require(find("vg-apply.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const base = { id: "r", name: "New Filter", category: "Walls", parameter: "Type Name", operator: "contains", value: "", hide: true, enabled: true };
const vg = (filters) => ({ categoryOverrides: {}, filters, showAnnotations: true, showModel: true, detailLevel: "medium", modelDisplay: "shaded" });
const wall = (params) => ({ id: "w", type: "wall", params });

t("default action is hide; offered actions are only supported ones", () => {
  assert.equal(E.filterAction(base), "hide");
  // Emphasize joined the list with the Emphasize Doors preset: it lifts the
  // matched elements out of the view instead of dimming everything else.
  assert.deepEqual(E.FILTER_ACTIONS.map((a) => a.id), ["hide", "halftone", "transparent", "emphasize"]);
});
t("edited rule hides only matching elements", () => {
  let r = E.patchFilterRule(base, "parameter", "Mark");
  r = E.patchFilterRule(r, "operator", "equals");
  r = E.patchFilterRule(r, "value", "W-01");
  const g = vg([r]);
  assert.equal(V.resolveElementVisibility(wall({ Mark: "W-01" }), g).visible, false);
  assert.equal(V.resolveElementVisibility(wall({ Mark: "W-02" }), g).visible, true);
});
t("halftone action produces halftone, not hide", () => {
  const r = E.patchFilterRule(E.patchFilterRule(base, "parameter", "Mark"), "action", "halftone");
  assert.equal(r.hide, false); assert.equal(E.filterAction(r), "halftone");
  const res = V.resolveElementVisibility(wall({ Mark: "x" }), vg([r]));
  assert.equal(res.visible, true); assert.equal(res.halftone, true);
});
t("switching back to hide clears the override; invalid operator/action ignored", () => {
  let r = E.patchFilterRule(base, "action", "transparent");
  assert.equal(r.override.transparent, true);
  r = E.patchFilterRule(r, "action", "hide");
  assert.equal(r.hide, true); assert.equal(r.override, undefined);
  assert.equal(E.patchFilterRule(base, "operator", "bogus").operator, "contains");
  assert.equal(E.patchFilterRule(base, "action", "colour"), base);
});
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
