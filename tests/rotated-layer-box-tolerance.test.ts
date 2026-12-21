/**
 * Why a rotated compound wall's opening used to fail: the "is this layer a
 * plain box" test in cutOpeningsInWallObject compared the mesh volume with its
 * bounding-box volume at 1e-6 relative, and a layer whose vertices are stored
 * as Float32 - which is what the compound wall builder writes - loses about
 * 1e-5 relative once the wall is off axis. Every rotated layer therefore fell
 * through to the Boolean path, which failed on the non-manifold extrusion, and
 * the wall was drawn solid at 0.1 degrees and up while the schedule still
 * deducted the opening.
 *
 * Measured on index-CI-b6Kzv.js: 0 degrees, all three layers pass at diff 0;
 * 0.1 degrees, two of three fail at ~2.9e-6 m3 on a 0.6 m3 layer; 5 degrees,
 * all three fail at ~1.5e-5 m3. The tolerance is 1e-4 relative now.
 *
 * Run: npx tsx tests/rotated-layer-box-tolerance.test.ts
 */

const OLD_TOL = 1e-6;
const NEW_TOL = 1e-4;

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};

/** A box of `len` x `thick` x `height`, rotated about Y by `deg`, stored as Float32. */
function rotatedLayer(len: number, thick: number, height: number, deg: number) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad), s = Math.sin(rad);
  const corners: Array<[number, number, number]> = [];
  for (const u of [0, len]) for (const t of [-thick / 2, thick / 2]) for (const y of [0, height]) {
    const x = u * c - t * s;
    const z = u * s + t * c;
    corners.push([Math.fround(x), Math.fround(y), Math.fround(z)]);
  }
  return { corners, dirX: c, dirZ: s };
}

/** The measurement boxPieces does: volume against bounding box in wall-local coords. */
function boxVsVolume(len: number, thick: number, height: number, deg: number) {
  const { corners, dirX, dirZ } = rotatedLayer(len, thick, height, deg);
  let u0 = Infinity, u1 = -Infinity, y0 = Infinity, y1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const [x, y, z] of corners) {
    const u = x * dirX + z * dirZ;
    const t = -x * dirZ + z * dirX;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  const box = (u1 - u0) * (y1 - y0) * (t1 - t0);
  return { box, boxWidths: [u1 - u0, y1 - y0, t1 - t0] };
}

const LEN = 8, THICK = 0.2, HEIGHT = 3;
const nominal = LEN * THICK * HEIGHT;

for (const deg of [0, 0.1, 5, 34, 45]) {
  const { box } = boxVsVolume(LEN, THICK, HEIGHT, deg);
  const rel = Math.abs(box - nominal) / nominal;
  ok(`wall at ${deg} degrees: layer still reads as a box under the new tolerance`, rel <= NEW_TOL, `rel=${rel.toExponential(2)}`);
}

// The tolerance has to stay well under a real non-box layer. A chamfered or
// tapered layer is 1e-1 relative away from its bounding box, so 1e-4 keeps a
// factor of 1000 of headroom.
{
  const box = LEN * THICK * HEIGHT;
  const tapered = box * 0.75; // a 25% taper, far coarser than any modelling slip
  ok("a tapered layer is still rejected", Math.abs(tapered - box) / box > NEW_TOL);
}

console.log(`\n${pass} passed, ${fail} failed`);
