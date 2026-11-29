/**
 * External round-trip gate for the *authored* IFC writer.
 *
 * Every other authored-export test in this repository reads files back
 * with code from THIS repository (the STEP assertions in
 * tests/ifc.test.cjs, or the in-repo semantic parser in
 * tests/ifc-roundtrip-compare.test.cjs). That proves internal coherence
 * only. This test is different: it exports with the platform's own
 * writer and validates through IfcOpenShell
 * (https://ifcopenshell.org), an independent IFC implementation that
 * shares no code with the writer, its in-repo parser, or web-ifc.
 *
 * What passing means (see scripts/validate_authored_ifc_export.py):
 *   - the exported file parses as IFC4 (and, separately, as IFC2X3)
 *     in a third-party reader;
 *   - every expected entity is present in the expected count, with
 *     the schema-mapped class (IfcWall / IfcWallStandardCase,
 *     IfcDuctSegment / IfcFlowSegment, ...);
 *   - every product has a valid 22-char GlobalId, a valid placement,
 *     exactly one storey containment, and a Body representation the
 *     IfcOpenShell geometry kernel can build a shape from.
 *
 * What passing does NOT mean (honesty rules):
 *   - it is NOT proof that a desktop BIM tool (Revit/ArchiCAD/etc.)
 *     opens these files — no desktop tool was run here;
 *   - it does NOT validate IFC4.3 — the authored writer targets
 *     IFC4 / IFC2X3 only (see docs/IFC_COMPATIBILITY_MATRIX.md).
 *
 * Runs IfcOpenShell via scripts/validate_authored_ifc_export.py. Skips
 * (exit 0) when python3/ifcopenshell is unavailable; CI installs it
 * (see .github/workflows/unit-tests.yml, next to the ezdxf install).
 * To run it locally: pip install ifcopenshell
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const { execSync, spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const VALIDATOR = path.join(root, "scripts", "validate_authored_ifc_export.py");

// 0. IfcOpenShell available? (pip install ifcopenshell). CI installs it; local dev may not.
const probe = spawnSync("python3", ["-c", "import ifcopenshell"], { encoding: "utf8" });
if (probe.status !== 0) {
  console.log(
    "SKIP: python3 ifcopenshell not available - the independent authored-IFC " +
    "validation needs `pip install ifcopenshell` (CI installs it; see " +
    ".github/workflows/unit-tests.yml). No external round-trip claim is made.",
  );
  process.exit(0);
}

const out = fs.mkdtempSync(path.join(root, ".authored-ifc-external-test-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
const cleanup = () => fs.rmSync(out, { recursive: true, force: true });

const levels = [
  { id: "L0", name: "Ground", elevation: 0 },
  { id: "L1", name: "First", elevation: 3 },
];
const MODEL = [
  { id: "w1", type: "wall", name: "Wall A", params: { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2, elevation: 0 }, levelId: "L0", properties: { material: "Brick" } },
  { id: "w2", type: "wall", name: "Wall B", params: { start: [6, 0], end: [6, 4], height: 3, thickness: 0.2, elevation: 0 }, levelId: "L0" },
  { id: "d1", type: "door", name: "Door 1", hostId: "w1", params: { width: 0.9, height: 2.1, thickness: 0.2, elevation: 0, offsetAlongHost: 2, sillHeight: 0 } },
  { id: "s1", type: "slab", name: "Floor", params: { polygon: [[0, 0], [6, 0], [6, 4], [0, 4]], height: 0.2, thickness: 0.2, elevation: -0.2 }, levelId: "L0" },
  { id: "c1", type: "column", name: "Column 1", params: { point: [3, 2], height: 3, thickness: 0.3, depth: 0.3, elevation: 0 }, levelId: "L0" },
  { id: "du1", type: "duct", name: "Duct 1", params: { start: [0, 3], end: [6, 3], height: 3, thickness: 0.4, depth: 0.25, elevation: 2.9 }, levelId: "L0" },
  { id: "p1", type: "pipe", name: "Pipe 1", params: { start: [0, 1], end: [6, 1], height: 0.1, thickness: 0.1, elevation: 2.5 }, levelId: "L0" },
];
const OPTS = { levels, projectName: "Authored External", projectId: "authored-external", timestamp: "2026-11-15T00:00:00Z" };

function runValidator(ifcPath, schema, expect) {
  const expectPath = path.join(out, `expect-${schema}.json`);
  fs.writeFileSync(expectPath, JSON.stringify(expect));
  const run = spawnSync(
    "python3",
    [VALIDATOR, ifcPath, "--schema", schema, "--expect", expectPath],
    { encoding: "utf8" },
  );
  assert.ok(run.stdout, "validator produced output");
  if (!run.stdout) console.error("validator stderr:", run.stderr);
  let result;
  try {
    result = JSON.parse(run.stdout);
  } catch {
    console.error(run.stdout, run.stderr);
    assert.fail("validator output was not JSON");
  }
  assert.strictEqual(result.schema, schema, `independent reader sees ${schema}`);
  assert.ok(result.validator.startsWith("IfcOpenShell "), `validated by ${result.validator}`);
  assert.deepStrictEqual(result.errors, [], `independent validation errors: ${JSON.stringify(result.errors)}`);
  assert.strictEqual(run.status, 0, "validator exit code 0");
  return result;
}

try {
  execSync(
    `npx tsc --rootDir src --outDir ${out} --module commonjs --moduleResolution node --target es2020 --skipLibCheck --ignoreDeprecations 5.0 src/modules/bim-gaps/authored-ifc.ts`,
    { cwd: root, stdio: "pipe" },
  );
  const { exportAuthoredToIfc } = require(path.join(out, "modules/bim-gaps/authored-ifc.js"));

  // 1. IFC4 export, validated externally.
  const r4 = exportAuthoredToIfc(MODEL, { ...OPTS, schema: "IFC4" });
  assert.strictEqual(r4.stats.elements, 7, "writer reports 7 elements");
  const ifc4Path = path.join(out, "authored.ifc");
  fs.writeFileSync(ifc4Path, r4.text);
  const v4 = runValidator(ifc4Path, "IFC4", {
    IfcWall: 2, IfcDoor: 1, IfcSlab: 1, IfcColumn: 1,
    IfcDuctSegment: 1, IfcPipeSegment: 1, IfcOpeningElement: 1,
  });
  assert.strictEqual(v4.counts.IfcWall, 2, "independent reader finds 2 walls");
  assert.strictEqual(v4.counts.IfcOpeningElement, 1, "independent reader finds the door opening");
  // totalElements also counts the spatial skeleton (Project/Site/
  // Building/2 storeys), so the authored-product total is checked
  // via the non-spatial filter below, not via totalElements.
  // Spatial elements (Project/Site/Building/Storey) are also IfcProducts
  // in the validator's count, but they carry no Body/psets — the
  // shape/pset assertions below apply to the 8 authored elements only.
  const authored4 = v4.elements.filter((e) => !e.spatial);
  assert.strictEqual(authored4.length, 8, "8 non-spatial authored products");
  for (const el of authored4) {
    assert.strictEqual(el.shapeOk, true, `${el.type} ${el.name}: IfcOpenShell geometry kernel builds a shape (shapeError: ${el.shapeError})`);
    // Openings carry no property sets in the authored writer — they
    // are hosted voids, not products with psets.
    if (el.type !== "IfcOpeningElement") {
      assert.ok(el.propertySets.length > 0, `${el.type} ${el.name}: at least one pset attached`);
    }
  }

  // 2. IFC2X3 export, validated externally — same model, mapped classes.
  const r23 = exportAuthoredToIfc(MODEL, { ...OPTS, schema: "IFC2X3" });
  const ifc23Path = path.join(out, "authored-2x3.ifc");
  fs.writeFileSync(ifc23Path, r23.text);
  const v23 = runValidator(ifc23Path, "IFC2X3", {
    IfcWallStandardCase: 2, IfcDoor: 1, IfcSlab: 1, IfcColumn: 1,
    IfcFlowSegment: 2, IfcOpeningElement: 1,
  });
  assert.strictEqual(v23.counts.IfcWallStandardCase, 2, "independent reader finds 2 walls in IFC2X3");
  assert.strictEqual(v23.elements.filter((e) => !e.spatial).length, 8, "8 non-spatial authored products in IFC2X3");
  // The IFC2X3 mapping is lossy by design: duct + pipe collapse to
  // IfcFlowSegment. The gate pins that loss so it cannot grow silently.
  assert.strictEqual(v23.counts.IfcFlowSegment, 2, "duct and pipe both become IfcFlowSegment in IFC2X3");
  assert.strictEqual(v23.counts.IfcDuctSegment || 0, 0, "no IfcDuctSegment in IFC2X3");
  assert.strictEqual(v23.counts.IfcPipeSegment || 0, 0, "no IfcPipeSegment in IFC2X3");

  // 3. GlobalIds are deterministic across the two schemas.
  const byName = (v) => new Map(v.elements.map((e) => [e.name, e.globalId]));
  const g4 = byName(v4), g23 = byName(v23);
  for (const [name, gid] of g4) {
    assert.strictEqual(g23.get(name), gid, `${name}: same GlobalId in IFC4 and IFC2X3`);
  }

  console.log(
    `ifc-authored-external-roundtrip.test.cjs: ok (${v4.validator}, IFC4 8 products + ` +
    `IFC2X3 8 products, all placements/containments/psets verified, all kernel shapes built)`,
  );
  cleanup();
} catch (e) {
  cleanup();
  console.error(e);
  process.exit(1);
}
