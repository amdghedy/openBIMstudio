/**
 * Plan-fill fixtures — the two files the drawing side needs to be measurable.
 *
 * These fixtures exist for one reason each, and both are easy to destroy by a
 * careless regeneration, so the reason is asserted here rather than left in a
 * commit message:
 *
 *   bare-wall-no-representation.ifc
 *     The element #683 exists for: a wall with a footprint and no declared
 *     height. Every other wall in the corpus carries an extrusion, so the
 *     fallback could not be measured there - #683 was unmeasured, not passed.
 *     If someone gives this wall a representation, #683 goes back to unmeasured
 *     and this test says so.
 *
 *   generated-plan-fill-4800-triangles.ifc
 *     A denominator at scale for the imported-model cut fill: 400 walls, each
 *     an extruded 0.2 x 4 x 3 m rectangle. It must stay generated: the last
 *     test re-runs the generator and compares the bytes with the manifest, so
 *     a hand edit or a drifted generator fails here.
 *
 * Run: npm run test:plan-fill-fixtures
 */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert"), crypto = require("crypto");

const root = path.join(__dirname, "..");
const CORPUS = path.join(root, "tests", "fixtures", "ifc-corpus");
const BARE = path.join(CORPUS, "bare-wall-no-representation.ifc");
const BLOCK = path.join(CORPUS, "generated-plan-fill-4800-triangles.ifc");
const MANIFEST = JSON.parse(fs.readFileSync(path.join(CORPUS, "manifest.json"), "utf8"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const read = (p) => fs.readFileSync(p, "utf8");
const countOf = (text, type) => (text.match(new RegExp("=" + type + "\\(", "g")) || []).length;

// ── the bare wall ────────────────────────────────────────────────────────
const bare = read(BARE);

t("bare wall: exactly one IfcWall", () => {
  assert.strictEqual(countOf(bare, "IFCWALL"), 1, "one IFCWALL");
});

t("bare wall: no representation (the whole point of the fixture)", () => {
  const line = bare.split("\n").find((l) => l.includes("=IFCWALL("));
  // IFCWALL(GlobalId, OwnerHistory, Name, Description, ObjectType,
  //         ObjectPlacement, Representation, Tag, PredefinedType)
  const args = line.slice(line.indexOf("(") + 1, line.lastIndexOf(")")).split(",");
  assert.strictEqual(args[6], "$", `Representation must be $, got ${args[6]}`);
});

t("bare wall: no style, no material, no property set", () => {
  for (const type of ["IFCSTYLEDITEM", "IFCSURFACESTYLE", "IFCMATERIAL", "IFCPROPERTYSET", "IFCELEMENTQUANTITY"]) {
    assert.strictEqual(countOf(bare, type), 0, `${type} must not appear`);
  }
});

t("bare wall: it is contained in the storey, so a viewer finds it", () => {
  assert.strictEqual(countOf(bare, "IFCRELCONTAINEDINSPATIALSTRUCTURE"), 1, "containment rel");
});

// ── the generated block ──────────────────────────────────────────────────
const block = read(BLOCK);

t("block: 400 IfcWall", () => {
  assert.strictEqual(countOf(block, "IFCWALL"), 400, "400 walls");
});

t("block: every wall carries its own extruded solid", () => {
  assert.strictEqual(countOf(block, "IFCEXTRUDEDAREASOLID"), 400, "one solid per wall");
  assert.strictEqual(countOf(block, "IFCRECTANGLEPROFILEDEF"), 400, "one profile per wall");
  assert.strictEqual(countOf(block, "IFCPRODUCTDEFINITIONSHAPE"), 400, "one shape per wall");
});

t("block: no styles, so the fill is measured on geometry alone", () => {
  for (const type of ["IFCSTYLEDITEM", "IFCSURFACESTYLE", "IFCMATERIAL"]) {
    assert.strictEqual(countOf(block, type), 0, `${type} must not appear`);
  }
});

t("block: all 400 walls are in one containment relationship", () => {
  const line = block.split("\n").find((l) => l.includes("=IFCRELCONTAINEDINSPATIALSTRUCTURE("));
  assert.ok(line, "containment rel exists");
  const args = line.slice(line.indexOf("(") + 1);
  const refs = args.match(/#\d+/g) || [];
  // owner history + 400 walls + the storey
  assert.strictEqual(refs.length, 402, `refs ${refs.length}`);
});

// ── the fixture stays generated ──────────────────────────────────────────
t("generator reproduces the committed bytes (manifest sha256)", () => {
  const before = new Map();
  for (const f of [BARE, BLOCK]) before.set(f, crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex"));
  execSync("node scripts/generate-ifc-plan-fill-fixtures.mjs", { cwd: root, stdio: "pipe" });
  for (const f of [BARE, BLOCK]) {
    const after = crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    assert.strictEqual(after, before.get(f), `${path.basename(f)} changed when regenerated`);
    const entry = MANIFEST.files.find((m) => m.file === path.basename(f));
    assert.ok(entry, `${path.basename(f)} is in the manifest`);
    assert.strictEqual(entry.sha256, after, `${path.basename(f)} manifest sha256 is current`);
    assert.strictEqual(entry.bytes, fs.statSync(f).size, `${path.basename(f)} manifest bytes are current`);
  }
});

console.log(`\nplan-fill-fixtures: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
