// The entity-data export names objects the way the rest of the app does.
//
// DATAEXTRACT writes one row per entity with the raw type, so on his drawing a
// hatch row said LWPOLYLINE and each callout piece came out as its own
// LWPOLYLINE or TEXT row. Native DATAEXTRACT names the object: HATCH,
// MULTILEADER. The row keeps its entity handle, because the export is
// per-entity; only the name it carries changes.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".dataextract-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/entity-export.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const X = require(find(out, "entity-export.js"));

const ring = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
const cell = (row, i) => row.split(",")[i];
const hatch = { type: "LWPOLYLINE", handle: "1A2", layer: "A-WALL-PATT", color: 7, closed: true, points: ring, hatch: { solid: true, loops: [ring] } };
const piece = { type: "LWPOLYLINE", handle: "1A3", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "leader" } };
const note = { type: "TEXT", handle: "1A4", layer: "comments P3", value: "PK-1, raise an RFP", height: 150, position: { x: 1, y: 2 } };
const line = { type: "LINE", handle: "1A5", layer: "A-WALL", start: { x: 5, y: 6 }, end: { x: 7, y: 6 } };

t("the header is unchanged", () => assert.strictEqual(X.ENTITY_CSV_HEADER, "handle,type,layer,color,linetype,lineweight_mm,text,x,y"));
t("a hatch row names HATCH and keeps its own handle", () => {
  const row = X.entityCsvRow(hatch);
  assert.strictEqual(cell(row, 0), "1A2");
  assert.strictEqual(cell(row, 1), "HATCH");
  assert.strictEqual(cell(row, 2), "A-WALL-PATT");
});
t("a callout piece names MULTILEADER", () => assert.strictEqual(cell(X.entityCsvRow(piece), 1), "MULTILEADER"));
t("a plain line and its coordinates are unchanged", () => {
  const row = X.entityCsvRow(line);
  assert.strictEqual(cell(row, 1), "LINE");
  assert.strictEqual(cell(row, 7), "5.0000");
  assert.strictEqual(cell(row, 8), "6.0000");
});
t("a text cell with a comma is quoted", () => {
  const row = X.entityCsvRow(note);
  assert.ok(row.includes('"PK-1, raise an RFP"'), "text must be quoted: " + row);
  assert.strictEqual(cell(row, 1), "TEXT");
});
t("the export is wired to that one row builder", () => {
  const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/for \(const e of modelEnts\) rows\.push\(EntityExport\.entityCsvRow\(e\)\)/.test(viewer), "extractEntityCsv must build rows with entityCsvRow");
  assert.ok(!/^\s+e\.type,$/m.test(viewer.slice(viewer.indexOf("function extractEntityCsv"), viewer.indexOf("function extractEntityCsv") + 800)), "and must not emit the raw type");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
