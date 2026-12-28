/**
 * The CAD drawing currently open in the Drawing Editor, for callers outside it.
 *
 * The viewer owns its document in a closure, and importing the viewer from the
 * sheets panel would drag the whole editor into the sheets chunk (and close a
 * cycle: the viewer already imports the sheets panel). So the viewer registers
 * a getter here on setup and everything else reads through it. Null whenever no
 * drawing is open — callers must say so rather than invent an empty drawing.
 */
import type { DxfDocument, DxfEntity } from "../drawings/dxf-types";

export interface OpenCadDocument {
  /** File name, for the sheet/view title. */
  name: string;
  doc: DxfDocument;
  /** Model-space entities as the viewer holds them (already read by acadrust). */
  model: DxfEntity[];
  /** Index of the layout on screen; -1 = model space. */
  layoutIndex: number;
}

let getter: (() => OpenCadDocument | null) | null = null;

export function setOpenCadDocumentGetter(g: (() => OpenCadDocument | null) | null): void {
  getter = g;
}

export function getOpenCadDocument(): OpenCadDocument | null {
  try {
    return getter ? getter() : null;
  } catch {
    return null;
  }
}
