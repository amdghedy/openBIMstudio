// View-filter rules (VG "Filters" tab): a matching rule hides or halftones elements by parameter value — plan resolver path.
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "vfr-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
const run = (strict) => execSync(`npx tsc src/modules/view-templates/vg-apply.ts src/modules/view-templates/category-map.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${strict ? " --strict" : ""}${flag}`, { stdio: "pipe", cwd: root });
try { run(true); } catch { run(false); }
const find = (n) => { const w = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = w(p); if (r) return r; } else if (f.name === n) return p; } }; return w(out); };
const V = require(find("vg-apply.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const vg = (filters) => ({ categoryOverrides: {}, filters, showAnnotations: true, showModel: true, detailLevel: "medium", modelDisplay: "shaded" });
const rule = (o) => ({ id: "r", name: "r", category: "All", parameter: "FireRating", operator: "equals", value: "2h", hide: false, enabled: true, ...o });
const wall = (params, extra) => ({ id: "w", type: "wall", params, ...extra });

t("hide rule hides matching elements only", () => {
  const g = vg([rule({ hide: true })]);
  assert.equal(V.resolveElementVisibility(wall({ FireRating: "2h" }), g).visible, false);
  assert.equal(V.resolveElementVisibility(wall({ FireRating: "1h" }), g).visible, true);
  assert.equal(V.resolveElementVisibility(wall({}), g).visible, true);
});
t("halftone override applies on match; transparent is carried", () => {
  const g = vg([rule({ override: { halftone: true, transparent: true } })]);
  const r = V.resolveElementVisibility(wall({ FireRating: "2h" }), g);
  assert.equal(r.visible, true); assert.equal(r.halftone, true); assert.equal(r.transparent, true);
  assert.equal(V.resolveElementVisibility(wall({ FireRating: "1h" }), g).halftone, false);
});
t("parameter lookup: properties, params, top-level; case-insensitive", () => {
  const g = vg([rule({ parameter: "firerating", hide: true })]);
  assert.equal(V.resolveElementVisibility({ id: "a", type: "wall", properties: { FireRating: "2h" } }, g).visible, false);
  assert.equal(V.resolveElementVisibility({ id: "a", type: "wall", params: { FIRERATING: "2h" } }, g).visible, false);
  assert.equal(V.resolveElementVisibility({ id: "a", type: "wall", FireRating: "2h" }, g).visible, false);
});
t("category scoping: rule for Doors never touches walls", () => {
  const g = vg([rule({ category: "Doors", hide: true })]);
  assert.equal(V.resolveElementVisibility(wall({ FireRating: "2h" }), g).visible, true);
  assert.equal(V.resolveElementVisibility({ id: "d", type: "door", params: { FireRating: "2h" } }, g).visible, false);
});
t("operators: notEquals, contains, greater, less, exists", () => {
  const hid = (r, p) => V.resolveElementVisibility(wall(p), vg([rule({ hide: true, ...r })])).visible === false;
  assert.ok(hid({ operator: "notEquals", value: "1h" }, { FireRating: "2h" }));
  assert.ok(!hid({ operator: "notEquals", value: "2h" }, { FireRating: "2H" }));
  assert.ok(hid({ operator: "contains", value: "fire" }, { FireRating: "Firewall" }));
  assert.ok(hid({ parameter: "Height", operator: "greater", value: 3 }, { Height: 3.5 }));
  assert.ok(!hid({ parameter: "Height", operator: "greater", value: 3 }, { Height: 3 }));
  assert.ok(hid({ parameter: "Height", operator: "less", value: 3 }, { Height: "2.5" }));
  assert.ok(!hid({ parameter: "Height", operator: "greater", value: 3 }, { Height: "tall" }), "non-numeric never matches");
  assert.ok(hid({ operator: "exists" }, { FireRating: "x" }));
  assert.ok(!hid({ operator: "exists" }, { FireRating: "" }));
});
t("numeric equals tolerates formatting (3 vs 3.0)", () => {
  assert.equal(V.resolveElementVisibility(wall({ Height: 3 }), vg([rule({ parameter: "Height", value: "3.0", hide: true })])).visible, false);
});
t("disabled rules and missing parameters never match", () => {
  assert.equal(V.resolveElementVisibility(wall({ FireRating: "2h" }), vg([rule({ hide: true, enabled: false })])).visible, true);
  assert.equal(V.resolveElementVisibility(wall({}), vg([rule({ operator: "notEquals", value: "1h", hide: true })])).visible, true);
});
t("category visibility still wins; no filters = unchanged behaviour", () => {
  const g = vg([]); g.categoryOverrides = { Walls: { visible: false, halftone: false, transparent: false } };
  assert.equal(V.resolveElementVisibility(wall({}), g).visible, false);
  const r = V.resolveElementVisibility(wall({}), vg([]));
  assert.deepEqual(r, { visible: true, halftone: false });
});
t("hostile input never throws", () => {
  const g = vg([rule({ parameter: "", hide: true }), { id: "x" }, null]);
  assert.doesNotThrow(() => V.resolveElementVisibility({ id: "z", type: "wall", params: null, properties: null }, g));
});
console.log(`view-filter-rules: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
