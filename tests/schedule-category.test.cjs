const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sched-cat-"));
execSync(
  `npx tsc src/modules/schedules/schedule-category.ts src/modules/schedules/schedule-catalog.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const cat = require(path.join(out, "schedule-category.js"));
const catalog = require(path.join(out, "schedule-catalog.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const el = (type, extra = {}) => ({ type, params: {}, properties: {}, ...extra });
const match = cat.authoredMatchesCategory;

t("null category is the all-elements schedule", () => {
  assert.strictEqual(match(el("wall"), null), true);
  assert.strictEqual(match(el("terrain"), null), true);
});

t("Room Schedule (IFCSPACE) matches rooms only, never walls or doors", () => {
  assert.strictEqual(match(el("room"), "IFCSPACE"), true);
  for (const type of ["wall", "door", "window", "slab", "column", "area", "equipment", "generic"]) {
    assert.strictEqual(match(el(type), "IFCSPACE"), false, type + " leaked into Room Schedule");
  }
});

t("no catalog category leaks the whole model", () => {
  const model = ["wall", "door", "window", "slab", "column", "beam", "duct", "pipe", "equipment", "generic", "terrain", "grid"]
    .map((type) => el(type));
  for (const entry of catalog.CATEGORY_CATALOG) {
    const hits = model.filter((e) => match(e, entry.ifc));
    assert.ok(hits.length < model.length, entry.ifc + " matched every element");
  }
});

t("unknown category matches nothing", () => {
  assert.strictEqual(match(el("wall"), "IFCNOTAREALTHING"), false);
  assert.strictEqual(match(el("room"), "IFCNOTAREALTHING"), false);
});

t("core architectural and structural types map to their categories", () => {
  const cases = [
    ["wall", "IFCWALL"], ["wall", "IFCWALLSTANDARDCASE"], ["door", "IFCDOOR"],
    ["window", "IFCWINDOW"], ["slab", "IFCSLAB"], ["roof", "IFCROOF"],
    ["ceiling", "IFCCEILING"], ["ceiling", "IFCCOVERING"], ["stairs", "IFCSTAIR"],
    ["railing", "IFCRAILING"], ["curtain-wall", "IFCCURTAINWALL"],
    ["column", "IFCCOLUMN"], ["beam", "IFCBEAM"], ["brace", "IFCMEMBER"],
    ["truss", "IFCMEMBER"], ["footing", "IFCFOOTING"], ["strip", "IFCFOOTING"],
    ["opening", "IFCOPENINGELEMENT"], ["vertical-opening", "IFCOPENINGELEMENT"],
    ["generic", "IFCBUILDINGELEMENTPROXY"],
  ];
  for (const [type, category] of cases) {
    assert.strictEqual(match(el(type), category), true, `${type} should match ${category}`);
  }
  assert.strictEqual(match(el("slab"), "IFCROOF"), false);
  assert.strictEqual(match(el("wall"), "IFCDOOR"), false);
});

t("roof and ceiling slab presets schedule as roof and ceiling, not slab", () => {
  const roof = el("slab", { properties: { category: "roof" } });
  const ceiling = el("slab", { properties: { category: "ceiling" } });
  assert.strictEqual(match(roof, "IFCROOF"), true);
  assert.strictEqual(match(roof, "IFCSLAB"), false);
  assert.strictEqual(match(ceiling, "IFCCEILING"), true);
  assert.strictEqual(match(ceiling, "IFCSLAB"), false);
});

t("MEP runs and fittings map by type and parent run", () => {
  assert.strictEqual(match(el("duct"), "IFCDUCTSEGMENT"), true);
  assert.strictEqual(match(el("duct"), "IFCFLOWSEGMENT"), true);
  assert.strictEqual(match(el("pipe"), "IFCPIPESEGMENT"), true);
  assert.strictEqual(match(el("cable-tray"), "IFCCABLECARRIERSEGMENT"), true);
  assert.strictEqual(match(el("conduit"), "IFCCONDUITSEGMENT"), true);
  const ductFitting = el("fitting", { params: { parentType: "duct" } });
  assert.strictEqual(match(ductFitting, "IFCDUCTFITTING"), true);
  assert.strictEqual(match(ductFitting, "IFCFLOWFITTING"), true);
  assert.strictEqual(match(ductFitting, "IFCPIPEFITTING"), false);
  const conduitFitting = el("fitting", { params: { parentType: "conduit" } });
  assert.strictEqual(match(conduitFitting, "IFCCONDUITFITTING"), true);
});

t("equipment matches only the category its preset names", () => {
  const pump = el("equipment", { properties: { category: "pump" } });
  assert.strictEqual(match(pump, "IFCPUMP"), true);
  assert.strictEqual(match(pump, "IFCFLOWMOVINGDEVICE"), true);
  assert.strictEqual(match(pump, "IFCTANK"), false);
  const terminal = el("equipment", { properties: { category: "air-terminal" } });
  assert.strictEqual(match(terminal, "IFCAIRTERMINAL"), true);
  assert.strictEqual(match(terminal, "IFCFLOWTERMINAL"), true);
  const anonymous = el("equipment");
  for (const entry of catalog.CATEGORY_CATALOG) {
    assert.strictEqual(match(anonymous, entry.ifc), false, "anonymous equipment matched " + entry.ifc);
  }
});

t("retained IFC identity is honoured, including subclasses", () => {
  const pump = el("equipment", { ifc: { entity: "IfcPump" } });
  assert.strictEqual(match(pump, "IFCPUMP"), true);
  const wall = el("generic", { ifc: { entity: "IfcWallStandardCase" } });
  assert.strictEqual(match(wall, "IFCWALL"), true);
  assert.strictEqual(match(wall, "IFCWALLSTANDARDCASE"), true);
  assert.strictEqual(match(wall, "IFCSLAB"), false);
});

t("pile preset schedules as pile, pad footing as footing", () => {
  const pile = el("footing", { properties: { category: "pile" } });
  assert.strictEqual(match(pile, "IFCPILE"), true);
  assert.strictEqual(match(pile, "IFCFOOTING"), false);
  assert.strictEqual(match(el("footing"), "IFCFOOTING"), true);
  assert.strictEqual(match(el("footing"), "IFCPILE"), false);
});

t("generator reads rooms from the rooms store for IFCSPACE", () => {
  const gen = fs.readFileSync("src/modules/schedules/schedule-generator.ts", "utf8");
  // Batch 7 Wave 1: matching went multi-category; pin the new API,
  // not the single-category call it replaced.
  assert.ok(gen.includes("authoredMatchesCategories"), "generator must use the category module");
  assert.ok(!gen.includes("return true;\n}\n\nfunction authoredRow"), "old leak fallback must be gone");
  assert.ok(gen.includes("roomsStore.listRooms()"), "room rows must come from the rooms store");
  assert.ok(gen.includes("ROOM_SCHEDULE_CATEGORY"), "room rows gated to IFCSPACE / all-elements");
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
