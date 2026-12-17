// Render parity: raster image references.
//
// A DXF or DWG never carries pixels. It carries a path (IMAGEDEF group 1) and
// the placement: insertion point, the u/v pixel axes, the size in pixels, and
// the clip boundary. This proves both readers surface that, which is what the
// viewer needs before it can draw the raster the user supplies.
//
// Proved here against tests/fixtures/image-reference.dxf, built from invented
// coordinates by scripts/make-image-fixture.mjs — no client drawing involved:
//   1. the ASCII DXF reader produces an IMAGE entity with the file path and the
//      placement the file states;
//   2. the acadrust engine path (the one a DWG takes) produces the same;
//   3. the entity's box is the image's frame, so a drawing opens on it.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".image-ref-"));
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

const FIXTURE = path.join(root, "tests", "fixtures", "image-reference.dxf");
const bytes = fs.readFileSync(FIXTURE);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const dxf = dxfReader.parseDxf(bytes.toString("utf8"));

console.log("== the DXF reader carries the reference ==");

t("an IMAGE entity is produced, with the raster's path", () => {
  const img = dxf.entities.find((e) => e.type === "IMAGE");
  assert.ok(img, "no IMAGE entity on the document");
  assert.strictEqual(img.file, "ceiling-tile-photo.jpg");
});

t("the placement is the one the file states", () => {
  const img = dxf.entities.find((e) => e.type === "IMAGE");
  assert.ok(near(img.position.x, 0) && near(img.position.y, 0), `insertion ${JSON.stringify(img.position)}`);
  assert.ok(near(img.u.x, 2) && near(img.u.y, 0), `u axis ${JSON.stringify(img.u)}`);
  assert.ok(near(img.v.x, 0) && near(img.v.y, 2), `v axis ${JSON.stringify(img.v)}`);
  assert.strictEqual(img.pixelSize.w, 1000);
  assert.strictEqual(img.pixelSize.h, 750);
  // 1000 px at 2 mm per pixel is 2000 mm wide; 750 px at 2 mm is 1500 mm tall.
  assert.ok(near(img.worldW, 2000) && near(img.worldH, 1500), `world size ${img.worldW} x ${img.worldH}`);
});

t("its box is the image frame, so the drawing opens on it", () => {
  const img = dxf.entities.find((e) => e.type === "IMAGE");
  const b = VM.entityBBox(img);
  assert.ok(near(b.minX, 0) && near(b.minY, 0), `box origin ${b.minX},${b.minY}`);
  assert.ok(near(b.maxX, 2000) && near(b.maxY, 1500), `box extent ${b.maxX},${b.maxY}`);
});

t("a point inside the frame is a hit, a point outside is not", () => {
  const img = dxf.entities.find((e) => e.type === "IMAGE");
  assert.strictEqual(VM.distToEntity(img, 1000, 750), 0, "a point in the middle of the image must hit it");
  assert.ok(VM.distToEntity(img, 2500, 750) > 0, "a point outside the frame must not hit it");
});

t("the clip boundary is read as a world loop", () => {
  const img = dxf.entities.find((e) => e.type === "IMAGE");
  assert.ok(img.clip && img.clip.length === 4, `clip loop ${JSON.stringify(img.clip)}`);
  // The full frame: 0..2000 mm by 0..1500 mm, give or take the half-pixel DXF offsets.
  const xs = img.clip.map((q) => q.x), ys = img.clip.map((q) => q.y);
  assert.ok(Math.min(...xs) <= 1 && Math.max(...xs) >= 1999, `clip x range ${Math.min(...xs)}..${Math.max(...xs)}`);
  assert.ok(Math.min(...ys) <= 1 && Math.max(...ys) >= 1499, `clip y range ${Math.min(...ys)}..${Math.max(...ys)}`);
});

t("a clipped image keeps a smaller clip loop than its frame", () => {
  const clipped = dxfReader.parseDxf(fs.readFileSync(path.join(root, "tests", "fixtures", "image-reference-clipped.dxf"), "utf8"));
  const img = clipped.entities.find((e) => e.type === "IMAGE");
  assert.ok(img.clip, "the clipped fixture has no clip loop");
  const xs = img.clip.map((q) => q.x);
  assert.ok(Math.max(...xs) <= 1002, `clipped x max ${Math.max(...xs)} should stop at half the frame`);
});

console.log("== both readers agree (acadrust engine path) ==");

(async () => {
  const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
  const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const doc = ready ? (await acad.parseWithAcadEngine(new Uint8Array(ab), "image-reference.dxf", {})).doc : null;

  t("the engine path carries the same reference as the DXF path", () => {
    assert.ok(doc, "engine unavailable — cannot check the DWG path");
    const img = doc.entities.find((e) => e.type === "IMAGE");
    assert.ok(img, "the engine path dropped the image");
    assert.strictEqual(img.file, "ceiling-tile-photo.jpg");
    assert.ok(near(img.position.x, 0) && near(img.position.y, 0), `insertion ${JSON.stringify(img.position)}`);
    assert.strictEqual(img.pixelSize.w, 1000);
    assert.strictEqual(img.pixelSize.h, 750);
    assert.ok(near(img.worldW, 2000) && near(img.worldH, 1500), `world size ${img.worldW} x ${img.worldH}`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
