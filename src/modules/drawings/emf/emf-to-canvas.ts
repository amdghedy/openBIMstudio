/**
 * Turn a drawing's EMF bitmap into a canvas the viewer can draw.
 *
 * An EMF pasted into a sheet is one bitmap blit, so the decoded RGBA rows are
 * already the picture: no primitive replay is needed. Anything the decoder
 * cannot read returns null and the caller shows the frame truthfully.
 */
import { decodeEmf } from "./emf-decode";

export interface EmfCanvasBitmap {
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

export function emfBitmapToCanvas(bytes: Uint8Array): EmfCanvasBitmap | null {
  if (typeof document === "undefined") return null;
  const res = decodeEmf(bytes);
  const bmp = res.bitmap;
  if (!bmp || bmp.width <= 0 || bmp.height <= 0) return null;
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
