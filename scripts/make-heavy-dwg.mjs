#!/usr/bin/env node
/**
 * Build a synthetic DWG of a given weight with our own engine, for tests.
 *
 * Real client drawings are 10-20 MB and the browser has to open them; no test
 * file may carry someone's project, so the weight is generated instead: mixed
 * LINE / LWPOLYLINE / TEXT / INSERT entities over a few thousand block
 * definitions, written to DWG by obim_write_dwg (the same writer the app uses).
 *
 *   node scripts/make-heavy-dwg.mjs --out /tmp/heavy.dwg [--lines N] [--polys N]
 *        [--verts N] [--texts N] [--inserts N] [--blocks N]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";

const root = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : dflt;
};
const outPath = (() => { const i = argv.indexOf("--out"); return i >= 0 ? argv[i + 1] : "/tmp/heavy.dwg"; })();
// Defaults sized for a ~15 MB DWG: real client drawings of that weight are what
// the reader has to survive, and a DWG lands about four times smaller than the
// DXF it is written from. Override any of them for a quicker run.
const N = {
  lines: arg("lines", 40000),
  polys: arg("polys", 9000),
  verts: arg("verts", 340),
  texts: arg("texts", 6000),
  inserts: arg("inserts", 4000),
  blocks: arg("blocks", 2000),
};
const dryRun = argv.includes("--dry-run");

const g = (code, value) => `${code}\n${value}\n`;
const dxf = [];
dxf.push(g(0, "SECTION"), g(2, "HEADER"), g(9, "$INSUNITS"), g(70, 6), g(0, "ENDSEC"));
dxf.push(g(0, "SECTION"), g(2, "TABLES"));
dxf.push(g(0, "TABLE"), g(2, "LAYER"), g(70, 4));
for (const name of ["0", "A-WALL", "A-TEXT", "A-FURN"]) {
  dxf.push(g(0, "LAYER"), g(2, name), g(70, 0), g(62, 7), g(6, "CONTINUOUS"));
}
dxf.push(g(0, "ENDTAB"), g(0, "ENDSEC"));
dxf.push(g(0, "SECTION"), g(2, "BLOCKS"));
for (let b = 0; b < N.blocks; b++) {
  dxf.push(g(0, "BLOCK"), g(8, "0"), g(2, `B${b}`), g(70, 0), g(10, 0), g(20, 0), g(30, 0));
  dxf.push(g(0, "LINE"), g(8, "0"), g(10, 0), g(20, 0), g(30, 0), g(11, 1), g(21, 0), g(31, 0));
  dxf.push(g(0, "LINE"), g(8, "0"), g(10, 1), g(20, 0), g(30, 0), g(11, 1), g(21, 1), g(31, 0));
  dxf.push(g(0, "ENDBLK"));
}
dxf.push(g(0, "ENDSEC"));
dxf.push(g(0, "SECTION"), g(2, "ENTITIES"));
let n = 0;
for (let i = 0; i < N.lines; i++, n++) {
  const x = (i % 500) * 2, y = Math.floor(i / 500) * 2;
  dxf.push(g(0, "LINE"), g(8, "A-WALL"), g(10, x), g(20, y), g(30, 0), g(11, x + 1.8), g(21, y + 0.4), g(31, 0));
}
for (let i = 0; i < N.polys; i++, n++) {
  dxf.push(g(0, "LWPOLYLINE"), g(8, "A-WALL"), g(90, N.verts), g(70, 1));
  for (let v = 0; v < N.verts; v++) {
    dxf.push(g(10, (i % 200) * 3 + v * 0.05), g(20, Math.floor(i / 200) * 3 + v * 0.04));
  }
}
for (let i = 0; i < N.texts; i++, n++) {
  dxf.push(g(0, "TEXT"), g(8, "A-TEXT"), g(10, (i % 400) * 2.5), g(20, Math.floor(i / 400) * 2.5), g(30, 0), g(40, 0.25), g(1, `NOTE ${i} — level datum 0.00`), g(72, 1), g(11, (i % 400) * 2.5), g(21, Math.floor(i / 400) * 2.5));
}
for (let i = 0; i < N.inserts; i++, n++) {
  dxf.push(g(0, "INSERT"), g(8, "A-FURN"), g(2, `B${i % N.blocks}`), g(10, (i % 300) * 4), g(20, Math.floor(i / 300) * 4), g(30, 0));
}
dxf.push(g(0, "ENDSEC"), g(0, "EOF"));
const text = dxf.join("");
if (dryRun) {
  // Weight without the engine: the writer costs minutes and gigabytes, and the
  // size question is answered by the DXF it is written from.
  console.log(JSON.stringify({ dryRun: true, dxfMB: +(text.length / 1048576).toFixed(1), entities: n, blocks: N.blocks, estimatedDwgMB: +(text.length / 1048576 / 4).toFixed(1) }));
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "heavy-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${tmp} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const find = (d, name) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, name); if (r) return r; } else if (f.name === name) return p;
  }
};
const acad = createRequire(import.meta.url)(find(tmp, "acad-engine.js"));
const wasm = fs.readFileSync(path.join(root, "public", "cad-engine", "obim-cad-engine.wasm"));
const ok = await acad.setAcadEngineForTests(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
if (!ok) { console.error("engine failed to load"); process.exit(1); }
// Use the app's own export path (exportDxfToDwg) rather than poking the writer:
// its frame is [status byte][DWG bytes], and reading that frame by hand shipped a
// file with a leading NUL that neither the reader nor the browser could open. The
// export function also validates the AC10xx signature, so a bad write fails here
// instead of turning into a 190-second "does not open" that measures nothing.
const dwg = Buffer.from(await acad.exportDxfToDwg(text));
fs.writeFileSync(outPath, dwg);
console.log(JSON.stringify({ out: outPath, dxfMB: +(text.length / 1048576).toFixed(1), dwgMB: +(dwg.length / 1048576).toFixed(1), entities: n, blocks: N.blocks }));
