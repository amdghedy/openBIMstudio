/**
 * tests/family-creator-catalogue-auto.test.cjs
 *
 * Free family creator: read an ordinary catalogue size table with no hand-written profile
 * (catalogue-auto.ts: findTables, readTable, specsFromTable). Fixtures are synthetic text written for this test.
 * The unit found in the text is a suggestion only: the mapping's unit decides. No engine and no Revit step runs here.
 *
 * Run: `node tests/family-creator-catalogue-auto.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log(`  ok - ${name}`); }
  catch (e) { fail++; console.log(`  FAIL - ${name}`); console.error(`    ${e.message}`); }
}
const near = (a, b, tol = 1e-9, msg = "") => {
  if (!(Math.abs(a - b) <= tol)) throw new Error(`Expected ${a} ~ ${b} (tol ${tol}) ${msg}`);
};

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".family-creator-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => { try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ } });
execSync(
  "npx tsc src/modules/families/creator/catalogue-auto.ts src/modules/families/creator/build.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (n, dirHint) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === n && (!dirHint || p.includes(dirHint))) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const A = require(find("catalogue-auto.js", "creator"));
const B = require(find("build.js", "creator"));

const MM = { widthRow: "W", depthRow: "D", heightRow: "H", metresPerUnit: 0.001 };
const readOne = (pages, i = 0) => {
  const c = A.findTables(pages)[i];
  assert.ok(c, "a table candidate");
  return A.readTable(pages, c);
};

// 1. Two columns, millimetres, rows W, D, H.
const PAGE_MM = [
  "Cabinet range 2026",
  "Dimensions in mm",
  "Size S M",
  "W 600 800",
  "D 500 550",
  "H 900 1000",
  "Weight is without doors.",
].join("\n");

// 2. The header is separated from its rows by a note line.
const PAGE_NOTE = ["Range overview", "Size S M", "Values as printed, rounded", "W 600 800", "D 500 550", "H 900 1000"].join("\n");

// 3. An "x" cell: the sheet gives no width for the middle column.
const PAGE_X = ["Model A-60 A-80 A-100", "W 600 x 1000", "D 500 550 600", "H 900 1000 1100"].join("\n");

// 4. No unit stated anywhere.
const PAGE_NOUNIT = ["Size S M", "W 24 30", "D 20 22", "H 36 40"].join("\n");

console.log("family-creator catalogue-auto");

t("a two-column millimetre table is found, with its header, labels, row keys and unit suggestion", () => {
  const found = A.findTables([PAGE_MM]);
  assert.strictEqual(found.length, 1);
  const c = found[0];
  assert.deepStrictEqual(c.labels, ["S", "M"]);
  assert.deepStrictEqual(c.rowKeys, ["W", "D", "H"]);
  assert.strictEqual(c.page, 1);
  assert.strictEqual(c.line, 3, "header line");
  assert.strictEqual(c.firstRowLine, 4);
  assert.strictEqual(c.headerText, "Size S M");
  assert.strictEqual(c.unit, "mm");
  assert.strictEqual(c.unitHints[0].line, 2, "the unit came from the line above the header");
});

t("readTable returns every row's value per column, each with its page, line and exact line text", () => {
  const tb = readOne([PAGE_MM]);
  assert.strictEqual(tb.ok, true);
  assert.deepStrictEqual(tb.columns.map((c) => c.id), ["S", "M"]);
  assert.deepStrictEqual(tb.rowKeys, ["W", "D", "H"]);
  assert.strictEqual(tb.columns[0].cells.W.value, 600);
  assert.strictEqual(tb.columns[1].cells.H.value, 1000);
  assert.deepStrictEqual(tb.columns[1].cells.D, { value: 550, page: 1, line: 5, text: "D 500 550" });
});

t("specsFromTable makes one spec per column from the mapped rows, in metres, with sources carrying page, line and text", () => {
  const r = A.specsFromTable(readOne([PAGE_MM]), MM);
  assert.strictEqual(r.ok, true);
  assert.deepStrictEqual(r.specs.map((x) => x.label), ["S", "M"]);
  near(r.specs[0].spec.widthM, 0.6); near(r.specs[0].spec.depthM, 0.5); near(r.specs[0].spec.heightM, 0.9);
  near(r.specs[1].spec.widthM, 0.8); near(r.specs[1].spec.depthM, 0.55); near(r.specs[1].spec.heightM, 1.0);
  assert.deepStrictEqual(r.skipped, []);
  const src = r.specs[1].spec.sources;
  assert.deepStrictEqual(src.map((s) => s.label), ["Width", "Depth", "Height"]);
  assert.deepStrictEqual(src[0], { label: "Width", valueM: 0.8, page: 1, line: 4, sourceText: "W 600 800" });
  assert.strictEqual(src[2].line, 6);
  assert.strictEqual(src[2].sourceText, "H 900 1000");
});

t("every spec of a table shares one template and one family name, and buildFamilyFromSpecs accepts them", () => {
  const r = A.specsFromTable(readOne([PAGE_MM]), { ...MM, namePrefix: "Base cabinet" });
  assert.ok(r.specs.every((x) => x.spec.templateId === "box" && x.spec.name === "Base cabinet"));
  const fam = B.buildFamilyFromSpecs(r.specs.map((x) => x.spec), r.specs.map((x) => x.label));
  assert.deepStrictEqual(fam.types.map((x) => x.name), ["S", "M"]);
  near(fam.types[1].values.Width, 0.8); near(fam.types[1].values.Depth, 0.55); near(fam.types[1].values.Height, 1.0);
  // The template is the caller's choice, and it is the same for every column.
  const cab = A.specsFromTable(readOne([PAGE_MM]), { ...MM, templateId: "cabinet" });
  assert.ok(cab.specs.every((x) => x.spec.templateId === "cabinet"));
  assert.doesNotThrow(() => B.buildFamilyFromSpecs(cab.specs.map((x) => x.spec), cab.specs.map((x) => x.label)));
});

t("a note line between the header and the rows does not hide the table", () => {
  const found = A.findTables([PAGE_NOTE]);
  assert.strictEqual(found.length, 1);
  assert.deepStrictEqual(found[0].labels, ["S", "M"]);
  assert.strictEqual(found[0].line, 2);
  assert.strictEqual(found[0].firstRowLine, 4);
  const r = A.specsFromTable(readOne([PAGE_NOTE]), MM);
  assert.deepStrictEqual(r.specs.map((x) => x.label), ["S", "M"]);
  assert.strictEqual(r.specs[0].spec.sources[0].line, 4, "the row's own line, not the header's");
});

t("when two lines above the rows could both be the header, both are listed and neither is chosen", () => {
  const page = ["Size S M", "see note below", "W 600 800", "D 500 550", "H 900 1000"].join("\n");
  const found = A.findTables([page]);
  assert.strictEqual(found.length, 2);
  assert.deepStrictEqual(found.map((c) => c.labels), [["note", "below"], ["S", "M"]], "nearest first");
  assert.notStrictEqual(found[0].id, found[1].id);
});

t("an \"x\" cell skips that column with the reason, and no value is filled in", () => {
  const tb = readOne([PAGE_X]);
  assert.strictEqual(tb.columns[1].cells.W.value, null);
  const r = A.specsFromTable(tb, MM);
  assert.deepStrictEqual(r.specs.map((x) => x.label), ["A-60", "A-100"]);
  assert.strictEqual(r.skipped.length, 1);
  assert.strictEqual(r.skipped[0].columnId, "A-80");
  assert.match(r.skipped[0].reason, /Row W \(Width\) has no value for A-80/);
  near(r.specs[1].spec.widthM, 1.0);
  assert.doesNotThrow(() => B.buildFamilyFromSpecs(r.specs.map((x) => x.spec), r.specs.map((x) => x.label)));
});

t("a table with no unit in its text reports no suggestion, and the mapping's unit is what is used", () => {
  const c = A.findTables([PAGE_NOUNIT])[0];
  assert.strictEqual(c.unit, null);
  assert.deepStrictEqual(c.unitHints, []);
  const r = A.specsFromTable(A.readTable([PAGE_NOUNIT], c), { ...MM, metresPerUnit: 0.0254 });
  near(r.specs[0].spec.widthM, 24 * 0.0254);
  near(r.specs[1].spec.heightM, 40 * 0.0254);
});

t("when the text suggests one unit and the mapping states another, the mapping wins and the suggestion is unchanged", () => {
  const page = ["Dimensions in inches", "Size S M", "W 24 30", "D 20 22", "H 36 40"].join("\n");
  const c = A.findTables([page])[0];
  assert.strictEqual(c.unit, "in");
  const r = A.specsFromTable(A.readTable([page], c), { ...MM, metresPerUnit: A.METRES_PER_UNIT.cm });
  near(r.specs[0].spec.widthM, 0.24);
  assert.strictEqual(c.unit, "in", "reading and mapping do not rewrite the suggestion");
});

t("a unit that is named twice with different units is not suggested", () => {
  const page = ["Dimensions in mm (inches in brackets)", "Size S M", "W 600 800", "D 500 550", "H 900 1000"].join("\n");
  const c = A.findTables([page])[0];
  assert.strictEqual(c.unit, null);
  assert.deepStrictEqual([...new Set(c.unitHints.map((h) => h.unit))].sort(), ["in", "mm"]);
});

t("nothing is chosen for the person: no table without a header, no mapping without a stated unit or three different rows", () => {
  assert.deepStrictEqual(A.findTables(["W 600 800", "D 500 550", "H 900 1000"]), [], "rows with no header");
  assert.deepStrictEqual(A.findTables(["Size S M", "W 600 800"]), [], "one row is not a table");
  assert.deepStrictEqual(A.findTables(["This is only a sentence about cabinets and their sizes."]), []);
  const tb = readOne([PAGE_MM]);
  assert.strictEqual(A.specsFromTable(tb, { ...MM, metresPerUnit: undefined }).ok, false);
  assert.strictEqual(A.specsFromTable(tb, { ...MM, metresPerUnit: 0 }).ok, false);
  assert.match(A.specsFromTable(tb, { ...MM, depthRow: "W" }).reason, /three different rows/);
  assert.match(A.specsFromTable(tb, { ...MM, heightRow: "Q" }).reason, /Row Q for Height is not in the table/);
});

t("a row key that appears twice makes the table unreadable, and a changed text is refused", () => {
  const dup = ["Size S M", "W 600 800", "D 500 550", "W 610 810"].join("\n");
  const c = A.findTables([dup])[0];
  const tb = A.readTable([dup], c);
  assert.strictEqual(tb.ok, false);
  assert.match(tb.reason, /Row W appears twice/);
  assert.strictEqual(A.specsFromTable(tb, MM).ok, false);
  const moved = A.readTable([PAGE_MM.replace("Size S M", "Size P Q")], A.findTables([PAGE_MM])[0]);
  assert.strictEqual(moved.ok, false);
});

t("page and line numbers follow the page the table is on, and decimals are read as printed", () => {
  const p2 = ["Cover page", "", "Size S M", "W 31.1 29.1", "D 20 22", "H 36 40"].join("\n");
  const c = A.findTables(["Nothing here", p2])[0];
  assert.strictEqual(c.page, 2);
  assert.strictEqual(c.line, 3);
  const r = A.specsFromTable(A.readTable(["Nothing here", p2], c), { ...MM, metresPerUnit: 0.0254 });
  assert.deepStrictEqual(r.specs[0].spec.sources[0], { label: "Width", valueM: 31.1 * 0.0254, page: 2, line: 4, sourceText: "W 31.1 29.1" });
});

t("a column that fails validateSpec, or repeats a type name, is skipped with the reason", () => {
  const page = ["Size S M S", "W 600 5 700", "D 500 550 520", "H 900 1000 950"].join("\n");
  const r = A.specsFromTable(readOne([page]), MM);
  assert.deepStrictEqual(r.specs.map((x) => x.columnId), ["S"]);
  assert.strictEqual(r.skipped.length, 2);
  assert.match(r.skipped.find((x) => x.columnId === "M").reason, /widthM: Outside/);
  assert.match(r.skipped.find((x) => x.columnId === "S#2").reason, /Same type name "S" as S/);
});

// 5. Real sheets: the extracted text of three manufacturer catalogue PDFs, pinned as fixtures.
//    Wilo-WiBooster page 1 is the sheet the fix was written for: fractions, dual-unit cells ("6-7/16 (164)"),
//    a second column of notes between the rows, a header four lines above the first row, and rows whose
//    labels are several words ("System Connection (150#)", "Panel Weight (lbs)").
const fixture = (n) => fs.readFileSync(path.join(__dirname, "fixtures", "catalogue", n), "utf8");
const WILO = [fixture("wilo-wibooster-p1.txt")];
const TACO = [fixture("taco-1600-p1.txt")];
const BGS = [fixture("bgs-series60-p2.txt")];

t("a real sheet: the Wilo-WiBooster dimensions table is found above its interleaved notes, with all eight voltage columns", () => {
  const found = A.findTables(WILO);
  assert.strictEqual(found.length, 1, "one table on the page");
  const c = found[0];
  assert.strictEqual(c.line, 50);
  assert.match(c.headerText, /^Dimensions 1-3~230/);
  assert.deepStrictEqual(c.labels, ["1-3~230", "3~208-230", "3~460", "3~575", "1-3~230", "3~208-230", "3~460", "3~575"]);
  for (const r of ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "J1"]) assert.ok(c.rowKeys.includes(r), `row ${r}`);
  assert.ok(c.rowKeys.includes("System Connection (150#)"), "a multi-word row label");
  assert.ok(c.rowKeys.includes("Panel Weight (lbs)"), "a row label with a bracket");
  assert.strictEqual(c.unit, "in", "the sheet names inches near the table");
});

t("a real sheet: fractions and dual-unit cells read as the sheet's own unit, and the notes after a row are not cells", () => {
  const read = readOne(WILO);
  assert.ok(read.ok);
  const col = read.columns[0];
  near(col.cells.A.value, 67.2);
  near(col.cells.C.value, 75);
  near(col.cells.J.value, 36.4);
  assert.strictEqual(col.cells.J1.value, null, "an x row has no value");
  // "E 21.4 ... (BacNET, LONWorks Optional)" ends in a note: eight values, not nine.
  near(col.cells.E.value, 21.4);
  assert.strictEqual(read.columns.length, 8);
});

t("a real sheet: the Wilo table builds a family whose sizes are the sheet's own panel dimensions", () => {
  const read = readOne(WILO);
  const r = A.specsFromTable(read, { widthRow: "A", depthRow: "J", heightRow: "C", metresPerUnit: 0.0254, namePrefix: "WiBooster" });
  assert.ok(r.ok);
  assert.strictEqual(r.specs.length, 4, "four voltage columns; the second half repeats the first four names");
  near(r.specs[0].spec.widthM, 67.2 * 0.0254, 1e-9);
  near(r.specs[0].spec.depthM, 36.4 * 0.0254, 1e-9);
  near(r.specs[0].spec.heightM, 75 * 0.0254, 1e-9);
  assert.strictEqual(Math.round(r.specs[0].spec.widthM * 1000), 1707);
  assert.strictEqual(Math.round(r.specs[0].spec.depthM * 1000), 925);
  assert.strictEqual(Math.round(r.specs[0].spec.heightM * 1000), 1905);
  assert.strictEqual(r.skipped.length, 4);
  assert.match(r.skipped[0].reason, /Same type name/);
  const fam = B.buildFamilyFromSpecs(r.specs.map((x) => x.spec), r.specs.map((x) => x.label));
  assert.strictEqual(fam.types.length, 4);
});

t("a real sheet: the B&G and Taco sheets give no table rather than a guessed one", () => {
  // B&G names 14 columns in its header while its rows carry 9 values (PART #, MODEL and PUMP SIZE are one
  // cell group on the row), so no line lines the labels up with the values. Taco's text extraction splits
  // its column heads into superscripts. Reporting no table is the honest answer for both.
  assert.strictEqual(A.findTables(BGS).length, 0);
  assert.strictEqual(A.findTables(TACO).length, 0);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
