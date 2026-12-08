// The central model synced 18 geometric fields only: a wall's layer definition, material, mark, comments and
// fire rating stayed on one machine. They now sync as `prop:<key>` fields (primitives only, allowlisted).
const { execSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "collab-props-"));
execSync(`npx tsc src/modules/collaboration/central-binding.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit", cwd: root });
const find = (n) => { const w = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(path.join(d, e.name)) : [path.join(d, e.name)]); return w(out).find((f) => f.endsWith(n)); };
const { elementToCentralFields, diffFields, isSyncedField, SYNC_PROPERTY_KEYS } = require(find("central-binding.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const LAYERS = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";
const wall = (properties) => ({ id: "w1", type: "wall", name: "W", params: { height: 3, thickness: 0.255 }, properties });

t("allowlisted primitive properties become prop:<key> fields next to the params", () => {
  const f = elementToCentralFields(wall({ layers: LAYERS, Mark: "W-01", fireRating: 60, comments: "x" }));
  assert.strictEqual(f["prop:layers"], LAYERS);
  assert.strictEqual(f["prop:Mark"], "W-01");
  assert.strictEqual(f["prop:fireRating"], 60);
  assert.strictEqual(f.height, 3);
});

t("non-allowlisted, non-primitive and absent properties never leave the machine", () => {
  const f = elementToCentralFields(wall({ forceParametricSolid: true, splitFrom: "a", material: { id: 1 }, editMode: "sweep" }));
  assert.deepStrictEqual(Object.keys(f).filter((k) => k.startsWith("prop:")), []);
});

t("a changed layer string is a diff; an unchanged one is not; unknown prop fields are ignored", () => {
  const local = elementToCentralFields(wall({ layers: LAYERS }));
  const central = { ...local, "prop:layers": "Core 0.3|#999999", "prop:evil": "x", "evil": 1 };
  const d = diffFields(local, central);
  assert.deepStrictEqual(d, { "prop:layers": "Core 0.3|#999999" });
  assert.deepStrictEqual(diffFields(local, { ...local }), {});
});

t("isSyncedField accepts root, params and allowlisted props only", () => {
  for (const k of ["type", "name", "hostId", "height", "start", "prop:layers", "prop:Mark"]) assert.ok(isSyncedField(k), k);
  for (const k of ["prop:splitFrom", "prop:", "layers", "properties", "length", "__proto__"]) assert.ok(!isSyncedField(k), k);
});

t("a property cleared on the other side (null) matches a local element that no longer has it", () => {
  const local = elementToCentralFields(wall({}));
  assert.deepStrictEqual(diffFields(local, { ...local, "prop:Mark": null }), {});
  assert.deepStrictEqual(diffFields(elementToCentralFields(wall({ Mark: "A" })), { ...local, "prop:Mark": null }), { "prop:Mark": null });
});

t("the allowlist is the documented set", () => {
  assert.deepStrictEqual([...SYNC_PROPERTY_KEYS], ["layers", "material", "Mark", "mark", "comments", "fireRating"]);
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
