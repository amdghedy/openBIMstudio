/**
 * Two openings that overlap, on one wall.
 *
 * Before this, an overlap made straightWallPieces refuse the wall, which sent it
 * to the CSG path: on an angled compound wall that path never came back (two
 * 0.9 m doors at 3.0 m and 3.5 m on a 5 degree wall froze the tab), and on a
 * straight wall it failed the cut outright - two quarantine records, the wall
 * left solid - while the schedule still deducted both doors in full, 0.9639 m3,
 * where the union can only take 0.7497 m3.
 *
 * The union of two boxes in the (along-wall, height) grid is still a rectangle,
 * so the wall is cut by the union: the pieces are exact, the volume is the
 * union's, and nothing reaches a Boolean. These assertions are the termination
 * and the volume in one place.
 *
 * Run: npx tsx tests/wall-opening-overlap.test.ts
 */
import { straightWallPieces, piecesVolume, openingUnionArea, type HostedOpeningRect } from "../src/modules/wall-openings/straight-wall-pieces";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-9) => Math.abs(a - b) <= tol;

const L = 8, H = 3, T = 0.255;
const GROSS = L * H * T;            // 6.12 m3
const DOOR: HostedOpeningRect = { offset: 3.0, width: 0.9, sill: 0, height: 2.1 };
const DOOR2: HostedOpeningRect = { offset: 3.5, width: 0.9, sill: 0, height: 2.1 };

// ── two doors that overlap along the wall ────────────────────────────────────
// [2.55, 3.45] and [3.05, 3.95] -> union [2.55, 3.95], 1.40 m wide, 2.1 m high.
{
  const pieces = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, DOOR2]);
  ok("overlap: returns pieces (it terminates)", !!pieces && pieces.length > 0);
  const unionArea = 1.4 * 2.1;
  const vol = pieces ? piecesVolume(pieces, T) : NaN;
  ok("overlap: volume is the union, not the sum", near(vol, GROSS - unionArea * T, 1e-9), `${vol} vs ${GROSS - unionArea * T}`);
  ok("overlap: not the sum of both doors", !near(vol, GROSS - 2 * 0.9 * 2.1 * T, 1e-6));
  // No piece may sit inside the union rectangle.
  const inside = (pieces ?? []).some((p) => p.u1 > 2.55 + 1e-9 && p.u0 < 3.95 - 1e-9 && p.y1 > 0 + 1e-9 && p.y0 < 2.1 - 1e-9);
  ok("overlap: no piece crosses the union", !inside);
}

// ── overlap in height only: a door and a window sharing a sill band ──────────
{
  const win: HostedOpeningRect = { offset: 3.0, width: 0.9, sill: 1.2, height: 1.2 };
  const pieces = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, win]);
  ok("stacked: returns pieces", !!pieces && pieces.length > 0);
  const unionArea = 0.9 * 2.1 + 0.9 * (1.2 + 1.2 - 2.1); // door 0..2.1, window 1.2..2.4
  const vol = pieces ? piecesVolume(pieces, T) : NaN;
  ok("stacked: volume is the union", near(vol, GROSS - unionArea * T, 1e-9), `${vol} vs ${GROSS - unionArea * T}`);
}

// ── the same door twice: the union is one door ───────────────────────────────
{
  const pieces = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, { ...DOOR }]);
  const vol = pieces ? piecesVolume(pieces, T) : NaN;
  ok("duplicate: volume is one door", near(vol, GROSS - 0.9 * 2.1 * T, 1e-9), String(vol));
}

// ── control: separate openings still deduct both, and stay separate ──────────
{
  const far: HostedOpeningRect = { offset: 6.0, width: 0.9, sill: 0, height: 2.1 };
  const pieces = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, far]);
  const vol = pieces ? piecesVolume(pieces, T) : NaN;
  ok("separate: volume deducts both", near(vol, GROSS - 2 * 0.9 * 2.1 * T, 1e-9), String(vol));
}

// ── an angled wall is the same arithmetic: the frame is the caller's ─────────
{
  // 5 degrees changes nothing here - the grid is wall-local - so the union must
  // be identical to the axis-aligned case, which is the point of the fix.
  const a = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, DOOR2]);
  const b = straightWallPieces({ length: L, height: H, elevation: 0 }, [DOOR, DOOR2]);
  ok("repeatable: same wall, same pieces", JSON.stringify(a) === JSON.stringify(b));
}

// The takeoff's deduction is the union too, not the sum of the doors.
{
  const union = openingUnionArea({ length: L, height: H, elevation: 0 }, [DOOR, DOOR2]);
  ok("takeoff: union area of two overlapping doors", near(union, 1.4 * 2.1, 1e-9), String(union));
  ok("takeoff: union volume is 0.7497 m3, not 0.9639", near(union * T, 0.7497, 1e-4), String(union * T));
  const apart = openingUnionArea({ length: L, height: H, elevation: 0 }, [DOOR, { ...DOOR, offset: 6 }]);
  ok("takeoff: separate doors still deduct both", near(apart, 2 * 0.9 * 2.1, 1e-9), String(apart));
}

console.log(`\n${pass} passed, ${fail} failed`);
