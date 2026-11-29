/**
 * IFC4 schema-coverage gate (P0-01).
 *
 * The per-entity corpus report is per-file evidence — which products in
 * which files were preserved / transformed / unsupported. It is NOT
 * schema coverage, and this test forbids presenting it as such. Real
 * schema coverage lives in docs/ifc-schema-coverage.json, generated
 * from the whole IFC4 schema by scripts/generate-ifc-schema-coverage.py
 * (IfcOpenShell schema_by_name("IFC4"): 776 entities, 123 abstract,
 * 653 concrete) with the supported sets derived from the writers'
 * source, not hand-typed.
 *
 * This test runs without IfcOpenShell: it checks the checked-in JSON
 * for internal consistency and pins the headline counts and the
 * spot-checks that would catch silent over-claiming. Regenerate the
 * JSON with: python3 scripts/generate-ifc-schema-coverage.py
 * (requires: pip install ifcopenshell).
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..");
const doc = JSON.parse(fs.readFileSync(path.join(root, "docs/ifc-schema-coverage.json"), "utf8"));
const matrix = fs.readFileSync(path.join(root, "docs/IFC_COMPATIBILITY_MATRIX.md"), "utf8");

let n = 0;
const t = (label, fn) => { n++; fn(); console.log(`  ok ${n} — ${label}`); };

t("schema is IFC4 with 776 entities (123 abstract, 653 concrete)", () => {
  assert.strictEqual(doc.schema, "IFC4");
  assert.strictEqual(doc.entities.length, 776);
  assert.strictEqual(doc.scope.totalEntities, 776);
  assert.strictEqual(doc.scope.abstractEntities, 123);
  assert.strictEqual(doc.scope.concreteEntities, 653);
  assert.strictEqual(doc.scope.concreteRelationships, 42);
});

t("counts sum to the concrete entity total in every column", () => {
  for (const col of ["read", "authoredWrite", "twinWrite"]) {
    const c = doc.counts[col];
    assert.strictEqual(c.full + c.partial + c.unsupported, 653, col);
  }
  const r = doc.counts.relationships;
  assert.strictEqual(r.total, 42);
  for (const col of ["read", "authoredWrite", "twinWrite"]) {
    assert.strictEqual(r[col].full + r[col].partial + r[col].unsupported, 42, `relationships ${col}`);
  }
});

t("headline counts are the honest ones (most of the schema is unsupported on write)", () => {
  // Read: most entities are merely decoded, not proven as FRAG products.
  assert.deepStrictEqual(doc.counts.read, { full: 41, partial: 609, unsupported: 3 });
  // Authored write: a small typed writer, not schema support.
  assert.deepStrictEqual(doc.counts.authoredWrite, { full: 69, partial: 5, unsupported: 579 });
  // Twin write: 18 typed entities + 4 spatial skeleton + 3 relationships.
  assert.deepStrictEqual(doc.counts.twinWrite, { full: 25, partial: 10, unsupported: 618 });
  assert.deepStrictEqual(doc.counts.relationships.authoredWrite, { full: 7, partial: 1, unsupported: 34 });
  assert.deepStrictEqual(doc.counts.relationships.twinWrite, { full: 3, partial: 0, unsupported: 39 });
});

const byName = new Map(doc.entities.map((e) => [e.entity, e]));

t("spot checks: proven products are full on read", () => {
  for (const name of ["IfcWall", "IfcSlab", "IfcColumn", "IfcDoor", "IfcFlowSegment", "IfcSpace"]) {
    assert.strictEqual(byName.get(name).read, "full", name);
  }
  // Seen in the corpus and preserved 0 times: genuinely unsupported on read.
  assert.strictEqual(byName.get("IfcSanitaryTerminal").read, "unsupported");
  assert.strictEqual(byName.get("IfcGrid").read, "unsupported");
  assert.strictEqual(byName.get("IfcFurniture").read, "unsupported");
});

t("spot checks: mapped forms are partial, never full, on write", () => {
  // IFC2X3-only mappings in the authored writer.
  assert.strictEqual(byName.get("IfcWallStandardCase").authoredWrite, "partial");
  assert.strictEqual(byName.get("IfcFlowSegment").authoredWrite, "partial");
  assert.strictEqual(byName.get("IfcRoof").authoredWrite, "partial");
  // Twin aliases.
  assert.strictEqual(byName.get("IfcWallStandardCase").twinWrite, "partial");
  assert.strictEqual(byName.get("IfcStairFlight").twinWrite, "partial");
});

t("spot checks: twin typed set is exactly the 18-entity map + spatial skeleton", () => {
  const twinSrc = fs.readFileSync(path.join(root, "src/modules/export/native-twin-ifc.ts"), "utf8");
  const mapBlock = twinSrc.match(/NATIVE_IFC_ENTITY_MAP[^=]*=\s*\{([\s\S]*?)\n\};/)[1];
  const mapKeys = [...mapBlock.matchAll(/^\s+(Ifc[A-Za-z0-9]+)\s*:/gm)].map((m) => m[1]);
  assert.strictEqual(mapKeys.length, 18, "twin map has 18 typed entities");
  for (const name of mapKeys) {
    assert.strictEqual(byName.get(name).twinWrite, "full", name);
  }
  for (const name of ["IfcProject", "IfcSite", "IfcBuilding", "IfcBuildingStorey"]) {
    assert.strictEqual(byName.get(name).twinWrite, "full", `${name} (spatial skeleton)`);
  }
  // Everything else a twin carries becomes a proxy.
  assert.strictEqual(byName.get("IfcSpace").twinWrite, "unsupported");
  assert.strictEqual(byName.get("IfcSanitaryTerminal").twinWrite, "unsupported");
});

t("spot checks: relationships are mostly unsupported on write", () => {
  assert.strictEqual(byName.get("IfcRelAggregates").authoredWrite, "full");
  assert.strictEqual(byName.get("IfcRelAggregates").twinWrite, "full");
  assert.strictEqual(byName.get("IfcRelDefinesByType").authoredWrite, "partial");
  // MEP topology does not survive an authored round-trip.
  assert.strictEqual(byName.get("IfcRelConnectsPorts").authoredWrite, "unsupported");
  assert.strictEqual(byName.get("IfcRelConnectsPorts").twinWrite, "unsupported");
  assert.strictEqual(byName.get("IfcRelConnectsPorts").read, "full");
});

t("abstract entities are n/a everywhere, never counted as support", () => {
  for (const e of doc.entities.filter((x) => x.abstract)) {
    assert.strictEqual(e.read, "n/a", e.entity);
    assert.strictEqual(e.authoredWrite, "n/a", e.entity);
    assert.strictEqual(e.twinWrite, "n/a", e.entity);
  }
  // IFC4x3-only entities are out of scope for an IFC4 table.
  assert.strictEqual(byName.get("IfcFacility"), undefined);
});

t("every row carries evidence for every non-n/a column", () => {
  for (const e of doc.entities) {
    if (e.abstract) continue;
    for (const col of ["read", "authoredWrite", "twinWrite"]) {
      assert.ok(e.evidence[col] && e.evidence[col].length > 0, `${e.entity}.${col}`);
    }
  }
});

t("matrix labels the corpus as per-file evidence, not schema coverage", () => {
  assert.match(matrix, /per-file/i, "matrix must say the corpus report is per-file");
  assert.match(matrix, /ifc-schema-coverage\.json/, "matrix must link the schema-coverage table");
  assert.match(matrix, /653 concrete/, "matrix must quote the concrete-entity count");
  assert.match(matrix, /579/, "matrix must quote the authored-write unsupported count");
  assert.match(matrix, /must never be quoted as schema coverage/, "matrix must forbid quoting the per-file figure as schema coverage");
  assert.doesNotMatch(matrix, /95\.0% schema coverage/i, "no per-file percentage presented as schema coverage");
});

t("matrix states the FRAG-path unit gap explicitly", () => {
  assert.match(matrix, /getItemsData/i);
  assert.match(matrix, /not (yet )?unit-converted/i);
});

console.log(`ifc-schema-coverage.test.cjs: ok (${n} checks, ${doc.entities.length} IFC4 entities)`);
