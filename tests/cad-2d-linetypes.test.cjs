/* Linetype dash resolution: the file's pattern, the standard library, and what collapses. */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cad2dlt-"));
const tsc = path.join(__dirname, "..", "node_modules", ".bin", "tsc");
const bin = fs.existsSync(tsc) ? tsc : path.join(__dirname, "..", "node_modules", "typescript", "bin", "tsc");
fs.mkdirSync(path.join(out, "emptytypes"), { recursive: true });
execSync(
  `${bin} --noCheck --module commonjs --target ES2022 --moduleResolution node --skipLibCheck ` +
    `--typeRoots ${path.join(out, "emptytypes")} --outDir ${out} src/modules/cad-viewer/viewer-math.ts`,
  { cwd: path.join(__dirname, ".."), stdio: "pipe" },
);
for (const m of ["three", "web-ifc"]) {
  const d = path.join(out, "node_modules", m);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: m, main: "index.js" }));
  fs.writeFileSync(path.join(d, "index.js"), "module.exports = new Proxy({}, { get: () => function () {} });");
}
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const V = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("a pattern the file defines is drawn at its true size", () => {
  assert.deepStrictEqual(V.resolveDash("DASHED", { DASHED: [0.5, -0.25] }, 1, 10), [5, 2.5]);
  assert.deepStrictEqual(V.resolveDash("DASHED", { DASHED: [0.5, -0.25] }, 1, 40), [20, 10]);
  assert.deepStrictEqual(V.resolveDash("DASHED", { DASHED: [12, -6] }, 1, 1), [12, 6]);
});

t("a defined pattern collapses to continuous below 0.8 px on screen", () => {
  assert.deepStrictEqual(V.resolveDash("DASHED", { DASHED: [12, -6] }, 1, 0.01), []);
});

t("a fine dashed line stays dashed at working zoom instead of going solid", () => {
  const d = V.resolveDash("DASHED", { DASHED: [0.5, -0.25] }, 1, 3);
  assert.ok(d.length === 2 && d[0] > 0, JSON.stringify(d));
});

t("a dot is a one-pixel mark with the pattern's own gap", () => {
  assert.deepStrictEqual(V.resolveDash("DOT", { DOT: [0, -6] }, 1, 2), [1, 12]);
  const lib = V.resolveDash("DOT", undefined, 1, 10);
  assert.strictEqual(lib[0], 1);
  assert.strictEqual(lib[1], 2.5);
});

t("the file's own pattern wins over the library", () => {
  assert.deepStrictEqual(V.resolveDash("DASHED", { DASHED: [2, -1] }, 1, 10), [20, 10]);
});

t("a standard name with no definition is drawn at a legible size", () => {
  const a = V.resolveDash("HIDDEN", undefined, 1, 1);
  assert.ok(a.length === 2 && a[0] > 0, JSON.stringify(a));
  const total = a.reduce((x, y) => x + y, 0);
  assert.ok(total > 4 && total < 20, "legible total " + total);
});

t("CENTER2 / DASHEDX2 / ACAD_ISO names resolve to their base proportions", () => {
  const c = V.resolveDash("CENTER2", undefined, 1, 10);
  assert.strictEqual(c.length, 4);
  assert.ok(Math.abs(c[0] / c[1] - 5) < 1e-9, "long dash : short dash");
  assert.ok(Math.abs(c[1] - c[2]) < 1e-9, "short dash : dot gap");
  assert.strictEqual(V.resolveDash("DASHEDX2", undefined, 1, 10).length, 2);
  assert.ok(V.resolveDash("ACAD_ISO02W100", undefined, 1, 1).length === 2);
});

t("an unknown linetype still draws continuous: no invented pattern", () => {
  assert.deepStrictEqual(V.resolveDash("SOMECOMPANY_LT", undefined, 1, 10), []);
  assert.deepStrictEqual(V.resolveDash("CONTINUOUS", undefined, 1, 10), []);
});

t("deep zoom keeps the pattern's proportions instead of going solid", () => {
  const d = V.resolveDash("CENTER", undefined, 1, 4000);
  assert.strictEqual(d.length, 4);
  assert.ok(d.every((v) => v > 0));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
