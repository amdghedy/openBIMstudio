/**
 * Slab measurement: area from the plan polygon, volume from area × thickness.
 *
 * Run: npx tsx tests/slab-metrics.test.ts
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { join } from "node:path";
import { polygonAreaM2, slabAreaM2, slabVolumeM3, findSlab } from "../src/modules/projects/slab-metrics";

let pass = 0;
const fail: string[] = [];
const ok = (name: string, cond: boolean) => { if (cond) pass++; else fail.push(name); };
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

// ── area ────────────────────────────────────────────────────────────────
ok("3 x 4 rectangle is 12 m2", near(polygonAreaM2([[0, 0], [3, 0], [3, 4], [0, 4]]), 12));
ok("winding does not change the sign", near(polygonAreaM2([[0, 0], [0, 4], [3, 4], [3, 0]]), 12));
ok("an L-shape subtracts its notch", near(polygonAreaM2([[0, 0], [4, 0], [4, 2], [2, 2], [2, 4], [0, 4]]), 12));
ok("a right triangle is half the box", near(polygonAreaM2([[0, 0], [6, 0], [0, 3]]), 9));
ok("object points work as well as tuples", near(polygonAreaM2([{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 2 }, { x: 0, z: 2 }]), 4));
ok("a repeated closing point adds nothing", near(polygonAreaM2([[0, 0], [3, 0], [3, 4], [0, 4], [0, 0]]), 12));
ok("two points are not an area", polygonAreaM2([[0, 0], [3, 3]]) === 0);
ok("missing polygon is 0, not NaN", polygonAreaM2(undefined) === 0);
ok("junk coordinates are dropped", polygonAreaM2([[0, 0], [Number.NaN, 1], [3, 0], [3, 4], [0, 4]] as any) === 12);

// ── slab area and volume ────────────────────────────────────────────────
const slab = { id: "s1", name: "Slab 200", type: "slab", params: { polygon: [[0, 0], [5, 0], [5, 4], [0, 4]] as [number, number][], thickness: 0.2 } };
ok("slab area is 20 m2", near(slabAreaM2(slab), 20));
ok("slab volume is 4 m3", near(slabVolumeM3(slab), 4));
ok("no thickness means no volume", slabVolumeM3({ ...slab, params: { polygon: slab.params.polygon, thickness: 0 } }) === 0);
ok("no polygon means no area", slabAreaM2({ params: { thickness: 0.2 } }) === 0);

// ── matching ────────────────────────────────────────────────────────────
const elements = [
  { id: "w1", name: "Wall 1", type: "wall", params: {} },
  { id: "s1", name: "Ground slab", type: "slab", params: { polygon: [[0, 0], [1, 0], [1, 1]] as [number, number][], thickness: 0.25 } },
  { id: "s2", name: "Roof slab", type: "slab", params: { polygon: [[0, 0], [2, 0], [2, 2]] as [number, number][], thickness: 0.3 } },
];
ok("finds by id", findSlab(elements, { id: "s2" }).match?.how === "id");
ok("finds by exact name, case-insensitive", findSlab(elements, { name: "ground SLAB" }).match?.slab.id === "s1");
ok("finds by part of the name", findSlab(elements, { name: "Roof" }).match?.how === "partial-name");
ok("an ambiguous name matches nothing rather than guessing", findSlab(elements, { name: "slab" }).match === null);
ok("an unknown name matches nothing", findSlab(elements, { name: "Basement" }).match === null);
ok("the only slab is used when nothing is named", findSlab([elements[0], elements[1]], {}).match?.how === "only-slab");
ok("several slabs with no name is not a guess", findSlab(elements, {}).match === null);
ok("the slab list is returned for the reply", findSlab(elements, { name: "Basement" }).slabs.length === 2);

// ── the AI tool that uses it ────────────────────────────────────────────
const here = dirname(fileURLToPath(import.meta.url));
const tools = readFileSync(join(here, "..", "src", "features", "ai-tools.ts"), "utf8");
ok("the tool is defined", /name: "get_slab_metrics"/.test(tools));
ok("the tool is dispatched", /case "get_slab_metrics": return await getSlabMetricsTool\(call\.args\)/.test(tools));
ok("it measures from the authored polygon", /slabAreaM2\(slab\)/.test(tools) && /slabVolumeM3\(slab\)/.test(tools));
ok("it formats in the project's units", /fmtArea\(area\)/.test(tools) && /fmtVolume\(volume\)/.test(tools));
ok("it refuses rather than guessing between slabs", /No single slab matches that name/.test(tools));
ok("the result says openings are not subtracted", /openings are not subtracted/i.test(tools));
ok("the tool description says outer boundary", /OUTER plan boundary/.test(tools));

console.log(`\nslab-metrics: ${pass} passed, ${fail.length} failed`);
if (fail.length) { for (const f of fail) console.log("FAIL " + f); process.exit(1); }
