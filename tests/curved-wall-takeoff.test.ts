/**
 * A curved wall books its arc, not its chord.
 *
 * On the served build index-Ck2O8S8j.js a curved wall with no openings booked
 * LENGTH 8.000, AREA 48.000, VOLUME 6.120 - exactly a straight 8 m wall - while the
 * geometry and the plan drew a sector. With an 8 m chord and a 1.2 m sagitta the
 * radius is 7.2667 m and the sweep 1.1658 rad, so the wall is 8.472 m long, 50.830 m2
 * of face and 6.481 m3: the takeoff was 2.830 m2 and 0.361 m3 low, 5.9% on both, and
 * openings were then deducted from that chord gross, so the error rode into every
 * total.
 *
 * These assertions pin the arc figures, and that an opening's deduction comes off the
 * arc gross - the same grid the cut uses, so the schedule and the mesh agree.
 *
 * Run: npx tsx tests/curved-wall-takeoff.test.ts
 */
import { wallQuantity, wallArc } from "../src/modules/cost/wall-quantity";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean, extra = "") => {
  if (cond) { pass++; console.log(`  ok ${name}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? " :: " + extra : ""}`); process.exitCode = 1; }
};
const near = (a: number, b: number, tol = 1e-3) => Math.abs(a - b) <= tol;

const CHORD = 8, SAGITTA = 1.2, H = 3, T = 0.255;

// ── the arc itself ───────────────────────────────────────────────────────────
{
  const arc = wallArc(CHORD, SAGITTA)!;
  ok("arc: radius from chord and sagitta", near(arc.radius, 7.2667, 1e-4), String(arc.radius));
  ok("arc: sweep", near(arc.sweep, 1.1658, 1e-4), String(arc.sweep));
  ok("arc: length", near(arc.arcLen, 8.472, 1e-3), String(arc.arcLen));
  ok("arc: a straight wall has none", wallArc(CHORD, 0) === null);
  ok("arc: a sagitta of 0.01 is a straight wall", wallArc(CHORD, 0.01) === null);
}

// ── no openings ──────────────────────────────────────────────────────────────
{
  const q = wallQuantity({ length: CHORD, height: H, thickness: T, arcHeight: SAGITTA });
  ok("curved: flagged as curved", q.curved);
  ok("curved: books the arc length", near(q.length, 8.472, 1e-3), String(q.length));
  ok("curved: one face is the arc times the height", near(q.grossFaceArea, 25.415, 1e-3), String(q.grossFaceArea));
  ok("curved: both faces", near(q.faceArea, 50.830, 1e-3), String(q.faceArea));
  ok("curved: sector volume", near(q.volume, 6.481, 1e-3), String(q.volume));
  ok("curved: not the chord's volume", !near(q.volume, 6.120, 1e-2));
}

// ── the straight wall is untouched ───────────────────────────────────────────
{
  const q = wallQuantity({ length: CHORD, height: H, thickness: T });
  ok("straight: not flagged as curved", !q.curved);
  ok("straight: length is the chord", near(q.length, 8, 1e-9));
  ok("straight: both faces", near(q.faceArea, 48, 1e-9), String(q.faceArea));
  ok("straight: volume", near(q.volume, 6.12, 1e-9), String(q.volume));
}

// ── two overlapping doors deduct their union from the arc gross ──────────────
{
  const q = wallQuantity({
    length: CHORD, height: H, thickness: T, arcHeight: SAGITTA,
    openings: [
      { offset: 3.0, width: 0.9, sill: 0, height: 2.1 },
      { offset: 3.5, width: 0.9, sill: 0, height: 2.1 },
    ],
  });
  ok("curved + doors: the union is deducted once", near(q.removedArea, 1.4 * 2.1, 1e-6), String(q.removedArea));
  ok("curved + doors: both faces", near(q.faceArea, (25.415 - 2.94) * 2, 1e-3), String(q.faceArea));
  ok("curved + doors: volume", near(q.volume, (25.415 - 2.94) * T, 1e-3), String(q.volume));
  ok("curved + doors: not the chord gross", !near(q.faceArea, (24 - 2.94) * 2, 1e-2));
}

// ── an opening near the far end is placed on the arc, not the chord ──────────
{
  const far = wallQuantity({
    length: CHORD, height: H, thickness: T, arcHeight: SAGITTA,
    openings: [{ offset: 8.0, width: 0.9, sill: 0, height: 2.1 }],
  });
  ok("curved + far opening: inside the arc, so it deducts", near(far.removedArea, 0.9 * 2.1, 1e-6), String(far.removedArea));
  const beyond = wallQuantity({
    length: CHORD, height: H, thickness: T, arcHeight: SAGITTA,
    openings: [{ offset: 9.5, width: 0.9, sill: 0, height: 2.1 }],
  });
  ok("curved + opening past the arc end: clips, does not deduct", beyond.removedArea < 0.9 * 2.1, String(beyond.removedArea));
}

console.log(`\n${pass} passed, ${fail} failed`);
