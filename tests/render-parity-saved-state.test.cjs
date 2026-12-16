// Render parity: the state a drawing is saved in.
//
// A plan opened in the native app opens with the view, the coordinate system
// and the layer state the file was saved with. This proves the reader carries
// that state through, on both paths (the acadrust engine used for DWG and the
// ASCII DXF reader), against tests/fixtures/saved-state.dxf — built from
// invented coordinates by scripts/make-saved-state-fixture.mjs, no client
// drawing involved.
//
//   1. UCS: the file's named, rotated, offset coordinate system is read, and
//      the status-bar transform maps world points into it.
//   2. Named views: the VIEW table's views are read with their centre, extent
//      and twist, and restore to a usable editor view.
//   3. Layer state: frozen, off and locked survive the read.
//   4. Both readers agree: the engine path and the DXF path produce the same
//      UCS and the same named view.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".saved-state-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
execSync(`npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const acad = require(find(out, "acad-engine.js"));
const dxfReader = require(find(out, "dxf-reader.js"));
const VM = require(find(out, "viewer-math.js"));

const FIXTURE = path.join(root, "tests", "fixtures", "saved-state.dxf");
const bytes = fs.readFileSync(FIXTURE);
const ab = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

const dxf = dxfReader.readDxfText ? dxfReader.readDxfText(bytes.toString("utf8")) : dxfReader.parseDxf(bytes.toString("utf8"));
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

console.log("== the drawing's own UCS (DXF reader) ==");

t("the named, offset, rotated UCS is read from the header", () => {
  assert.ok(dxf.ucs, "no UCS on the document");
  assert.strictEqual(dxf.ucs.name, "SITE GRID");
  assert.ok(near(dxf.ucs.origin.x, 1000) && near(dxf.ucs.origin.y, 500), `origin ${JSON.stringify(dxf.ucs.origin)}`);
  assert.ok(near(dxf.ucs.xAxis.x, Math.cos(Math.PI / 6), 1e-9) && near(dxf.ucs.xAxis.y, 0.5, 1e-9), `X axis ${JSON.stringify(dxf.ucs.xAxis)}`);
  assert.ok(near(dxf.ucs.yAxis.x, -0.5, 1e-9) && near(dxf.ucs.yAxis.y, Math.cos(Math.PI / 6), 1e-9), `Y axis ${JSON.stringify(dxf.ucs.yAxis)}`);
});

t("the coordinate readout maps world points into that UCS", () => {
  const origin = VM.worldToUcs({ x: 1000, y: 500 }, dxf.ucs);
  assert.ok(near(origin.x, 0, 1e-9) && near(origin.y, 0, 1e-9), `UCS origin reads ${JSON.stringify(origin)}`);
  // One unit along the UCS X axis is 30 degrees off world X.
  const along = VM.worldToUcs({ x: 1000 + Math.cos(Math.PI / 6), y: 500 + 0.5 }, dxf.ucs);
  assert.ok(near(along.x, 1, 1e-9) && near(along.y, 0, 1e-9), `a point on the UCS X axis reads ${JSON.stringify(along)}`);
  // A world point 1000,500 further out is still reported in the UCS frame.
  const world = VM.worldToUcs({ x: 1000, y: 500 }, null);
  assert.ok(near(world.x, 1000) && near(world.y, 500), "a drawing with no UCS must read raw world coordinates");
});

console.log("== named views (DXF reader) ==");

t("the VIEW table's named view is read with its centre and extent", () => {
  assert.ok(Array.isArray(dxf.namedViews) && dxf.namedViews.length === 1, `named views: ${JSON.stringify(dxf.namedViews)}`);
  const v = dxf.namedViews[0];
  assert.strictEqual(v.name, "GRID A");
  assert.ok(near(v.center.x, 400) && near(v.center.y, 200), `centre ${JSON.stringify(v.center)}`);
  assert.strictEqual(v.height, 400);
});

t("a named view restores to a usable editor view", () => {
  const v = dxf.namedViews[0];
  const restored = VM.savedViewToView({ cx: v.center.x, cy: v.center.y, height: v.height, ...(v.twist ? { twist: v.twist } : {}) }, dxf.extents, 1200, 800, true);
  assert.ok(restored, "the named view did not restore");
  assert.ok(near(restored.cx, 400) && near(restored.cy, 200), "restored to the wrong centre");
  assert.ok(near(restored.scale, 800 / 400, 1e-9), `restored zoom ${restored.scale} does not frame the view's ${v.height} units`);
});

console.log("== layer state as saved ==");

t("frozen, off and locked layers keep their state", () => {
  const byName = Object.fromEntries(dxf.layers.map((l) => [l.name, l]));
  assert.ok(byName["A-ON"], "A-ON missing");
  assert.strictEqual(byName["A-FROZEN"].frozen, true, "A-FROZEN is not frozen");
  assert.strictEqual(byName["A-OFF"].off, true, "A-OFF is not off");
  assert.strictEqual(byName["A-LOCKED"].locked, true, "A-LOCKED is not locked");
  assert.notStrictEqual(byName["A-ON"].frozen, true, "A-ON must stay on");
});

console.log("== both readers agree (acadrust engine path) ==");

(async () => {
  const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const doc = ready ? (await acad.parseWithAcadEngine(new Uint8Array(ab()), "saved-state.dxf", {})).doc : null;

  t("the engine path reads the same UCS as the DXF path", () => {
    assert.ok(doc, "engine unavailable — cannot check the DWG path");
    assert.ok(doc.ucs, "the engine path dropped the UCS");
    assert.strictEqual(doc.ucs.name, "SITE GRID");
    assert.ok(near(doc.ucs.origin.x, dxf.ucs.origin.x) && near(doc.ucs.origin.y, dxf.ucs.origin.y), "engine and DXF origins differ");
    assert.ok(near(doc.ucs.xAxis.x, dxf.ucs.xAxis.x, 1e-9) && near(doc.ucs.xAxis.y, dxf.ucs.xAxis.y, 1e-9), "engine and DXF X axes differ");
  });

  t("the engine path reads the same named view as the DXF path", () => {
    assert.ok(doc, "engine unavailable — cannot check the DWG path");
    assert.ok(Array.isArray(doc.namedViews) && doc.namedViews.length === 1, `engine named views: ${JSON.stringify(doc.namedViews)}`);
    const e = doc.namedViews[0], d = dxf.namedViews[0];
    assert.strictEqual(e.name, d.name);
    assert.ok(near(e.center.x, d.center.x) && near(e.center.y, d.center.y), "centres differ between readers");
    assert.ok(near(e.height, d.height), "extents differ between readers");
  });

  // The same drawing saved as DWG: the engine path is the one a .dwg takes.
  const dwgBytes = fs.readFileSync(path.join(root, "tests", "fixtures", "saved-state.dwg"));
  const dwgAb = dwgBytes.buffer.slice(dwgBytes.byteOffset, dwgBytes.byteOffset + dwgBytes.byteLength);
  const dwgDoc = ready ? (await acad.parseWithAcadEngine(new Uint8Array(dwgAb), "saved-state.dwg", {})).doc : null;

  t("a DWG opens with the UCS and the named view the DXF carries", () => {
    assert.ok(dwgDoc, "engine unavailable — cannot check the DWG path");
    assert.ok(dwgDoc.ucs, "the DWG path dropped the UCS");
    assert.ok(near(dwgDoc.ucs.origin.x, 1000) && near(dwgDoc.ucs.origin.y, 500), `DWG UCS origin ${JSON.stringify(dwgDoc.ucs.origin)}`);
    assert.ok(near(dwgDoc.ucs.xAxis.x, Math.cos(Math.PI / 6), 1e-9) && near(dwgDoc.ucs.xAxis.y, 0.5, 1e-9), "DWG UCS rotation lost");
    assert.ok(Array.isArray(dwgDoc.namedViews) && dwgDoc.namedViews.length === 1, `DWG named views: ${JSON.stringify(dwgDoc.namedViews)}`);
    assert.strictEqual(dwgDoc.namedViews[0].name, "GRID A");
    assert.ok(near(dwgDoc.namedViews[0].center.x, 400) && near(dwgDoc.namedViews[0].center.y, 200), "DWG named view centre lost");
    // Known writer limit, asserted so it cannot change silently: the DXF->DWG
    // writer does not carry $UCSNAME, so a DWG round-trip loses the UCS name
    // (its origin and rotation survive, which is what the view depends on).
    assert.strictEqual(dwgDoc.ucs.name ?? "", "", "the DWG writer started carrying $UCSNAME — drop this note");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
