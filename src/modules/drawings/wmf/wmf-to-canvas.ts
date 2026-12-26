/**
 * Turn a metafile's single DIB blit into a bitmap a canvas can draw.
 *
 * The sheets in the wild are not vector metafiles: each is one 24bpp
 * META_DIBSTRETCHBLT carrying the whole picture. This reads the decoded
 * primitive's own header and pixels, respects the row stride and the row order,
 * and returns null for anything it cannot draw - the caller then shows the
 * frame truthfully rather than a blank rectangle that looks like a failure.
 *
 * Row order is decided by the DIB header's own height sign, and by nothing else.
 * The record's source height is a fact about the source rectangle, and real
 * writers set it to a negative value while still storing the rows bottom-up;
 * trusting it turned every picture on a real sheet upside down. One convention
 * leaves this module: row 0 of the result is the top row of the picture, which
 * is what every other picture decoder here returns and what the painter draws.
 */
import { decodeWmf } from "./wmf-decode";

export interface WmfBitmap {
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

/** A DIB's rows as RGBA, row 0 at the top of the picture. */
export interface DibRgba {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

/** 24bpp DIB rows are padded to a 4-byte boundary. */
export function dibRowStride(width: number, bitCount: number): number {
  return (((width * bitCount + 31) >> 5) << 2);
}

/**
 * Read one DIB (a BITMAPINFOHEADER's fields and the pixel bytes after it).
 *
 * A positive height stores the rows bottom-up, a negative one top-down; the
 * result is top-down either way.
 */
export function dibToRgba(
  header: { width: number; height: number; bitCount: number },
  bits: Uint8Array,
): DibRgba | null {
  const width = Math.abs(header.width);
  const height = Math.abs(header.height);
  if (!width || !height || header.bitCount !== 24) return null;
  const stride = dibRowStride(width, 24);
  if (bits.byteLength < stride * height) return null;
  const topDown = header.height < 0;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const s = srcRow * stride + x * 3;
      const d = (y * width + x) * 4;
      // DIB stores BGR; the canvas wants RGBA.
      rgba[d] = bits[s + 2];
      rgba[d + 1] = bits[s + 1];
      rgba[d + 2] = bits[s];
      rgba[d + 3] = 255;
    }
  }
  return { width, height, rgba };
}

/** The bitmap a metafile carries, decoded to top-down RGBA. */
export function wmfBitmapRgba(bytes: Uint8Array): DibRgba | null {
  const res = decodeWmf(bytes);
  if (!res.ok) return null;
  const bmp = res.primitives.find((p) => p.kind === "bitmap");
  if (!bmp || bmp.kind !== "bitmap") return null;
  return dibToRgba(bmp.header, bmp.bits);
}

export function wmfBitmapToCanvas(bytes: Uint8Array): WmfBitmap | null {
  if (typeof document === "undefined") return null;
  const bmp = wmfBitmapRgba(bytes);
  if (!bmp) return null;
  const canvas = document.createElement("canvas");
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const image = g.createImageData(bmp.width, bmp.height);
  image.data.set(bmp.rgba);
  g.putImageData(image, 0, 0);
  return { width: bmp.width, height: bmp.height, canvas };
}
