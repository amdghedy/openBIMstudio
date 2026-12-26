// A quantity takeoff counts objects, not the pieces they are drawn from.
//
// doTakeoff grouped its rows on the raw entity type, so his takeoff CSV
// reported 1,836 LWPOLYLINE (912 of them hatches), split every callout into
// LWPOLYLINE and TEXT rows, and had no HATCH or MULTILEADER line at all, while
// native DATAEXTRACTION groups a takeoff by object type. His CSV totalled
// 50,529 rows-worth of entities against a drawing of 50,507 objects.
//
// What is pinned here: rows group on the object type a user sees, a callout
// counts once however many pieces it has, and its pieces still contribute their
// length to that row.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".takeoff-objects-"));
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
  { type: "LINE", layer: "A-WALL", start: { x: 0, y: 0 }, end: { x: 100, y: 0 }, __len: 100 },
  { type: "LINE", layer: "A-WALL", start: { x: 0, y: 0 }, end: { x: 50, y: 0 }, __len: 50 },
  { type: "LWPOLYLINE", layer: "A-WALL-PATT", closed: true, points: ring, hatch: { solid: true, loops: [ring] } },
  { type: "LWPOLYLINE", layer: "A-WALL", points: ring },
  { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "leader" }, __len: 40 },
  { type: "LWPOLYLINE", layer: "comments P3", points: ring, meta: { mleaderId: "ml-1", role: "arrow" }, __len: 10 },
  { type: "TEXT", layer: "comments P3", value: "note", meta: { mleaderId: "ml-1", role: "text" } },
];
const rows = C.takeoffRows(ents, (e) => (e.__len === undefined ? null : e.__len));
const byKey = Object.fromEntries(rows.map((r) => [r.type + "|" + r.layer, r]));

t("a hatch is its own HATCH row, not a polyline", () => {
  assert.ok(byKey["HATCH|A-WALL-PATT"], "missing HATCH row: " + JSON.stringify(rows));
  assert.strictEqual(byKey["HATCH|A-WALL-PATT"].count, 1);
});
t("plain polylines are still LWPOLYLINE and no longer absorb the hatches", () => {
  assert.strictEqual(byKey["LWPOLYLINE|A-WALL"].count, 1);
});
t("a callout is one MULTILEADER row, not a polyline and a text row", () => {
  assert.ok(byKey["MULTILEADER|comments P3"], "missing MULTILEADER row: " + JSON.stringify(rows));
  assert.strictEqual(byKey["MULTILEADER|comments P3"].count, 1);
  assert.strictEqual(byKey["LWPOLYLINE|comments P3"], undefined);
  assert.strictEqual(byKey["TEXT|comments P3"], undefined);
});
t("a callout's pieces still contribute their length to its row", () => {
  assert.strictEqual(byKey["MULTILEADER|comments P3"].totalLength, 50);
});
t("the rows add up to the object count, not the entity count", () => {
  assert.strictEqual(ents.length, 7);
  assert.strictEqual(C.drawingObjectCount(ents), 5);
  assert.strictEqual(rows.reduce((n, r) => n + r.count, 0), 5);
});
t("rows are sorted by type then layer", () => {
  const keys = rows.map((r) => r.type + "|" + r.layer);
  assert.deepStrictEqual(keys, [...keys].sort((a, b) => a.localeCompare(b)));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
