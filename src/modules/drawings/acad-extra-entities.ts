/**
 * Converters for engine entities that the acadrust bridge sends with geometry but the viewer
 * used to drop: MLEADER, TABLE, MLINE, IMAGE, TOLERANCE.
 *
 * Pure functions over the engine's JSON (see cad-engine-rust/src/json.rs), unit-tested in Node.
 * Honest limits (reported through `note`): MLINE is drawn as its centre path only, IMAGE as its
 * frame only (no pixels), TABLE as one editable TABLE entity (merged cells are not merged, border
 * styles ignored; tables past the 50x50 editable cap stay loose grid + cell text).
 */
import type { DxfEntity, DxfPoint } from "./dxf-types";
import { cleanText, mtextExtras, mtextFont, mtextWidthFactor } from "./mtext";
import { MAX_TABLE_COLS, MAX_TABLE_ROWS, normalizeTable } from "./cad-table";

type Any = Record<string, any>;
export interface ExtraCtx {
  pt: (a: Any) => DxfPoint;
  clean: (s: string) => string;
  /** radians -> degrees factor used by the engine converter */
  deg: number;
  note: (msg: string) => void;
  /** MLINE style lookup (by style handle, else by name) from the engine's `mlineStyles`. */
  mlineStyle?: (handle?: string, name?: string) => MlineStyle | undefined;
  /** Arrowhead length (DIMASZ x DIMSCALE) of a named dimension style, in drawing units. */
  arrowSize?: (dimStyle?: string) => number | undefined;
  /** Block name for a block record's handle, for content that names its block by handle. */
  blockByHandle?: (handle?: string) => string | undefined;
}
export interface MlineStyle { offsets: number[]; startCap?: boolean; endCap?: boolean; fill?: boolean }

const MAX_TABLE_CELLS = 20000;

/**
 * Closed-filled arrowhead pointing at `tip`, aligned with `dirRad` (the angle the
 * arrow travels toward the tip). AutoCAD's arrow is `size` long and `size/3` wide,
 * so the half-width is `size/6` either side of the axis.
 */
export function arrowRing(tip: DxfPoint, dirRad: number, size: number): DxfPoint[] {
  const z = tip.z ?? 0;
  const back = { x: tip.x - Math.cos(dirRad) * size, y: tip.y - Math.sin(dirRad) * size, z };
  const hx = -Math.sin(dirRad) * (size / 6), hy = Math.cos(dirRad) * (size / 6);
  return [tip, { x: back.x + hx, y: back.y + hy, z }, { x: back.x - hx, y: back.y - hy, z }];
}

/**
 * LEADER: the leader line plus the arrowhead the drawing asks for. The engine reports
 * the arrow flag, the DIMSTYLE the leader inherits and its text height, so the head is
 * sized the way AutoCAD sizes it (DIMASZ x DIMSCALE, else the leader's own text height).
 */
export function convertLeader(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const pts: DxfPoint[] = (Array.isArray(e.vertices) ? e.vertices : []).map(x.pt);
  if (pts.length < 2) { x.note("LEADER (<2 vertices)"); return []; }
  const out: DxfEntity[] = [{ ...c, type: "LWPOLYLINE", points: pts, closed: false } as DxfEntity];
  if (e.arrowEnabled === false) return out;
  const styled = x.arrowSize?.(e.dimStyle);
  const textHeight = Number(e.textHeight);
  const size = styled && styled > 0 ? styled : textHeight > 0 ? textHeight : 2.5;
  const tip = pts[0], next = pts[1];
  const dir = Math.atan2(tip.y - next.y, tip.x - next.x);
  const ring = arrowRing(tip, dir, size);
  out.push({ ...c, type: "LWPOLYLINE", points: ring, closed: true, hatch: { solid: true, loops: [ring] } } as DxfEntity);
  return out;
}

export function convertMleader(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const out: DxfEntity[] = [];
  // One callout, several entities: the leader line, its arrowhead and the note
  // all carry the same meta.mleaderId, so the drawing treats them as ONE object
  // (compound-objects.ts): a pick takes the whole callout, QSELECT TYPE
  // MULTILEADER finds it, and the Properties panel counts it once. This is the
  // path his drawings take - acadrust reports the entity here - so the tag has
  // to be applied here as well as in the libredwg and DXF converters, or the
  // object exists on screen and nowhere in the selection model.
  const mlId = `ml-${String(e.handle ?? "") || "engine"}`;
  const mlMeta = (role: "leader" | "arrow" | "text") => ({ meta: { mleaderId: mlId, role } });
  // A multileader carries an arrowhead, and it was the one thing a drawing full
  // of annotation notes was missing: the notes and their leaders drew, the
  // arrows did not. The engine reports each leader root's line as an
  // arrow-to-landing polyline (cad-engine-rust/src/json.rs, write_mleader), so
  // the arrow tip is the line's first point. The size follows the same rule
  // convertLeader uses (the style's arrow size, DIMASZ x DIMSCALE, else
  // the text height, else 2.5) because the engine's MLEADER JSON carries no arrow
  // size of its own.
  const styled = x.arrowSize?.(e.dimStyle);
  const textHeight = Number(e.textHeight);
  const arrowSize = styled && styled > 0 ? styled : textHeight > 0 ? textHeight : 2.5;
  const arrowOn = e.arrowEnabled !== false;
  for (const ln of (e.lines ?? []) as Any[]) {
    const pts = (Array.isArray(ln) ? ln : []).map(x.pt);
    if (pts.length < 2) continue;
    out.push({ ...c, type: "LWPOLYLINE", points: pts, closed: false, ...mlMeta("leader") } as DxfEntity);
    if (!arrowOn) continue;
    const tip = pts[0], next = pts[1];
    const dir = Math.atan2(tip.y - next.y, tip.x - next.x);
    const ring = arrowRing(tip, dir, arrowSize);
    out.push({ ...c, type: "LWPOLYLINE", points: ring, closed: true, hatch: { solid: true, loops: [ring] }, ...mlMeta("arrow") } as DxfEntity);
  }
  // A multileader's text is MTEXT: it arrives with formatting runs
  // ({\fTimes New Roman|b0|i0|c0|p18;PK-1 to ...) and x.clean only turns \P into
  // a space, so the bubble used to show the codes instead of the note. cleanText
  // is the same MTEXT-to-plain path the DXF reader uses.
  const raw = String(e.text ?? "");
  const text = cleanText(raw);
  if (text.trim()) {
    // The note's own formatting: `{\fTimes New Roman|b0|i0|c0|p18;...}` names a
    // family, and dropping it drew every multileader in the default stroke face
    // no matter what the drawing asked for. The same MTEXT fields the MTEXT path
    // carries (family, weight, slant, width factor, inline runs) come along here.
    const face = mtextFont(raw);
    const wf = mtextWidthFactor(raw);
    out.push({
      ...c, type: "TEXT", position: x.pt(e.textLocation ?? e.contentBase),
      height: Number(e.textHeight ?? 0) || 2.5, value: text, rotation: Number(e.textRotation ?? 0) * x.deg,
      ...(face.font ? { font: face.font } : {}),
      ...(face.bold ? { bold: true } : {}),
      ...(face.italic ? { italic: true } : {}),
      ...(wf ? { widthFactor: wf } : {}),
      ...mtextExtras(raw, Number(e.textWidth) || undefined, undefined),
      ...mlMeta("text"),
    } as DxfEntity);
  }
  // Block content (#866): a multileader can carry a block instead of a text
  // string, and a block-content callout has no leader points to report either,
  // so without this the whole annotation arrived empty and was dropped as "no
  // lines or text". Emit the reference itself and let the INSERT path draw it.
  if (e.contentType === "block" && e.blockLocation) {
    const name = x.blockByHandle?.(String(e.blockHandle ?? ""));
    if (name) {
      const sc = Array.isArray(e.blockScale) ? (e.blockScale as Any[]) : [];
      out.push({
        ...c, type: "INSERT", name, position: x.pt(e.blockLocation),
        scale: { x: Number(sc[0] ?? 1) || 1, y: Number(sc[1] ?? 1) || 1, z: Number(sc[2] ?? 1) || 1 },
        rotation: Number(e.blockRotation ?? 0),
      } as DxfEntity);
    } else {
      x.note("MLEADER (block content, the block it names is not in the drawing)");
    }
  }
  if (!out.length) {
    x.note(
      e.contentType === "block"
        ? "MLEADER (block content reported without a location)"
        : "MLEADER (no lines or text)",
    );
  }
  return out;
}

export function convertTable(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const cols: number[] = (e.colWidths ?? []).map(Number).filter((n: number) => Number.isFinite(n));
  const rows: number[] = (e.rowHeights ?? []).map(Number).filter((n: number) => Number.isFinite(n));
  if (!cols.length || !rows.length) { x.note("TABLE (no rows or columns)"); return []; }
  const o = x.pt(e.position), d = x.pt(e.dir);
  let ux = d.x, uy = d.y; const dl = Math.hypot(ux, uy);
  if (dl < 1e-9) { ux = 1; uy = 0; } else { ux /= dl; uy /= dl; }
  // The engine's frame — columns along dir, rows in -v — is exactly the
  // TABLE entity's frame with rotation = atan2(dir), so any direction
  // becomes one editable TABLE instead of loose grid + text. Oversized
  // tables (past the entity's 50x50 cap) keep the old loose conversion:
  // truncating them would lose data, and the schema gate would reject
  // the oversized entity at the parse boundary.
  if (cols.length > MAX_TABLE_COLS || rows.length > MAX_TABLE_ROWS) {
    x.note(`TABLE (${rows.length}x${cols.length} — over the 50x50 editable cap, kept as grid + text)`);
    return convertTableLoose(e, c, x, cols, rows, o, ux, uy);
  }
  const cells: string[][] = Array.isArray(e.cells) ? e.cells : [];
  const textHeight = Number(e.textHeight ?? 0);
  const table = normalizeTable({
    ...c,
    type: "TABLE",
    position: o,
    colWidths: cols,
    rowHeights: rows,
    cells: rows.map((_, j) => cols.map((_, i) => x.clean(String(cells[j]?.[i] ?? "")))),
    ...(Number.isFinite(textHeight) && textHeight > 0 ? { textHeight } : {}),
    rotation: Math.atan2(uy, ux) * (180 / Math.PI),
  } as Extract<DxfEntity, { type: "TABLE" }>);
  if (!table) { x.note("TABLE (bad sizes)"); return []; }
  return [table];
}

/** Loose grid + cell text (the pre-2D-7 conversion), kept for oversized tables. */
function convertTableLoose(e: Any, c: Any, x: ExtraCtx, cols: number[], rows: number[], o: DxfPoint, ux: number, uy: number): DxfEntity[] {
  const vx = -uy, vy = ux; // table rows run in -v
  const W = cols.reduce((a, b) => a + b, 0), H = rows.reduce((a, b) => a + b, 0);
  const at = (a: number, b: number): DxfPoint => ({ x: o.x + ux * a - vx * b, y: o.y + uy * a - vy * b, z: o.z ?? 0 });
  const out: DxfEntity[] = [];
  let yy = 0;
  for (let j = 0; j <= rows.length; j++) {
    out.push({ ...c, type: "LINE", start: at(0, yy), end: at(W, yy) } as DxfEntity);
    if (j < rows.length) yy += rows[j];
  }
  let xx = 0;
  for (let i = 0; i <= cols.length; i++) {
    out.push({ ...c, type: "LINE", start: at(xx, 0), end: at(xx, H) } as DxfEntity);
    if (i < cols.length) xx += cols[i];
  }
  const rot = Math.atan2(uy, ux) * (180 / Math.PI);
  const cells: string[][] = Array.isArray(e.cells) ? e.cells : [];
  let y0 = 0, n = 0;
  for (let j = 0; j < rows.length; j++) {
    let x0 = 0;
    const rowCells = cells[j] ?? [];
    for (let i = 0; i < cols.length; i++) {
      const raw = rowCells[i];
      if (raw && ++n <= MAX_TABLE_CELLS) {
        const t = x.clean(String(raw));
        if (t.trim()) {
          const h = Number(e.textHeight ?? 0) || Math.min(2.5, rows[j] * 0.5);
          out.push({
            ...c, type: "TEXT", position: at(x0 + Math.min(cols[i] * 0.05, h * 0.5), y0 + rows[j] / 2),
            height: Math.min(h, rows[j] * 0.8) || h, value: t, rotation: rot,
          } as DxfEntity);
        }
      }
      x0 += cols[i];
    }
    y0 += rows[j];
  }
  return out;
}

export function convertMline(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const pts = (e.vertices ?? []).map(x.pt) as DxfPoint[];
  if (pts.length < 2) { x.note("MLINE (<2 vertices)"); return []; }
  const centre = (): DxfEntity[] => [{ ...c, type: "LWPOLYLINE", points: pts, closed: !!e.closed && pts.length > 2 } as DxfEntity];
  const st = x.mlineStyle?.(e.styleHandle, e.style);
  const miters = (e.miters ?? []).map(x.pt) as DxfPoint[];
  const offs = (st?.offsets ?? []).map(Number).filter((n) => Number.isFinite(n));
  if (!offs.length || miters.length !== pts.length) {
    x.note("MLINE (centre path only, style offsets unavailable)");
    return centre();
  }
  const scale = Number.isFinite(Number(e.scale)) && Number(e.scale) !== 0 ? Number(e.scale) : 1;
  const n = pts.length, closed = !!e.closed && n > 2, segs = closed ? n : n - 1;
  // Unit miter at each vertex, and the factor 1/cos that keeps the element a constant distance from the centre path
  // on both adjoining segments (a true mitred corner). Falls back to the plain segment normal if no miter is stored.
  const dirOf = (i: number) => { const a = pts[i], b = pts[(i + 1) % n]; const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
  const mit = pts.map((_, i) => {
    const prev = closed ? dirOf((i - 1 + n) % n) : dirOf(Math.max(0, i - 1));
    const next = closed || i < n - 1 ? dirOf(i) : prev;
    let mx = miters[i].x, my = miters[i].y; const l = Math.hypot(mx, my);
    if (l > 1e-9) { mx /= l; my /= l; } else { const bx = prev.x + next.x, by = prev.y + next.y; mx = -by; my = bx; const bl = Math.hypot(mx, my) || 1; mx /= bl; my /= bl; if (bl === 1 && !bx && !by) { mx = -next.y; my = next.x; } }
    const k = Math.min(Math.abs(mx * -prev.y + my * prev.x), Math.abs(mx * -next.y + my * next.x));
    return { x: mx, y: my, f: k > 0.2 ? 1 / k : 5 };
  });
  const out: DxfEntity[] = [];
  const at = (i: number, o: number): DxfPoint => ({ x: pts[i].x + mit[i].x * o * scale * mit[i].f, y: pts[i].y + mit[i].y * o * scale * mit[i].f, z: pts[i].z ?? 0 });
  for (const o of offs) {
    const line: DxfPoint[] = []; for (let i = 0; i < n; i++) line.push(at(i, o));
    out.push({ ...c, type: "LWPOLYLINE", points: line, closed } as DxfEntity);
  }
  const lo = Math.min(...offs), hi = Math.max(...offs);
  if (!closed && offs.length >= 2 && hi > lo) {
    if (st?.startCap && !e.noStartCap) out.push({ ...c, type: "LINE", start: at(0, lo), end: at(0, hi) } as DxfEntity);
    if (st?.endCap && !e.noEndCap) out.push({ ...c, type: "LINE", start: at(n - 1, lo), end: at(n - 1, hi) } as DxfEntity);
  }
  if (st?.fill) x.note("MLINE (fill not drawn)");
  return out;
}

export function convertImage(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const p = x.pt(e.position), u = x.pt(e.u), v = x.pt(e.v);
  const sz: number[] = Array.isArray(e.size) ? e.size.map(Number) : [Number(e.width ?? 0), Number(e.height ?? 0)];
  const sx = sz[0] || 0, sy = sz[1] || 0;
  if (!(sx > 0 && sy > 0)) { x.note("IMAGE (no size)"); return []; }
  const q = (a: number, b: number): DxfPoint => ({ x: p.x + u.x * a + v.x * b, y: p.y + u.y * a + v.y * b, z: p.z ?? 0 });
  x.note("IMAGE (frame only, pixels not drawn)");
  return [{ ...c, type: "LWPOLYLINE", points: [q(0, 0), q(sx, 0), q(sx, sy), q(0, sy)], closed: true } as DxfEntity];
}

export function convertTolerance(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const t = x.clean(String(e.text ?? ""));
  if (!t.trim()) return [];
  return [{ ...c, type: "TEXT", position: x.pt(e.position), height: 2.5, value: t, rotation: 0 } as DxfEntity];
}

/**
 * WIPEOUT: a masking region. The clip boundary is in image space (pixel centres, so +0.5 maps the
 * unit square onto the u/v frame); a 2-vertex rectangular clip means opposite corners.
 * Drawn as a solid fill with the drawing background, like the platform's own Wipeout tool.
 */
export function convertWipeout(e: Any, c: Any, x: ExtraCtx): DxfEntity[] {
  const p = x.pt(e.position), u = x.pt(e.u), v = x.pt(e.v);
  const clip: number[][] = Array.isArray(e.clip) ? e.clip.filter((q: any) => Array.isArray(q) && q.length >= 2) : [];
  let img: Array<[number, number]>;
  if (e.clipEnabled && clip.length >= 3) img = clip.map((q) => [Number(q[0]), Number(q[1])] as [number, number]);
  else if (e.clipEnabled && clip.length === 2) {
    const [a, b] = clip; img = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
  } else img = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  const pts: DxfPoint[] = img.map(([a, b]) => ({
    x: p.x + u.x * (a + 0.5) + v.x * (b + 0.5), y: p.y + u.y * (a + 0.5) + v.y * (b + 0.5), z: p.z ?? 0,
  }));
  if (pts.some((q) => !Number.isFinite(q.x) || !Number.isFinite(q.y))) { x.note("WIPEOUT (bad boundary)"); return []; }
  return [{ ...c, type: "LWPOLYLINE", points: pts, closed: true, hatch: { solid: true, loops: [pts], wipeout: true } } as DxfEntity];
}
