/**
 * A curved wall's openings, cut by construction.
 *
 * The served build (index-CGoziVRX.js) left a curved wall with two overlapping
 * doors standing solid in the middle of the opening: a ray through the thickness
 * crossed 6 times at the overlap and 0 either side of it, the mesh came back with
 * 43,566 vertices against 1,044 for the same wall with no doors, and the rebuild
 * took 681 ms. A single door was cut correctly, so the fault is in how the Boolean
 * handles two overlapping cutters on a band.
 *
 * The band is an annular sector extruded vertically, so the cut is exact without a
 * Boolean: the opening is bounded by two radial planes at the angles its arc-length
 * span maps to, and two horizontal planes. These assertions are the union volume,
 * the hole across its whole span, both hands of the arc, and openings at several
 * arc heights including either side of the apex.
 *
 * Run: npx tsx tests/curved-wall-openings.test.ts
 */
import {
  curvedWallPieces,
  curvedPiecesVolume,
  pieceContains,
  angleAtArcLength,
  sectorPrismVolume,
  type CurvedWallFrame,
  type CurvedOpening,
} from "../src/modules/wall-openings/curved-wall-pieces";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

// An 8 m chord with a 1.2 m sagitta, the same wall the live probe used.
const sagitta = 1.2, chord = 8;
const R = (sagitta * sagitta + (chord / 2) * (chord / 2)) / (2 * sagitta);
const SWEEP = 2 * Math.asin((chord / 2) / R);
const H = 3, T = 0.255;

function frame(hand: 1 | -1): CurvedWallFrame {
  // Centre on the -z side for hand 1 so the arc bulges towards +z, as the builder does.
  return { cx: chord / 2, cz: hand * (R - sagitta), radius: R, a0: hand > 0 ? -Math.PI / 2 - SWEEP / 2 : Math.PI / 2 + SWEEP / 2, sweep: hand * SWEEP, thickness: T, height: H, elevation: 0 };
}

const D1: CurvedOpening = { offset: 3.0, width: 0.9, sill: 0, height: 2.1 };
const D2: CurvedOpening = { offset: 3.5, width: 0.9, sill: 0, height: 2.1 };

for (const hand of [1, -1] as const) {
  const f = frame(hand);
  const arcLen = Math.abs(f.sweep) * f.radius;
  const label = hand > 0 ? "arc +" : "arc -";

  // No openings: the whole band.
  const whole = curvedWallPieces(f, []);
  const wholeVol = whole ? curvedPiecesVolume(f, whole) : NaN;
  const expectWhole = sectorPrismVolume(f.radius, T, SWEEP, H);
  ok(`${label}: unperforated band is one sector prism`, !!whole && near(wholeVol, expectWhole, 1e-9), `${wholeVol} vs ${expectWhole}`);

  // One door, at three arc positions: near the start, at the apex, near the end.
  for (const [name, offset] of [["start", 1.0], ["apex", arcLen / 2], ["end", arcLen - 1.0]] as Array<[string, number]>) {
    const door: CurvedOpening = { offset, width: 0.9, sill: 0, height: 2.1 };
    const pieces = curvedWallPieces(f, [door]);
    ok(`${label} ${name}: one door returns pieces`, !!pieces && pieces.length > 0);
    const vol = pieces ? curvedPiecesVolume(f, pieces) : NaN;
    const holeArea = (0.9 / f.radius) / 2 * ((f.radius + T / 2) ** 2 - (f.radius - T / 2) ** 2);
    const expected = expectWhole - holeArea * 2.1;
    ok(`${label} ${name}: volume is the sector minus the door`, near(vol, expected, 1e-9), `${vol} vs ${expected}`);

    // The hole is open across the door's whole span, at door height, and solid outside it.
    const midRadius = f.radius;
    const inside = (s: number, y: number) => {
      const a = angleAtArcLength(f, s);
      const x = f.cx + Math.cos(a) * midRadius;
      const z = f.cz + Math.sin(a) * midRadius;
      const ang = Math.atan2(z - f.cz, x - f.cx);
      return (pieces ?? []).some((pc) => pieceContains(f, pc, ang, midRadius, y));
    };
    const s0 = offset - 0.45, s1 = offset + 0.45;
    // Interior samples only: a point exactly on the hole's edge is ambiguous,
    // and the edge itself is the radial plane the cut is made on.
    let openEverywhere = true;
    const open: string[] = [];
    for (let k = 1; k < 9; k++) {
      const s = s0 + ((s1 - s0) * k) / 9;
      if (inside(s, 1.0)) { openEverywhere = false; open.push(s.toFixed(2)); }
    }
    ok(`${label} ${name}: the hole is open across its span`, openEverywhere, open.join(","));
    ok(`${label} ${name}: solid above the door`, inside(offset, 2.5));
    ok(`${label} ${name}: solid beside the door`, inside(Math.max(0.2, s0 - 0.5), 1.0));
  }

  // Two overlapping doors: the union, open across the whole span.
  const pieces = curvedWallPieces(f, [D1, D2]);
  ok(`${label}: two overlapping doors return pieces`, !!pieces && pieces.length > 0);
  const vol = pieces ? curvedPiecesVolume(f, pieces) : NaN;
  const unionWidth = 1.4;
  const unionArea = (unionWidth / f.radius) / 2 * ((f.radius + T / 2) ** 2 - (f.radius - T / 2) ** 2);
  const expected = expectWhole - unionArea * 2.1;
  ok(`${label}: volume is the union, not the sum`, near(vol, expected, 1e-9), `${vol} vs ${expected}`);
  ok(`${label}: not the sum of both doors`, !near(vol, expectWhole - 2 * 0.9 * 2.1 * T, 1e-6));

  const midRadius = f.radius;
  const inside = (s: number, y: number) => {
    const a = angleAtArcLength(f, s);
    const x = f.cx + Math.cos(a) * midRadius;
    const z = f.cz + Math.sin(a) * midRadius;
    const ang = Math.atan2(z - f.cz, x - f.cx);
    return (pieces ?? []).some((pc) => pieceContains(f, pc, ang, midRadius, y));
  };
  // The whole union span must be open, including where the two doors overlap -
  // which is exactly where the Boolean left a fragment standing.
  let openEverywhere = true;
  const holes: string[] = [];
  for (let k = 1; k < 15; k++) {
    const s = 2.55 + (1.4 * k) / 15;
    if (inside(s, 1.0)) { openEverywhere = false; holes.push(s.toFixed(2)); }
  }
  ok(`${label}: the union is open across its whole span`, openEverywhere, holes.join(","));
  ok(`${label}: solid above the union`, inside(3.25, 2.5));
}
console.log(`\n${pass} passed, ${fail} failed`);
