/**
 * Read a bitmap that a drawing carries inside itself.
 *
 * A raster OLE frame is not a metafile: the drawing stores the whole picture as
 * a Windows bitmap, header and pixels, and the frame's box says where it sits on
 * the sheet. The frames in real drawings are 32bpp BI_BITFIELDS (byte order
 * B,G,R, unused) or 24bpp BI_RGB, rows bottom-up, each row padded to four bytes.
 *
 * Anything this cannot read returns null, and the caller shows the frame
 * truthfully instead of a blank rectangle that looks like a drawing fault. A
 * bare DIB (a bitmap header with no "BM" file header) is accepted too, because
 * that is how the same picture arrives inside a metafile blit.
 */

export interface BmpBitmap {
  width: number;
  height: number;
  /** Straight RGBA, top row first. */
  rgba: Uint8ClampedArray;
}

const BI_RGB = 0;
const BI_BITFIELDS = 3;

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}
function i32(b: Uint8Array, o: number): number {
  return u32(b, o) | 0;
}

/** One mask, scaled to 8 bits. A mask of zero contributes nothing. */
function channel(pixel: number, mask: number): number {
  if (!mask) return 0;
  let shift = 0;
  while (shift < 32 && ((mask >>> shift) & 1) === 0) shift++;
  const max = mask >>> shift;
  if (!max) return 0;
  return Math.round((((pixel & mask) >>> shift) * 255) / max);
}

/** True when these bytes are a bitmap this decoder should read. */
export function looksLikeBmp(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return true;
  if (bytes.length < 4) return false;
  const biSize = u32(bytes, 0);
  return biSize === 40 || biSize === 108 || biSize === 124;
}

export function decodeBmp(bytes: Uint8Array): BmpBitmap | null {
  if (bytes.length < 26) return null;
  const fileHeader = bytes[0] === 0x42 && bytes[1] === 0x4d;
  const dib = fileHeader ? 14 : 0;
  if (dib + 40 > bytes.length) return null;

  const biSize = u32(bytes, dib);
  // BITMAPINFOHEADER and its V4/V5 extensions share the fields read here.
  if (biSize !== 40 && biSize !== 108 && biSize !== 124) return null;
  if (dib + biSize > bytes.length) return null;

  const width = i32(bytes, dib + 4);
  const height = i32(bytes, dib + 8);
  const bitCount = u16(bytes, dib + 14);
  const compression = u32(bytes, dib + 16);
  if (width <= 0 || height === 0) return null;
  if (compression !== BI_RGB && compression !== BI_BITFIELDS) return null;
  if (compression === BI_BITFIELDS && bitCount !== 32 && bitCount !== 16) return null;
  if (bitCount !== 32 && bitCount !== 24 && bitCount !== 8 && bitCount !== 4 && bitCount !== 1) return null;

  const rows = Math.abs(height);
  const topDown = height < 0;
  const stride = (((width * bitCount + 31) >> 5) << 2);

  // Masks: a BITMAPINFOHEADER of size 40 keeps them after the header; V4/V5
  // carry them inside it.
  let masks = { r: 0, g: 0, b: 0 };
  let afterHeader = dib + biSize;
  if (compression === BI_BITFIELDS) {
    const at = biSize >= 108 ? dib + 40 : dib + biSize;
    if (at + 12 > bytes.length) return null;
    masks = { r: u32(bytes, at), g: u32(bytes, at + 4), b: u32(bytes, at + 8) };
    if (biSize < 108) afterHeader = dib + biSize + 12;
  } else if (bitCount === 32) {
    // A 32bpp BI_RGB bitmap is B,G,R,X.
    masks = { r: 0xff0000, g: 0xff00, b: 0xff };
  }

  // Palette, for the indexed depths.
  const clrUsed = u32(bytes, dib + 32);
  const paletteCount = bitCount <= 8 ? (clrUsed || (1 << bitCount)) : 0;
  let palette: Uint8Array | null = null;
  if (paletteCount) {
    const start = afterHeader;
    if (start + paletteCount * 4 > bytes.length) return null;
    palette = bytes.subarray(start, start + paletteCount * 4);
    afterHeader = start + paletteCount * 4;
  }

  const dataOffset = fileHeader ? u32(bytes, 10) : afterHeader;
  if (dataOffset < afterHeader || dataOffset > bytes.length) return null;
  if (dataOffset + stride * rows > bytes.length) return null;

  const rgba = new Uint8ClampedArray(width * rows * 4);
  const table = (i: number): [number, number, number] => {
    const o = i * 4;
    return palette && o + 3 <= palette.length ? [palette[o + 2], palette[o + 1], palette[o]] : [0, 0, 0];
  };

  for (let y = 0; y < rows; y++) {
    const src = dataOffset + (topDown ? y : rows - 1 - y) * stride;
    let dst = y * width * 4;
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0;
      if (bitCount === 32 || bitCount === 24) {
        const o = src + x * (bitCount >> 3);
        if (bitCount === 32) {
          const pixel = u32(bytes, o);
          r = channel(pixel, masks.r);
          g = channel(pixel, masks.g);
          b = channel(pixel, masks.b);
        } else {
          b = bytes[o]; g = bytes[o + 1]; r = bytes[o + 2];
        }
      } else if (bitCount === 8) {
        [r, g, b] = table(bytes[src + x]);
      } else if (bitCount === 4) {
        const byte = bytes[src + ((x >> 1))];
        const index = x % 2 === 0 ? byte >> 4 : byte & 0x0f;
        [r, g, b] = table(index);
      } else {
        const byte = bytes[src + (x >> 3)];
        const index = (byte >> (7 - (x % 8))) & 1;
        [r, g, b] = table(index);
      }
      rgba[dst] = r;
      rgba[dst + 1] = g;
      rgba[dst + 2] = b;
      rgba[dst + 3] = 255;
      dst += 4;
    }
  }
  return { width, height: rows, rgba };
}
