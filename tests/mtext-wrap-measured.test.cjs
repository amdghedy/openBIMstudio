// MTEXT wraps at the width it is DRAWN at, not at a stroke-font estimate (#1063).
//
// Wrapping counted characters against a flat 0.6 em advance, which is the stroke
// font's. A note that names a real typeface draws at roughly 0.36 em per
// character, so the same box broke at about 60% of its declared width: his PK-1
// callout declares 9,280.2 mm at 800 mm text height, measures 7,226 mm on one
// line, and broke after "an" at 4,890 mm. Two sibling callouts with the same
// string and 16,424.8 / 16,371.5 mm boxes broke the same way although the whole
// note fits inside them.
//
// The fix measures each word in the face the canvas will draw, so a line that
// fits is never broken. Node has no canvas, so this suite installs a measurer
// with a known advance and pins the behaviour on it: same input, measured, and
// the character estimate kept as the headless fallback.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mtext-wrap-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });

// A measurer with a known advance: 0.36 em per character, the width a real
// typeface draws at. Installed before the module measures anything.
const ADVANCE = 0.36;
let fontPx = 0;
global.document = {
  createElement: () => ({
    getContext: () => ({
      set font(v) { const m = /(\d+(?:\.\d+)?)px/.exec(String(v)); fontPx = m ? Number(m[1]) : 0; },
      get font() { return ""; },
      measureText: (text) => ({ width: String(text).length * fontPx * ADVANCE }),
    }),
  }),
};
const M = require(find(out, "viewer-math.js"));

const NOTE = "PK-1 to raise an RFP to change ceiling pattern";
const note = (wrapWidth, extra = {}) => ({
  type: "TEXT", layer: "comments P3", position: { x: 0, y: 0, z: 0 },
  height: 800, value: NOTE, font: "Times New Roman", wrapWidth, ...extra,
});
const lineText = (lines) => lines.map((l) => l.map((r) => r.text).join(""));

t("the measured note fits the 9,280.2 mm box on two lines", () => {
  const lines = lineText(M.textRuns(note(9280.2)));
  assert.strictEqual(lines.length, 2, `expected two lines, got ${JSON.stringify(lines)}`);
  assert.ok(lines[0].startsWith("PK-1 to raise an RFP"), lines[0]);
  assert.ok(lines[1].length > 0, "the second line carries the rest");
});

t("the 16,424.8 and 16,371.5 mm callouts hold the same note on one line", () => {
  for (const w of [16424.8, 16371.5]) {
    const lines = lineText(M.textRuns(note(w)));
    assert.strictEqual(lines.length, 1, `box ${w} should hold the note on one line, got ${JSON.stringify(lines)}`);
  }
});

t("no wrapped line is wider than its box", () => {
  for (const w of [9280.2, 6000, 3000]) {
    const lines = M.textRuns(note(w));
    for (const line of lines) {
      const width = line.reduce((s, r) => s + r.text.length * 800 * ADVANCE, 0);
      assert.ok(width <= w + 1e-6, `line ${JSON.stringify(line.map((r) => r.text).join(""))} is ${width} wide in a ${w} box`);
    }
  }
});

t("a word wider than the box is split by characters, as native CAD does", () => {
  const long = { ...note(2000), value: "SUPERCALIFRAGILISTICEXPIALIDOCIOUS" };
  const lines = lineText(M.textRuns(long));
  assert.ok(lines.length > 1, "a word that cannot fit is split");
  for (const line of lines) assert.ok(line.length * 800 * ADVANCE <= 2000 + 1e-6, `line ${line} too wide`);
});

t("with no canvas the character estimate still wraps (headless fallback)", () => {
  // A second module instance without a document: the estimate path must stay.
  const saved = global.document;
  delete global.document;
  delete require.cache[require.resolve(find(out, "viewer-math.js"))];
  const headless = require(find(out, "viewer-math.js"));
  const lines = headless.textRuns(note(9280.2));
  assert.ok(lines.length >= 2, "the estimate still breaks the note into lines");
  global.document = saved;
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
