/**
 * OpenBIMStudio — Node-side performance benchmarks (real, reproducible).
 *
 * Measures production code paths that are DOM-free:
 *   1. ifc-parse        — web-ifc (node WASM, same version as the app) parse
 *                         + geometry stream of each fixture
 *   2. authored-export  — production IFC writer serialization per size
 *   3. spatial-index    — live CAD grid index (viewer-math.ts buildIndex /
 *                         queryIndex) build + queries; the broad-phase the
 *                         2D editor actually uses for picking/snapping.
 *                         (Was AabbOctree/PlanQuadtree from
 *                         src/modules/snapping/spatial-index.ts, deleted by
 *                         the A14 dead-code sweep — the suite silently
 *                         skipped until X-7 re-pointed it at the live index.)
 *   4. props-snapshot   — PropertiesPanelService.getSnapshot at scale
 *
 * Every number in the published report comes from running this script.
 * Usage:
 *   node bench/bench-node.mjs [--label baseline|after] [--repeats N]
 * Output: bench/results/node-<label>.json
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const label = (() => {
  const i = process.argv.indexOf("--label");
  return i > 0 ? process.argv[i + 1] : "baseline";
})();
const repeats = (() => {
  const i = process.argv.indexOf("--repeats");
  return i > 0 ? Math.max(1, Number(process.argv[i + 1])) : 3;
})();

const resultsDir = path.join(root, "bench", "results");
mkdirSync(resultsDir, { recursive: true });

const fixtureDir = path.join(root, "bench", "fixtures");
const manifest = JSON.parse(readFileSync(path.join(fixtureDir, "manifest.json"), "utf8"));

// The web-ifc version actually installed — read from the package, never
// hardcoded, so the suite label below can never go stale again (it used to
// say 0.0.77 after the app had moved to 0.0.81).
const webIfcVersion = (() => {
  try {
    return JSON.parse(readFileSync(path.join(root, "node_modules", "web-ifc", "package.json"), "utf8")).version || "unknown";
  } catch {
    return "unknown";
  }
})();

// ── stats helpers ────────────────────────────────────────────────────────
function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    min: s[0],
    median: s[Math.floor(s.length / 2)],
    max: s[s.length - 1],
    mean: sum / s.length,
  };
}
function rssMB() { return process.memoryUsage().rss / 1024 / 1024; }
function heapMB() { return process.memoryUsage().heapUsed / 1024 / 1024; }

const bench = { label, startedAt: new Date().toISOString(), node: process.version, suites: {} };

console.log(`[bench-node] label=${label} repeats=${repeats} node=${process.version}`);

// ═════════════════════════════════════════════════════════════════════════
// Suite 1: web-ifc parse of fixtures (production parser, node WASM build)
// ═════════════════════════════════════════════════════════════════════════
{
  console.log(`[suite] ifc-parse (web-ifc ${webIfcVersion} node WASM)`);
  const webifcFactory = require(path.join(root, "public/web-ifc/web-ifc-api-node.js"));
  let ifcApi = null;
  try {
    ifcApi = new webifcFactory.IfcAPI();
    ifcApi.SetWasmPath(path.join(root, "public/web-ifc/"), true);
    await ifcApi.Init();
  } catch (e) {
    console.warn("[suite] ifc-parse skipped:", e.message);
  }

  if (ifcApi) {
    const suite = {};
    for (const [key, meta] of Object.entries(manifest.fixtures)) {
      if (key === "large-reference") continue;
      // The xlarge scale target is generated on demand (BENCHMARKS.md §9)
      // and not checked in: skip it with a warning when the file is absent
      // instead of crashing the whole suite on a fresh clone.
      const fixtureFile = path.join(fixtureDir, `${key}.ifc`);
      if (!existsSync(fixtureFile)) {
        console.warn(`[suite] ifc-parse ${key} skipped: ${key}.ifc not present (run npm run bench:fixtures first)`);
        continue;
      }
      const bytes = readFileSync(fixtureFile);
      const samples = [];
      let modelId = null;
      let elementCount = 0;
      let propsCount = 0;
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        modelId = ifcApi.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
        // Full geometry load like the real conversion pipeline does —
        // touch every placed geometry once and sum raw geometry bytes
        // (vertex+index) without materializing bogus copies.
        let geoBytes = 0;
        const flat = ifcApi.LoadAllGeometry(modelId);
        for (let i = 0; i < flat.size(); i++) {
          const mesh = flat.get(i);
          for (let gI = 0; gI < mesh.geometries.size(); gI++) {
            const placed = mesh.geometries.get(gI);
            const geom = ifcApi.GetGeometry(modelId, placed.geometryExpressID);
            geoBytes += geom.GetVertexDataSize() + geom.GetIndexDataSize();
          }
        }
        propsCount = ifcApi.GetAllLines(modelId).size();
        const t1 = performance.now();
        samples.push(t1 - t0);
        elementCount = geoBytes;
        ifcApi.CloseModel(modelId);
      }
      suite[key] = {
        bytes: meta.bytes,
        lines: propsCount,
        geometryBytes: elementCount,
        parseMs: stats(samples),
      };
      console.log(`  ${key}: ${stats(samples).median.toFixed(1)} ms median (${repeats} runs, ${(elementCount / 1024 / 1024).toFixed(1)} MB geometry bytes, ${propsCount} lines)`);
    }
    bench.suites["ifc-parse"] = suite;
    try { ifcApi.Close(); } catch { /* */ }
  }
}

// ═════════════════════════════════════════════════════════════════════════
// Suite 2: production IFC writer (authored-ifc exportAuthoredToIfc)
// ═════════════════════════════════════════════════════════════════════════
{
  console.log("[suite] authored-export (production IFC writer)");
  const tmpOut = mkdtempSync(path.join(tmpdir(), "obs-bench-export-"));
  writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
  const tsc = spawnSync(
    "npx",
    ["tsc", "--rootDir", "src", "--outDir", tmpOut, "--module", "commonjs",
     "--moduleResolution", "node", "--target", "ES2022", "--skipLibCheck", "--noCheck",
     "src/modules/bim-gaps/authored-ifc.ts"],
    { cwd: root, stdio: "pipe", shell: true },
  );
  if (tsc.status !== 0) {
    console.warn("  [authored-export] tsc compile failed, suite skipped");
  }
  // Deterministic building corpus — same layout rules as gen-fixtures.mjs.
  const FLOOR_H = 3.2, WALL_H = 3.0, WALL_T = 0.2;
  function building({ name, floors, colsX, colsY, roomW = 4, roomD = 3 }) {
    const elements = [];
    const levels = [];
    let n = 0;
    const id = (k) => `${name}-${k}-${n++}`;
    for (let f = 0; f < floors; f++) {
      const z = f * FLOOR_H;
      levels.push({ id: `L${f}`, name: `Level ${f}`, elevation: z });
      for (let i = 0; i < colsX; i++) for (let j = 0; j < colsY; j++)
        elements.push({ id: id("slab"), type: "slab", name: `Slab L${f} ${i}-${j}`, levelId: `L${f}`,
          params: { polygon: [[i * roomW, j * roomD], [(i + 1) * roomW, j * roomD], [(i + 1) * roomW, (j + 1) * roomD], [i * roomW, (j + 1) * roomD]], height: 0.2, thickness: 0.2, elevation: z - 0.2 } });
      for (let i = 0; i <= colsX; i++) for (let j = 0; j < colsY; j++) {
        const x0 = i * roomW, y0 = j * roomD;
        const wid = id("wall");
        const exterior = i === 0 || i === colsX;
        elements.push({ id: wid, type: "wall", name: `Wall V${i} L${f} ${j}`, levelId: `L${f}`,
          params: { start: [x0, y0], end: [x0, y0 + roomD], height: WALL_H, thickness: WALL_T, elevation: z } });
        if (exterior && j % 2 === 0) elements.push({ id: id("win"), type: "window", hostId: wid, params: { width: 1.2, height: 1.4, thickness: WALL_T, elevation: z, offsetAlongHost: roomD / 2, sillHeight: 0.9 } });
        else if (!exterior && j % 3 === 1) elements.push({ id: id("door"), type: "door", hostId: wid, params: { width: 0.9, height: 2.1, thickness: WALL_T, elevation: z, offsetAlongHost: roomD / 2, sillHeight: 0 } });
      }
      for (let j = 0; j <= colsY; j++) for (let i = 0; i < colsX; i++) {
        const x0 = i * roomW, y0 = j * roomD;
        const wid = id("wall");
        const exterior = j === 0 || j === colsY;
        elements.push({ id: wid, type: "wall", name: `Wall H${j} L${f} ${i}`, levelId: `L${f}`,
          params: { start: [x0, y0], end: [x0 + roomW, y0], height: WALL_H, thickness: WALL_T, elevation: z } });
        if (exterior && i % 2 === 1) elements.push({ id: id("win"), type: "window", hostId: wid, params: { width: 1.4, height: 1.4, thickness: WALL_T, elevation: z, offsetAlongHost: roomW / 2, sillHeight: 0.9 } });
        else if (!exterior && i % 4 === 2) elements.push({ id: id("door"), type: "door", hostId: wid, params: { width: 0.9, height: 2.1, thickness: WALL_T, elevation: z, offsetAlongHost: roomW / 2, sillHeight: 0 } });
      }
      for (let i = 0; i <= colsX; i++) for (let j = 0; j <= colsY; j++) {
        if ((i === 0 || i === colsX) && (j === 0 || j === colsY) && f > 0) continue;
        elements.push({ id: id("col"), type: "column", name: `Column L${f} ${i}-${j}`, levelId: `L${f}`,
          params: { point: [i * roomW, j * roomD], depth: 0.35, thickness: 0.35, height: FLOOR_H, elevation: z } });
      }
      for (let i = 1; i < colsX; i++) for (let j = 0; j < colsY; j++)
        elements.push({ id: id("beam"), type: "beam", name: `Beam L${f} V${i}-${j}`, levelId: `L${f}`,
          params: { start: [i * roomW, j * roomD], end: [i * roomW, (j + 1) * roomD], height: 0.5, thickness: 0.25, elevation: z + FLOOR_H - 0.5 } });
    }
    return { elements, levels };
  }

  if (tsc.status === 0) {
    const { exportAuthoredToIfc } = require(path.join(tmpOut, "modules/bim-gaps/authored-ifc.js"));
    const suite = {};
    for (const spec of [
      ["small", building({ name: "s", floors: 1, colsX: 3, colsY: 2 })],
      ["medium", building({ name: "m", floors: 3, colsX: 5, colsY: 4 })],
      ["large", building({ name: "l", floors: 8, colsX: 8, colsY: 5 })],
    ]) {
      const [key, { elements, levels }] = spec;
      const samples = [];
      let outKB = 0;
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        const res = exportAuthoredToIfc(elements, { schema: "IFC4", levels, projectName: "bench", timestamp: "2026-01-01T00:00:00Z" });
        const t1 = performance.now();
        samples.push(t1 - t0);
        outKB = Buffer.byteLength(res.text, "utf8") / 1024;
      }
      suite[key] = { elements: elements.length, outKB, exportMs: stats(samples) };
      console.log(`  ${key}: ${stats(samples).median.toFixed(1)} ms median (${elements.length} elements → ${outKB.toFixed(0)} KB)`);
    }
    bench.suites["authored-export"] = suite;
  } else {
    console.warn("  [authored-export] tsc compile failed, suite skipped");
  }
}

// ═════════════════════════════════════════════════════════════════════════
// Suite 3: live CAD grid index (viewer-math.ts buildIndex / queryIndex)
// ═════════════════════════════════════════════════════════════════════════
// The live broad-phase for 2D picking/snapping (A14 deleted the old
// AabbOctree/PlanQuadtree — see tests/dead-code-a14.test.cjs). Same suite
// shape as before: deterministic LINE entities on a grid, build + 2000
// radius queries (a snap pass per pointer-move burst) per tier.
{
  console.log("[suite] spatial-index (live CAD grid index, viewer-math.ts)");
  const tmpOut = mkdtempSync(path.join(tmpdir(), "obs-bench-spatial-"));
  writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
  const tsc = spawnSync(
    "npx",
    ["tsc", "--rootDir", "src", "--outDir", tmpOut, "--module", "commonjs",
     "--moduleResolution", "node", "--target", "ES2022", "--skipLibCheck", "--noCheck",
     "src/modules/cad-viewer/viewer-math.ts"],
    { cwd: root, stdio: "pipe", shell: true },
  );
  if (tsc.status === 0) {
    const V = require(path.join(tmpOut, "modules/cad-viewer/viewer-math.js"));
    const suite = {};
    for (const nItems of [500, 2000, 8000]) {
      // Deterministic grid of wall-like LINE entities over a big site
      const entities = [];
      for (let i = 0; i < nItems; i++) {
        const gx = (i % 64) * 6, gy = Math.floor(i / 64) * 8;
        entities.push({ type: "LINE", start: { x: gx, y: gy }, end: { x: gx + 6, y: gy } });
      }
      const bounds = { minX: -10, minY: -10, maxX: 420, maxY: 480 };
      const buildSamples = [];
      let idx;
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        idx = V.buildIndex(entities, bounds);
        buildSamples.push(performance.now() - t0);
      }
      // 2000 radius queries (simulates a snap pass per pointer-move burst)
      const qSamples = [];
      let hits = 0;
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        for (let q = 0; q < 2000; q++) {
          const x = ((q * 37) % 390), z = ((q * 61) % 450);
          hits += V.queryIndex(idx, x, z, 2).length > 0 ? 1 : 0;
        }
        qSamples.push(performance.now() - t0);
      }
      suite[`${nItems}-items`] = {
        n: nItems,
        buildMs: stats(buildSamples),
        query2000Ms: stats(qSamples),
        hitRate: hits / (2000 * repeats),
      };
      console.log(`  ${nItems} items: build ${stats(buildSamples).median.toFixed(1)} ms, 2000 queries ${stats(qSamples).median.toFixed(1)} ms`);
    }
    bench.suites["spatial-index"] = suite;
    // Snapping is the index's other per-pointer-move consumer: findSnap with every mode
    // on and a live anchor point (PERPENDICULAR / PARALLEL active, the drawing-command
    // case), over a drawing that mixes short lines, full-width walls and big polylines so
    // all three index levels are in play.
    {
      const dense = [];
      for (let i = 0; i < 20000; i++) {
        const gx = (i % 141) * 4.2, gy = Math.floor(i / 141) * 4.2;
        if (i % 10 === 0) {
          dense.push({ type: "LINE", layer: "W", start: { x: gx, y: gy }, end: { x: gx + 40, y: gy + 3 } });
        } else if (i % 10 === 5) {
          dense.push({ type: "LWPOLYLINE", layer: "P", closed: true, points: Array.from({ length: 40 }, (_, k) => ({ x: gx + Math.cos((k / 40) * Math.PI * 2) * 6, y: gy + Math.sin((k / 40) * Math.PI * 2) * 6 })) });
        } else {
          dense.push({ type: "LINE", layer: "0", start: { x: gx, y: gy }, end: { x: gx + 3.8, y: gy + 2.2 } });
        }
      }
      const denseBounds = { minX: 0, minY: 0, maxX: 600, maxY: 600 };
      const denseIdx = V.buildIndex(dense, denseBounds);
      const passes = (modes, count) => {
        const t0 = performance.now();
        for (let q = 0; q < count; q++) {
          const x = ((q * 37) % 580) + 10, z = ((q * 61) % 580) + 10;
          V.findSnap(denseIdx, dense, x, z, 2, modes, undefined, { x: x + 3, y: z + 3 });
        }
        return performance.now() - t0;
      };
      // Two mode sets: the editor's default (no PARALLEL, so no anchor-anchored wide
      // query) is the path a drawing command actually runs, and it is the budgeted one;
      // ALL_SNAPS is the worst case with PARALLEL on, whose reference search is
      // inherently a wide query, reported for visibility with a smaller sample.
      const snapSamples = [], snapAllSamples = [];
      for (let r = 0; r < repeats; r++) snapSamples.push(passes(V.DEFAULT_SNAP_MODES, 2000));
      for (let r = 0; r < repeats; r++) snapAllSamples.push(passes(V.ALL_SNAPS, 500));
      bench.suites["snap-query"] = { "dense-20000": { n: 20000, snap2000Ms: stats(snapSamples), snapAll500Ms: stats(snapAllSamples) } };
      console.log(`  snap-query dense-20000: 2000 default-mode snaps ${stats(snapSamples).median.toFixed(1)} ms, 500 all-mode ${stats(snapAllSamples).median.toFixed(1)} ms`);
    }
  } else {
    console.warn("  [spatial-index] tsc compile failed, suite skipped");
  }
}

// ═════════════════════════════════════════════════════════════════════════
// Suite 3b: authored world-box cache (modules/geometry/authored-box-cache.ts)
// ═════════════════════════════════════════════════════════════════════════
// The box-selection path behind authoring.getElementWorldBox: before the
// cache, every rubber-band gesture rebuilt one throwaway mesh per element;
// after, a gesture over an unchanged project recomputes nothing. The
// computeBox here mimics the real path's cost shape (build a wall mesh,
// Box3.setFromObject, dispose) so the timings are representative, while the
// compute COUNTS are exact — they are the claim.
{
  console.log("[suite] authored-boxes (world-box cache, box-selection path)");
  const tmpOut = mkdtempSync(path.join(tmpdir(), "obs-bench-boxcache-"));
  writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
  const tsc = spawnSync(
    "npx",
    ["tsc", "--rootDir", "src", "--outDir", tmpOut, "--module", "commonjs",
     "--moduleResolution", "node", "--target", "ES2022", "--skipLibCheck", "--noCheck",
     "src/modules/geometry/authored-box-cache.ts"],
    { cwd: root, stdio: "pipe", shell: true },
  );
  if (tsc.status === 0) {
    const { AuthoredWorldBoxCache } = require(path.join(tmpOut, "modules/geometry/authored-box-cache.js"));
    const THREE = require("three");
    // Representative authored-wall compute: real geometry build + measure +
    // dispose, the same shape as authoring.createMesh → Box3.setFromObject.
    const mat = new THREE.MeshBasicMaterial();
    const computeBox = (el) => {
      const [x1, z1] = el.params.start, [x2, z2] = el.params.end;
      const len = Math.hypot(x2 - x1, z2 - z1);
      const geo = new THREE.BoxGeometry(len, el.params.height, el.params.thickness);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((x1 + x2) / 2, el.params.height / 2, (z1 + z2) / 2);
      mesh.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
      mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(mesh);
      geo.dispose();
      return box;
    };
    const suite = {};
    for (const n of [2000, 8000, 20000]) {
      const make = () => {
        const els = [];
        for (let i = 0; i < n; i++) {
          const gx = (i % 128) * 8, gz = Math.floor(i / 128) * 8;
          els.push({
            id: `w${i}`, type: "wall", name: `Wall ${i + 1}`,
            params: { start: [gx, gz], end: [gx + 6, gz], height: 3, thickness: 0.255, elevation: 0 },
          });
        }
        return els;
      };
      // Cold pass: every element computed (first gesture after edits).
      const els = make();
      const cache = new AuthoredWorldBoxCache();
      const t0 = performance.now();
      for (const el of els) cache.get(el, computeBox);
      const coldMs = performance.now() - t0;
      const coldComputes = cache.stats.computes;
      // Warm passes: 5 gestures over the unchanged project.
      const warmSamples = [];
      for (let r = 0; r < Math.max(3, repeats); r++) {
        const t1 = performance.now();
        for (const el of els) cache.get(el, computeBox);
        warmSamples.push(performance.now() - t1);
      }
      const warmComputes = cache.stats.computes - coldComputes;
      // Churn pass: 1% of elements edited (the move tool mutates in place),
      // then one gesture — only the edited elements may recompute.
      const before = cache.stats.computes;
      for (let i = 0; i < els.length; i += 100) els[i].params.end[0] += 0.5;
      const t2 = performance.now();
      for (const el of els) cache.get(el, computeBox);
      const churnMs = performance.now() - t2;
      const churnComputes = cache.stats.computes - before;
      suite[`${n}-elements`] = {
        n,
        coldMs: Math.round(coldMs * 10) / 10,
        coldComputes,
        warmMs: stats(warmSamples),
        warmComputes,
        churnMs: Math.round(churnMs * 10) / 10,
        churnComputes,
        churnExpected: Math.ceil(n / 100),
      };
      console.log(
        `  ${n} elements: cold ${coldMs.toFixed(1)} ms (${coldComputes} computes), ` +
        `warm ${stats(warmSamples).median.toFixed(1)} ms (${warmComputes} computes), ` +
        `churn ${churnMs.toFixed(1)} ms (${churnComputes} computes, expected ${Math.ceil(n / 100)})`,
      );
      // Correctness assertions inside the bench: a miscount here fails the run.
      if (coldComputes !== n) throw new Error(`cold pass recomputed ${coldComputes}, expected ${n}`);
      if (warmComputes !== 0) throw new Error(`warm pass recomputed ${warmComputes}, expected 0`);
      if (churnComputes !== Math.ceil(n / 100)) throw new Error(`churn pass recomputed ${churnComputes}, expected ${Math.ceil(n / 100)}`);
    }
    bench.suites["authored-boxes"] = suite;
  } else {
    console.warn("  [authored-boxes] tsc compile failed, suite skipped");
  }
}

// ═════════════════════════════════════════════════════════════════════════
// Suite 4: properties panel snapshot at scale
// ═════════════════════════════════════════════════════════════════════════
{
  console.log("[suite] props-snapshot (PropertiesPanelService)");
  const tmpOut = mkdtempSync(path.join(tmpdir(), "obs-bench-props-"));
  writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
  const tsc = spawnSync(
    "npx",
    ["tsc", "--rootDir", "src", "--outDir", tmpOut, "--module", "commonjs",
     "--moduleResolution", "node", "--target", "ES2022", "--skipLibCheck", "--noCheck",
     "src/modules/properties-panel/index.ts", "src/modules/properties-panel/types.ts", "src/modules/properties-panel/schema.ts"],
    { cwd: root, stdio: "pipe", shell: true },
  );
  if (tsc.status === 0) {
    const { PropertiesPanelService } = require(path.join(tmpOut, "modules/properties-panel/index.js"));
    const svc = new PropertiesPanelService();
    const suite = {};
    for (const nEls of [100, 1000, 5000]) {
      const catalog = {};
      for (let i = 0; i < nEls; i++) {
        catalog[`el${i}`] = {
          id: `el${i}`, typeName: i % 3 === 0 ? "Wall" : i % 3 === 1 ? "Door" : "Slab",
          Level: `L${i % 8}`, Volume: (i * 1.5) % 100, Area: (i * 2.7) % 200,
          Material: "Concrete", Mark: `M${i}`, Comments: "", Phase: "New",
        };
      }
      svc.setElementAccessors((id) => catalog[id] ?? null, (id) => catalog[id]?.typeName ?? "Unknown");
      const ids = Object.keys(catalog);
      const samples = [];
      let propsOut = 0;
      for (let r = 0; r < repeats; r++) {
        const t0 = performance.now();
        const snap = svc.getSnapshot(ids);
        const t1 = performance.now();
        samples.push(t1 - t0);
        if (r === 0) propsOut = snap?.props?.length ?? 0;
      }
      suite[`${nEls}-els`] = { propsOut, snapshotMs: stats(samples) };
      console.log(`  ${nEls} elements: ${stats(samples).median.toFixed(1)} ms median`);
    }
    bench.suites["props-snapshot"] = suite;
  } else {
    console.warn("  [props-snapshot] tsc compile failed, suite skipped");
  }
}

bench.peakRssMB = Math.round(rssMB());
bench.heapMB = Math.round(heapMB());
bench.finishedAt = new Date().toISOString();

const outFile = path.join(resultsDir, `node-${label}.json`);
writeFileSync(outFile, JSON.stringify(bench, null, 2), "utf8");
console.log(`[bench-node] wrote ${outFile}`);
