// LIST names objects and counts objects, not the pieces they are drawn from.
//
// showSelectionList() built its Type column from e.type and its header from the
// selection size, so on his drawing LIST said "LWPOLYLINE" for a hatch, split
// one callout into three rows, and reported "3 objects selected" for it.
//
// What is pinned here: the selection summary counts a callout once and still
// reports the entity count beside it, and the LIST panel uses both the object
// type and that summary.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".list-objects-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/compound-objects.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const C = require(find(out, "compound-objects.js"));

const ring = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
const ents = [
  { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "leader" } },
  { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "arrow" } },
  { type: "TEXT", layer: "comments P3", value: "note", meta: { mleaderId: "ml-1", role: "text" } },
  { type: "LWPOLYLINE", layer: "A-WALL-PATT", closed: true, points: ring, hatch: { solid: true, loops: [ring] } },
  { type: "LINE", layer: "A-WALL", start: { x: 0, y: 0 }, end: { x: 5, y: 0 } },
];

t("one callout is one object and three entities", () => {
  assert.deepStrictEqual(C.selectionObjectCount(ents, [0, 1, 2]), { objects: 1, entities: 3 });
});
t("a mixed selection counts objects, not entities", () => {
  assert.deepStrictEqual(C.selectionObjectCount(ents, [0, 1, 2, 3, 4]), { objects: 3, entities: 5 });
});
t("a plain single entity reports one of each", () => {
  assert.deepStrictEqual(C.selectionObjectCount(ents, [4]), { objects: 1, entities: 1 });
});
t("indices outside the drawing are ignored in the entity count", () => {
  assert.deepStrictEqual(C.selectionObjectCount(ents, [4, 99]), { objects: 1, entities: 1 });
});
t("the LIST panel names the object type and uses that summary", () => {
  const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  const at = viewer.indexOf("function showSelectionList(): void {");
  const body = viewer.slice(at, at + 1800);
  assert.ok(/Compound\.objectTypeOf\(e\)/.test(body), "the Type column must come from objectTypeOf");
  assert.ok(/Compound\.selectionObjectCount\(ents, sel\)/.test(body), "the header must count objects");
  assert.ok(!/<td>\$\{escapeHtml\(e\.type\)\}<\/td>/.test(body), "and must not print the raw entity type");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
