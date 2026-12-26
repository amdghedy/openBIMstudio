/**
 * Enhanced metafiles (EMF) that a drawing carries inside itself.
 *
 * A pasted OLE picture on a real sheet is usually an EMF whose body is a single
 * bitmap blit: the logos and legends on a title block are drawn once in Windows
 * and stored as a DIB inside one EMR_STRETCHDIBITS record. That is the whole
 * shape of the 36 frames on the user's drawing - one STRETCHDIBITS each, with a
 * few GDICOMMENT and SAVEDC records around it - so this decoder reads the
 * record stream, pulls the bitmap out, and reports what it found. Anything it
 * does not understand is counted and reported, never guessed at.
 */

export interface EmfBitmap {
  /** Width in pixels of the decoded DIB. */
  width: number;
  /** Height in pixels of the decoded DIB. */
  height: number;
  /** RGBA, top row first, ready for ImageData. */
  rgba: Uint8ClampedArray;
}

export interface EmfDecodeResult {
  /** Frame box the metafile declares, in device units. */
  bounds: { left: number; right: number; top: number; bottom: number };
  /** The first bitmap the stream draws, if it draws one. */
  bitmap: EmfBitmap | null;
  /** Destination rectangle of that bitmap, in frame coordinates. */
  dest: { x: number; y: number; w: number; h: number } | null;
  /** Record types seen, for diagnostics: type -> count. */
  records: Record<number, number>;
  /** Records this decoder skipped because it does not draw them. */
  unsupported: number;
}

const EMR_EOF = 14;
const EMR_BITBLT = 76;
const EMR_STRETCHDIBITS = 81;
const EMR_HEADER = 1;

/** Largest DIB we will decode: 32 MB of RGBA is already a 2896x2896 picture. */
export const EMF_MAX_PIXELS = 8 * 1024 * 1024;

/** Decode a DIB (BITMAPINFOHEADER + palette + pixels) into RGBA, top row first. */
function decodeDib(dib: Uint8Array): EmfBitmap | null {
  if (dib.length < 40) return null;
  const dv = new DataView(dib.buffer, dib.byteOffset, dib.byteLength);
  const headerSize = dv.getUint32(0, true);
  if (headerSize < 40 || headerSize > dib.length) return null;
  const width = dv.getInt32(4, true);
  const rawHeight = dv.getInt32(8, true);
  const bpp = dv.getUint16(14, true);
  const compression = dv.getUint32(16, true);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  if (width <= 0 || height <= 0) return null;
  if (width * height > EMF_MAX_PIXELS) return null;
  // BI_RGB is the only encoding a metafile blit uses in practice; anything else
  // (RLE, JPEG, PNG) would need a codec and is reported as undecoded instead.
  if (compression !== 0) return null;
  if (bpp !== 1 && bpp !== 4 && bpp !== 8 && bpp !== 16 && bpp !== 24 && bpp !== 32) return null;

  let paletteOffset = headerSize;
  const paletteCount = bpp <= 8 ? dv.getUint32(32, true) || 1 << bpp : 0;
  const paletteBytes = paletteCount * 4;
  const pixelOffset = paletteOffset + paletteBytes;
  const rowBytes = Math.floor((bpp * width + 31) / 32) * 4;
  if (pixelOffset + rowBytes * height > dib.length) return null;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const palette = new Uint8Array(paletteCount * 3);
  for (let i = 0; i < paletteCount; i++) {
    palette[i * 3] = dib[paletteOffset + i * 4 + 2];
    palette[i * 3 + 1] = dib[paletteOffset + i * 4 + 1];
    palette[i * 3 + 2] = dib[paletteOffset + i * 4];
  }
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    const rowStart = pixelOffset + srcRow * rowBytes;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (bpp === 24) {
        rgba[o] = dib[rowStart + x * 3 + 2];
        rgba[o + 1] = dib[rowStart + x * 3 + 1];
        rgba[o + 2] = dib[rowStart + x * 3];
        rgba[o + 3] = 255;
      } else if (bpp === 32) {
        rgba[o] = dib[rowStart + x * 4 + 2];
        rgba[o + 1] = dib[rowStart + x * 4 + 1];
        rgba[o + 2] = dib[rowStart + x * 4];
        rgba[o + 3] = 255;
      } else if (bpp === 16) {
        // BI_RGB at 16 bpp is RGB555: five bits per channel, high bit unused.
        const v = dib[rowStart + x * 2] | (dib[rowStart + x * 2 + 1] << 8);
        rgba[o] = ((v >> 10) & 0x1f) * 255 / 31;
        rgba[o + 1] = ((v >> 5) & 0x1f) * 255 / 31;
        rgba[o + 2] = (v & 0x1f) * 255 / 31;
        rgba[o + 3] = 255;
      } else if (bpp === 8) {
        const i = dib[rowStart + x] * 3;
        rgba[o] = palette[i]; rgba[o + 1] = palette[i + 1]; rgba[o + 2] = palette[i + 2]; rgba[o + 3] = 255;
      } else if (bpp === 4) {
        const byte = dib[rowStart + (x >> 1)];
        const v = x % 2 === 0 ? byte >> 4 : byte & 0x0f;
        const i = v * 3;
        rgba[o] = palette[i]; rgba[o + 1] = palette[i + 1]; rgba[o + 2] = palette[i + 2]; rgba[o + 3] = 255;
      } else {
        const byte = dib[rowStart + (x >> 3)];
        const v = (byte >> (7 - (x % 8))) & 1;
        const i = v * 3;
        rgba[o] = palette[i]; rgba[o + 1] = palette[i + 1]; rgba[o + 2] = palette[i + 2]; rgba[o + 3] = 255;
      }
    }
  }
  return { width, height, rgba };
}

/** Read a drawing's EMF: the frame box, the bitmap it draws, and where. */
export function decodeEmf(bytes: Uint8Array): EmfDecodeResult {
  const empty: EmfDecodeResult = {
    bounds: { left: 0, right: 0, top: 0, bottom: 0 },
    bitmap: null,
    dest: null,
    records: {},
    unsupported: 0,
  };
  if (bytes.length < 88) return empty;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== EMR_HEADER) return empty;
  const headerSize = dv.getUint32(4, true);
  const out: EmfDecodeResult = {
    bounds: {
      left: dv.getInt32(24, true),
      top: dv.getInt32(28, true),
      right: dv.getInt32(32, true),
      bottom: dv.getInt32(36, true),
    },
    bitmap: null,
    dest: null,
    records: {},
    unsupported: 0,
  };
  let p = headerSize;
  while (p + 8 <= bytes.length) {
    const type = dv.getUint32(p, true);
    const size = dv.getUint32(p + 4, true);
    if (size < 8 || p + size > bytes.length) break;
    out.records[type] = (out.records[type] ?? 0) + 1;
    if ((type === EMR_STRETCHDIBITS || type === EMR_BITBLT) && !out.bitmap) {
      // STRETCHDIBITS: rclBounds(8..24) xDest(24) yDest(28) xSrc(32) ySrc(36)
      // cxSrc(40) cySrc(44) offBmiSrc(48) cbBmiSrc(52) offBitsSrc(56)
      // cbBitsSrc(60) iUsageSrc(64) dwRop(68) cxDest(72) cyDest(76)
      const xDest = dv.getInt32(p + 24, true);
      const yDest = dv.getInt32(p + 28, true);
      const cxSrcField = dv.getInt32(p + 40, true);
      const cySrcField = dv.getInt32(p + 44, true);
      // A STRETCHDIBITS record names its destination size in its last two
      // fields; a plain BITBLT has no such fields and draws the source 1:1.
      const cxDest = type === EMR_STRETCHDIBITS ? dv.getInt32(p + 72, true) : cxSrcField;
      const cyDest = type === EMR_STRETCHDIBITS ? dv.getInt32(p + 76, true) : cySrcField;
      const offBmi = dv.getUint32(p + 48, true);
      const cbBmi = dv.getUint32(p + 52, true);
      const offBits = dv.getUint32(p + 56, true);
      const cbBits = dv.getUint32(p + 60, true);
      if (offBmi + cbBmi <= size && offBits + cbBits <= size) {
        const dib = bytes.subarray(p + offBmi, p + offBits + cbBits);
        const bitmap = decodeDib(dib);
        if (bitmap) {
          out.bitmap = bitmap;
          out.dest = { x: xDest, y: yDest, w: cxDest, h: cyDest };
        } else {
          out.unsupported++;
        }
      } else {
        out.unsupported++;
      }
    } else if (type !== EMR_EOF && type !== EMR_HEADER) {
      const known = type === 70 || type === 21 || type === 33 || type === 34 || type === 98 || type === 37 || type === 38 || type === 39 || type === 40;
      if (!known) out.unsupported++;
    }
    p += size;
    if (type === EMR_EOF) break;
  }
  return out;
}
