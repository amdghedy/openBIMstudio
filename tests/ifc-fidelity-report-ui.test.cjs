/**
 * tests/ifc-fidelity-report-ui.test.cjs
 *
 * Node tests for the per-entity fidelity report UI helpers (#106, X-8,
 * src/modules/ifc-semantics/fidelity-report-view.ts): row filtering and
 * capping for the dialog table, the JSON download name, and the mapping
 * from a native-twin conversion report to export-fidelity sources.
 *
 * The dialog itself is DOM code — covered by the browser spec
 * tests/e2e/ifc-fidelity-report.spec.ts. The report builders are covered
 * by tests/ifc-per-entity-report.test.cjs.
 *
 * Run: `node tests/ifc-fidelity-report-ui.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

let pass = 0, fail = 0;
const t = (n, f) => {
  try { f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-fidelity-ui-"));
execSync(
  `npx tsc src/modules/ifc-semantics/fidelity-report-view.ts --outDir ${out} --rootDir src ` +
  `--module commonjs --target es2020 --lib es2020,dom --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const compiled = path.join(out, "modules", "ifc-semantics", "fidelity-report-view.js");
assert.ok(fs.existsSync(compiled), "expected compiled module at " + compiled);
const M = require(compiled);

/** Minimal report shape: totals + rows (builders fill the rest). */
function fakeReport(rows) {
  const totals = { preserved: 0, transformed: 0, approximated: 0, unsupported: 0, skipped: 0, failed: 0, preservedPct: 0, degradedPct: 0, lostPct: 0 };
  for (const r of rows) totals[r.status]++;
  return {
    kind: "import", fileName: "wall.ifc", totalProducts: rows.length, totals,
    byType: [], rows,
  };
}
const row = (status, extra = {}) => ({
  expressId: 50, globalId: "1VqzM6bXH7ugTO1ZoXRFzr", ifcType: "IfcWall", name: "Wall 1",
  objectType: null, tag: null, status, reasonCodes: [], typeMapping: "typed",
  geometry: "present", placement: "present", propertySets: [], quantitySets: [],
  relationships: [], containedIn: null, notes: [], ...extra,
});

t("nonPreservedRows keeps only degraded + lost rows", () => {
  const r = fakeReport([
    row("preserved"), row("transformed", { reasonCodes: ["TYPE_NORMALISED"] }),
    row("approximated", { reasonCodes: ["GEOMETRY_MISSING"] }),
    row("unsupported", { reasonCodes: ["UNKNOWN_TYPE"] }),
    row("preserved", { expressId: 60 }),
  ]);
  const np = M.nonPreservedRows(r);
  assert.strictEqual(np.length, 3);
  assert.deepStrictEqual(np.map((x) => x.status), ["transformed", "approximated", "unsupported"]);
});

t("visibleReportRows defaults to non-preserved only", () => {
  const r = fakeReport([row("preserved"), row("failed", { reasonCodes: ["INVALID_GLOBALID"] })]);
  const v = M.visibleReportRows(r);
  assert.strictEqual(v.total, 1);
  assert.strictEqual(v.shown, 1);
  assert.strictEqual(v.capped, false);
  assert.strictEqual(v.rows[0].status, "failed");
});

t("visibleReportRows with onlyNonPreserved=false shows everything", () => {
  const r = fakeReport([row("preserved"), row("preserved", { expressId: 60 }), row("failed")]);
  const v = M.visibleReportRows(r, { onlyNonPreserved: false });
  assert.strictEqual(v.total, 3);
  assert.strictEqual(v.shown, 3);
});

t("visibleReportRows caps the DOM and reports it", () => {
  const rows = Array.from({ length: 7 }, (_, i) => row("unsupported", { expressId: 50 + i }));
  const v = M.visibleReportRows(fakeReport(rows), { cap: 3 });
  assert.strictEqual(v.total, 7);
  assert.strictEqual(v.shown, 3);
  assert.strictEqual(v.capped, true);
});

t("visibleReportRows never shows a preserved row under the default filter", () => {
  const rows = Array.from({ length: 5 }, (_, i) => row("preserved", { expressId: 50 + i }));
  const v = M.visibleReportRows(fakeReport(rows));
  assert.strictEqual(v.total, 0);
  assert.strictEqual(v.rows.length, 0);
});

t("fidelityDownloadName replaces the extension with -fidelity-report.json", () => {
  assert.strictEqual(M.fidelityDownloadName("wall.ifc"), "wall-fidelity-report.json");
  assert.strictEqual(M.fidelityDownloadName("openbimstudio-native.ifc"), "openbimstudio-native-fidelity-report.json");
  assert.strictEqual(M.fidelityDownloadName("model"), "model-fidelity-report.json");
});

t("exportSourcesFromConversionElements maps the conversion report", () => {
  const sources = M.exportSourcesFromConversionElements([
    { globalId: "1VqzM6bXH7ugTO1ZoXRFzr", name: "Wall 1", sourceEntity: "Wall", propertySets: ["Pset_WallCommon"], geometry: { triangles: 12 } },
    { globalId: "2VqzM6bXH7ugTO1ZoXRFzs", name: "Slab 1", sourceEntity: null, propertySets: [], geometry: { triangles: 0 } },
    { globalId: "", name: "No id", sourceEntity: "IfcSlab", propertySets: [], geometry: { triangles: 4 } },
  ]);
  assert.strictEqual(sources.length, 3);
  assert.strictEqual(sources[0].sourceType, "Wall");
  assert.strictEqual(sources[0].hasGeometry, true);
  assert.deepStrictEqual(sources[0].propertySets, ["Pset_WallCommon"]);
  assert.strictEqual(sources[1].sourceType, "");
  assert.strictEqual(sources[1].hasGeometry, false);
  assert.strictEqual(sources[2].globalId, null);
  assert.strictEqual(sources[2].hasGeometry, true);
});

t("exportSourcesFromConversionElements copies psets (no shared array)", () => {
  const psets = ["Pset_A"];
  const sources = M.exportSourcesFromConversionElements([
    { globalId: "g", name: "n", sourceEntity: "Wall", propertySets: psets, geometry: { triangles: 1 } },
  ]);
  psets.push("Pset_B");
  assert.deepStrictEqual(sources[0].propertySets, ["Pset_A"]);
});

t("isImportReport / isExportReport discriminate by kind", () => {
  assert.strictEqual(M.isImportReport({ kind: "import" }), true);
  assert.strictEqual(M.isImportReport({ kind: "export" }), false);
  assert.strictEqual(M.isExportReport({ kind: "export" }), true);
  assert.strictEqual(M.isExportReport({ kind: "import" }), false);
});

if (fail) { console.error(`=== ifc fidelity report UI: ${fail} FAILED, ${pass} passed ===`); process.exit(1); }
console.log(`=== ifc fidelity report UI: ${pass} passed ===`);
