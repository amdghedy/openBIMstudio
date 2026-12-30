/**
 * tests/wall-endpoints-properties.test.cjs
 *
 * A wall's own coordinates have to be readable from the Properties panel.
 *
 * The panel showed thickness, height, length, face area and volume but never
 * where the wall runs, so a check that depends on a coordinate - whether this
 * wall face sits 0.1275 m inside that one - could not be made through the UI
 * at all. The wall schema now carries read-only Start and End (X, Y, Z) rows,
 * with Y as elevation, printed through one formatter.
 */
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-wall-endpoints-"));
try {
  execSync(
    'npx tsc src/features/property-schema.ts --outDir "' + out +
      '" --module commonjs --target es2020 --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const schema = require(path.join(out, "features/property-schema.js"));
  const wall = schema.getSchema("wall");
  const fields = (wall && (wall.fields || wall)) || [];
  const byKey = new Map(fields.map((f) => [f.key, f]));

  test("a wall's Properties schema carries Start and End coordinates", () => {
    assert.ok(byKey.has("startPoint"), "Start (X, Y, Z) row exists");
    assert.ok(byKey.has("endPoint"), "End (X, Y, Z) row exists");
    assert.equal(byKey.get("startPoint").readOnly, true, "Start is read-only");
    assert.equal(byKey.get("endPoint").readOnly, true, "End is read-only");
  });

  test("the rows print the wall's own ends, with Y as elevation", () => {
    const el = { params: { start: [3.6, 0], end: [8.4, 6], elevation: 0, endElevation: 3 } };
    assert.equal(byKey.get("startPoint").compute(el), "3.600, 0.000, 0.000");
    assert.equal(byKey.get("endPoint").compute(el), "8.400, 3.000, 6.000");
  });

  test("a level run prints one elevation for both ends", () => {
    const el = { params: { start: [0, 0], end: [12, 0], elevation: 2.75 } };
    assert.equal(byKey.get("startPoint").compute(el), "0.000, 2.750, 0.000");
    assert.equal(byKey.get("endPoint").compute(el), "12.000, 2.750, 0.000");
  });

  test("an element with no plan ends says nothing rather than zero", () => {
    assert.equal(byKey.get("startPoint").compute({ params: {} }), null);
    assert.equal(schema.pointText(undefined, 0), null);
    assert.equal(schema.pointText([0, 0], undefined), "0.000, —, 0.000", "a missing elevation is a dash, not a fake zero");
  });
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

test("the panel says 'not computed' for a read-only text row it cannot fill", () => {
  const palette = read("src/features/property-palette.ts");
  const textCase = palette.slice(palette.indexOf('case "text": {'));
  assert.ok(textCase.slice(0, 1200).includes('none.textContent = "not computed"'),
    "an empty read-only text row prints 'not computed' instead of a blank box");
});

console.log(`\nwall-endpoints-properties: ${passed} passed`);
