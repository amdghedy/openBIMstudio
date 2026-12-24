/* 2D engine parity: %% text codes, linetype patterns, hatch definitions, text-style fonts. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cad2dparity-"));
const tsc = path.join(__dirname, "..", "node_modules", ".bin", "tsc");
const bin = fs.existsSync(tsc) ? tsc : path.join(__dirname, "..", "node_modules", "typescript", "bin", "tsc");
// --noCheck emits only; --typeRoots keeps a half-installed @types folder out
// of the compile (the drawing modules have no ambient types of their own).
fs.mkdirSync(path.join(out, "emptytypes"), { recursive: true });
execSync(
  `${bin} --noCheck --module commonjs --target ES2022 --moduleResolution node --skipLibCheck ` +
    `--typeRoots ${path.join(out, "emptytypes")} --outDir ${out} ` +
    `src/modules/drawings/mtext.ts src/modules/cad-viewer/viewer-math.ts`,
  { cwd: path.join(__dirname, ".."), stdio: "pipe" },
);
// The emitted graph imports the 3D libraries the drawing modules never call.
for (const m of ["three", "web-ifc"]) {
  const d = path.join(out, "node_modules", m);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: m, version: "0.0.0", main: "index.js" }));
  fs.writeFileSync(path.join(d, "index.js"), "module.exports = new Proxy({}, { get: () => function () {} });");
}
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const M = require(find(out, "mtext.js"));
const V = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const text = (value, extra = {}) => ({ type: "TEXT", position: { x: 0, y: 0 }, height: 2.5, value, ...extra });

/* ── 1. AutoCAD %% control codes ─────────────────────────────────── */

t("%%C / %%c decode to the diameter sign, not printed as a code", () => {
  assert.deepStrictEqual(M.percentRuns("%%C160 mm").map((r) => r.text), ["Ø160 mm"]);
  assert.deepStrictEqual(M.percentRuns("%%c90mm").map((r) => r.text), ["Ø90mm"]);
  assert.strictEqual(M.cleanText("%%C160 mm"), "Ø160 mm");
  assert.strictEqual(M.cleanText("%%C90 mm"), "Ø90 mm");
});

t("%%D and %%P decode; %%% is a literal percent; %%nnn is a character code", () => {
  assert.strictEqual(M.cleanText("%%D45"), "°45");
  assert.strictEqual(M.cleanText("%%P0.5"), "±0.5");
  assert.strictEqual(M.cleanText("100%%%"), "100%");
  assert.strictEqual(M.cleanText("%%065"), "A");
});

t("%%u and %%o are toggles: no letters on screen, and they close again", () => {
  const runs = M.percentRuns("a%%ub%%uc");
  assert.deepStrictEqual(runs.map((r) => r.text), ["a", "b", "c"]);
  assert.deepStrictEqual(runs.map((r) => !!r.underline), [false, true, false]);
  const over = M.percentRuns("%%oTITLE%%o body");
  assert.deepStrictEqual(over.map((r) => r.text), ["TITLE", " body"]);
  assert.deepStrictEqual(over.map((r) => !!r.overline), [true, false]);
});

t("textRuns decodes a raw value that reached the entity undecoded", () => {
  const lines = V.textRuns(text("%%C250mm"));
  assert.deepStrictEqual(lines.map((ls) => ls.map((r) => r.text).join("")), ["Ø250mm"]);
});

t("textRuns decodes inside stored runs and carries their underline", () => {
  const lines = V.textRuns(text("x", { runs: [{ text: "%%C110 mm" }, { text: "%%uNOTE%%u" }] }));
  assert.deepStrictEqual(lines.map((ls) => ls.map((r) => r.text).join("")), ["Ø110 mmNOTE"]);
  assert.ok(lines[0].some((r) => r.underline), "underline run survives to the canvas");
});

t("textBox measures the decoded text, so hit-testing follows the glyphs", () => {
  const a = V.textBox(text("%%C160 mm"));
  const b = V.textBox(text("Ø160 mm"));
  assert.ok(Math.abs(a.w - b.w) < 1e-9, `${a.w} != ${b.w}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
