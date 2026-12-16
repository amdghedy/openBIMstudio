/**
 * Detail catalogue — the built-in detail components as real drawing geometry.
 *
 * The components themselves live in src/modules/detail-components (six symbols
 * in millimetres: brick, block, joint, deck, bolt, angle). This module turns
 * them into ordinary DXF entities on a DETAILS layer — lines plus a name label
 * per component — so the catalogue is something a user can see, select, move,
 * plot and save, not a list in a store nothing draws.
 */
import type { DxfEntity } from "../drawings/dxf-types";
import { BUILTIN_COMPONENTS, type DetailComponent } from "../detail-components/types";

export interface CatalogPlacement {
  component: DetailComponent;
  /** Bottom-left corner of the component in drawing units. */
  at: { x: number; y: number };
}

export interface CatalogOptions {
  /** Layer the geometry lands on. */
  layer?: string;
  /** Gap between components, in drawing units. */
  gap?: number;
  /** Components per row before wrapping. */
  perRow?: number;
  /** Text height for the name labels. */
  textHeight?: number;
}

/** Only well-formed segments survive: a component's line list may carry junk. */
function segments(component: DetailComponent): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (const line of component.lines ?? []) {
    if (!Array.isArray(line) || line.length !== 4) continue;
    if (line.some((v) => typeof v !== "number" || !Number.isFinite(v))) continue;
    out.push(line as [number, number, number, number]);
  }
  return out;
}

/**
 * Lays the components out left to right, wrapping every `perRow`, and returns
 * the geometry plus where each component went. Positions are derived from the
 * component sizes, so a taller symbol pushes the next row down.
 */
export function buildDetailCatalog(
  origin: { x: number; y: number },
  opts: CatalogOptions = {},
  components: DetailComponent[] = BUILTIN_COMPONENTS,
): { entities: DxfEntity[]; placements: CatalogPlacement[]; lines: number; labels: number } {
  const layer = opts.layer ?? "DETAILS";
  const gap = opts.gap ?? 200;
  const perRow = Math.max(1, opts.perRow ?? 3);
  const textHeight = opts.textHeight ?? 25;
  const entities: DxfEntity[] = [];
  const placements: CatalogPlacement[] = [];
  let x = origin.x;
  let y = origin.y;
  let rowHeight = 0;
  let inRow = 0;
  let lineCount = 0;
  let labelCount = 0;
  for (const component of components) {
    if (inRow === perRow) {
      x = origin.x;
      y -= rowHeight + gap;
      rowHeight = 0;
      inRow = 0;
    }
    const at = { x, y };
    placements.push({ component, at });
    for (const [x1, y1, x2, y2] of segments(component)) {
      entities.push({
        type: "LINE", layer,
        start: { x: at.x + x1, y: at.y + y1 },
        end: { x: at.x + x2, y: at.y + y2 },
      });
      lineCount++;
    }
    // The name goes under the symbol, so the catalogue reads as a sheet of details.
    entities.push({
      type: "TEXT", layer,
      position: { x: at.x, y: at.y - textHeight * 1.6 },
      height: textHeight,
      value: component.name,
      align: "left", valign: "top",
    });
    labelCount++;
    rowHeight = Math.max(rowHeight, component.height);
    x += component.width + gap;
    inRow++;
  }
  return { entities, placements, lines: lineCount, labels: labelCount };
}
