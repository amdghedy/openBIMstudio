/**
 * Curved compound walls: a layered wall with a stored arcHeight must build each
 * layer along the arc instead of a straight box, outward-wound and watertight,
 * matching the plan convention (apex on the stored chord).
 *
 * Run: npx tsx tests/arc-wall-3d.test.ts
 */
import { buildCompoundWall, isWatertight, parseWallLayers, signedVolume } from "../src/modules/bim-gaps/m2-geometry";

const R = 1.2;
const CHORD = 2 * R * Math.sin(Math.PI / 4);
const SAGITTA = R * (1 - Math.cos(Math.PI / 4));
const LAYERS = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";
const TOTAL = 0.255;

let pass = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};

/** Max signed lateral offset of any vertex from the stored chord line. */
function maxPerp(positions: number[], start: [number, number], end: [number, number]) {
  const dx = end[0] - start[0], dz = end[1] - start[1];
  const L = Math.hypot(dx, dz);
  const nx = -dz / L, nz = dx / L;
  let lo = 0, hi = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    const perp = (positions[i] - start[0]) * nx + (positions[i + 2] - start[1]) * nz;
    if (perp < lo) lo = perp;
    if (perp > hi) hi = perp;
  }
  return { lo, hi };
}

const layers = parseWallLayers(LAYERS, TOTAL);
const base = { start: [0, 0] as [number, number], end: [CHORD, 0] as [number, number], height: 3, thickness: TOTAL, elevation: 0 };

// --- straight baseline -----------------------------------------------------
const straight = buildCompoundWall({ ...base }, layers, "#d9d4c7");
ok("straight wall builds every layer", !!straight && straight.parts.length === 3, `parts=${straight ? straight.parts.length : "null"}`);
if (straight) {
  const perps = straight.parts.map((p) => maxPerp(p.positions, base.start, base.end));
  ok("straight layers stay within half the thickness",
    perps.every((m) => Math.abs(m.lo) <= TOTAL / 2 + 1e-6 && Math.abs(m.hi) <= TOTAL / 2 + 1e-6),
    JSON.stringify(perps.map((m) => [m.lo.toFixed(3), m.hi.toFixed(3)])));
}

// --- curved -----------------------------------------------------------------
const curved = buildCompoundWall({ ...base, arcHeight: SAGITTA }, layers, "#d9d4c7");
ok("curved wall builds every layer", !!curved && curved.parts.length === 3, `parts=${curved ? curved.parts.length : "null"}`);
if (curved) {
  const perps = curved.parts.map((p) => maxPerp(p.positions, base.start, base.end));
  ok("curved layers bulge by the sagitta",
    perps.some((m) => Math.abs(m.lo) > SAGITTA * 0.9 || Math.abs(m.hi) > SAGITTA * 0.9),
    JSON.stringify(perps.map((m) => [m.lo.toFixed(3), m.hi.toFixed(3)])));
  ok("curved layers never exceed sagitta plus half the thickness",
    perps.every((m) => Math.abs(m.lo) <= SAGITTA + TOTAL / 2 + 1e-3 && Math.abs(m.hi) <= SAGITTA + TOTAL / 2 + 1e-3),
    JSON.stringify(perps.map((m) => [m.lo.toFixed(3), m.hi.toFixed(3)])));
  ok("curved parts are outward wound", curved.parts.every((p) => signedVolume(p.positions) > 0),
    JSON.stringify(curved.parts.map((p) => +signedVolume(p.positions).toFixed(4))));
  ok("curved parts are watertight", curved.parts.every((p) => isWatertight(p.positions)));
  ok("curved info carries the arc", curved.info.curved === true && Math.abs(Number(curved.info.radius) - R) < 1e-6,
    JSON.stringify(curved.info));
}

// --- the straight path is untouched ----------------------------------------
const plain = buildCompoundWall({ ...base }, layers, "#d9d4c7");
ok("no arcHeight still builds the straight layered wall", !!plain && plain.parts.length === 3 && !plain.info.curved);

console.log(`\n${pass} passed`);
