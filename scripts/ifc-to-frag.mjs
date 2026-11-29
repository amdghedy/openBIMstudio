#!/usr/bin/env node
/**
 * Offline IFC -> FRAG converter for models too large for the browser tab.
 *
 *   node scripts/ifc-to-frag.mjs <model.ifc> [out.frag]
 *   node --max-old-space-size=8192 scripts/ifc-to-frag.mjs big.ifc
 *
 * Uses the same @thatopen/fragments importer and web-ifc build as the app, with
 * the same settings (absolute world coordinates, no recentering), so the result
 * links like an in-app conversion: Insert -> Link FRAG, pick the .frag file.
 * Node has no tab memory cap on the JS side, so models that fail in the browser
 * with "bad_alloc / Aborted" usually convert here. web-ifc's WASM heap is still
 * limited to 4 GB, so a model that needs more than that must be split.
 */
import { readFileSync, writeFileSync, existsSync, statSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { createRequire } from "module";
import { fileURLToPath, pathToFileURL } from "url";

const [input, outArg] = process.argv.slice(2);
if (!input || input === "-h" || input === "--help") {
  console.log("usage: node scripts/ifc-to-frag.mjs <model.ifc> [out.frag]");
  process.exit(input ? 0 : 2);
}
if (!existsSync(input)) { console.error(`File not found: ${input}`); process.exit(2); }

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../package.json"));
const FRAGS = await import(pathToFileURL(require.resolve("@thatopen/fragments")).href);
const wasmDir = dirname(require.resolve("web-ifc"));

const sizeMB = statSync(input).size / (1024 * 1024);
console.log(`Reading ${basename(input)} (${sizeMB.toFixed(0)} MB)`);
const bytes = new Uint8Array(readFileSync(input));

const importer = new FRAGS.IfcImporter();
importer.wasm = { absolute: true, path: wasmDir + "/" };
importer.webIfcSettings = { ...(importer.webIfcSettings ?? {}), COORDINATE_TO_ORIGIN: false };

let last = -1;
try {
  const frag = await importer.process({
    bytes,
    progressCallback: (p) => {
      const pct = Math.round((typeof p === "number" ? (p <= 1 ? p * 100 : p) : 0));
      if (pct !== last && pct % 5 === 0) { last = pct; process.stdout.write(`\r${pct}%   `); }
    },
  });
  const out = resolve(outArg ?? input.replace(/\.ifc$/i, "") + ".frag");
  writeFileSync(out, frag);
  console.log(`\nWrote ${out} (${(frag.byteLength / (1024 * 1024)).toFixed(1)} MB). In the app: Insert -> Link FRAG.`);
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(`\nConversion failed: ${msg}`);
  if (/bad_alloc|Aborted|memory/i.test(msg)) {
    console.error("The model needs more than the 4 GB WASM heap. Split it by discipline or storey in the authoring tool and convert the parts.");
  }
  process.exit(1);
}
