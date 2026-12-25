/**
 * A standalone DIB: what an OLE raster presentation carries inside a drawing.
 *
 * The bytes begin at a BITMAPINFOHEADER (there is no BITMAPFILEHEADER), then an
 * optional palette, then the pixel rows. Rows are padded to a 4-byte boundary
 * and run bottom-up unless the stored height is negative. The decoder returns
 * null for anything it cannot read, so the caller draws the frame's placeholder
 * with the picture's own kind on it rather than a blank rectangle that looks
 * like a rendering failure.
 */

export interface DibImage {
  width: number;
  height: number;
  /** RGBA, four bytes per pixel, top row first - the order ImageData wants. */
  rgba: Uint8ClampedArray;
}

/** Refuse an absurd allocation from a corrupt or hostile header. */
export const DIB_MAX_PIXELS = 40_000_000;

export function dibToRgba(bytes: Uint8Array): DibImage | null {
  if (!bytes || bytes.byteLength < 12) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = dv.getUint32(0, true);
  let width: number;
  let height: number;
  let bitCount: number;
  let compression = 0;
  let clrUsed = 0;
  let paletteEntryBytes = 4;
  let offset: number;
  if (headerSize === 12) {
    width = dv.getUint16(4, true);
    height = dv.getInt16(6, true);
    bitCount = dv.getUint16(10, true);
    offset = 12;
    paletteEntryBytes = 3;
  } else if (headerSize >= 40 && bytes.byteLength >= headerSize) {
    width = dv.getInt32(4, true);
    height = dv.getInt32(8, true);
    bitCount = dv.getUint16(14, true);
    compression = dv.getUint32(16, true);
    clrUsed = dv.getUint32(32, true);
    offset = headerSize;
  } else return null;
  const w = Math.abs(width);
  const h = Math.abs(height);
  if (!w || !h || w * h > DIB_MAX_PIXELS) return null;
  // BI_RGB, plus BI_BITFIELDS on 32bpp where the bytes are already BGRA.
  if (compression !== 0 && !(compression === 3 && bitCount === 32)) return null;
  let palette: Uint8Array | null = null;
  if (bitCount <= 8) {
    const entries = clrUsed || 1 << bitCount;
    const need = entries * paletteEntryBytes;
    if (bytes.byteLength < offset + need) return null;
    palette = bytes.subarray(offset, offset + need);
    offset += need;
  } else if (bitCount !== 16 && bitCount !== 24 && bitCount !== 32) return null;
  const stride = ((w * bitCount + 31) >> 5) << 2;
  if (bytes.byteLength < offset + stride * h) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const topDown = height < 0;
  const put = (o: number, r: number, g: number, b: number) => {
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  };
  for (let row = 0; row < h; row++) {
    const src = offset + (topDown ? row : h - 1 - row) * stride;
    let o = row * w * 4;
    if (bitCount === 24) {
      for (let x = 0; x < w; x++, o += 4) {
        const i = src + x * 3;
        put(o, bytes[i + 2], bytes[i + 1], bytes[i]);
      }
    } else if (bitCount === 32) {
      for (let x = 0; x < w; x++, o += 4) {
        const i = src + x * 4;
        put(o, bytes[i + 2], bytes[i + 1], bytes[i]);
      }
    } else if (bitCount === 16) {
      for (let x = 0; x < w; x++, o += 4) {
        const v = bytes[src + x * 2] | (bytes[src + x * 2 + 1] << 8);
        put(o, ((v >> 10) & 31) * 8, ((v >> 5) & 31) * 8, (v & 31) * 8);
      }
    } else if (bitCount === 8) {
      for (let x = 0; x < w; x++, o += 4) {
        const p = bytes[src + x] * paletteEntryBytes;
        put(o, palette![p + 2], palette![p + 1], palette![p]);
      }
    } else if (bitCount === 4) {
      for (let x = 0; x < w; x++, o += 4) {
        const b = bytes[src + (x >> 1)];
        const p = ((x & 1) ? b & 15 : b >> 4) * paletteEntryBytes;
        put(o, palette![p + 2], palette![p + 1], palette![p]);
      }
    } else {
      for (let x = 0; x < w; x++, o += 4) {
        const b = bytes[src + (x >> 3)];
        const p = ((b >> (7 - (x & 7))) & 1) * paletteEntryBytes;
        put(o, palette![p + 2], palette![p + 1], palette![p]);
      }
    }
  }
  return { width: w, height: h, rgba };
}

/** The same picture as a canvas the viewer can draw through the frame's own axes. */
export function dibToCanvas(bytes: Uint8Array): { width: number; height: number; canvas: HTMLCanvasElement } | null {
  if (typeof document === "undefined") return null;
  const img = dibToRgba(bytes);
  if (!img) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const data = g.createImageData(img.width, img.height);
  data.data.set(img.rgba);
  g.putImageData(data, 0, 0);
  return { width: img.width, height: img.height, canvas };
}
