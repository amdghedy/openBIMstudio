/**
 * Raster references of a drawing, including the ones carried by blocks.
 *
 * A raster lives inside a block more often than not: a title block or a
 * legends block holds the consultant logos, and the sheet or the model places
 * that block once. When block references are kept (the editor's open path) the
 * images never become entities of their own, so a scan of the entity list found
 * none and IMAGELIST answered "this drawing references no raster images" on a
 * drawing that references four - while the same drawing's paper layout, which
 * is expanded, named them. This walks the inserts instead of trusting the
 * top-level list.
 */
import type { DxfBlockDef, DxfEntity } from "./dxf-types";

export interface RasterReference {
  /** The path as the drawing wrote it; empty when the record carries none. */
  file: string;
  /** The block the reference was reached through, when it came from one. */
  via?: string;
}

const MAX_DEPTH = 8;

function imagesOf(entities: DxfEntity[] | undefined, out: RasterReference[], via: string | undefined): void {
  for (const e of entities ?? []) {
    if (!e) continue;
    if (e.type === "IMAGE") {
      out.push({ file: (e.file ?? "").trim(), ...(via ? { via } : {}) });
    }
  }
}

function walk(
  entities: DxfEntity[] | undefined,
  blocks: Record<string, DxfBlockDef> | undefined,
  out: RasterReference[],
  depth: number,
  via: string | undefined,
  seen: Set<string>,
): void {
  if (depth > MAX_DEPTH) return;
  for (const e of entities ?? []) {
    if (!e) continue;
    if (e.type === "IMAGE") {
      out.push({ file: (e.file ?? "").trim(), ...(via ? { via } : {}) });
      continue;
    }
    if (e.type !== "INSERT") continue;
    const name = String(e.name ?? "");
    if (!name || seen.has(name)) continue; // a block that inserts itself must not loop
    const blk = blocks?.[name];
    if (!blk) continue;
    seen.add(name);
    imagesOf(blk.entities, out, name);
    walk(blk.entities, blocks, out, depth + 1, name, seen);
    seen.delete(name);
  }
}

/**
 * Every raster the drawing references from the given space, in the order it is
 * reached, with duplicates by path removed. A reference with no path is kept:
 * the drawing points at an image but not at which file, which is a different
 * thing from pointing at nothing.
 */
export function rasterReferences(
  entities: DxfEntity[] | undefined,
  blocks: Record<string, DxfBlockDef> | undefined,
): RasterReference[] {
  const out: RasterReference[] = [];
  walk(entities, blocks, out, 0, undefined, new Set<string>());
  const seen = new Set<string>();
  const unique: RasterReference[] = [];
  for (const r of out) {
    const key = r.file.toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    unique.push(r);
  }
  return unique;
}
