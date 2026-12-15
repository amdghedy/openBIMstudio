/**
 * tests/print-text-arabic.test.cjs
 *
 * Sheet plots in Arabic (and any script the PDF WinAnsi encoding cannot carry).
 *
 * The PDF plotters embed PDF standard Helvetica, which threw on the first Arabic
 * character and failed the whole plot. print-text.ts shapes Arabic itself and
 * draws it as glyph outlines from the bundled Naskh face, keeping WinAnsi text
 * as real text so Latin stays searchable.
 *
 * Covered here: the joining table's forms, the lam-alef ligature, bidi order,
 * run splitting, and which pdf-lib call each kind of string makes.
 *
 * The joining table is generated from Unicode 16.0.0:
 *   curl -O https://www.unicode.org/Public/16.0.0/ucd/UnicodeData.txt
 *   curl -O https://www.unicode.org/Public/16.0.0/ucd/ArabicShaping.txt
 * then read the <form> BASE decompositions of U+FE70..U+FEFC (UnicodeData) and
 * the joining type of each base letter (ArabicShaping).
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const Module = require("module");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-printtext-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node ` +
  `--lib es2022,dom --skipLibCheck --noCheck --esModuleInterop ` +
  `src/modules/export/print-text.ts src/modules/export/arabic-forms.ts`,
  { cwd: root, stdio: "inherit" },
);

// The compiled modules require bidi-js and opentype.js from the repo.
process.env.NODE_PATH = path.join(root, "node_modules");
Module._initPaths();

const pt = require(path.join(out, "print-text.js"));
const { parse } = require(path.join(root, "node_modules", "opentype.js"));

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}\n      ${err && err.message}`);
  }
}

const cps = (s) => Array.from(s, (c) => c.codePointAt(0));
const hex = (s) => cps(s).map((c) => "U+" + c.toString(16).toUpperCase()).join(" ");

console.log("print-text (Arabic plotting)");

check("WinAnsi strings stay text: ASCII, Latin-1, CP1252 extras", () => {
  assert.strictEqual(pt.isWinAnsiSafe("Level 0 Plan · 1:100"), true);
  assert.strictEqual(pt.isWinAnsiSafe("Café — 9.55 m"), true); // é, em dash, middle dot
  assert.strictEqual(pt.isWinAnsiSafe("€ 12.00"), true);
});

check("diameter Ø (U+00D8) is WinAnsi-safe, ⌀/⌒ are not", () => {
  // Batch 0b: diameter dimensions print Ø so the PDF standard font can
  // carry them as searchable text; ⌀ (U+2300) and ⌒ (U+2312) cannot.
  assert.strictEqual(pt.isWinAnsiSafe("Ø 2000"), true);
  assert.strictEqual(pt.isWinAnsiSafe("ARC 1500"), true);
  assert.strictEqual(pt.isWinAnsiSafe("\u2300 2000"), false);
  assert.strictEqual(pt.isWinAnsiSafe("\u2312 1500"), false);
});

check("Arabic, Hebrew and CJK need outlines", () => {
  assert.strictEqual(pt.isWinAnsiSafe("م"), false);
  assert.strictEqual(pt.isWinAnsiSafe("שלום"), false);
  assert.strictEqual(pt.isWinAnsiSafe("図面"), false);
});

check("joining: dual letter takes initial then final form", () => {
  // U+FE91 beh initial, U+FE90 beh final
  assert.deepStrictEqual(cps(pt.shapeArabic("بب")), [0xfe91, 0xfe90], hex(pt.shapeArabic("بب")));
});

check("joining: three dual letters are initial, medial, final", () => {
  // U+FE91 beh initial, U+FE92 beh medial, U+FE90 beh final
  assert.deepStrictEqual(cps(pt.shapeArabic("ببب")), [0xfe91, 0xfe92, 0xfe90], hex(pt.shapeArabic("ببب")));
});

check("joining: a right-joining alef never joins to the next letter", () => {
  // ا ل: alef isolated U+FE8D, then the lam has nothing to join, isolated U+FEDD
  assert.deepStrictEqual(cps(pt.shapeArabic("ال")), [0xfe8d, 0xfedd], hex(pt.shapeArabic("ال")));
});

check("lam-alef becomes one ligature glyph", () => {
  assert.deepStrictEqual(cps(pt.shapeArabic("لا")), [0xfefb], hex(pt.shapeArabic("لا"))); // isolated
  // beh + lam + alef: lam joins the beh, so the ligature takes its final form
  assert.deepStrictEqual(cps(pt.shapeArabic("بلا")), [0xfe91, 0xfefc], hex(pt.shapeArabic("بلا")));
});

check("a diacritic between letters does not break the join", () => {
  const plain = cps(pt.shapeArabic("بب"));
  const withFatha = cps(pt.shapeArabic("\u0628\u064e\u0628"));
  assert.deepStrictEqual(withFatha.filter((c) => c !== 0x064e), plain, hex(pt.shapeArabic("\u0628\u064e\u0628")));
});

check("bidi: a pure Arabic line is reversed into drawing order", () => {
  const shaped = pt.shapeArabic("مبنى");
  const visual = pt.reorderForPlot(shaped);
  assert.deepStrictEqual(cps(visual), cps(shaped).reverse(), hex(visual));
});

check("bidi: the Latin tail of a mixed line keeps its own order", () => {
  const visual = pt.reorderForPlot(pt.shapeArabic("مشروع سكني / Residential"));
  assert.ok(visual.endsWith("Residential"), hex(visual));
  assert.ok(visual.indexOf("/") > 0 && visual.indexOf("/") < visual.indexOf("Residential"));
});

check("runs split into outline and text pieces", () => {
  const visual = pt.shapeForPlot("مشروع سكني / Residential");
  const runs = pt.splitRuns(visual);
  assert.deepStrictEqual(runs.map((r) => r.safe), [false, true], JSON.stringify(runs.map((r) => [r.safe, r.text])));
  assert.strictEqual(runs[1].text, "/ Residential");
});

// ---- drawing: which pdf-lib call each string makes -------------------------
const fontBytes = fs.readFileSync(path.join(root, "public", "fonts", "NotoNaskhArabic-Regular.ttf"));
const face = parse(fontBytes.buffer.slice(fontBytes.byteOffset, fontBytes.byteOffset + fontBytes.byteLength));

const fakeFont = { widthOfTextAtSize: (t, s) => t.length * s * 0.5 };
function fakePage() {
  return {
    calls: [],
    drawText(text, opts) { this.calls.push({ op: "text", text, opts }); },
    drawSvgPath(d, opts) { this.calls.push({ op: "path", d, opts }); },
  };
}

check("a Latin label is still drawn as searchable text", () => {
  const r = pt.createPlotTextRenderer(face);
  const page = fakePage();
  r.draw(page, "Level 0 Plan", { x: 10, y: 20, size: 6, font: fakeFont });
  assert.strictEqual(page.calls.length, 1);
  assert.strictEqual(page.calls[0].op, "text");
  assert.strictEqual(page.calls[0].text, "Level 0 Plan");
});

check("an Arabic label is drawn as outlines and never throws", () => {
  const r = pt.createPlotTextRenderer(face);
  const page = fakePage();
  r.draw(page, "مبنى سكني", { x: 10, y: 20, size: 6, font: fakeFont });
  assert.strictEqual(page.calls.length, 1);
  assert.strictEqual(page.calls[0].op, "path");
  assert.ok(page.calls[0].d.startsWith("M"), page.calls[0].d.slice(0, 40));
  assert.ok(page.calls[0].d.length > 100, "outline has real geometry");
});

check("a mixed label draws both: outlines then text, laid out left to right", () => {
  const r = pt.createPlotTextRenderer(face);
  const page = fakePage();
  r.draw(page, "مشروع سكني / Residential", { x: 10, y: 20, size: 6, font: fakeFont });
  assert.deepStrictEqual(page.calls.map((c) => c.op), ["path", "text"]);
  assert.strictEqual(page.calls[0].opts.x, 10, "the outline run starts at the requested x");
  assert.strictEqual(page.calls[1].text, "/ Residential");
  assert.ok(page.calls[1].opts.x > 10, "the Latin run follows the Arabic run");
});

check("width() measures the same runs it draws", () => {
  const r = pt.createPlotTextRenderer(face);
  const latin = r.width("Level 0", 6, fakeFont);
  assert.strictEqual(latin, "Level 0".length * 6 * 0.5);
  const arabic = r.width("مبنى سكني", 6, fakeFont);
  assert.ok(arabic > 0 && Number.isFinite(arabic), String(arabic));
  const mixed = r.width("مشروع سكني / Residential", 6, fakeFont);
  assert.ok(mixed > arabic, "a mixed line is wider than its Arabic half");
});

check("a missing face is an honest error, not a silent empty label", () => {
  const r = pt.createPlotTextRenderer(null);
  const page = fakePage();
  assert.throws(() => r.draw(page, "مبنى", { x: 0, y: 0, size: 6, font: fakeFont }), /plotting font/);
  // ...and a Latin label still plots without the face.
  r.draw(page, "Level 0", { x: 0, y: 0, size: 6, font: fakeFont });
  assert.strictEqual(page.calls[0].op, "text");
});

check("every presentation form the shaper can pick exists in the bundled face", () => {
  const { ARABIC_LETTER_FORMS, LAM_ALEF_LIGATURES } = require(path.join(out, "arabic-forms.js"));
  const missing = [];
  for (const [base, forms] of Object.entries(ARABIC_LETTER_FORMS)) {
    for (const field of ["iso", "fin", "ini", "med"]) {
      const cp = forms[field];
      if (cp === undefined) continue;
      if (face.charToGlyph(String.fromCodePoint(cp)).index === 0) missing.push(`${base}.${field}=U+${cp.toString(16)}`);
    }
  }
  for (const [alef, lig] of Object.entries(LAM_ALEF_LIGATURES)) {
    for (const field of ["isolated", "final"]) {
      const cp = lig[field];
      if (face.charToGlyph(String.fromCodePoint(cp)).index === 0) missing.push(`lig${alef}.${field}=U+${cp.toString(16)}`);
    }
  }
  assert.deepStrictEqual(missing, [], "missing glyphs: " + missing.join(", "));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
