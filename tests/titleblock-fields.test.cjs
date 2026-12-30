/**
 * tests/titleblock-fields.test.cjs
 *
 * Title-block fields have to be editable from the Sheets panel, and an edit
 * has to reach the printed sheet. Since Batch 6 Wave 4 there is ONE
 * canonical Sheets panel (sheets-2d-panel; sheets-panel is a facade), and
 * its Edit Titleblock dialog edits label, fallback value and binding per
 * field. The panel pulls in the whole sheets store,
 * so this suite is pinned at source level (house pattern from
 * save-as-project / ifc-link-limits):
 *
 *  - the panel renders one input pair per TitleblockDef.fields entry,
 *  - a committed change calls updateTitleblock with a fresh field array
 *    (never mutating the stored objects in place) and pushes one undo step,
 *  - the values that print are the stored ones: titleblockRows() reads
 *    tb.fields and both exporters call it,
 *  - the store persists titleblocks, so the edit survives a reload and a
 *    project save,
 *  - rows whose printed value is derived (Scale from viewports, blank Date,
 *    the sheet identity line) say so instead of looking editable-but-ignored.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const panel = read("src/features/sheets-2d-panel.ts");
const sheets = read("src/modules/sheets/sheets.ts");
const furniture = read("src/modules/sheets/sheet-furniture.ts");
const composer = read("src/modules/sheets/sheet-composer.ts");
const pdf = read("src/modules/export/sheet-pdf.ts");
const types = read("src/modules/projects/types.ts");

test("the panel edits the sheet's own title block, not a copy", () => {
  assert.ok(panel.includes("listTitleblocks().find((t) => t.id === sheet.titleblockId)"),
    "reads the sheet's title block record");
  assert.ok(/updateTitleblock/.test(panel), "writes through the store");
  assert.ok(panel.includes("key: `__label_${f.key}`"), "edits the field label");
  assert.ok(panel.includes("key: f.key, label: f.label, default: f.value"),
    "edits the field fallback value");
  assert.ok(panel.includes("key: `__source_${f.key}`"), "edits the field binding");
  assert.ok(panel.includes("for (const f of tb.fields)"), "one editor row per stored field");
});

test("an edit writes a new field array and one undo step", () => {
  assert.ok(panel.includes("const beforeTb = cloneTitleblock(tb);"),
    "snapshots the block before the edit");
  assert.ok(panel.includes("const afterTb = cloneTitleblock(tb);"),
    "edits a clone, never the stored objects in place");
  assert.ok(panel.includes("fields: afterTb.fields"), "persists through the store");
  assert.ok(panel.includes('pushTitleblockChange("Edit titleblock", beforeTb, afterTb)'),
    "one undo step for the whole edit");
});

test("what is stored is what prints, in both exporters", () => {
  assert.ok(
    furniture.includes("tb?.fields?.length") && furniture.includes("tb.fields.map((f) => ({ key: f.key, label: f.label, value: f.value, source: f.source }))"),
    "titleblockRows prints the stored fields",
  );
  assert.ok(composer.includes("titleblockRows("), "SVG export uses titleblockRows");
  assert.ok(pdf.includes("titleblockRows("), "PDF export uses titleblockRows");
  assert.ok(types.includes("fields: TitleblockFieldDef[];"), "TitleblockDef.fields shape");
  assert.ok(types.includes("source?: string;"), "fields may bind to Project Info / sheet parameters");
});

test("titleblocks persist in the session mirror and in the project file", () => {
  // Batch 6 Wave 2 added viewportTypes and Wave 3 sheetLists to the
  // same mirror/save/load path; Batch 8 Wave 1 added printSets +
  // printSettings, Wave 2 cadLayerMapping.
  assert.ok(sheets.includes("JSON.stringify({ sheets, titleblocks, viewportTypes, sheetLists, printSets, printSettings, cadLayerMapping })"), "session mirror stores titleblocks");
  assert.ok(/export function getSheetsForSave\(\).*titleblocks: TitleblockDef\[\]/.test(sheets) || sheets.includes("titleblocks: TitleblockDef[]"), "project save carries titleblocks");
  assert.ok(sheets.includes("tbs?: TitleblockDef[]"), "project load restores them");
  assert.ok(sheets.includes("if (s.titleblockId === id) s.updatedAt = Date.now();"), "sheets using the block are marked changed");
});

test("derived rows are labelled instead of silently ignored", () => {
  assert.ok(panel.includes("Scale value printed from the placed viewports"),
    "Scale explains where its value comes from");
  assert.ok(panel.includes("Leave blank to print today's date"), "blank Date is explained");
  assert.ok(panel.includes("Printed as the sheet number/name line"),
    "sheet identity rows are explained");
  assert.ok(panel.includes("Fallback value when the binding below is empty."),
    "bound rows explain the stored value is the fallback");
});

test("a sheet with no title block record offers to attach the standard one", () => {
  assert.ok(panel.includes("Attach the standard title block?"), "offer present");
  assert.ok(panel.includes("assignTitleblock(sheet.id, standard.id)"),
    "attaches the block to the sheet");
  assert.ok(panel.includes('pushSheetChange("Attach title block"'), "one undo step");
});

test("the issued SVG does not overprint the identity line and its subtitle", () => {
  // Both texts share one anchor point from titleblockLayout(). Drawn at that
  // same baseline they collide: an A3 sheet exported "A-001 ... Sheet 1"
  // smeared through "Open BIM Studio · Production Sheet". The PDF and DWG
  // exporters already drop the subtitle 6 mm; the SVG composer now matches.
  assert.ok(composer.includes("const subY = geo.identityRotated ? geo.identity.y : geo.identity.y + 6;"),
    "the subtitle baseline steps 6 mm below the identity");
  assert.ok(composer.includes("const subX = geo.identityRotated ? geo.identity.x - 7 : geo.identity.x;"),
    "the rotated strip still steps the subtitle to the side");
  assert.ok(composer.includes('<text x="${subX}" y="${subY}"'),
    "the subtitle element uses the offset anchor");
  assert.ok(!/<text x="\$\{geo\.identityRotated \? geo\.identity\.x - 7 : geo\.identity\.x\}" y="\$\{geo\.identity\.y\}"/.test(composer),
    "no subtitle is drawn on the identity baseline");
  // The PDF and the DWG are the reference: both already offset by 6.
  assert.ok(pdf.includes("geo.identityRotated ? geo.identity.y : geo.identity.y + 6"),
    "PDF exporter keeps its 6 mm offset");
  assert.ok(read("src/modules/export/sheet-to-cad.ts").includes("geo.identity.y + 6"),
    "DWG exporter keeps its 6 mm offset");
});

console.log(`\ntitleblock-fields: ${passed} passed`);
