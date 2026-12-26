/**
 * Turn a metafile's single DIB blit into a bitmap a canvas can draw.
 *
 * The sheets in the wild are not vector metafiles: each is one 24bpp
 * top-down META_DIBSTRETCHBLT carrying the whole picture. This reads the
 * decoded primitive's own header and pixels, respects the row stride and the
 * row order (a negative height means top-down), and returns null for anything
 * it cannot draw - the caller then shows the frame truthfully rather than a
 * blank rectangle that looks like a failure.
 */
import { decodeWmf } from "./wmf-decode";

export interface WmfBitmap {
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

/** 24bpp DIB rows are padded to a 4-byte boundary. */
export function dibRowStride(width: number, bitCount: number): number {
  return (((width * bitCount + 31) >> 5) << 2);
}

export function wmfBitmapToCanvas(bytes: Uint8Array): WmfBitmap | null {
  if (typeof document === "undefined") return null;
  const res = decodeWmf(bytes);
  if (!res.ok) return null;
  const bmp = res.primitives.find((p) => p.kind === "bitmap");
  if (!bmp || bmp.kind !== "bitmap") return null;
  const { header, bits } = bmp;
  const width = Math.abs(header.width);
  const height = Math.abs(header.height);
  if (!width || !height || header.bitCount !== 24) return null;
  const stride = dibRowStride(width, 24);
  if (bits.byteLength < stride * height) return null;
  const topDown = header.height < 0 || bmp.source.topDown;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext("2d");
  if (!g) return null;
  const image = g.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const s = srcRow * stride + x * 3;
      const d = (y * width + x) * 4;
      // DIB stores BGR; the canvas wants RGBA.
      image.data[d] = bits[s + 2];
      image.data[d + 1] = bits[s + 1];
      image.data[d + 2] = bits[s];
      image.data[d + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return { width, height, canvas };
}
