/* A save keeps the text styles the drawing names.
 *
 * A real sheet names its styles (Arial, Arial_1, Calibri_1, TechnicBold) and
 * those styles often carry no font file we can resolve. The writer used to key
 * a style by its resolved font only, so every one of those entities came back
 * pointing at Standard: the text changed face on save. This test fails if a
 * style name is dropped again.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "dxf-style-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/drawings/dxf-writer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { writeDxf } = require(find(out, "dxf-writer.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

const write = (entities) => {
  const dxf = writeDxf({ layers: [{ name: "0", color: 7 }], entities, blocks: {} });
  const lines = dxf.split("\n");
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  return pairs;
};
const entityStyles = (pairs) => {
  const styles = [];
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] !== "0") continue;
    const type = pairs[i][1];
    if (type !== "TEXT" && type !== "MTEXT") continue;
    let style = null;
    for (let j = i + 1; j < pairs.length && pairs[j][0] !== "0"; j++) if (pairs[j][0] === "7") style = pairs[j][1];
    styles.push(style);
  }
  return styles;
};
const styleRecords = (pairs) => {
  const names = [];
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] === "0" && pairs[i][1] === "STYLE") {
      for (let j = i + 1; j < pairs.length && pairs[j][0] !== "0"; j++) if (pairs[j][0] === "2") { names.push(pairs[j][1]); break; }
    }
  }
  return names;
};

const text = (extra) => ({ type: "TEXT", layer: "0", position: { x: 0, y: 0, z: 0 }, height: 2.5, value: "RCP-1", ...extra });

t("a style the drawing names survives the save, even with no font file", () => {
  const pairs = write([text({ style: "Arial_1" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Arial_1"]);
  assert.ok(styleRecords(pairs).includes("Arial_1"), "STYLE table lacks Arial_1: " + styleRecords(pairs).join(","));
});

t("every named style gets its own record, not one shared Standard", () => {
  const pairs = write([
    text({ style: "Arial", value: "A" }),
    text({ style: "Arial_1", value: "B" }),
    text({ style: "TechnicBold", value: "C" }),
  ]);
  assert.deepStrictEqual(entityStyles(pairs), ["Arial", "Arial_1", "TechnicBold"]);
  const recs = styleRecords(pairs);
  for (const n of ["Arial", "Arial_1", "TechnicBold"]) assert.ok(recs.includes(n), `STYLE table lacks ${n}: ${recs.join(",")}`);
});

t("one style used by many entities makes one record", () => {
  const pairs = write([text({ style: "Arial_1", value: "A" }), text({ style: "Arial_1", value: "B" }), text({ style: "Arial_1", value: "C" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Arial_1", "Arial_1", "Arial_1"]);
  assert.strictEqual(styleRecords(pairs).filter((n) => n === "Arial_1").length, 1);
});

t("a font-only style still gets its font-derived name (unchanged behaviour)", () => {
  const pairs = write([text({ font: "Times New Roman" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Times_New_Roman"]);
  assert.ok(styleRecords(pairs).includes("Times_New_Roman"));
});

t("a wrapped note keeps its style through the MTEXT form", () => {
  const pairs = write([text({ style: "Calibri_1", wrapWidth: 40, value: "a wrapped note" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Calibri_1"]);
  assert.ok(styleRecords(pairs).includes("Calibri_1"));
});

t("plain text with no style and no font is still Standard", () => {
  const pairs = write([text({})]);
  assert.deepStrictEqual(entityStyles(pairs), ["Standard"]);
});

t("a style name the drawing calls Standard is not duplicated", () => {
  const pairs = write([text({ style: "Standard" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Standard"]);
  assert.strictEqual(styleRecords(pairs).filter((n) => n.toUpperCase() === "STANDARD").length, 1);
});

t("a style name with characters DXF cannot hold is sanitised, not dropped", () => {
  const pairs = write([text({ style: "Arial (bold)" })]);
  assert.deepStrictEqual(entityStyles(pairs), ["Arial__bold_"]);
  assert.ok(styleRecords(pairs).includes("Arial__bold_"));
});

t("a named style and an unnamed text with the same font share one record", () => {
  // The defect this pins: the named entity registered Arial, then the font-keyed
  // pass registered Arial again and called it Arial_2, so the table grew and the
  // text moved onto the suffixed copy.
  const pairs = write([text({ style: "Arial", value: "A" }), text({ font: "Arial", value: "B" })]);
  const names = styleRecords(pairs);
  assert.strictEqual(names.filter((n) => n === "Arial").length, 1, "Arial appears more than once: " + names.join(","));
  assert.deepStrictEqual(names.filter((n) => /_2$/.test(n)), [], "a suffixed copy was written: " + names.join(","));
  assert.deepStrictEqual(entityStyles(pairs), ["Arial", "Arial"]);
});

t("two consecutive saves keep the same style names", () => {
  // Reopen is modelled by feeding the written style names back in as the
  // entities' own styles, which is what the reader hands the writer.
  const first = write([text({ style: "Arial_1", value: "A" }), text({ font: "Arial", value: "B" }), text({ style: "TechnicBold", value: "C" })]);
  const reopened = entityStyles(first).map((style, i) => text({ style, value: "V" + i }));
  const second = write(reopened);
  assert.deepStrictEqual(styleRecords(second).slice().sort(), styleRecords(first).slice().sort(), "the STYLE table changed on the second save");
  assert.deepStrictEqual(entityStyles(second), entityStyles(first), "the entities changed style on the second save");
  assert.strictEqual(styleRecords(second).length, new Set(styleRecords(second).map((n) => n.toUpperCase())).size, "a duplicate record appeared: " + styleRecords(second).join(","));
});

t("a style keeps the font the drawing's STYLE table names", () => {
  // The entity says only "Calibri_B_6"; the face lives in the table. If the
  // writer reads the entity alone it writes the name and drops the font, and
  // the reopened drawing resolves that style to the default face.
  const dxf = writeDxf({
    layers: [{ name: "0", color: 7 }],
    entities: [text({ style: "Calibri_B_6", value: "A" })],
    blocks: {},
    textStyles: { CALIBRI_B_6: { font: "calibrib.ttf", bold: true } },
  });
  const lines = dxf.split("\n");
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([lines[i].trim(), lines[i + 1]]);
  let font = null;
  for (let i = 0; i < pairs.length; i++) {
    if (pairs[i][0] !== "0" || pairs[i][1] !== "STYLE") continue;
    let name = null, f = null;
    for (let j = i + 1; j < pairs.length && pairs[j][0] !== "0"; j++) {
      if (pairs[j][0] === "2") name = pairs[j][1];
      if (pairs[j][0] === "3") f = pairs[j][1];
    }
    if (name === "Calibri_B_6") font = f;
  }
  assert.strictEqual(font, "calibrib.ttf", "the STYLE record lost its font: " + font);
});

console.log(`\ndxf-text-styles: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
