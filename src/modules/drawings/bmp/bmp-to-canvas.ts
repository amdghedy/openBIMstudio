/**
 * Turn a drawing's embedded bitmap into a canvas the viewer can draw.
 *
 * The decoded rows are already the picture, so nothing else is needed here; a
 * bitmap this decoder cannot read returns null and the caller shows the frame
 * truthfully.
 */
import { decodeBmp } from "./bmp-decode";

export interface BmpCanvasBitmap {
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
}

export function bmpBitmapToCanvas(bytes: Uint8Array): BmpCanvasBitmap | null {
  if (typeof document === "undefined") return null;
  const bmp = decodeBmp(bytes);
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
