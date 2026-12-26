/**
 * A compound wall's layer carries the box it was built from.
 *
 * The opening cut needs a layer's extents in wall space. It used to infer them by
 * reading every vertex and then deciding whether the result was a box by comparing
 * the mesh volume against its bounding box at a relative bound - a test a Float32
 * layer on a rotated wall cannot pass, because the tetrahedron sum cancels about
 * 1e-5 relative. So every off-axis compound wall fell through to the Boolean path,
 * which fails on the non-manifold extrusion: the wall was drawn solid while the
 * schedule still deducted the opening.
 *
 * The builder now stamps the extents it extruded (`LayerExtent` on each part, and
 * `userData.layerBox` on the layer mesh), and the cut uses them directly. These
 * assertions pin the stamp to the geometry that was actually emitted, at the angles
 * the live build was measured at, so a sign or offset mistake in the stamp fails
 * here instead of moving a layer through the wall.
 *
 * Run: npx tsx tests/compound-layer-extents.test.ts
 */
import { buildCompoundWall, parseWallLayers } from "../src/modules/bim-gaps/m2-geometry";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

const LAYERS = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";
const L = 4, H = 3, T = 0.255, E = 0;
const ANGLES = [0, 0.1, 0.5, 1, 5, 34, 45, 90, 179.9];

function wallAt(deg: number, arcHeight = 0) {
  const a = (deg * Math.PI) / 180;
  return {
    start: [0, 0] as [number, number],
    end: [L * Math.cos(a), L * Math.sin(a)] as [number, number],
    height: H, thickness: T, elevation: E, arcHeight,
  };
}

function toWallFrame(x: number, z: number, ax: number, az: number, dirX: number, dirZ: number) {
  return { u: (x - ax) * dirX + (z - az) * dirZ, t: -(x - ax) * dirZ + (z - az) * dirX };
}

for (const deg of ANGLES) {
  const p = wallAt(deg);
  const layers = parseWallLayers(LAYERS, T);
  const geo = buildCompoundWall(p, layers, "#d9d4c7")!;
  const a = (deg * Math.PI) / 180;
  const dirX = Math.cos(a), dirZ = Math.sin(a);
  const [ax, az] = p.start;

  ok(`${deg}deg: one part per layer`, geo.parts.length === layers.length, `${geo.parts.length} vs ${layers.length}`);
  ok(`${deg}deg: every layer carries its extents`, geo.parts.every((pt) => !!pt.extent));

  let prevT0: number | null = null;
  let thicknessSum = 0;
  geo.parts.forEach((pt, i) => {
    const ext = pt.extent!;
    const label = `${deg}deg layer ${i}`;
    if (!ext) { ok(`${label}: has extents`, false); return; }
    ok(`${label}: u spans the wall`, near(ext.u0, 0) && near(ext.u1, L));
    ok(`${label}: y spans the wall`, near(ext.y0, E) && near(ext.y1, E + H));
    ok(`${label}: built thickness`, near(ext.t1 - ext.t0, layers[i].thickness, 1e-12));
    thicknessSum += ext.t1 - ext.t0;

    let u0 = Infinity, u1 = -Infinity, t0 = Infinity, t1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let k = 0; k + 2 < pt.positions.length; k += 3) {
      const { u, t } = toWallFrame(pt.positions[k], pt.positions[k + 2], ax, az, dirX, dirZ);
      const y = pt.positions[k + 1];
      u0 = Math.min(u0, u); u1 = Math.max(u1, u);
      t0 = Math.min(t0, t); t1 = Math.max(t1, t);
      y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    ok(`${label}: u extents match the mesh`, near(u0, ext.u0) && near(u1, ext.u1), `${u0}..${u1} vs ${ext.u0}..${ext.u1}`);
    ok(`${label}: t extents match the mesh`, near(t0, ext.t0) && near(t1, ext.t1), `${t0}..${t1} vs ${ext.t0}..${ext.t1}`);
    ok(`${label}: y extents match the mesh`, near(y0, ext.y0) && near(y1, ext.y1));
    // t runs the opposite way to the builder's own lateral offset, so the layer
    // below starts where this one ends at its t0.
    if (prevT0 !== null) ok(`${label}: contiguous with the layer below`, near(prevT0, ext.t1));
    prevT0 = ext.t0;
  });
  ok(`${deg}deg: layer thicknesses sum to the wall`, near(thicknessSum, T, 1e-12), String(thicknessSum));
}

{
  const geo = buildCompoundWall(wallAt(0, 1.5), parseWallLayers(LAYERS, T), "#d9d4c7")!;
  ok("curved: layers carry no box extents", geo.parts.every((pt) => !pt.extent));
  ok("curved: builder reports the arc", geo.info.curved === true);
}

console.log(`\n${pass} passed, ${fail} failed`);
