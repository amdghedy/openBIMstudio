/**
 * Large-model scale benchmark — parse, geometry and memory at real project size.
 *
 * bench-node.mjs stops at the `large` fixture (2,036 elements). This suite
 * measures the class that has actually killed a browser tab: fixtures from
 * bench/gen-scale-fixture.mjs (e.g. scale-xxl, ~100k elements / ~125 MiB).
 *
 * Everything measured is the production parser (web-ifc, node WASM build, the
 * version installed in node_modules) doing the same work the import pipeline
 * does on the main thread: OpenModel -> LoadAllGeometry -> walk every mesh and
 * read its vertex/index buffers (what the FRAG conversion copies out).
 *
 * Peak memory is process.resourceUsage().maxRSS — the real high-water mark,
 * not a sampled heap reading, so a transient blow-up cannot hide between
 * samples. Run with --expose-gc for the retained-heap figure after CloseModel.
 *
 * One fixture per process: maxRSS is a process-wide high-water mark, so
 * measuring several fixtures in one process would charge the later ones for
 * the memory the earlier ones left behind. Requesting more than one fixture
 * therefore spawns one child per fixture and merges the results.
 *
 * Usage:
 *   node --expose-gc bench/bench-scale.mjs [--only big,xxl] [--repeats 2] [--label base]
 * Output: bench/results/scale-<label>.json  (+ printed table)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const label = String(arg("label", "base"));
const repeats = Math.max(1, Number(arg("repeats", 2)));
const only = arg("only", null);

const fixtureDir = path.join(root, "bench", "fixtures");
const manifestFile = path.join(fixtureDir, "scale-manifest.json");
if (!existsSync(manifestFile)) {
  console.error("[bench-scale] no scale-manifest.json — run: node bench/gen-scale-fixture.mjs --tag xxl --floors 14 --colsX 40 --colsY 32");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const wanted = only ? String(only).split(",").map((s) => s.trim()).filter(Boolean) : Object.keys(manifest.fixtures);
const single = process.argv.includes("--single");

// More than one fixture: one child process each, so a peak is that fixture's
// peak and not the running total of the process.
if (!single && wanted.length > 1) {
  const { spawnSync } = await import("node:child_process");
  const { unlinkSync } = await import("node:fs");
  const parts = [];
  for (const tag of wanted) {
    const child = spawnSync(process.execPath, [
      ...(global.gc ? ["--expose-gc"] : []),
      fileURLToPath(import.meta.url), "--only", tag, "--repeats", String(repeats), "--label", label, "--single",
    ], { stdio: "inherit" });
    if (child.status !== 0) { console.error(`[bench-scale] ${tag}: child failed (${child.status})`); process.exit(child.status || 1); }
    const partFile = path.join(root, "bench", "results", `.scale-${label}-${tag}.json`);
    if (existsSync(partFile)) parts.push({ tag, file: partFile });
  }
  const merged = { label, startedAt: new Date().toISOString(), node: process.version, fixtures: {} };
  for (const { tag, file } of parts) {
    const part = JSON.parse(readFileSync(file, "utf8"));
    merged.webIfc = part.webIfc;
    merged.fixtures[tag] = part.fixtures[tag];
    unlinkSync(file);
  }
  const outFile = path.join(root, "bench", "results", `scale-${label}.json`);
  writeFileSync(outFile, JSON.stringify(merged, null, 2), "utf8");
  console.log("\n[bench-scale] median summary (one process per fixture)");
  console.log("tag\telements\tMiB\tparse s\tgeom s\textract s\ttotal s\tpeak RSS MB\tms/1k\tMB/1k");
  for (const [tag, f] of Object.entries(merged.fixtures)) {
    const m = f.median;
    console.log([tag, f.elements, (f.bytes / 1048576).toFixed(1), (m.parseMs / 1000).toFixed(2),
      (m.geometryMs / 1000).toFixed(2), (m.extractMs / 1000).toFixed(2), (m.totalMs / 1000).toFixed(1),
      m.maxRssMB.toFixed(0), f.per1k.totalMs.toFixed(2), f.per1k.maxRssMB.toFixed(1)].join("\t"));
  }
  console.log(`[bench-scale] wrote ${path.relative(root, outFile)}`);
  process.exit(0);
}

const mb = (b) => b / 1024 / 1024;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const webifcFactory = require(path.join(root, "public/web-ifc/web-ifc-api-node.js"));
const ifcApi = new webifcFactory.IfcAPI();
ifcApi.SetWasmPath(path.join(root, "public/web-ifc/"), true);
await ifcApi.Init();

const out = {
  label,
  startedAt: new Date().toISOString(),
  node: process.version,
  webIfc: (() => { try { return JSON.parse(readFileSync(path.join(root, "node_modules/web-ifc/package.json"), "utf8")).version; } catch { return "unknown"; } })(),
  fixtures: {},
};

for (const tag of wanted) {
  const meta = manifest.fixtures[tag];
  if (!meta) { console.warn(`[bench-scale] ${tag}: not in scale-manifest`); continue; }
  const file = path.join(fixtureDir, `scale-${tag}.ifc`);
  if (!existsSync(file)) { console.warn(`[bench-scale] ${tag}: ${path.basename(file)} missing`); continue; }
  const bytes = readFileSync(file);
  console.log(`[bench-scale] ${tag}: ${(mb(bytes.length)).toFixed(1)} MiB, ${meta.elements} elements, repeats=${repeats}`);

  const samples = [];
  let last = null;
  for (let r = 0; r < repeats; r++) {
    if (global.gc) global.gc();
    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const modelId = ifcApi.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
    const tParse = performance.now();
    const flat = ifcApi.LoadAllGeometry(modelId);
    const tGeom = performance.now();
    let vertices = 0, indices = 0, meshes = 0;
    for (let i = 0; i < flat.size(); i++) {
      const mesh = flat.get(i);
      for (let g = 0; g < mesh.geometries.size(); g++) {
        const geom = mesh.geometries.get(g);
        const placed = ifcApi.GetGeometry(modelId, geom.geometryExpressID);
        try {
          const v = ifcApi.GetVertexArray(placed.GetVertexData(), placed.GetVertexDataSize());
          const ix = ifcApi.GetIndexArray(placed.GetIndexData(), placed.GetIndexDataSize());
          vertices += v.length; indices += ix.length; meshes++;
        } finally { placed.delete?.(); }
      }
    }
    const tExtract = performance.now();
    ifcApi.CloseModel(modelId);
    if (global.gc) global.gc();
    const tClose = performance.now();
    const heapAfter = process.memoryUsage().heapUsed;
    last = {
      parseMs: tParse - t0,
      geometryMs: tGeom - tParse,
      extractMs: tExtract - tGeom,
      totalMs: tClose - t0,
      maxRssMB: mb(process.resourceUsage().maxRSS * 1024),
      heapDeltaMB: mb(heapAfter - heapBefore),
      retainedHeapMB: mb(heapAfter),
      meshes, vertices, indices,
    };
    samples.push(last);
    console.log(`  run ${r + 1}: parse ${last.parseMs.toFixed(0)} ms, geometry ${last.geometryMs.toFixed(0)} ms, ` +
      `extract ${last.extractMs.toFixed(0)} ms, total ${(last.totalMs / 1000).toFixed(1)} s, ` +
      `peak RSS ${last.maxRssMB.toFixed(0)} MB, meshes ${last.meshes}`);
  }
  const med = {};
  for (const k of Object.keys(samples[0])) med[k] = median(samples.map((s) => s[k]));
  out.fixtures[tag] = {
    file: `fixtures/scale-${tag}.ifc`,
    bytes: bytes.length,
    elements: meta.elements,
    authoredElements: meta.authoredElements,
    storeys: meta.storeys,
    sha256: meta.sha256,
    samples,
    median: med,
    per1k: {
      totalMs: med.totalMs / (meta.elements / 1000),
      maxRssMB: med.maxRssMB / (meta.elements / 1000),
    },
  };
}

mkdirSync(path.join(root, "bench", "results"), { recursive: true });
const outFile = single
  ? path.join(root, "bench", "results", `.scale-${label}-${wanted[0]}.json`)
  : path.join(root, "bench", "results", `scale-${label}.json`);
writeFileSync(outFile, JSON.stringify(out, null, 2), "utf8");

console.log("\n[bench-scale] median summary");
console.log("tag\telements\tMiB\tparse s\tgeom s\textract s\ttotal s\tpeak RSS MB\tms/1k\tMB/1k");
for (const [tag, f] of Object.entries(out.fixtures)) {
  const m = f.median;
  console.log([tag, f.elements, (f.bytes / 1048576).toFixed(1), (m.parseMs / 1000).toFixed(2),
    (m.geometryMs / 1000).toFixed(2), (m.extractMs / 1000).toFixed(2), (m.totalMs / 1000).toFixed(1),
    m.maxRssMB.toFixed(0), f.per1k.totalMs.toFixed(2), f.per1k.maxRssMB.toFixed(1)].join("\t"));
}
console.log(`[bench-scale] wrote ${path.relative(root, outFile)}`);
