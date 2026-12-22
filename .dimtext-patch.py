import io

p = "/home/sandbox/wtdim/src/modules/cad-viewer/dimension-system.ts"
s = open(p, encoding="utf8").read()

old = '''function applyTextOverrides(built: DxfEntity[], rec: DimRecord): DxfEntity[] {
  if (!rec.textPos && rec.textAngle == null && !rec.textAlign) return built;
  return built.map((e) => {
    if (e.type !== "TEXT") return e;
    const out: typeof e = { ...e };
    if (rec.textPos) out.position = { x: rec.textPos.x, y: rec.textPos.y };
    if (rec.textAngle != null) out.rotation = rec.textAngle;
    if (rec.textAlign) out.align = rec.textAlign;
    return out;
  });
}'''
assert s.count(old) == 1

new = '''function applyTextOverrides(built: DxfEntity[], rec: DimRecord): DxfEntity[] {
  if (!rec.textPos && rec.textAngle == null && !rec.textAlign) return built;
  // The dimension line and the text's natural place are both already in
  // `built`, so the override pass reads them instead of recomputing the
  // dimension a second way: what DIMTEDIT moves is the text of the line that
  // was actually drawn.
  const dimline = built.find((e): e is Extract<DxfEntity, { type: "LINE" }> => e.type === "LINE" && e.meta?.role === "dimline");
  const textEnt = built.find((e): e is Extract<DxfEntity, { type: "TEXT" }> => e.type === "TEXT");
  const placed = dimline && textEnt
    ? dimTextPlacement({
        lineA: dimline.start,
        lineB: dimline.end,
        natural: textEnt.position,
        textHeight: textEnt.height,
        value: textEnt.value,
        lineAngleDeg: textEnt.rotation ?? 0,
        ...(rec.textAngle != null ? { angleDeg: rec.textAngle } : {}),
        ...(rec.textPos ? { picked: rec.textPos } : {}),
        ...(rec.textAlign ? { align: rec.textAlign } : {}),
      })
    : null;
  return built.map((e) => {
    if (e.type !== "TEXT") return e;
    const out: typeof e = { ...e };
    if (rec.textPos) out.position = { x: rec.textPos.x, y: rec.textPos.y };
    if (rec.textAngle != null) out.rotation = rec.textAngle;
    if (rec.textAlign) out.align = rec.textAlign;
    if (placed) out.position = placed.position;
    return out;
  });
}

/**
 * Where a dimension's text goes once DIMTEDIT or DIMEDIT R has had its say.
 *
 * DIMTEDIT Left/Centre/Right in AutoCAD puts the text at the left end, the
 * middle and the right end of the dimension line, moving it there rather than
 * only re-justifying it where it already sat. "Left" is the left end of the
 * text's own reading direction, so a vertical or flipped dimension keeps
 * reading the way it did.
 *
 * DIMEDIT R rotates the text about its anchor, and a rotated text is wider
 * across the line than an upright one: the line then runs through the glyphs.
 * The clearance below is the half-extent of the rotated text box measured
 * across the line, so the whole box stays on one side of it. The box's width is
 * estimated from the text's own length and height (0.62 of the height per
 * character, the stroke font's advance), because the record carries no
 * measured width and a wrong guess here only changes how far the text sits off
 * the line, never whether it is drawn.
 */
export function dimTextPlacement(args: {
  lineA: Pt;
  lineB: Pt;
  natural: Pt;
  textHeight: number;
  value: string;
  /** The line's own direction in degrees, as the natural text was rotated. */
  lineAngleDeg: number;
  angleDeg?: number;
  picked?: Pt;
  align?: "left" | "center" | "right";
}): { position: Pt } | null {
  const { lineA, lineB, natural, textHeight, lineAngleDeg } = args;
  const dx = lineB.x - lineA.x, dy = lineB.y - lineA.y;
  const len = Math.hypot(dx, dy);
  if (!(len > 1e-9)) return null;
  const ux = dx / len, uy = dy / len;
  // The text's own reading direction: the natural rotation, or the override.
  const rot = ((args.angleDeg ?? lineAngleDeg) * Math.PI) / 180;
  const tx = Math.cos(rot), ty = Math.sin(rot);
  // Which end of the line is "left" in the text's reading direction.
  const projA = lineA.x * tx + lineA.y * ty;
  const projB = lineB.x * tx + lineB.y * ty;
  const left = projA <= projB ? lineA : lineB;
  const right = projA <= projB ? lineB : lineA;
  const mid = { x: (lineA.x + lineB.x) / 2, y: (lineA.y + lineB.y) / 2 };
  // The perpendicular offset the builder already used, so the override keeps
  // the text on the side it naturally sat on and at the same distance.
  const off = { x: natural.x - mid.x, y: natural.y - mid.y };
  const offLen = Math.hypot(off.x, off.y);
  const nx = offLen > 1e-12 ? off.x / offLen : -uy;
  const ny = offLen > 1e-12 ? off.y / offLen : ux;
  // Rotation relative to the line: this is what makes the box reach across it.
  const lineRot = (lineAngleDeg * Math.PI) / 180;
  const delta = rot - lineRot;
  const width = Math.max(0, args.value.length) * textHeight * 0.62;
  const clearance = (width / 2) * Math.abs(Math.sin(delta)) + (textHeight / 2) * Math.abs(Math.cos(delta));
  const gap = Math.max(offLen, clearance + textHeight * 0.15);

  let anchor: Pt;
  if (args.picked) anchor = args.picked;
  else if (args.align === "left") anchor = left;
  else if (args.align === "right") anchor = right;
  else if (args.align === "center") anchor = mid;
  else return null;
  // A picked point is where the user put it, and the clearance is not added
  // there: DIMTEDIT's pick is a deliberate placement.
  if (args.picked) return { position: { x: anchor.x, y: anchor.y } };
  return { position: { x: anchor.x + nx * gap, y: anchor.y + ny * gap } };
}'''

s = s.replace(old, new, 1)
open(p, "w", encoding="utf8").write(s)
print("patched dimension-system")
