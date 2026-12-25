// A DWG multileader draws in the typeface its own note names (#1062).
//
// His ceiling plan's callouts carry MTEXT markup:
//   {\fTimes New Roman|b0|i0|c0|p18;PK-1 to raise an RFP to change ceiling pattern}
// His file is a DWG, so it goes through dwg-convert.ts, whose MLEADER case built
// its TEXT from cleanText() and kept only value, position and height. The family
// was stripped, so every callout drew in the default stroke face while the title
// block on the same sheet drew in its own typeface. #1059 fixed the same gap in
// acad-extra-entities.ts, which is not the path his drawings take.
//
// What is pinned here, through the real converter on a hand-built database:
//   1. the note keeps its family, weight, slant and width factor;
//   2. the value it draws is the note, not the codes;
//   3. a plain note with no codes gains no face fields, so nothing changes for
//      the ordinary case.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".dwg-mleader-face-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/dwg-convert.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const convert = require(find(out, "dwg-convert.js"));

/** The smallest libredwg-shaped database that reaches the MLEADER case. */
const db = (text, extra = {}) => ({
  header: {},
  tables: { LAYER: { entries: [{ name: "0", colorIndex: 7 }] }, BLOCK_RECORD: { entries: [] } },
  entities: [{
    type: "MLEADER",
    handle: "1eda59",
    layer: "comments P3",
    text,
    textLocation: [57338.18, -6346.67, 0],
    textHeight: 800,
    lines: [[[59760.65, -12944.12, 0], [58479.14, -7401.61, 0]]],
    ...extra,
  }],
});

const noteOf = (doc) => doc.entities.find((e) => e.type === "TEXT");

t("the callout keeps the family its note names", () => {
  const doc = convert.dwgDatabaseToDxfDocument(db("{\\fTimes New Roman|b0|i0|c0|p18;PK-1 to raise an RFP to change ceiling pattern}")).doc;
  const note = noteOf(doc);
  assert.ok(note, "the note is drawn");
  assert.strictEqual(note.font, "Times New Roman", `family, got ${JSON.stringify(note.font)}`);
  assert.strictEqual(note.value, "PK-1 to raise an RFP to change ceiling pattern", "the codes are not drawn");
});

t("weight, slant and width factor come along", () => {
  const doc = convert.dwgDatabaseToDxfDocument(db("{\\fArial|b1|i1;SLANTED\\W0.8; NOTE}")).doc;
  const note = noteOf(doc);
  assert.strictEqual(note.font, "Arial");
  assert.strictEqual(note.bold, true);
  assert.strictEqual(note.italic, true);
  assert.ok(Math.abs(note.widthFactor - 0.8) < 1e-9, `width factor, got ${note.widthFactor}`);
});

t("a note with no codes gains no face fields", () => {
  const doc = convert.dwgDatabaseToDxfDocument(db("PLAIN CALLOUT")).doc;
  const note = noteOf(doc);
  assert.strictEqual(note.font, undefined);
  assert.strictEqual(note.bold, undefined);
  assert.strictEqual(note.italic, undefined);
  assert.strictEqual(note.widthFactor, undefined);
  assert.strictEqual(note.value, "PLAIN CALLOUT");
});

t("an MTEXT carries its inline family too", () => {
  const doc = convert.dwgDatabaseToDxfDocument({
    header: {},
    tables: { LAYER: { entries: [{ name: "0", colorIndex: 7 }] }, BLOCK_RECORD: { entries: [] } },
    entities: [{ type: "MTEXT", layer: "0", text: "{\\fTimes New Roman|b0;ROOM 101}", insertPoint: [0, 0, 0], textHeight: 2.5 }],
  }).doc;
  const note = noteOf(doc);
  assert.ok(note, "the mtext is drawn");
  assert.strictEqual(note.font, "Times New Roman");
  assert.strictEqual(note.value, "ROOM 101");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
