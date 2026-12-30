/**
 * One wall, one measurement.
 *
 * The schedule generator and the default quantity takeoff each built a wall's
 * booked run by hand - map the peers, call endEmbedment, walk the hosted
 * openings, call wallQuantity - so the same wall could be measured two ways.
 * #1114 showed the cost: the branch trim had to be applied in both files before
 * the served takeoff moved, and the schedule's layer path still multiplied the
 * trimmed chord by the height, ignoring both the arc of a curved wall and the
 * area a door takes out of it.
 *
 * These assertions pin the one function both readers call, and pin that they
 * call it instead of measuring again.
 *
 * Run: npx tsx tests/wall-single-measure.test.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measureWallRun, bookedWallLength } from "../src/modules/cost/wall-quantity";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol;

// A host along x at z = 0, 0.3 m thick (faces z = +-0.15), and a branch from
// (5, 3) down to the host's centreline.
const host = { a: [0, 0] as [number, number], b: [10, 0] as [number, number], thickness: 0.3 };

const branch = measureWallRun({
  start: [5, 3], end: [5, 0], thickness: 0.2, height: 3, peers: [host],
});
ok("a branch at the host centreline books 3.000 - 0.15", near(branch.length, 2.85),
  `booked ${branch.length}`);
ok("its volume is the trimmed run x thickness x height", near(branch.quantity.volume, 2.85 * 0.2 * 3),
  `volume ${branch.quantity.volume}`);

const free = measureWallRun({ start: [5, 3], end: [5, 0], thickness: 0.2, height: 3, peers: [] });
ok("the same wall with no peer books its full 3.000", near(free.length, 3), `booked ${free.length}`);

const onFace = measureWallRun({ start: [5, 3], end: [5, 0.15], thickness: 0.2, height: 3, peers: [host] });
ok("a branch that stops on the face is not trimmed again", near(onFace.length, 2.85), `booked ${onFace.length}`);

ok("bookedWallLength is the same rule the readers get", near(
  bookedWallLength([5, 3], [5, 0], 0.2, [host]), 2.85));

// A curved wall books its arc: 8 m chord, 1.2 m sagitta -> 8.472 m.
const curved = measureWallRun({
  start: [0, 0], end: [8, 0], thickness: 0.2, height: 6, arcHeight: 1.2, peers: [],
});
ok("a curved wall books its arc, not its chord", near(curved.length, 8.472, 0.01), `booked ${curved.length}`);

// A door in a straight wall: 4 m x 3 m wall, one 0.9 x 2.1 door hosted on it.
const door = { type: "door", hostId: "w1", params: { width: 0.9, height: 2.1, offsetAlongHost: 2 } };
const withDoor = measureWallRun({
  start: [0, 0], end: [4, 0], thickness: 0.2, height: 3, peers: [], id: "w1", hosted: [door],
});
ok("a door is deducted from the face area", near(withDoor.quantity.faceArea, 2 * (4 * 3 - 0.9 * 2.1)),
  `face ${withDoor.quantity.faceArea}`);
ok("a door is deducted from the volume", near(withDoor.quantity.volume, (4 * 3 - 0.9 * 2.1) * 0.2),
  `volume ${withDoor.quantity.volume}`);
const otherHost = measureWallRun({
  start: [0, 0], end: [4, 0], thickness: 0.2, height: 3, peers: [], id: "w2", hosted: [door],
});
ok("a door hosted on another wall is not deducted", near(otherHost.quantity.faceArea, 24),
  `face ${otherHost.quantity.faceArea}`);

// The readers must call the one measurement, not rebuild it.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const schedule = read("src/modules/schedules/schedule-generator.ts");
const cost = read("src/modules/cost/quantities.ts");
const assembly = read("src/modules/cost/wall-quantity.ts");
// The readers hand the wall to the one assembly (wallRunFromElement) and book what
// it returns; the assembly is the only place that measures, through measureWallRun.
ok("the schedule generator books through the shared wall-run assembly", /wallRunFromElement\s*\(/.test(schedule));
ok("the quantity takeoff books through the shared wall-run assembly", /wallRunFromElement\s*\(/.test(cost));
ok("the assembly measures through measureWallRun",
  /return input \? measureWallRun\(input\) : null;/.test(assembly));
ok("the assembly is the only caller of measureWallRun",
  (assembly.match(/measureWallRun\s*\(/g) ?? []).length === 2, // its own declaration + the one call
  `found ${(assembly.match(/measureWallRun\s*\(/g) ?? []).length}`);
ok("neither reader calls measureWallRun directly",
  !/measureWallRun\s*\(/.test(schedule) && !/measureWallRun\s*\(/.test(cost));
ok("the schedule generator keeps no endEmbedment trim of its own", !/endEmbedment\s*\(/.test(schedule));
ok("the quantity takeoff keeps no endEmbedment trim of its own", !/endEmbedment\s*\(/.test(cost));
ok("neither reader calls wallQuantity directly", !/wallQuantity\s*\(/.test(schedule) && !/wallQuantity\s*\(/.test(cost));

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
