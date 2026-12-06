/**
 * tests/titleblock-fields.test.cjs
 *
 * Title-block fields have to be editable from the Sheets panel, and an edit
 * has to reach the printed sheet. The panel pulls in the whole sheets store,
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

const panel = read("src/features/sheets-panel.ts");
const sheets = read("src/modules/sheets/sheets.ts");
const furniture = read("src/modules/sheets/sheet-furniture.ts");
const composer = read("src/modules/sheets/sheet-composer.ts");
const pdf = read("src/modules/export/sheet-pdf.ts");
const types = read("src/modules/projects/types.ts");

test("the panel edits the sheet's own title block, not a copy", () => {
  assert.ok(/getTitleblock/.test(panel), "reads the title block record");
  assert.ok(/updateTitleblock/.test(panel), "writes through the store");
  assert.ok(panel.includes("data-tbf-part=\"label\""), "edits the field label");
  assert.ok(panel.includes("data-tbf-part=\"value\""), "edits the field value");
  assert.ok(panel.includes("tb.fields.map("), "renders one row per stored field");
});

test("an edit writes a new field array and one undo step", () => {
  assert.ok(
    panel.includes("const fields = tb.fields.map((f, i) => (i === idx ? { ...f, [part]: next } : { ...f }));"),
    "immutable field update",
  );
  assert.ok(panel.includes("updateTitleblock(tb.id, { fields })"), "persists through the store");
  assert.ok(panel.includes("cloneTitleblock(tb)"), "snapshots the block before the edit");
  assert.ok(/label: `Edit title block \$\{part\}`/.test(panel), "undo label names the edit");
  assert.ok(panel.includes("revert: () => { updateTitleblock(tb.id, { fields: before.map((f) => ({ ...f })) }); render(); }"), "revert restores the old fields");
  assert.ok(panel.includes("addEventListener(\"change\""), "commits on change, so a re-render cannot land mid-word");
});

test("what is stored is what prints, in both exporters", () => {
  assert.ok(
    furniture.includes("tb?.fields?.length") && furniture.includes("tb.fields.map((f) => ({ label: f.label, value: f.value }))"),
    "titleblockRows prints the stored fields",
  );
  assert.ok(composer.includes("titleblockRows("), "SVG export uses titleblockRows");
  assert.ok(pdf.includes("titleblockRows("), "PDF export uses titleblockRows");
  assert.ok(types.includes("fields: { key: string; label: string; value: string }[];"), "TitleblockDef.fields shape");
});

test("titleblocks persist in the session mirror and in the project file", () => {
  assert.ok(sheets.includes("JSON.stringify({ sheets, titleblocks })"), "session mirror stores titleblocks");
  assert.ok(/export function getSheetsForSave\(\).*titleblocks: TitleblockDef\[\]/.test(sheets) || sheets.includes("titleblocks: TitleblockDef[]"), "project save carries titleblocks");
  assert.ok(sheets.includes("loadSheetsFromProject(list: SheetDef[] | undefined, tbs?: TitleblockDef[])"), "project load restores them");
  assert.ok(sheets.includes("if (s.titleblockId === id) s.updatedAt = Date.now();"), "sheets using the block are marked changed");
});

test("derived rows are labelled instead of silently ignored", () => {
  assert.ok(panel.includes("value printed from the placed viewports"), "Scale explains where its value comes from");
  assert.ok(panel.includes("leave blank to print today's date"), "blank Date is explained");
  assert.ok(panel.includes("printed as the sheet number/name line"), "sheet identity rows are explained");
  assert.ok(panel.includes("${key === \"scale\" ? \" disabled\" : \"\"}"), "the Scale value input is disabled, since the print uses the viewports");
});

test("a sheet with no title block record offers to attach the standard one", () => {
  assert.ok(panel.includes("data-act=\"tb-attach\""), "offer present");
  assert.ok(panel.includes("updateSheet(activeId, { titleblockId: tb.id })"), "attaches the block to the sheet");
  assert.ok(panel.includes("pushSheetChange(\"Attach title block\""), "one undo step");
});

console.log(`\ntitleblock-fields: ${passed} passed`);
