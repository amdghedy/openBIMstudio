/**
 * Bounded static WMF player.
 *
 * A DWG can carry a placeable Windows Metafile inside an OLE frame (the title
 * block logos in a typical sheet). Drawing it needs a player for a subset of
 * the metafile record language, not a general Windows renderer: the app has no
 * GDI, and a metafile is untrusted input from a file the user opened.
 *
 * The subset here is deliberately small and hard-capped:
 *   - pens, brushes and fonts (create / select / delete),
 *   - window origin and extent, map mode,
 *   - move/line, polygon, polyline, rectangle, ellipse,
 *   - text out and extended text out (with charset-aware decoding),
 *   - DIB blits and stretch blits (header parsed, bits passed through).
 * Anything else is recorded as unsupported and skipped; nothing is guessed.
 *
 * Hard caps stop a hostile or corrupt file: record count, total path points,
 * single bitmap bytes, text length, and the record size itself. Hitting a cap
 * stops the decode and says which cap, rather than growing without bound.
 *
 * What this player does NOT do, stated so nobody reads a blank frame as a bug
 * in the file:
 *   - no raster operations: a DIB blit carries its pixels and destination
 *     rectangle, but SRCAND/SRCPAINT masks, palettes and stretch quality are
 *     not applied, so a masked logo bitmap draws as a rectangle;
 *   - no clipping regions (IntersectClipRect, CreateRegion are skipped), so
 *     content is not clipped to its region;
 *   - no world transform: map modes other than the window origin/extent are
 *     ignored, so the caller scales logical units to paper itself;
 *   - pattern brushes are carried (style, hatch) but not drawn as patterns;
 *   - text is decoded to runs with face, charset, height and rotation; glyphs
 *     and font fallback are the renderer's job, not this module's;
 *   - arcs, chords, pies, PolyPolygon, text character spacing, palette and
 *     animation records are unsupported and reported as such;
 *   - WMF only. Enhanced metafiles (EMF) are a different format and are not
 *     decoded here.
 *
 * Dependency-free (no imports): the tests compile it directly, and the OLE
 * plumbing can call it from a worker or the main thread.
 */

export interface WmfPoint {
  x: number;
  y: number;
}

export interface WmfColor {
  r: number;
  g: number;
  b: number;
}

export interface WmfPen {
  style: number;
  width: number;
  color: WmfColor;
}

export interface WmfBrush {
  style: number;
  color: WmfColor;
  hatch: number;
}

export interface WmfFont {
  height: number;
  width: number;
  escapement: number;
  orientation: number;
  weight: number;
  italic: boolean;
  underline: boolean;
  strikeOut: boolean;
  charset: number;
  /** Raw face name as stored (already charset-decoded). */
  face: string;
}

export type WmfFillMode = "alternate" | "winding";
export type WmfTextAlign = {
  horizontal: "left" | "center" | "right";
  vertical: "top" | "baseline" | "bottom";
  updated: boolean;
};

export type WmfPrimitive =
  | {
      kind: "path";
      points: WmfPoint[];
      closed: boolean;
      pen: WmfPen | null;
      brush: WmfBrush | null;
      /** How a self-intersecting polygon fills; set by SetPolyFillMode. */
      fillMode: WmfFillMode;
    }
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      font: WmfFont | null;
      color: WmfColor | null;
      escapement: number;
      /** SetTextAlign in force when the run was drawn (TA_LEFT/TA_TOP default). */
      align: WmfTextAlign;
    }
  | {
      kind: "bitmap";
      x: number;
      y: number;
      width: number;
      height: number;
      /** BITMAPINFOHEADER fields, as stored. */
      header: { size: number; width: number; height: number; bitCount: number; compression: number; colorsUsed: number };
      /** Pixel bytes exactly as they appear in the metafile (not decoded). */
      bits: Uint8Array;
      /** Source rectangle from the record; a negative height means top-down rows. */
      source: { width: number; height: number; topDown: boolean };
    }
  | { kind: "unsupported"; record: number; name: string };

export interface WmfBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface WmfDecodeResult {
  ok: boolean;
  /** Why the decode stopped, when !ok. */
  reason?: string;
  /** Placeable header present (Aldus) or a bare WMF header. */
  placeable: boolean;
  /** Metafile bounds in logical units: the placeable bbox when present, else the window extent. */
  bounds: WmfBounds;
  /** Window origin/extent as the metafile set them (logical units). */
  window: { x: number; y: number; width: number; height: number };
  primitives: WmfPrimitive[];
  stats: {
    records: number;
    skipped: number;
    points: number;
    textRuns: number;
    bitmaps: number;
    bitmapBytes: number;
  };
  /** Which caps were hit, if any (the decode stops at the first). */
  limitsHit: string[];
}

export const WMF_LIMITS = {
  maxRecords: 20000,
  maxPoints: 200000,
  /**
   * A metafile that is one picture is a legitimate shape: the five Layout1
   * frames in a real sheet are each a single DIBStretchBlt, the largest
   * 11.7 MB. The cap is generous enough for that and still bounded; the
   * decode keeps a view on the source bytes rather than copying them.
   */
  maxBitmapBytes: 64 * 1024 * 1024,
  maxTextChars: 4096,
  maxRecordWords: 40_000_000, // must stay above maxBitmapBytes/2, or the bitmap cap is unreachable
} as const;

/* ── record numbers (wingdi.h) ───────────────────────────────────────────── */
const R = {
  EOF: 0x0000,
  SETBKMODE: 0x0102,
  SETMAPMODE: 0x0103,
  SETTEXTCOLOR: 0x0209,
  SETTEXTALIGN: 0x012E,
  SETPOLYFILLMODE: 0x0106,
  SETWINDOWORG: 0x020B,
  SETWINDOWEXT: 0x020C,
  SETVIEWPORTORG: 0x020D,
  SETVIEWPORTEXT: 0x020E,
  SELECTOBJECT: 0x012D,
  CREATEPENINDIRECT: 0x02FA,
  CREATEFONTINDIRECT: 0x02FB,
  CREATEBRUSHINDIRECT: 0x02FC,
  DELETEOBJECT: 0x01F0,
  MOVETO: 0x0214,
  LINETO: 0x0213,
  POLYGON: 0x0324,
  POLYLINE: 0x0325,
  RECTANGLE: 0x041B,
  ELLIPSE: 0x0418,
  TEXTOUT: 0x0521,
  EXTTEXTOUT: 0x0A32,
  DIBBITBLT: 0x0940,
  DIBSTRETCHBLT: 0x0B41,
  STRETCHDIB: 0x0F43,
} as const;

const RECORD_NAMES: Record<number, string> = {
  [R.EOF]: "EOF",
  [R.SETBKMODE]: "SetBkMode",
  [R.SETMAPMODE]: "SetMapMode",
  [R.SETTEXTCOLOR]: "SetTextColor",
  [R.SETTEXTALIGN]: "SetTextAlign",
  [R.SETPOLYFILLMODE]: "SetPolyFillMode",
  [R.SETWINDOWORG]: "SetWindowOrg",
  [R.SETWINDOWEXT]: "SetWindowExt",
  [R.SETVIEWPORTORG]: "SetViewportOrg",
  [R.SETVIEWPORTEXT]: "SetViewportExt",
  [R.SELECTOBJECT]: "SelectObject",
  [R.CREATEPENINDIRECT]: "CreatePenIndirect",
  [R.CREATEFONTINDIRECT]: "CreateFontIndirect",
  [R.CREATEBRUSHINDIRECT]: "CreateBrushIndirect",
  [R.DELETEOBJECT]: "DeleteObject",
  [R.MOVETO]: "MoveTo",
  [R.LINETO]: "LineTo",
  [R.POLYGON]: "Polygon",
  [R.POLYLINE]: "Polyline",
  [R.RECTANGLE]: "Rectangle",
  [R.ELLIPSE]: "Ellipse",
  [R.TEXTOUT]: "TextOut",
  [R.EXTTEXTOUT]: "ExtTextOut",
  [R.DIBBITBLT]: "DibBitBlt",
  [R.DIBSTRETCHBLT]: "DibStretchBlt",
  [R.STRETCHDIB]: "StretchDIB",
};

/* ── byte helpers ────────────────────────────────────────────────────────── */
class Reader {
  constructor(private readonly bytes: Uint8Array, public at = 0) {}
  get remaining(): number { return this.bytes.length - this.at; }
  u16(): number {
    if (this.remaining < 2) throw new Error("truncated");
    const v = this.bytes[this.at] | (this.bytes[this.at + 1] << 8);
    this.at += 2;
    return v;
  }
  i16(): number { const v = this.u16(); return v & 0x8000 ? v - 0x10000 : v; }
  u32(): number {
    if (this.remaining < 4) throw new Error("truncated");
    const v = (this.bytes[this.at] | (this.bytes[this.at + 1] << 8) | (this.bytes[this.at + 2] << 16) | (this.bytes[this.at + 3] << 24)) >>> 0;
    this.at += 4;
    return v;
  }
  skip(n: number): void {
    if (n < 0 || this.remaining < n) throw new Error("truncated");
    this.at += n;
  }
  rest(): Uint8Array { return this.bytes.subarray(this.at); }
  bytesN(n: number): Uint8Array {
    if (n < 0 || this.remaining < n) throw new Error("truncated");
    const out = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return out;
  }
}

/** COLORREF: 0x00bbggrr, little-endian. */
function colorRef(v: number): WmfColor {
  return { r: v & 0xff, g: (v >> 8) & 0xff, b: (v >> 16) & 0xff };
}

/**
 * Text bytes to a string. The font's charset picks the code page; anything the
 * runtime does not know falls back to Latin-1, which is what Windows does for
 * an unknown ANSI charset. Arabic (charset 178) is cp1256, which matters for
 * the logos that carry Arabic lettering.
 */
export function decodeWmfText(bytes: Uint8Array, charset: number): string {
  const enc =
    charset === 178 ? "windows-1256"
    : charset === 161 ? "windows-1253"
    : charset === 162 ? "windows-1254"
    : charset === 177 ? "windows-1255"
    : charset === 204 ? "windows-1251"
    : charset === 128 ? "shift_jis"
    : charset === 129 ? "euc-kr"
    : charset === 134 ? "gbk"
    : "windows-1252";
  try {
    return new TextDecoder(enc).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

function readFont(r: Reader): WmfFont {
  const height = r.i16();
  const width = r.i16();
  const escapement = r.i16();
  const orientation = r.i16();
  const weight = r.i16();
  const italic = r.u16() !== 0;
  const underline = r.u16() !== 0;
  const strikeOut = r.u16();
  const charset = r.u16();
  r.skip(8); // outPrecision, clipPrecision, quality, pitchAndFamily (four WORDs)
  const faceBytes = r.bytesN(32);
  let end = faceBytes.length;
  for (let i = 0; i < faceBytes.length; i++) if (faceBytes[i] === 0) { end = i; break; }
  return {
    height, width, escapement, orientation, weight,
    italic, underline, strikeOut: strikeOut !== 0,
    charset,
    face: decodeWmfText(faceBytes.subarray(0, end), charset),
  };
}

function polyPoints(r: Reader, count: number): WmfPoint[] {
  const pts: WmfPoint[] = [];
  for (let i = 0; i < count; i++) pts.push({ x: r.i16(), y: r.i16() });
  return pts;
}

/**
 * Stock objects (wingdi.h). Real metafiles select these constantly, e.g.
 * SelectObject(0x8007) for a black pen, and an index that high is not in the
 * object table. Mapped to ordinary pen/brush values so drawing code does not
 * need a second path for them.
 */
const STOCK_PEN: Record<number, WmfPen> = {
  7: { style: 0, width: 1, color: { r: 0, g: 0, b: 0 } },       // BLACK_PEN
  8: { style: 0, width: 0, color: { r: 0, g: 0, b: 0 } },       // NULL_PEN
};
const STOCK_BRUSH: Record<number, WmfBrush> = {
  0: { style: 0, color: { r: 255, g: 255, b: 255 }, hatch: 0 }, // WHITE_BRUSH
  1: { style: 0, color: { r: 192, g: 192, b: 192 }, hatch: 0 }, // LTGRAY_BRUSH
  2: { style: 0, color: { r: 128, g: 128, b: 128 }, hatch: 0 }, // GRAY_BRUSH
  3: { style: 0, color: { r: 64, g: 64, b: 64 }, hatch: 0 },    // DKGRAY_BRUSH
  4: { style: 0, color: { r: 0, g: 0, b: 0 }, hatch: 0 },       // BLACK_BRUSH
  5: { style: 1, color: { r: 0, g: 0, b: 0 }, hatch: 0 },       // NULL_BRUSH
  6: { style: 1, color: { r: 0, g: 0, b: 0 }, hatch: 0 },       // HOLLOW_BRUSH
};

const DEFAULT_TEXT_ALIGN: WmfTextAlign = { horizontal: "left", vertical: "top", updated: false };

function textAlignFrom(flags: number): WmfTextAlign {
  // TA_LEFT 0, TA_RIGHT 2, TA_CENTER 6; TA_TOP 0, TA_BOTTOM 8, TA_BASELINE 24.
  const h = (flags & 0x6) === 0x6 ? "center" : (flags & 0x2) === 0x2 ? "right" : "left";
  const vBits = flags & 0x18;
  const v = vBits === 0x8 ? "bottom" : vBits === 0x18 ? "baseline" : "top";
  return { horizontal: h, vertical: v, updated: true };
}

/** Placeable-header checksum: XOR of the first ten 16-bit words. */
function placeableChecksum(bytes: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < 10; i++) sum ^= bytes[i * 2] | (bytes[i * 2 + 1] << 8);
  return sum & 0xffff;
}

/**
 * Decode a WMF to a bounded list of primitives.
 *
 * Never throws: a malformed or oversized metafile returns ok:false with the
 * reason, and whatever was decoded before the failure is kept, so a caller can
 * draw a partial frame and say what went wrong.
 */
export function decodeWmf(input: Uint8Array): WmfDecodeResult {
  const limitsHit: string[] = [];
  const stats = { records: 0, skipped: 0, points: 0, textRuns: 0, bitmaps: 0, bitmapBytes: 0 };
  const primitives: WmfPrimitive[] = [];
  const result: WmfDecodeResult = {
    ok: false,
    placeable: false,
    bounds: { left: 0, top: 0, right: 0, bottom: 0 },
    window: { x: 0, y: 0, width: 0, height: 0 },
    primitives,
    stats,
    limitsHit,
  };
  if (!input || input.length < 18) {
    result.reason = "not a metafile: fewer than 18 bytes";
    return result;
  }

  const r = new Reader(input);
  try {
    const magic = r.u32();
    if (magic === 0x9ac6cdd7) {
      result.placeable = true;
      r.skip(2); // hmf
      const left = r.i16(), top = r.i16(), right = r.i16(), bottom = r.i16();
      result.bounds = { left, top, right, bottom };
      r.skip(2); // inch
      r.skip(4); // reserved
      const stated = r.u16();
      const computed = placeableChecksum(input);
      if (stated !== computed) {
        // Not fatal: some writers get the checksum wrong. Recorded, not thrown.
        limitsHit.push(`placeable checksum mismatch (stated ${stated}, computed ${computed})`);
      }
    } else {
      r.at = 0;
    }

    // Standard metafile header: type, header size (words), version, size (words), objects, max record, params.
    const type = r.u16();
    const headerWords = r.u16();
    if (headerWords < 9) {
      result.reason = `not a metafile: header is ${headerWords} words`;
      return result;
    }
    r.u16(); // version
    r.u32(); // total size in words
    r.u16(); // object count
    r.u32(); // max record size
    r.u16(); // parameter count
    if (type !== 1 && type !== 2 && type !== 9) {
      result.reason = `not a metafile: header type ${type}`;
      return result;
    }
    if (headerWords > 9) r.skip((headerWords - 9) * 2);

    // Object table: index 0 is reserved, objects are created in order.
    const objects: Array<WmfPen | WmfBrush | WmfFont | null> = [null];
    let currentPen: WmfPen | null = null;
    let currentBrush: WmfBrush | null = null;
    let currentFont: WmfFont | null = null;
    let textColor: WmfColor | null = null;
    let pen: WmfPoint = { x: 0, y: 0 };
    let windowOrg: WmfPoint = { x: 0, y: 0 };
    let windowExt: { width: number; height: number } = { width: 0, height: 0 };
    let sawEof = false;
    let fillMode: WmfFillMode = "alternate";
    let textAlign: WmfTextAlign = { ...DEFAULT_TEXT_ALIGN };

    while (r.remaining >= 6) {
      if (stats.records >= WMF_LIMITS.maxRecords) {
        limitsHit.push(`record cap (${WMF_LIMITS.maxRecords})`);
        result.reason = "stopped at the record cap";
        break;
      }
      const sizeWords = r.u32();
      const fn = r.u16();
      stats.records++;
      if (sizeWords < 3 || sizeWords > WMF_LIMITS.maxRecordWords) {
        result.reason = `record ${stats.records} has an impossible size (${sizeWords} words)`;
        break;
      }
      const bodyBytes = (sizeWords - 3) * 2;
      if (r.remaining < bodyBytes) {
        result.reason = `record ${stats.records} runs past the end of the metafile`;
        break;
      }
      const body = new Reader(input, r.at);
      const bodyEnd = r.at + bodyBytes;
      r.at = bodyEnd;

      try {
        switch (fn) {
          case R.EOF:
            sawEof = true;
            r.at = input.length;
            break;
          case R.SETWINDOWORG:
            windowOrg = { x: body.i16(), y: body.i16() };
            break;
          case R.SETWINDOWEXT:
            windowExt = { width: body.i16(), height: body.i16() };
            break;
          case R.SETVIEWPORTORG:
          case R.SETVIEWPORTEXT:
          case R.SETMAPMODE:
          case R.SETBKMODE:
            break;
          case R.SETTEXTALIGN:
            textAlign = textAlignFrom(body.u16());
            break;
          case R.SETPOLYFILLMODE:
            fillMode = body.u16() === 2 ? "winding" : "alternate";
            break;
          case R.SETTEXTCOLOR:
            textColor = colorRef(body.u32());
            break;
          case R.CREATEPENINDIRECT: {
            const style = body.u16();
            const width = body.i16();
            body.u16(); // height (unused for a pen)
            objects.push({ style, width, color: colorRef(body.u32()) } as WmfPen);
            break;
          }
          case R.CREATEBRUSHINDIRECT: {
            const style = body.u16();
            const color = colorRef(body.u32());
            objects.push({ style, color, hatch: body.u16() } as WmfBrush);
            break;
          }
          case R.CREATEFONTINDIRECT:
            objects.push(readFont(body));
            break;
          case R.SELECTOBJECT: {
            const raw = body.u16();
            if (raw & 0x8000) {
              // Stock object: not in the table.
              const stock = raw & 0x7fff;
              if (STOCK_PEN[stock]) currentPen = STOCK_PEN[stock];
              else if (STOCK_BRUSH[stock]) currentBrush = STOCK_BRUSH[stock];
              break;
            }
            const obj = objects[raw] ?? null;
            if (obj && "face" in obj) currentFont = obj as WmfFont;
            else if (obj && "hatch" in obj) currentBrush = obj as WmfBrush;
            else if (obj && "width" in obj) currentPen = obj as WmfPen;
            break;
          }
          case R.DELETEOBJECT: {
            const idx = body.u16();
            if (idx > 0 && idx < objects.length) objects[idx] = null;
            break;
          }
          case R.MOVETO:
            pen = { x: body.i16(), y: body.i16() };
            break;
          case R.LINETO: {
            const to = { x: body.i16(), y: body.i16() };
            stats.points += 2;
            if (stats.points > WMF_LIMITS.maxPoints) {
              limitsHit.push(`point cap (${WMF_LIMITS.maxPoints})`);
              result.reason = "stopped at the point cap";
              r.at = input.length;
              break;
            }
            primitives.push({ kind: "path", points: [pen, to], closed: false, pen: currentPen, brush: null, fillMode });
            pen = to;
            break;
          }
          case R.POLYGON:
          case R.POLYLINE: {
            const count = body.i16();
            if (count < 0 || count > (bodyEnd - body.at) / 4) {
              result.reason = `record ${stats.records}: polygon claims ${count} points it does not carry`;
              r.at = input.length;
              break;
            }
            stats.points += count;
            if (stats.points > WMF_LIMITS.maxPoints) {
              limitsHit.push(`point cap (${WMF_LIMITS.maxPoints})`);
              result.reason = "stopped at the point cap";
              r.at = input.length;
              break;
            }
            const pts = polyPoints(body, count);
            primitives.push({
              kind: "path", points: pts, closed: fn === R.POLYGON,
              pen: currentPen, brush: fn === R.POLYGON ? currentBrush : null,
              fillMode,
            });
            if (pts.length) pen = pts[pts.length - 1];
            break;
          }
          case R.RECTANGLE:
          case R.ELLIPSE: {
            const bottom = body.i16();
            const right = body.i16();
            const top = body.i16();
            const left = body.i16();
            const pts = fn === R.RECTANGLE
              ? [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }]
              : ellipsePoints(left, top, right, bottom);
            stats.points += pts.length;
            if (stats.points > WMF_LIMITS.maxPoints) {
              limitsHit.push(`point cap (${WMF_LIMITS.maxPoints})`);
              result.reason = "stopped at the point cap";
              r.at = input.length;
              break;
            }
            primitives.push({ kind: "path", points: pts, closed: true, pen: currentPen, brush: currentBrush, fillMode });
            break;
          }
          case R.TEXTOUT: {
            const count = body.i16();
            if (count < 0 || count > bodyEnd - body.at) {
              result.reason = `record ${stats.records}: text claims ${count} bytes it does not carry`;
              r.at = input.length;
              break;
            }
            if (count > WMF_LIMITS.maxTextChars) {
              limitsHit.push(`text cap (${WMF_LIMITS.maxTextChars})`);
              result.reason = "stopped at the text cap";
              r.at = input.length;
              break;
            }
            const raw = body.bytesN(count);
            if (count % 2 === 1) body.skip(1); // word-aligned
            const y = body.i16();
            const x = body.i16();
            const text = decodeWmfText(raw, currentFont?.charset ?? 0);
            if (text.length) {
              stats.textRuns++;
              primitives.push({
                kind: "text", x, y, text, font: currentFont, color: textColor,
                escapement: currentFont?.escapement ?? 0, align: textAlign,
              });
            }
            break;
          }
          case R.EXTTEXTOUT: {
            const y = body.i16();
            const x = body.i16();
            const count = body.i16();
            const options = body.u16();
            if (options & 0x0006) body.skip(8); // rectangle
            if (count < 0 || count > bodyEnd - body.at) {
              result.reason = `record ${stats.records}: text claims ${count} bytes it does not carry`;
              r.at = input.length;
              break;
            }
            if (count > WMF_LIMITS.maxTextChars) {
              limitsHit.push(`text cap (${WMF_LIMITS.maxTextChars})`);
              result.reason = "stopped at the text cap";
              r.at = input.length;
              break;
            }
            const raw = body.bytesN(count);
            if (count % 2 === 1) body.skip(1); // word-aligned
            const text = decodeWmfText(raw, currentFont?.charset ?? 0);
            if (text.length) {
              stats.textRuns++;
              primitives.push({
                kind: "text", x, y, text, font: currentFont, color: textColor,
                escapement: currentFont?.escapement ?? 0, align: textAlign,
              });
            }
            break;
          }
          case R.DIBBITBLT:
          case R.DIBSTRETCHBLT:
          case R.STRETCHDIB: {
            const parsed =
              fn === R.DIBBITBLT ? readDibBitBlt(body, bodyEnd)
              : fn === R.DIBSTRETCHBLT ? readDibStretchBlt(body, bodyEnd)
              : readStretchDib(body, bodyEnd);
            if (!parsed) {
              result.reason = `record ${stats.records}: bitmap header is not readable`;
              r.at = input.length;
              break;
            }
            if (parsed.bits.byteLength > WMF_LIMITS.maxBitmapBytes) {
              limitsHit.push(`bitmap cap (${WMF_LIMITS.maxBitmapBytes} bytes)`);
              result.reason = "stopped at the bitmap cap";
              r.at = input.length;
              break;
            }
            stats.bitmaps++;
            stats.bitmapBytes += parsed.bits.byteLength;
            primitives.push({ kind: "bitmap", ...parsed });
            break;
          }
          default:
            stats.skipped++;
            primitives.push({ kind: "unsupported", record: fn, name: RECORD_NAMES[fn] ?? `0x${fn.toString(16)}` });
            break;
        }
      } catch (err) {
        result.reason = `record ${stats.records} (${RECORD_NAMES[fn] ?? `0x${fn.toString(16)}`}) could not be read: ${err instanceof Error ? err.message : String(err)}`;
        r.at = input.length;
        break;
      }
    }

    if (!sawEof && !result.reason && r.remaining > 0) {
      // Bytes left over and no EOF: the stream is truncated, not finished.
      result.reason = `ended without an EOF record (${r.remaining} bytes left)`;
    }
    result.window = { x: windowOrg.x, y: windowOrg.y, width: windowExt.width, height: windowExt.height };
    if (!result.placeable && (windowExt.width || windowExt.height)) {
      result.bounds = {
        left: windowOrg.x, top: windowOrg.y,
        right: windowOrg.x + windowExt.width, bottom: windowOrg.y + windowExt.height,
      };
    }
    result.ok = !result.reason;
    return result;
  } catch (err) {
    result.reason = err instanceof Error ? err.message : String(err);
    result.ok = false;
    return result;
  }
}

function ellipsePoints(left: number, top: number, right: number, bottom: number, steps = 64): WmfPoint[] {
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;
  const rx = Math.abs(right - left) / 2;
  const ry = Math.abs(bottom - top) / 2;
  const pts: WmfPoint[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) });
  }
  return pts;
}

/** BITMAPINFOHEADER inside a DIB blit; bits are passed through untouched. */
function readBitmap(
  body: Reader, destX: number, destY: number, destW: number, destH: number, bodyEnd: number,
  source: { width: number; height: number; topDown: boolean } = { width: 0, height: 0, topDown: false },
) {
  const size = body.u32();
  if (size < 12 || size > 124) return null;
  const width = body.u32() | 0;
  const rawHeight = body.u32() | 0;
  const height = Math.abs(rawHeight);
  body.u16(); // planes
  const bitCount = body.u16();
  const compression = body.u32();
  body.u32(); // sizeImage
  body.u32(); // xppm
  body.u32(); // yppm
  const colorsUsed = body.u32();
  body.u32(); // colorsImportant
  if (size > 40) body.skip(size - 40);
  const paletteEntries = compression === 0 && bitCount <= 8 ? (colorsUsed || 1 << bitCount) : 0;
  body.skip(paletteEntries * 4);
  // The pixels end where the record ends. Compute the stride from the header
  // and clamp to what the record actually carries, so a trailing record is
  // never read as part of the bitmap.
  const remaining = Math.max(0, bodyEnd - body.at);
  const stride = bitCount > 0 ? (Math.floor((width * bitCount + 31) / 32) * 4) : 0;
  const expected = stride > 0 && height > 0 ? stride * height : remaining;
  const take = Math.min(expected || remaining, remaining);
  const bits = body.bytesN(take);
  return {
    x: destX, y: destY, width: destW, height: destH,
    header: { size, width, height, bitCount, compression, colorsUsed },
    bits,
    source,
  };
}

/** META_DIBBITBLT: destY, destX, height, width, rasterOp(4), srcY, srcX, bitmap. */
function readDibBitBlt(body: Reader, bodyEnd: number) {
  const destY = body.i16();
  const destX = body.i16();
  const destH = body.i16();
  const destW = body.i16();
  body.u32(); // raster operation
  body.i16(); // source y
  body.i16(); // source x
  return readBitmap(body, destX, destY, destW, destH, bodyEnd);
}

/**
 * META_DIBSTRETCHBLT (0x0B41): destY, destX, destH, destW, rasterOp(4),
 * sourceHeight, sourceWidth, sourceY, sourceX, then the DIB. This is the shape
 * the real Layout1 frames use — each one is a single record carrying the whole
 * picture — and the source height is negative for a top-down DIB.
 */
function readDibStretchBlt(body: Reader, bodyEnd: number) {
  const destY = body.i16();
  const destX = body.i16();
  const destH = body.i16();
  const destW = body.i16();
  body.u32(); // raster operation
  const srcH = body.i16();
  const srcW = body.i16();
  body.i16(); // source y
  body.i16(); // source x
  return readBitmap(body, destX, destY, destW, destH, bodyEnd, {
    width: srcW, height: Math.abs(srcH), topDown: srcH < 0,
  });
}

/** META_STRETCHDIB: rasterOp(4), colorUsage, srcH, srcW, srcY, srcX, destH, destW, destY, destX, bitmap. */
function readStretchDib(body: Reader, bodyEnd: number) {
  body.u32(); // raster operation
  body.u16(); // color usage
  body.i16(); // source height
  body.i16(); // source width
  body.i16(); // source y
  body.i16(); // source x
  const destH = body.i16();
  const destW = body.i16();
  const destY = body.i16();
  const destX = body.i16();
  return readBitmap(body, destX, destY, destW, destH, bodyEnd);
}
