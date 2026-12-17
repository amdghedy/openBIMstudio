// MINSERT: an insert arrayed in rows and columns.
//
// The DXF reader had a case for INSERT but none for MINSERT, so an arrayed
// reference fell through as an unknown entity and was dropped: a drawing whose
// only content was an array refused to import ("the file has no drawable
// geometry"), and in a mixed drawing the array vanished silently. The DWG path
// expanded the same array, so a DXF and a DWG of one drawing disagreed.
//
// Proved here against tests/fixtures/block-array.dxf, built from invented
// coordinates by scripts/make-block-fixture.mjs — no client drawing involved:
//   1. the DXF reader produces an INSERT reference carrying rows, columns and spacings;
//   2. resolving that reference yields the whole grid;
//   3. a DXF we write for the array says MINSERT, and reading it back keeps the grid;
//   4. the acadrust engine path (the one a DWG takes) expands the same file to the same grid.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".minsert-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
for (const src of ["dxf-reader", "dxf-writer", "block-refs", "acad-engine"]) {
  execSync(`npx tsc src/modules/drawings/${src}.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
}
const dxfReader = require(find(out, "dxf-reader.js"));
const dxfWriter = require(find(out, "dxf-writer.js"));
const refs = require(find(out, "block-refs.js"));
const acad = require(find(out, "acad-engine.js"));

const FIXTURE = path.join(root, "tests", "fixtures", "block-array.dxf");
const text = fs.readFileSync(FIXTURE, "utf8");
// The flat model is what the editor opens with: the array is expanded into its cells.
const doc = dxfReader.parseDxf(text);
// The native model keeps the reference and its rows/columns, which is what the
// block edit dialog and the writer work from.
const native = dxfReader.parseDxf(text, { nativeBlocks: true });

console.log("== the DXF reader keeps an arrayed reference ==");

t("a MINSERT imports as its whole grid instead of nothing", () => {
  // Before the reader had a MINSERT case this file imported as "no drawable
  // geometry": the only entity was the array and it was dropped.
  assert.strictEqual(doc.entities.length, 8, `expanded to ${doc.entities.length} primitives`);
  assert.ok(doc.entities.every((e) => e.type === "LWPOLYLINE" || e.type === "CIRCLE"), "unexpected primitive type");
});

t("in the native model it is one INSERT reference", () => {
  assert.strictEqual(native.entities.length, 1, `expected one entity, got ${native.entities.length}`);
  const ins = native.entities[0];
  assert.strictEqual(ins.type, "INSERT", `entity type ${ins.type}`);
  assert.strictEqual(ins.name, "SQUARE", `block name ${ins.name}`);
});

t("its rows, columns and spacings come from groups 70/71/44/45", () => {
  const ins = native.entities[0];
  assert.strictEqual(ins.columns, 2, `columns ${ins.columns}`);
  assert.strictEqual(ins.rows, 2, `rows ${ins.rows}`);
  assert.strictEqual(ins.columnSpacing, 300, `column spacing ${ins.columnSpacing}`);
  assert.strictEqual(ins.rowSpacing, 300, `row spacing ${ins.rowSpacing}`);
});

t("resolving the reference yields the whole grid, not one cell", () => {
  const ins = native.entities[0];
  const resolved = refs.resolveInsert(native.blocks, ins);
  // The SQUARE block body is one polyline and one circle: four cells is eight primitives.
  assert.strictEqual(resolved.length, 8, `resolved ${resolved.length} primitives`);
  // One polyline per cell: its first point is the cell origin.
  const xs = resolved.filter((e) => e.type === "LWPOLYLINE").map((e) => Math.round(e.points[0].x));
  const uniq = [...new Set(xs)].sort((a, b) => a - b);
  assert.deepStrictEqual(uniq, [0, 300], `cell origins ${JSON.stringify(uniq)}`);
});

console.log("== the array survives a DXF round trip ==");

t("a written array keeps its rows and columns on the INSERT", () => {
  const written = dxfWriter.writeDxf(native);
  const entities = written.slice(written.lastIndexOf("ENTITIES"));
  // 70/71/44/45 rather than a MINSERT record: the engine's DWG writer refuses a
  // MINSERT, so writing one would break Save as DWG on any drawing with an array.
  assert.ok(!/\nMINSERT\n/.test(written), "the writer emitted a MINSERT record, which the DWG writer cannot encode");
  assert.ok(/\n70\n2\n/.test(entities) && /\n71\n2\n/.test(entities), "the array groups 70/71 are missing");
});

t("reading our own file back keeps the grid", () => {
  const back = dxfWriter.writeDxf(native);
  const flat = dxfReader.parseDxf(back);
  assert.strictEqual(flat.entities.length, 8, `the round trip produced ${flat.entities.length} primitives`);
  const again = dxfReader.parseDxf(back, { nativeBlocks: true });
  const ins = again.entities.find((e) => e.type === "INSERT");
  assert.ok(ins, "the round trip dropped the reference");
  assert.strictEqual(ins.columns, 2, `columns after round trip ${ins.columns}`);
  assert.strictEqual(ins.rows, 2, `rows after round trip ${ins.rows}`);
  assert.strictEqual(refs.resolveInsert(again.blocks, ins).length, 8, "the round trip lost cells");
});

console.log("== both readers agree (acadrust engine path) ==");

(async () => {
  const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  // The DWG path is the engine's: write the array out as a DWG, then read that
  // DWG back. If the array survives both legs, a DWG and a DXF of the same
  // drawing agree.
  const dwg = ready ? await acad.exportDxfToDwg(dxfWriter.writeDxf(native)) : null;
  const engine = dwg ? (await acad.parseWithAcadEngine(dwg, "block-array.dwg", {})).doc : null;

  t("the DWG path expands the same array to the same grid", () => {
    assert.ok(engine, "engine unavailable — cannot check the DWG path");
    assert.strictEqual(engine.entities.length, 8, `the DWG path produced ${engine.entities.length} primitives`);
    const xs = engine.entities.filter((e) => e.type === "LWPOLYLINE").map((e) => Math.round(e.points[0].x));
    assert.deepStrictEqual([...new Set(xs)].sort((a, b) => a - b), [0, 300], `DWG cell origins ${JSON.stringify(xs)}`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
