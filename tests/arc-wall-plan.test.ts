/**
 * tests/arc-wall-plan.test.ts
 *
 * A curved wall is stored as a chord plus a signed arcHeight, and until now the
 * plan drew that chord as a straight wall. These assertions pin the geometry the
 * plan needs: the centreline circle that the stored chord and sagitta describe,
 * the two face polylines offset from it, and the outline used for the poché.
 *
 * The numbers are the ones measured on the deployed site for a fillet at
 * r = 1.2, 90 degrees: chord 1.6971, sagitta (arcHeight) 0.3515.
 *
 * Run: npx tsx tests/arc-wall-plan.test.ts
 */
import assert from "node:assert/strict";
import {
  arcWallCentreline,
  arcWallFaces,
  arcWallFaceArcs,
  arcWallOutline,
  arcPointAt,
  ARC_EPSILON,
} from "../src/modules/drawings/arc-wall-plan";

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok ${name}`);
};
const near = (a: number, b: number, tol = 1e-3) =>
  assert.ok(Math.abs(a - b) <= tol, `${a} != ${b} (tol ${tol})`);

// The fillet result for r = 1.2 and a 90 degree corner.
const R = 1.2;
const CHORD = 2 * R * Math.sin(Math.PI / 4); // 1.6971
const SAG = R * (1 - Math.cos(Math.PI / 4)); // 0.3515

test("a straight wall has no arc", () => {
  assert.equal(arcWallCentreline(0, 0, 5, 0, 0), null);
  assert.equal(arcWallCentreline(0, 0, 5, 0, ARC_EPSILON / 2), null);
});

test("chord plus sagitta recovers the radius the user typed", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG);
  assert.ok(arc, "an arc is returned");
  near(arc!.r, R, 1e-6);
  near(arc!.sagitta, SAG, 1e-9);
  near(arc!.chord, CHORD, 1e-9);
});

test("the centreline passes through the stored chord midpoint", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  // Midpoint of the stored chord.
  const mx = CHORD / 2, mz = 0;
  const apexAngle = Math.atan2(mz - arc.cz, mx - arc.cx);
  const apex = arcPointAt(arc, arc.r, apexAngle);
  near(apex.x, mx, 1e-6);
  near(apex.z, mz, 1e-6);
});

test("the arc bulges toward +sign * right-hand normal", () => {
  // Directed chord along +x, so the right-hand normal (dz, -dx) is -z.
  const up = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  const down = arcWallCentreline(0, 0, CHORD, 0, -SAG)!;
  near(up.sign, 1);
  near(down.sign, -1);
  // With sign +1 the circle centre is on the +z side (opposite the bulge).
  assert.ok(up.cz > 0, `expected centre on +z for sign +1, got ${up.cz}`);
  assert.ok(down.cz < 0, `expected centre on -z for sign -1, got ${down.cz}`);
});

test("the sweep spans the corner angle the fillet produced", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  near(Math.abs(arc.sweep), Math.PI / 2, 1e-6);
});

test("faces are the centreline offset by half the thickness, sampled along the arc", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  const { right, left } = arcWallFaces(arc, 0.2, 24);
  assert.equal(right.length, 25);
  assert.equal(left.length, 25);
  for (let i = 0; i < right.length; i++) {
    const dr = Math.hypot(right[i].x - arc.cx, right[i].z - arc.cz);
    const dl = Math.hypot(left[i].x - arc.cx, left[i].z - arc.cz);
    near(dr, arc.r + 0.1, 1e-9);
    near(dl, arc.r - 0.1, 1e-9);
  }
});

test("the face arcs carry the same sweep at both radii", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  const [outer, inner] = arcWallFaceArcs(arc, 0.2);
  near(outer.r, arc.r + 0.1, 1e-9);
  near(inner.r, arc.r - 0.1, 1e-9);
  near(outer.a0, arc.a0, 1e-12);
  near(inner.a1, arc.a1, 1e-12);
});

test("the outline closes the footprint and spans the full thickness", () => {
  const arc = arcWallCentreline(0, 0, CHORD, 0, SAG)!;
  const poly = arcWallOutline(arc, 0.2, 12);
  assert.equal(poly.length, 26);
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  // The footprint must reach roughly one sagitta past the chord, and never
  // collapse onto it (the bug this replaces: a straight chord).
  assert.ok(Math.max(...zs) - Math.min(...zs) > 0.5 * SAG, "footprint does not follow the arc");
  assert.ok(Math.max(...xs) - Math.min(...xs) > 0.5 * CHORD, "footprint is shorter than the chord");
});

console.log(`\n${passed} passed`);
