/**
 * Sheet content fingerprint.
 *
 * A drawing register is only worth issuing if it can tell the difference
 * between "this is the sheet that was signed off" and "this is the sheet that
 * was signed off, then edited". The fingerprint is a stable hash over
 * everything that changes what the sheet draws — paper, titleblock, the
 * viewports with their placement and scale, and the sheet annotations — so a
 * revision record can carry the exact content it covered.
 *
 * Element ids are deliberately left out: they are internal handles that a
 * project load may re-issue, and a sheet whose content is unchanged must not
 * look revised just because a viewport got a new id.
 */
import type { SheetDef } from "../projects/types";

/** FNV-1a over UTF-16 code units — 8 hex chars, deterministic across sessions. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function mm(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

/** The canonical content string a fingerprint is taken over. Exported for tests and diffs. */
export function canonicalSheetContent(sheet: SheetDef): string {
  const viewports = (sheet.viewports ?? [])
    .map((v) =>
      [
        v.viewId ?? "",
        v.viewType ?? "",
        mm(v.x),
        mm(v.y),
        mm(v.width),
        mm(v.height),
        v.scale ?? "",
        v.fitMode ?? "content",
        v.title ?? "",
      ].join("|"),
    )
    .sort()
    .join(";");
  const annotations = (sheet.annotations ?? [])
    // A placed Sheet List table (Wave 3) is generated furniture: its
    // rows are live by construction, so placing/updating it must not
    // stale the cover sheet it sits on (like the revision table).
    .filter((a) => a.kind !== "sheet-list")
    .map((a) => [a.kind ?? "", a.text ?? "", mm(a.x), mm(a.y)].join("|"))
    .sort()
    .join(";");
  return [
    sheet.number ?? "",
    sheet.name ?? "",
    sheet.size ?? "",
    sheet.orientation ?? "",
    sheet.titleblockId ?? "",
    viewports,
    annotations,
  ].join("#");
}

export function fingerprintSheet(sheet: SheetDef): string {
  return fnv1a(canonicalSheetContent(sheet));
}
