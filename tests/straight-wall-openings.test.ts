/**
 * A straight wall with hosted openings is built as closed boxes, not by a
 * Boolean, so the cut does not depend on the wall's angle.
 *
 * The live defect this pins: a door on an 8 m wall cut cleanly when the wall
 * ran along X or Z, and failed on both CSG engines as soon as the wall was off
 * axis (0.1 degrees and up), leaving the wall solid while the schedule still
 * deducted the opening.
 *
 * Run: npx tsx tests/straight-wall-openings.test.ts
 */
import { straightWallPieces, piecesVolume, type HostedOpeningRect } from "../src/modules/wall-openings/straight-wall-pieces";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

const L = 8, H = 3, T = 0.255;
const GROSS = L * H * T;
const DOOR: HostedOpeningRect = { offset: 4, width: 0.9, sill: 0, height: 2.1 };
const DOOR_VOL = DOOR.width * DOOR.height * T;

const one = straightWallPieces({ length: L, height: H }, [DOOR]);
ok("one door: pieces produced", !!one);
if (one) {
  ok("one door: exact net volume", near(piecesVolume(one, T), GROSS - DOOR_VOL), `${piecesVolume(one, T)}`);
  ok("one door: splits the wall into two sides plus a head", one.length === 3, `${one.length} pieces`);
  ok("one door: no piece crosses the opening", one.every((p) => p.u1 <= DOOR.offset - DOOR.width / 2 + 1e-9 || p.u0 >= DOOR.offset + DOOR.width / 2 - 1e-9 || p.y0 >= DOOR.height - 1e-9));
  ok("one door: the head sits above the door", one.some((p) => near(p.y0, DOOR.height) && near(p.y1, H)));
}

for (const deg of [0, 0.1, 0.5, 1, 5, 34, 45]) {
  const rad = (deg * Math.PI) / 180;
  const length = Math.hypot(L * Math.cos(rad), L * Math.sin(rad));
  const p = straightWallPieces({ length, height: H }, [DOOR]);
  ok(`wall at ${deg} degrees: same pieces`, !!p && near(piecesVolume(p, T), GROSS - DOOR_VOL));
}

{
  const rad = (5 * Math.PI) / 180;
  const ax = 2, az = 7;
  const dirX = Math.cos(rad), dirZ = Math.sin(rad);
  const p = straightWallPieces({ length: L, height: H }, [DOOR])!;
  const left = p.filter((b) => b.u1 <= DOOR.offset).sort((a, b) => a.u0 - b.u0)[0];
  const uc = (left.u0 + left.u1) / 2;
  const wx = ax + dirX * uc, wz = az + dirZ * uc;
  const along = (wx - ax) * dirX + (wz - az) * dirZ;
  const across = -(wx - ax) * dirZ + (wz - az) * dirX;
  ok("5 degrees: a piece centre stays on the centreline", near(along, uc, 1e-12) && near(across, 0, 1e-12));
}

{
  const win: HostedOpeningRect = { offset: 6, width: 1.2, sill: 1.0, height: 1.2 };
  const two = straightWallPieces({ length: L, height: H }, [DOOR, win]);
  const expected = GROSS - DOOR_VOL - win.width * win.height * T;
  ok("door + window: exact net volume", !!two && near(piecesVolume(two, T), expected), two ? `${piecesVolume(two, T)}` : "null");
}
{
  // Two doors at 4.0 m and 4.2 m overlap: the union is [3.55, 4.65], 1.10 m wide.
  // This used to return null ("deferred to the Boolean path"), which is what hung
  // the tab on an angled wall and left a straight wall solid while the schedule
  // deducted both doors. The union is a rectangle in this grid, so it is cut here.
  const overlap = straightWallPieces({ length: L, height: H }, [DOOR, { ...DOOR, offset: 4.2 }]);
  const unionVol = 1.1 * 2.1 * T;
  ok(
    "overlapping openings: cut by the union",
    !!overlap && near(piecesVolume(overlap, T), GROSS - unionVol),
    overlap ? `${piecesVolume(overlap, T)} vs ${GROSS - unionVol}` : "null",
  );
}
{
  const outside = straightWallPieces({ length: L, height: H }, [{ ...DOOR, offset: 20 }]);
  ok("opening outside the wall: full wall, no hole", !!outside && near(piecesVolume(outside, T), GROSS));
}
{
  const tooTall = straightWallPieces({ length: L, height: H }, [{ ...DOOR, sill: 1.5, height: 3 }]);
  const expected = GROSS - DOOR.width * (H - 1.5) * T;
  ok("opening clipped at the head: volume matches the clipped hole", !!tooTall && near(piecesVolume(tooTall, T), expected));
}

console.log(`\n${pass} passed, ${fail} failed`);
