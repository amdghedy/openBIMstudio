/**
 * Typed point entry for the 2D editor command line (pure, no imports).
 *
 *   x,y        absolute point            10,20
 *   #x,y       absolute point            #10,20
 *   @dx,dy     relative to the last point  @5,-3
 *   d<a        polar from the origin      50<45   (angle in degrees, counter-clockwise from +X)
 *   @d<a       polar from the last point  @50<45
 *
 * Returns null for anything else, so ordinary commands and numbers fall through untouched.
 */
export interface Pt2 { x: number; y: number }

const NUM = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?";
const RE = new RegExp(`^(@|#)?\\s*(${NUM})\\s*([,<])\\s*(${NUM})$`, "i");

export function parseTypedPoint(text: string, base: Pt2 | null): Pt2 | null {
  const m = RE.exec(text.trim());
  if (!m) return null;
  const a = parseFloat(m[2]);
  const b = parseFloat(m[4]);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  const relative = m[1] === "@";
  const o = relative ? base ?? { x: 0, y: 0 } : { x: 0, y: 0 };
  if (m[3] === ",") return { x: o.x + a, y: o.y + b };
  const rad = (b * Math.PI) / 180;
  const x = o.x + a * Math.cos(rad);
  const y = o.y + a * Math.sin(rad);
  // Clean float noise so 10<90 reads (0,10) and not (6e-16,10).
  const clean = (v: number) => Math.round(v * 1e9) / 1e9;
  return { x: clean(x), y: clean(y) };
}
