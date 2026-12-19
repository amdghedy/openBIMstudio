/* A DWG's sheets keep the names the drawing was saved with (engine JSON -> DxfDocument). */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "acadl-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };
const line = (h) => ({ handle: h, type: "LINE", layer: "0", start: [0, 0, 0], end: [1, 0, 0] });
const raw = (layouts) => ({
  entities: [line("10"), line("11")],
  blockRecords: [
    { name: "*Paper_Space0", entityHandles: ["10"] },
    { name: "*Paper_Space1", entityHandles: ["11"] },
  ],
  layers: [], linetypes: [],
  ...(layouts ? { layouts } : {}),
});
t("a sheet reopens under the drawing's own name", () => {
  const d = E.mapDocument(raw([
    { name: "SHEET-A", tabOrder: 1, blockRecord: "*Paper_Space0" },
    { name: "SHEET-B", tabOrder: 2, blockRecord: "*Paper_Space1" },
  ]), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.deepStrictEqual(names, ["SHEET-A", "SHEET-B"]);
});
t("without LAYOUT names the block record still names the sheet", () => {
  const d = E.mapDocument(raw(null), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.strictEqual(names.length, 2);
  assert.ok(names.every((n) => /paper/i.test(n)), "falls back to the block record: " + names.join(", "));
});
t("a LAYOUT that owns no paper-space block is ignored", () => {
  const d = E.mapDocument(raw([{ name: "GHOST", tabOrder: 9, blockRecord: "*Paper_Space9" }]), "dwg");
  const names = (d.layouts || []).map((l) => l.name);
  assert.strictEqual(names.length, 2);
  assert.ok(!names.includes("GHOST"), "a name with no sheet behind it is not invented");
});
console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
