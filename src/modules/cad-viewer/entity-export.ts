/**
 * Entity-data export (DATAEXTRACT): one CSV row per entity.
 *
 * The row names the object the user sees, not the entity it is stored as: a
 * hatch is HATCH, a piece of a callout is part of one MULTILEADER, which is how
 * native DATAEXTRACT names them. The handle stays the entity's own, because the
 * export is per entity; only the name in the type column changes.
 */
import type { DxfEntity } from "../drawings/dxf-types";
import { objectTypeOf } from "./compound-objects";

export const ENTITY_CSV_HEADER = "handle,type,layer,color,linetype,lineweight_mm,text,x,y";

/** Quote a cell when it carries a comma, a quote or a newline. */
const esc = (v: string): string => (/[,"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The point a row reports for an entity, or null when it has none. */
function anchorOf(e: DxfEntity): { x: number; y: number } | null {
  if (e.type === "LINE") return e.start ?? null;
  if (e.type === "CIRCLE" || e.type === "ARC") return e.center ?? null;
  if (e.type === "LWPOLYLINE") return e.points[0] ?? null;
  if (e.type === "TEXT" || e.type === "POINT") return e.position ?? null;
  return null;
}

/** One CSV row for one entity. */
export function entityCsvRow(e: DxfEntity): string {
  const anchor = anchorOf(e);
  const cells = [
    String((e as { handle?: string }).handle ?? ""),
    objectTypeOf(e),
    e.layer,
    e.rgb != null ? `#${e.rgb.toString(16).padStart(6, "0").toUpperCase()}` : e.color != null ? `ACI ${e.color}` : "ByLayer",
    e.lineType ?? "ByLayer",
    e.lineweight != null ? String(e.lineweight) : "default",
    e.type === "TEXT" ? e.value : "",
    anchor ? anchor.x.toFixed(4) : "",
    anchor ? anchor.y.toFixed(4) : "",
  ];
  return cells.map((c) => esc(String(c))).join(",");
}
