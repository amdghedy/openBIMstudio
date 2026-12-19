// Render parity: a DWG that references a raster image.
//
// A DWG never carries pixels either: it carries the raster's path and the
// placement, and the viewer draws the raster once the file itself is supplied.
// The DXF half is covered by tests/render-parity-images.test.cjs; this covers
// the DWG half against tests/fixtures/image-reference.dwg, which
// scripts/make-image-dwg-fixture.mjs writes through the app's own DWG writer
// and reads straight back. No client drawing is involved: the drawing is the
// invented one from scripts/make-image-fixture.mjs.
//
//   1. the committed DWG is a real DWG and the reader surfaces one IMAGE;
//   2. the reference carries the raster's path, the pixel size and the
//      placement the DXF twin states;
//   3. the entity's box is the image frame, so a DWG opens on the picture;
//   4. the clip boundary crosses the DWG leg too (issue #860 is closed): the
//      reader surfaces the boundary the DXF twin carries.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".dwg-image-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const tsc = (entry) => execSync(
  `npx tsc ${entry} --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`,
  { cwd: root, stdio: "pipe" },
);
tsc("src/modules/drawings/acad-engine.ts");
tsc("src/modules/drawings/dxf-reader.ts");
tsc("src/modules/cad-viewer/viewer-math.ts");
const acad = require(find(out, "acad-engine.js"));
const dxfReader = require(find(out, "dxf-reader.js"));
const VM = require(find(out, "viewer-math.js"));

const DWG = path.join(root, "tests", "fixtures", "image-reference.dwg");
const DXF = path.join(root, "tests", "fixtures", "image-reference.dxf");
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

if (!fs.existsSync(DWG)) {
  console.log("SKIP: tests/fixtures/image-reference.dwg is missing (run node scripts/make-image-dwg-fixture.mjs)");
  process.exit(0);
}
if (!fs.existsSync(wasmPath)) {
  console.log("SKIP: public/cad-engine/obim-cad-engine.wasm is missing (build cad-engine-rust first)");
  process.exit(0);
}

const dwgBytes = fs.readFileSync(DWG);
const dxfImg = dxfReader.parseDxf(fs.readFileSync(DXF, "utf8")).entities.find((e) => e.type === "IMAGE");

t("the fixture is a real DWG, not a renamed DXF", () => {
  assert.strictEqual(dwgBytes.subarray(0, 2).toString(), "AC", "a DWG starts with its version marker");
  assert.ok(/^AC10\d\d$/.test(dwgBytes.subarray(0, 6).toString()), `version marker ${dwgBytes.subarray(0, 6).toString()}`);
  assert.ok(dwgBytes.length > 1000, `only ${dwgBytes.length} bytes`);
});

(async () => {
  const wasm = fs.readFileSync(wasmPath);
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const doc = ready
    ? (await acad.parseWithAcadEngine(new Uint8Array(dwgBytes), "image-reference.dwg", {})).doc
    : null;
  const img = doc && doc.entities.find((e) => e.type === "IMAGE");

  t("the DWG reader surfaces the image reference instead of dropping it", () => {
    assert.ok(doc, "engine unavailable — cannot check the DWG path");
    assert.ok(img, "the DWG path dropped the image");
    assert.strictEqual(doc.entities.length, 5, `entities ${doc.entities.map((e) => e.type).join(",")}`);
  });

  t("it names the raster the drawing points at", () => {
    assert.ok(img, "no IMAGE entity");
    assert.strictEqual(img.file, "ceiling-tile-photo.jpg");
  });

  t("it carries the placement the DXF twin states", () => {
    assert.ok(img && dxfImg, "both readers must produce the IMAGE entity");
    assert.ok(near(img.position.x, dxfImg.position.x) && near(img.position.y, dxfImg.position.y), `insertion ${JSON.stringify(img.position)}`);
    assert.ok(near(img.u.x, dxfImg.u.x) && near(img.u.y, dxfImg.u.y), `u axis ${JSON.stringify(img.u)}`);
    assert.ok(near(img.v.x, dxfImg.v.x) && near(img.v.y, dxfImg.v.y), `v axis ${JSON.stringify(img.v)}`);
    assert.strictEqual(img.pixelSize.w, dxfImg.pixelSize.w);
    assert.strictEqual(img.pixelSize.h, dxfImg.pixelSize.h);
    // 1000 px at 2 mm per pixel is 2000 mm wide; 750 px at 2 mm is 1500 mm tall.
    assert.ok(near(img.worldW, 2000) && near(img.worldH, 1500), `world size ${img.worldW} x ${img.worldH}`);
  });

  t("its box is the image frame, so the DWG opens on the picture", () => {
    const b = VM.entityBBox(img);
    assert.ok(near(b.minX, 0) && near(b.minY, 0), `box origin ${b.minX},${b.minY}`);
    assert.ok(near(b.maxX, 2000) && near(b.maxY, 1500), `box extent ${b.maxX},${b.maxY}`);
  });

  t("the clip boundary crosses the DWG leg (issue #860)", () => {
    assert.ok(dxfImg && dxfImg.clip, "the DXF twin must carry a clip loop for this comparison to mean anything");
    assert.ok(img.clip && img.clip.length > 2, "the DWG leg must carry the clip boundary now that #860 has landed");
    assert.strictEqual(img.clip.length, dxfImg.clip.length, "same number of boundary points as the DXF twin");
    img.clip.forEach((q, i) => {
      const want = dxfImg.clip[i];
      assert.ok(near(q.x, want.x, 0.51) && near(q.y, want.y, 0.51), `point ${i}: ${q.x},${q.y} vs ${want.x},${want.y}`);
    });
    assert.strictEqual(img.clipOn, dxfImg.clipOn ?? true, "same clipping state as the DXF twin");
    assert.strictEqual(img.clipInside, dxfImg.clipInside ?? true, "same inside/outside mode as the DXF twin");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
