/**
 * tests/import-inventory.test.cjs
 *
 * Unit tests for the deferred import inventory (modules/ifc-semantics/
 * import-inventory.ts): the entity report, the per-entity fidelity pass and
 * the MEP port graph that the importer now builds after the row says done,
 * off the main thread.
 *
 * Approach: bundle the module with the repo's own esbuild to CommonJS in a
 * temp dir, then require() it. No DOM, no worker — the worker only relays this
 * function (see workers/ifc-inventory.worker.ts).
 *
 * Run: `node tests/import-inventory.test.cjs`
 */
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

let pass = 0;
let fail = 0;
function t(name, fn) {
  try {
    fn();
    console.log(`  PASS ${name}`);
    pass++;
  } catch (e) {
    console.error(`  FAIL ${name}`);
    console.error(`    ${e.message}`);
    fail++;
  }
}

const root = path.join(__dirname, "..");
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "inv-")), "inventory.cjs");
execFileSync(
  path.join(root, "node_modules", ".bin", "esbuild"),
  [
    path.join(root, "src/modules/ifc-semantics/import-inventory.ts"),
    "--bundle", "--format=cjs", "--platform=node", "--log-level=error",
    `--outfile=${out}`,
  ],
  { stdio: "inherit" },
);
const { buildImportInventory } = require(out);

function ifc(walls) {
  const L = [];
  let id = 0;
  const n = () => ++id;
  L.push("#" + n() + "=IFCPERSON($,'t',$,$,$,$,$,$);");
  L.push("#" + n() + "=IFCORGANIZATION($,'t',$,$,$);");
  L.push("#" + n() + "=IFCPERSONANDORGANIZATION(#1,#2,$);");
  L.push("#" + n() + "=IFCAPPLICATION(#2,'1.0','t','t');");
  L.push("#" + n() + "=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,0);");
  const owner = id;
  L.push("#" + n() + "=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);");
  L.push("#" + n() + "=IFCUNITASSIGNMENT((#7));");
  L.push("#" + n() + "=IFCCARTESIANPOINT((0.,0.,0.));");
  L.push("#" + n() + "=IFCDIRECTION((0.,0.,1.));");
  L.push("#" + n() + "=IFCAXIS2PLACEMENT3D(#9,#10,$);");
  const ax = id;
  L.push("#" + n() + "=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#" + ax + ",$);");
  L.push("#" + n() + "=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#12,$,.MODEL_VIEW.,$);");
  const sub = id;
  L.push("#" + n() + "=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',#" + owner + ",'P',$,$,$,$,(#12),#8);");
  const project = id;
  L.push("#" + n() + "=IFCBUILDINGSTOREY('2n2n2n2n2n2n2n2n2n2n2n2n',#" + owner + ",'L0',$,$,#" + ax + ",$,$,.ELEMENT.,0.);");
  const storey = id;
  L.push("#" + n() + "=IFCRELAGGREGATES('3n3n3n3n3n3n3n3n3n3n3n3n',#" + owner + ",$,$,#" + project + ",(#" + storey + "));");
  const ids = [];
  for (let i = 0; i < walls; i++) {
    L.push("#" + n() + "=IFCCARTESIANPOINT((" + i * 4 + ".,0.,0.));");
    const pt = id;
    L.push("#" + n() + "=IFCAXIS2PLACEMENT3D(#" + pt + ",#10,$);");
    const lax = id;
    L.push("#" + n() + "=IFCLOCALPLACEMENT($,#" + lax + ");");
    const loc = id;
    L.push("#" + n() + "=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,4.,0.2);");
    const prof = id;
    L.push("#" + n() + "=IFCEXTRUDEDAREASOLID(#" + prof + ",#" + ax + ",#10,3.);");
    const solid = id;
    L.push("#" + n() + "=IFCSHAPEREPRESENTATION(#" + sub + ",'Body','SweptSolid',(#" + solid + "));");
    const shape = id;
    L.push("#" + n() + "=IFCPRODUCTDEFINITIONSHAPE($,$,(#" + shape + "));");
    const pds = id;
    L.push("#" + n() + "=IFCWALL('1Wall" + i + "0000000000000000000',#" + owner + ",'Wall " + i + "',$,$,#" + loc + ",#" + pds + ",$,$);");
    ids.push(id);
  }
  L.push("#" + n() + "=IFCRELCONTAINEDINSPATIALSTRUCTURE('4n4n4n4n4n4n4n4n4n4n4n4n',#" + owner + ",$,$,(" + ids.map((i) => "#" + i).join(",") + "),#" + storey + ");");
  return (
    "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');\n" +
    "FILE_NAME('t.ifc','2026-01-01T00:00:00',('t'),('t'),'t','t','');\n" +
    "FILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n" + L.join("\n") + "\nENDSEC;\nEND-ISO-10303-21;\n"
  );
}

const bytes = new TextEncoder().encode(ifc(3));

t("returns the entity report for a valid IFC4 file", () => {
  const r = buildImportInventory("t.ifc", bytes);
  if (!r.interop) throw new Error("interop missing");
  if (r.interop.schema !== "IFC4") throw new Error("schema " + r.interop.schema);
  if (!(r.interop.totalEntities > 0)) throw new Error("no entities counted");
  if (r.interop.fileName !== "t.ifc") throw new Error("fileName not carried");
});

t("records the wall clock of the passes", () => {
  const r = buildImportInventory("t.ifc", bytes);
  if (typeof r.ms !== "number" || !(r.ms >= 0)) throw new Error("ms " + r.ms);
});

t("keeps the inventory best-effort: garbage bytes give nulls, not a throw", () => {
  const r = buildImportInventory("bad.ifc", new TextEncoder().encode("not a step file"));
  if (r.interop !== null && r.interop.totalEntities > 0) throw new Error("invented entities for garbage");
});

t("the worker relays exactly this function", () => {
  const src = fs.readFileSync(path.join(root, "src/workers/ifc-inventory.worker.ts"), "utf8");
  if (!/buildImportInventory/.test(src)) throw new Error("worker does not call buildImportInventory");
});

t("the importer defers the inventory instead of running it before conversion", () => {
  const src = fs.readFileSync(path.join(root, "src/features/importer.ts"), "utf8");
  if (!/function deferInventory/.test(src)) throw new Error("deferInventory missing");
  if (!/deferInventory\(t\)/.test(src)) throw new Error("deferInventory never called");
  // Scope the check to runTask, from its declaration to the line that starts
  // the conversion: deferInventory's own fallback call must not be counted.
  const runTask = src.slice(src.indexOf("async function runTask("));
  const beforeConvert = runTask.split('t.status = "converting"')[0];
  if (/attachFidelity\(/.test(beforeConvert)) throw new Error("inventory still runs before conversion");
  if (/attachMepReconstruction\(bytes\)/.test(beforeConvert)) throw new Error("MEP pass still runs before conversion");
});

console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
