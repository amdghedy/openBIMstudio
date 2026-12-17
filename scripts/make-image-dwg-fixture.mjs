#!/usr/bin/env node
/**
 * Builds tests/fixtures/image-reference.dwg — the DWG twin of
 * tests/fixtures/image-reference.dxf.
 *
 * No DWG in this repository referenced a raster, and the user's own drawing
 * carries none either, so the DWG half of the image feature had nothing to be
 * proved against. The app can write a DWG (the acadrust engine's writer), so
 * the fixture is made here rather than borrowed: the same invented drawing is
 * exported to DWG and read straight back through the reader, which is what
 * makes it an honest test of the DWG path rather than a copy of the DXF path.
 *
 * The engine is compiled from source for Node exactly the way
 * tests/render-parity-images.test.cjs and tests/cad-dwg-roundtrip.test.cjs do,
 * and the committed wasm in public/cad-engine is what runs.
 *
 *   node scripts/make-image-dwg-fixture.mjs [in.dxf] [out.dwg]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const srcDxf = process.argv[2] ?? path.join(root, "tests", "fixtures", "image-reference.dxf");
const outDwg = process.argv[3] ?? path.join(root, "tests", "fixtures", "image-reference.dwg");
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");

if (!fs.existsSync(wasmPath)) {
  console.error(`missing ${wasmPath} — build cad-engine-rust first (see cad-engine-rust/README.md)`);
  process.exit(1);
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), "image-dwg-"));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
execSync(
  `npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const acad = createRequire(import.meta.url)(find(out, "acad-engine.js"));

const dxf = fs.readFileSync(srcDxf, "utf8");
const wasm = fs.readFileSync(wasmPath);
const ready = await acad.setAcadEngineForTests(
  wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
);
if (!ready) {
  console.error("the engine failed to load; nothing written");
  process.exit(1);
}

const dwg = await acad.exportDxfToDwg(dxf);
fs.writeFileSync(outDwg, Buffer.from(dwg));

// Read it straight back so the fixture is proved at the moment it is written:
// a fixture nobody checked is how a feature ends up "proved" against itself.
const back = await acad.parseWithAcadEngine(new Uint8Array(dwg), path.basename(outDwg));
const counts = {};
for (const e of back.doc.entities) counts[e.type] = (counts[e.type] || 0) + 1;
const img = back.doc.entities.find((e) => e.type === "IMAGE");
const version = Buffer.from(dwg.subarray(0, 6)).toString();

console.log(JSON.stringify({
  wrote: path.relative(root, outDwg),
  bytes: dwg.length,
  dwgVersion: version,
  readBack: { entities: back.doc.entities.length, counts },
  image: img
    ? { file: img.file, pixelSize: img.pixelSize, worldW: img.worldW, worldH: img.worldH, position: img.position, clip: !!img.clip }
    : null,
}, null, 1));
if (!img || !img.file) {
  console.error("the DWG came back without an image reference — the fixture would prove nothing");
  process.exit(1);
}
