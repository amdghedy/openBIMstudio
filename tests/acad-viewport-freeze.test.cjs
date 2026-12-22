/* A DWG's viewport keeps the layers it froze (engine JSON -> DxfDocument viewport). */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "acadvp-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };
const vp = (h, extra) => ({ handle: h, type: "VIEWPORT", layer: "0", center: [0, 0, 0], width: 100, height: 50, viewCenter: [0, 0, 0], viewHeight: 50, twist: 0, ...extra });
const line = (h) => ({ handle: h, type: "LINE", layer: "0", start: [0, 0, 0], end: [1, 0, 0] });
const raw = (viewport) => ({
  entities: [line("10"), viewport],
  blockRecords: [{ name: "*Paper_Space0", entityHandles: ["10", viewport.handle] }],
  layers: [{ name: "A-GRID" }, { name: "A-WALL" }],
  linetypes: [],
});
t("a viewport carries the layers it froze", () => {
  const d = E.mapDocument(raw(vp("20", { frozenLayers: ["A-GRID", "A-WALL"] })), "dwg");
  const v = (d.layouts || [])[0]?.viewports?.[0];
  assert.ok(v, "the layout has a viewport");
  assert.deepStrictEqual(v.frozenLayers, ["A-GRID", "A-WALL"]);
});
t("a viewport that froze nothing has no frozenLayers field", () => {
  const d = E.mapDocument(raw(vp("20", {})), "dwg");
  const v = (d.layouts || [])[0]?.viewports?.[0];
  assert.ok(v, "the layout has a viewport");
  assert.strictEqual(v.frozenLayers, undefined, "nothing frozen is not an empty freeze list");
});
t("an empty freeze list is not carried", () => {
  const d = E.mapDocument(raw(vp("20", { frozenLayers: [] })), "dwg");
  const v = (d.layouts || [])[0]?.viewports?.[0];
  assert.strictEqual(v.frozenLayers, undefined);
});
console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
