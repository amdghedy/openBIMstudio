/* Stroke fonts for SHX text: mapping, glyph parsing and layout. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "strokef-"));
execSync(`npx tsc src/modules/drawings/stroke-font.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const S = require(find(out, "stroke-font.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };

t("SHX names map to the right Hershey set; TrueType names are left alone", () => {
  assert.strictEqual(S.strokeSetFor("romans.shx"), "rowmans"); assert.strictEqual(S.strokeSetFor("SIMPLEX"), "rowmans");
  assert.strictEqual(S.strokeSetFor("isocpeur.shx"), "rowmans"); assert.strictEqual(S.strokeSetFor("romanc.shx"), "rowmand");
  assert.strictEqual(S.strokeSetFor("romant"), "rowmant"); assert.strictEqual(S.strokeSetFor("italicc.shx"), "timesi");
  assert.strictEqual(S.strokeSetFor("scriptc.shx"), "scripts");
  for (const n of ["Arial", "Tahoma", "Simplified Arabic", "monotxt.shx", "", undefined]) assert.strictEqual(S.strokeSetFor(n), undefined, String(n));
});
t("every printable ASCII char has a glyph in every set, caps sit on the baseline and reach ~21 units", () => {
  for (const set of ["rowmans", "rowmand", "rowmant", "timesi", "scripts"]) {
    const f = S.strokeFont(set);
    for (let c = 33; c < 127; c++) assert.ok(f.glyph(String.fromCharCode(c)), set + " missing " + c);
    assert.strictEqual(f.glyph(" ").strokes.length, 0, "space has no strokes");
    const H = f.glyph("H"); const ys = H.strokes.flat().map((p) => p[1]);
    assert.strictEqual(Math.max(...ys), 0, set + " H baseline"); assert.ok(Math.min(...ys) <= -20 && Math.min(...ys) >= -22, set + " H cap height " + Math.min(...ys));
  }
});
t("'I' in romans is a single vertical line; 'H' has three strokes", () => {
  const f = S.strokeFont("rowmans");
  assert.strictEqual(f.glyph("I").strokes.length, 1); assert.strictEqual(f.glyph("H").strokes.length, 3);
});
t("line width is the sum of advances and layout offsets glyphs", () => {
  const f = S.strokeFont("rowmans");
  const w1 = S.strokeLineWidth(f, "A"), w3 = S.strokeLineWidth(f, "AAA");
  assert.ok(w1 > 10 && Math.abs(w3 - 3 * w1) < 1e-9);
  const poly = S.strokeLinePolylines(f, "II");
  assert.ok(Math.abs(poly[1][0][0] - poly[0][0][0] - f.glyph("I").adv) < 1e-9, "2nd glyph offset by the 1st advance");
});
t("unsupported characters (e.g. Arabic) make the line fall back to the normal font", () => {
  const f = S.strokeFont("rowmans");
  assert.strictEqual(S.strokeLineWidth(f, "باب"), null); assert.strictEqual(S.strokeLinePolylines(f, "Aب"), null);
});
t("the symbols AutoCAD's %% codes produce are strokes, not a browser font", () => {
  // %%c, %%d and %%p reach the canvas as Ø, ° and ±: one of them used to flip a
  // whole note to the browser face, which is the typeface of every diameter note
  // on a real drawing being wrong.
  const f = S.strokeFont("rowmans");
  for (const ch of ["°", "Ø", "±", "×", "÷", "⌀", "²", "³", "µ"]) {
    assert.ok(f.glyph(ch), "no glyph for " + ch);
    assert.notStrictEqual(S.strokeLineWidth(f, "Ø160 " + ch), null, ch + " keeps the line in strokes");
  }
  assert.ok(S.strokeLinePolylines(f, "Ø160 MM").length > 5, "a diameter note strokes");
  assert.strictEqual(f.glyph("\u00a0").strokes.length, 0, "a no-break space is a gap");
});
t("a line lays out glyph by glyph: strokes stay, unsupported characters become measured gaps", () => {
  const f = S.strokeFont("rowmans");
  const plain = S.strokeLineLayout(f, "Ø160 MM");
  assert.strictEqual(plain.missing.length, 0);
  assert.ok(plain.polylines.length > 8);
  const mixed = S.strokeLineLayout(f, "AبB", () => 10);
  assert.strictEqual(mixed.missing.length, 1);
  assert.strictEqual(mixed.missing[0].ch, "ب");
  assert.ok(mixed.missing[0].x > 0, "the gap sits after A");
  assert.ok(mixed.polylines.length >= 6, "A and B still stroke");
  assert.ok(Math.abs(mixed.width - (f.glyph("A").adv + 10 + f.glyph("B").adv)) < 1e-9);
});
console.log(`stroke-font: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
