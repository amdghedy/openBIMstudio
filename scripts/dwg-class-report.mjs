#!/usr/bin/env node
/**
 * Per-class report for a DWG: what the file contains, what our reader draws,
 * and what it could not place.
 *
 * The point is to make a gap a named class with a count instead of an
 * impression. Run it on a drawing, put the numbers beside what a reference
 * viewer draws from the same file, and the difference is the work.
 *
 *   node scripts/dwg-class-report.mjs <file.dwg> [more.dwg ...] [--json]
 *
 * Reads with the committed acadrust wasm (public/cad-engine), the same engine
 * the app uses, and separately scans the file's bytes for raster payloads that
 * do not live behind a path (the preview container, OLE compound-file data).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const args = process.argv.slice(2);
const asJson = args.includes("--json");
const files = args.filter((a) => !a.startsWith("--"));
if (!files.length) {
  console.error("usage: node scripts/dwg-class-report.mjs <file.dwg> [...] [--json]");
  process.exit(2);
}
const wasmPath = path.join(root, "public", "cad-engine", "obim-cad-engine.wasm");
if (!fs.existsSync(wasmPath)) {
  console.error(`missing ${wasmPath} — build cad-engine-rust first`);
  process.exit(1);
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), "dwg-classes-"));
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
const wasm = fs.readFileSync(wasmPath);
const ready = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
if (!ready) {
  console.error("the engine failed to load; nothing measured");
  process.exit(1);
}

/** Raster payloads that live inside the file rather than behind a path. */
function scanBytes(b) {
  const SENTINEL = Buffer.from("1f256d07d43628289d57ca3f9d44102b", "hex");
  const OLE = Buffer.from("d0cf11e0a1b11ae1", "hex");
  const magics = {
    png: Buffer.from("89504e470d0a1a0a", "hex"),
    jpeg: Buffer.from("ffd8ff", "hex"),
    gif: Buffer.from("47494638", "hex"),
    tiff: Buffer.from("49492a00", "hex"),
  };
  const count = (m) => { let n = 0, i = 0; for (;;) { const j = b.indexOf(m, i); if (j < 0) break; n++; i = j + 1; } return n; };
  const previews = [];
  let at = b.indexOf(SENTINEL);
  while (at >= 0) {
    const count2 = b.readUInt8(at + 20);
    const items = [];
    let p = at + 21;
    for (let i = 0; i < Math.min(count2, 8); i++) {
      items.push({ code: b.readUInt8(p), bytes: b.readUInt32LE(p + 5) });
      p += 9;
    }
    previews.push(items);
    at = b.indexOf(SENTINEL, at + 1);
  }
  return {
    previewContainers: previews.length,
    previewImages: previews.reduce((n, items) => n + items.filter((i) => i.code === 2 || i.code === 6).length, 0),
    olePayloads: count(OLE),
    png: count(magics.png), jpeg: count(magics.jpeg), gif: count(magics.gif), tiff: count(magics.tiff),
  };
}

const results = [];
for (const file of files) {
  const bytes = fs.readFileSync(file);
  const parsed = await acad.parseWithAcadEngine(new Uint8Array(bytes), path.basename(file));
  const counts = {};
  for (const e of parsed.doc.entities) counts[e.type] = (counts[e.type] || 0) + 1;
  results.push({
    file: path.basename(file),
    bytes: bytes.length,
    version: bytes.subarray(0, 6).toString("latin1"),
    drawn: parsed.doc.entities.length,
    layers: parsed.doc.layers.length,
    byType: counts,
    skipped: parsed.doc.skipped ?? {},
    raster: scanBytes(bytes),
  });
}

if (asJson) {
  console.log(JSON.stringify(results, null, 1));
  process.exit(0);
}

for (const r of results) {
  console.log(`\n## ${r.file} (${r.version}, ${r.bytes.toLocaleString()} bytes)`);
  console.log(`\nDrawn: ${r.drawn.toLocaleString()} entities across ${r.layers} layers.\n`);
  const rows = Object.entries(r.byType).sort((a, b) => b[1] - a[1]);
  console.log("| class | entities drawn |");
  console.log("| --- | ---: |");
  for (const [type, n] of rows) console.log(`| ${type} | ${n} |`);
  const skipped = Object.entries(r.skipped).sort((a, b) => b[1] - a[1]);
  console.log(`\nSkipped: ${skipped.reduce((n, [, v]) => n + v, 0)} in ${skipped.length} class(es).`);
  if (skipped.length) {
    console.log("\n| class skipped | count |");
    console.log("| --- | ---: |");
    for (const [type, n] of skipped) console.log(`| ${type} | ${n} |`);
  }
  const rs = r.raster;
  console.log(
    `\nRaster inside the file: ${rs.previewContainers} preview container(s) (${rs.previewImages} image(s)), ` +
    `${rs.olePayloads} OLE payload(s), png ${rs.png}, jpeg ${rs.jpeg}, gif ${rs.gif}, tiff ${rs.tiff}.`,
  );
  console.log("\nReference column: fill in what the ODA-based viewer draws from the same file, class by class.");
}
