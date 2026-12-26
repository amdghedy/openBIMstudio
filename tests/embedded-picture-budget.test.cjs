/* Which embedded pictures a parse pulls, and under what budget. The engine
   reports every OLE frame it found; only the drawable kinds are pulled, paper
   space first, and the budget is a hard cap rather than a hint. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "embpic-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };

const m = (handle, kind, size, paper) => ({ handle, kind, size, paper });

t("every drawable kind is pulled; a kind nothing can draw is not a candidate", () => {
  // All four kinds a drawing carries are drawable now: the WMF player reads a
  // WMF, the EMF decoder reads the bitmap an EMF carries, and the bitmap
  // decoder reads a raster or dib frame, which is a Windows bitmap on its own.
  const r = E.selectEmbeddedPictures([
    m("1", "wmf", 100, true),
    m("2", "emf", 200, true),
    m("3", "raster", 300, true),
    m("4", "dib", 400, true),
    m("5", "unknown", 500, true),
  ]);
  assert.deepStrictEqual(r.selected.map((x) => x.handle), ["1", "2", "3", "4"]);
  assert.strictEqual(r.skipped.length, 0, "an undrawable kind is not counted as skipped - it was never a candidate");
  assert.strictEqual(r.bytes, 1000);
});

t("paper-space frames come first", () => {
  const r = E.selectEmbeddedPictures([m("a", "wmf", 10, false), m("b", "wmf", 10, true)]);
  assert.deepStrictEqual(r.selected.map((x) => x.handle), ["b", "a"]);
});

t("the budget is a hard cap and the overflow is reported, not dropped", () => {
  const r = E.selectEmbeddedPictures([m("a", "wmf", 60, true), m("b", "wmf", 60, true)], 100);
  assert.deepStrictEqual(r.selected.map((x) => x.handle), ["a"]);
  assert.deepStrictEqual(r.skipped.map((x) => x.handle), ["b"]);
  assert.strictEqual(r.bytes, 60);
});

t("a zero-size frame is not a candidate", () => {
  const r = E.selectEmbeddedPictures([m("a", "wmf", 0, true), m("b", "wmf", 5, true)]);
  assert.deepStrictEqual(r.selected.map((x) => x.handle), ["b"]);
});

t("the default budget is the documented 32 MB", () => {
  assert.strictEqual(E.EMBEDDED_PICTURE_BUDGET, 32 * 1024 * 1024);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
