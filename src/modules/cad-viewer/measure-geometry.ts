/**
 * Pure geometry for MEASUREGEOM.
 *
 * The command measures what the drawing already holds; it must not build a
 * dimension or change an entity. The arithmetic lives here so it can be
 * checked without a browser: the viewer supplies the picked points and the
 * entity's own numbers, and prints what comes back.
 */
export interface MeasurePt {
  x: number;
  y: number;
}

const DEG = 180 / Math.PI;

/**
 * The acute angle between two segments, in degrees.
 *
 * AutoCAD's MEASUREGEOM Angle > Line measures the acute angle between two
 * selected lines, and the lines do not need to intersect: only their
 * directions matter. A line read in the opposite direction describes the same
 * geometry, so the result is folded into 0..90 instead of reporting the
 * supplement. Returns null when either segment has no length.
 */
export function acuteAngleBetweenSegments(a1: MeasurePt, a2: MeasurePt, b1: MeasurePt, b2: MeasurePt): number | null {
  const ax = a2.x - a1.x;
  const ay = a2.y - a1.y;
  const bx = b2.x - b1.x;
  const by = b2.y - b1.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-12 || lb < 1e-12) return null;
  const cos = (ax * bx + ay * by) / (la * lb);
  const angle = Math.acos(Math.max(-1, Math.min(1, cos))) * DEG;
  return angle > 90 ? 180 - angle : angle;
}

/** The direction from one point to another, in degrees, 0..360 counterclockwise from +X. */
export function directionDeg(from: MeasurePt, to: MeasurePt): number {
  const a = Math.atan2(to.y - from.y, to.x - from.x) * DEG;
  return a < 0 ? a + 360 : a;
}

/**
 * The angle an arc subtends at its centre, measured counterclockwise from its
 * start angle to its end angle, in degrees, 0..360.
 *
 * AutoCAD's MEASUREGEOM Angle > Arc measures "the angle formed between the two
 * endpoints of an arc using the center of the arc as the vertex", so a 90°
 * quarter arc reports 90, not 270.
 */
export function arcSweepDeg(startAngleDeg: number, endAngleDeg: number): number {
  const norm = (v: number) => ((v % 360) + 360) % 360;
  const sweep = norm(endAngleDeg - startAngleDeg);
  return sweep === 0 ? 360 : sweep;
}

/**
 * The acute angle between two radii of a circle, in degrees 0..90.
 *
 * MEASUREGEOM Angle > Circle takes the point where the circle was picked and a
 * second point, with the centre as the vertex, and reports the acute angle
 * between them.
 */
export function acuteAngleBetweenRadii(center: MeasurePt, p1: MeasurePt, p2: MeasurePt): number {
  const diff = Math.abs((((directionDeg(center, p1) - directionDeg(center, p2)) % 360) + 360) % 360);
  const acute = diff > 180 ? 360 - diff : diff;
  return acute > 90 ? 180 - acute : acute;
}

/** Area and perimeter of a circle of radius r, in drawing units. */
export function circleAreaPerimeter(r: number): { area: number; perimeter: number } {
  const radius = Math.abs(r);
  return { area: Math.PI * radius * radius, perimeter: 2 * Math.PI * radius };
}
