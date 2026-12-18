/**
 * Scale fixture generator — large-model tiers for bench/bench-scale.mjs.
 *
 * The checked-in fixtures stop at `large` (2,036 elements) and the on-demand
 * `xlarge` tier in gen-fixtures.mjs is 20,398 elements (BENCHMARKS.md §9).
 * Real project files that have killed the tab are an order of magnitude past
 * that (a ~130 MB dense IFC). This script generates that class on demand
 * without touching the checked-in fixtures or their manifest/checksums.
 *
 * Same production writer as gen-fixtures.mjs (exportAuthoredToIfc), same
 * deterministic layout, same fixed timestamp — only the size is a parameter.
 *
 * Usage:
 *   node bench/gen-scale-fixture.mjs --tag xxl --floors 14 --colsX 40 --colsY 32
 *   node bench/gen-scale-fixture.mjs --tag big --floors 8  --colsX 20 --colsY 16
 *
 * Output: bench/fixtures/scale-<tag>.ifc + bench/fixtures/scale-manifest.json
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "bench", "fixtures");
mkdirSync(outDir, { recursive: true });

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const tag = String(arg("tag", "xxl")).replace(/[^a-z0-9-]/gi, "");
const floors = Number(arg("floors", 14));
const colsX = Number(arg("colsX", 40));
const colsY = Number(arg("colsY", 32));
// Padding characters appended to every element name. Same element and record
// counts, larger file: the density control for the record-rate measurement
// (bench/scale-baseline.md) — if peak memory tracks records rather than bytes,
// the padded fixture costs the same as the unpadded one.
const pad = Math.max(0, Number(arg("pad", 0)));

const TIMESTAMP = "2026-01-01T00:00:00Z";
const FLOOR_H = 3.2;
const WALL_H = 3.0;
const WALL_T = 0.2;
const roomW = 4;
const roomD = 3;

// Same element recipe as bench/gen-fixtures.mjs building(); duplicated here
// because that module writes files at import time and cannot be imported.
function building({ name, floors, colsX, colsY, pad = 0 }) {
  const suffix = pad > 0 ? " " + "x".repeat(pad) : "";
  const elements = [];
  const levels = [];
  let n = 0;
  const id = (k) => `${name}-${k}-${n++}`;
  for (let f = 0; f < floors; f++) {
    const z = f * FLOOR_H;
    levels.push({ id: `L${f}`, name: `Level ${f}`, elevation: z });
    for (let i = 0; i < colsX; i++) {
      for (let j = 0; j < colsY; j++) {
        elements.push({
          id: id("slab"), type: "slab", name: `Slab L${f} ${i}-${j}${suffix}`, levelId: `L${f}`,
          params: {
            polygon: [
              [i * roomW, j * roomD], [(i + 1) * roomW, j * roomD],
              [(i + 1) * roomW, (j + 1) * roomD], [i * roomW, (j + 1) * roomD],
            ],
            height: 0.2, thickness: 0.2, elevation: z - 0.2,
          },
        });
      }
    }
    for (let i = 0; i <= colsX; i++) {
      for (let j = 0; j < colsY; j++) {
        const x0 = i * roomW, y0 = j * roomD;
        const wid = id("wall");
        const exterior = i === 0 || i === colsX;
        elements.push({
          id: wid, type: "wall", name: `Wall V${i} L${f} ${j}${suffix}`, levelId: `L${f}`,
          params: { start: [x0, y0], end: [x0, y0 + roomD], height: WALL_H, thickness: WALL_T, elevation: z },
        });
        if (exterior && j % 2 === 0) {
          elements.push({
            id: id("win"), type: "window", name: `Window L${f} V${i}-${j}${suffix}`, hostId: wid,
            params: { width: 1.2, height: 1.4, thickness: WALL_T, elevation: z, offsetAlongHost: roomD / 2, sillHeight: 0.9 },
          });
        } else if (!exterior && j % 3 === 1) {
          elements.push({
            id: id("door"), type: "door", name: `Door L${f} V${i}-${j}${suffix}`, hostId: wid,
            params: { width: 0.9, height: 2.1, thickness: WALL_T, elevation: z, offsetAlongHost: roomD / 2, sillHeight: 0 },
          });
        }
      }
    }
    for (let j = 0; j <= colsY; j++) {
      for (let i = 0; i < colsX; i++) {
        const x0 = i * roomW, y0 = j * roomD;
        const wid = id("wall");
        const exterior = j === 0 || j === colsY;
        elements.push({
          id: wid, type: "wall", name: `Wall H${j} L${f} ${i}${suffix}`, levelId: `L${f}`,
          params: { start: [x0, y0], end: [x0 + roomW, y0], height: WALL_H, thickness: WALL_T, elevation: z },
        });
        if (exterior && i % 2 === 1) {
          elements.push({
            id: id("win"), type: "window", name: `Window L${f} H${j}-${i}${suffix}`, hostId: wid,
            params: { width: 1.4, height: 1.4, thickness: WALL_T, elevation: z, offsetAlongHost: roomW / 2, sillHeight: 0.9 },
          });
        } else if (!exterior && i % 4 === 2) {
          elements.push({
            id: id("door"), type: "door", name: `Door L${f} H${j}-${i}${suffix}`, hostId: wid,
            params: { width: 0.9, height: 2.1, thickness: WALL_T, elevation: z, offsetAlongHost: roomW / 2, sillHeight: 0 },
          });
        }
      }
    }
    for (let i = 0; i <= colsX; i++) {
      for (let j = 0; j <= colsY; j++) {
        if ((i === 0 || i === colsX) && (j === 0 || j === colsY) && f > 0) continue;
        elements.push({
          id: id("col"), type: "column", name: `Column L${f} ${i}-${j}${suffix}`, levelId: `L${f}`,
          params: { point: [i * roomW, j * roomD], depth: 0.35, thickness: 0.35, height: FLOOR_H, elevation: z },
        });
      }
    }
    for (let i = 1; i < colsX; i++) {
      for (let j = 0; j < colsY; j++) {
        elements.push({
          id: id("beam"), type: "beam", name: `Beam L${f} V${i}-${j}${suffix}`, levelId: `L${f}`,
          params: {
            start: [i * roomW, j * roomD], end: [i * roomW, (j + 1) * roomD],
            height: 0.5, thickness: 0.25, elevation: z + FLOOR_H - 0.5,
          },
        });
      }
    }
  }
  return { elements, levels };
}

console.log(`[scale-fixture] compiling authored-ifc.ts ...`);
const tmpOut = mkdtempSync(path.join(tmpdir(), "obs-scale-ifc-"));
writeFileSync(path.join(tmpOut, "package.json"), '{"type":"commonjs"}');
const tsc = spawnSync(
  "npx",
  ["tsc", "--rootDir", "src", "--outDir", tmpOut, "--module", "commonjs",
   "--moduleResolution", "node", "--target", "ES2022", "--skipLibCheck", "--noCheck",
   "src/modules/bim-gaps/authored-ifc.ts"],
  { cwd: root, stdio: "inherit", shell: true },
);
if (tsc.status !== 0) process.exit(1);
const require = createRequire(import.meta.url);
const { exportAuthoredToIfc } = require(path.join(tmpOut, "modules/bim-gaps/authored-ifc.js"));

const { elements, levels } = building({ name: tag, floors, colsX, colsY, pad });
console.log(`[scale-fixture] ${tag}: ${elements.length} authored elements, ${floors} storeys`);
const t0 = Date.now();
const res = exportAuthoredToIfc(elements, {
  schema: "IFC4", levels, projectName: `OBS scale fixture ${tag}`, timestamp: TIMESTAMP,
});
const file = path.join(outDir, `scale-${tag}.ifc`);
writeFileSync(file, res.text, "utf8");
const bytes = Buffer.byteLength(res.text, "utf8");
const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
console.log(`[scale-fixture] wrote ${path.relative(root, file)}  ${(bytes / 1024 / 1024).toFixed(1)} MiB  ` +
  `elements=${res.stats.elements}  writer=${Date.now() - t0} ms`);

const manifestFile = path.join(outDir, "scale-manifest.json");
const manifest = existsSync(manifestFile)
  ? JSON.parse(readFileSync(manifestFile, "utf8"))
  : { generated: TIMESTAMP, fixtures: {} };
manifest.fixtures[tag] = {
  file: `fixtures/scale-${tag}.ifc`,
  bytes,
  sha256,
  authoredElements: elements.length,
  elements: res.stats.elements,
  openings: res.stats.openings,
  storeys: res.stats.storeys,
  byClass: res.stats.byClass,
  layout: { floors, colsX, colsY, pad },
};
writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), "utf8");
console.log(`[scale-fixture] manifest updated: ${path.relative(root, manifestFile)}`);
