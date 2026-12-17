// The engine's MLEADER leader path (issue #867).
//
// ACAD does not store a straight leader's landing point on the leader line. The
// line carries a single vertex, the arrow tip, and the point it runs to lives on
// the leader root: its connection point, where the landing starts, plus the
// landing itself (connection point + direction x landing distance) when the
// dogleg is on. acadrust's explode states the same rule
// (src/entities/modification/explode/leaders.rs, leader_line_path and
// landing_line).
//
// write_mleader used to drop every line with fewer than two points, so a drawing
// whose multileaders are all straight leaders (a reflected-ceiling plan with
// eight of them) emitted lines: [] and drew its notes with no leader at all.
//
// The fixture is the smallest case: one multileader, one leader line, one stored
// vertex. It is written by cad-engine-rust (acadrust's DXF writer) and read back
// through the shipped engine, so what is pinned is the reader and the writer
// together:
//
//   1. the engine surfaces one MLEADER with one leader line;
//   2. that line is a three-point path: the arrow tip, the root's connection
//      point, and the landing end;
//   3. the coordinates are the fixture's own, so a writer that invents geometry
//      or drops the landing fails here;
//   4. the note text still comes through.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mleader-path-"));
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

// The engine's own JSON, before the app's conversion turns a multileader into
// a polyline plus text: this test is about what the Rust writer emits.
async function readFixture() {
  const wasm = fs.readFileSync(wasmPath);
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  if (!ready) throw new Error("engine did not load");
  const inst = await acad.loadAcadEngine();
  const ex = inst.exports;
  const bytes = fs.readFileSync(FIXTURE);
  const ptr = ex.obim_alloc(bytes.length);
  new Uint8Array(ex.memory.buffer, ptr, bytes.length).set(bytes);
  const resPtr = ex.obim_read(ptr, bytes.length);
  const len = new DataView(ex.memory.buffer).getUint32(resPtr, true);
  const json = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, resPtr + 4, len));
  const found = [];
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v.type === "MLEADER") found.push(v);
    Object.values(v).forEach(walk);
  };
  walk(JSON.parse(json));
  return found;
}

(async () => {
const leaders = await readFixture();

t("the fixture surfaces one MLEADER", () => {
  assert.strictEqual(leaders.length, 1, `expected 1 MLEADER, got ${leaders.length}`);
});

t("its single stored leader line becomes a three-point path", () => {
  const ml = leaders[0];
  assert.ok(Array.isArray(ml.lines), "lines must be an array");
  assert.strictEqual(ml.lines.length, 1, `expected 1 leader line, got ${ml.lines.length}`);
  assert.strictEqual(ml.lines[0].length, 3, `expected a 3-point path, got ${JSON.stringify(ml.lines[0])}`);
});

t("the path is the arrow tip, the root connection point, then the landing end", () => {
  const pts = leaders[0].lines[0];
  assert.deepStrictEqual(pts[0].map(Math.round), [4, -6, 0], "the arrow tip is the line's own vertex");
  assert.deepStrictEqual(pts[1].map(Math.round), [20, 2, 0], "the second point is the root's connection point");
  assert.deepStrictEqual(pts[2].map(Math.round), [23, 2, 0], "the third point is connection + direction x landing distance");
});

t("the note text still comes through", () => {
  assert.match(String(leaders[0].text ?? ""), /TAG-1 straight leader/);
});

console.log(`\nacad-mleader-leader-path: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
})();
