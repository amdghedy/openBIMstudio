/* A DWG keeps a blank sheet: a layout the drawing names survives with nothing in it. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "acadel-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };
const line = (h) => ({ handle: h, type: "LINE", layer: "0", start: [0, 0, 0], end: [1, 0, 0] });
const raw = (layouts) => ({
  entities: [line("10"), line("11")],
  blockRecords: [
    { name: "*Model_Space", entityHandles: ["10"] },
    { name: "*Paper_Space", entityHandles: [] },
    { name: "*Paper_Space0", entityHandles: ["11"] },
    { name: "*Paper_Space1", entityHandles: [] },
  ],
  layers: [], linetypes: [],
  ...(layouts ? { layouts } : {}),
});
t("a blank sheet the drawing names is kept", () => {
  const d = E.mapDocument(raw([
    { name: "SHEET-A", tabOrder: 1, blockRecord: "*Paper_Space" },
    { name: "SHEET-B", tabOrder: 2, blockRecord: "*Paper_Space0" },
  ]), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.deepStrictEqual(names, ["SHEET-A", "SHEET-B"], "the blank sheet is still a sheet: " + names.join(", "));
  assert.strictEqual((d.layouts || [])[0].entities.length, 0, "it keeps its empty entity list");
});
t("an orphan paper block no LAYOUT names does not invent a tab", () => {
  const d = E.mapDocument(raw([
    { name: "SHEET-A", tabOrder: 1, blockRecord: "*Paper_Space" },
    { name: "SHEET-B", tabOrder: 2, blockRecord: "*Paper_Space0" },
  ]), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.strictEqual(names.length, 2, "the unowned *Paper_Space1 stays out: " + names.join(", "));
});
t("with no LAYOUT objects an empty paper block is still skipped", () => {
  const d = E.mapDocument(raw(null), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.strictEqual(names.length, 1, "only the block with entities: " + names.join(", "));
});
console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
