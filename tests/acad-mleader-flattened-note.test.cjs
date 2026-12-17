// A multileader is drawn as geometry, so a DXF save cannot carry it back (#872).
//
// The reader flattens a MULTILEADER into open LWPOLYLINEs plus one TEXT. The
// drawing then holds lines and text, not a multileader, and dxf-writer.ts has no
// MULTILEADER case to write. Nothing used to say so: a drawing round-tripped
// through DXF silently lost the annotation, its arrowhead and its association
// with what it points at.
//
// What is pinned here:
//   1. the count of flattened multileaders is recorded on the document;
//   2. the import summary names it the way skipped classes are named;
//   3. the save-warning wording names the count and the class, and stays empty
//      for a drawing that holds none.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mleader-note-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const acad = require(find(out, "acad-engine.js"));

const FIXTURE = path.join(root, "tests", "fixtures", "mleader-straight-leader.dxf");
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");

t("a drawing with no multileader says nothing", () => {
  assert.strictEqual(acad.describeFlattenedCounts(undefined), "");
  assert.strictEqual(acad.describeFlattenedCounts({}), "");
  assert.strictEqual(acad.describeFlattenedCounts({ MULTILEADER: 0 }), "");
});

t("the warning names the count and the class, largest first", () => {
  assert.strictEqual(acad.describeFlattenedCounts({ MULTILEADER: 95 }), "95 MULTILEADER");
  assert.strictEqual(acad.describeFlattenedCounts({ MULTILEADER: 95, TOLERANCE: 4 }), "95 MULTILEADER, 4 TOLERANCE");
});

(async () => {
  const wasm = fs.readFileSync(wasmPath);
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const res = ready ? await acad.parseWithAcadEngine(new Uint8Array(fs.readFileSync(FIXTURE)), "mleader-straight-leader.dxf", {}) : null;

  t("the reader records the flattened multileader on the document", () => {
    assert.ok(res && res.doc, "engine unavailable — cannot check the document");
    assert.deepStrictEqual(res.doc.flattened, { MULTILEADER: 1 });
  });

  t("the import summary says it was read as geometry", () => {
    assert.match(res.summary, /1 MULTILEADER read as geometry/);
  });

  t("the geometry itself still draws", () => {
    assert.ok(res.doc.entities.some((e) => e.type === "LWPOLYLINE"), "the leader lines are drawn");
    assert.ok(res.doc.entities.some((e) => e.type === "TEXT"), "the note text is drawn");
    assert.ok(!res.doc.entities.some((e) => e.type === "MULTILEADER" || e.type === "MLEADER"), "no multileader entity exists in the model");
  });

  console.log(`\nacad-mleader-flattened-note: ${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
