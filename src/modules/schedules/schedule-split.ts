/**
 * Schedule splitting (Batch 7 Wave 4, audit 67/69) — pure row slicing.
 *
 * A placed schedule too tall for one viewport splits into parts, each
 * part its own kind:"schedule" view carrying
 * schedule.part {index, count, start, rowsPerPart} (views/types.ts).
 * The slice is taken from the CURRENT run at render time, so editing
 * the definition or the model reflows every part; a part whose start
 * is past the end of a shrunken run prints an honest placeholder.
 *
 * Slicing rules, stated in the Split dialog:
 *  - parts are counted in DATA rows (group headers, subtotal footers
 *    and embedded sub-rows ride along with their data rows);
 *  - embedded rows stay with their parent;
 *  - a group subtotal footer that immediately follows a part's last
 *    data row is pulled into that part (it closes the group the
 *    part just printed);
 *  - when a part starts mid-group, the group header row(s) for the
 *    first data row's group path are repeated at the part start,
 *    marked "(continued)" — the reader is never left guessing which
 *    group a continuation belongs to;
 *  - grand totals print on the last part only (the layout caller
 *    enforces this via showTotals).
 */
import type { ScheduleDefinition, ScheduleRow } from "./schedule-types";

export interface SchedulePartSpec {
  /** 1-based part number. */
  index: number;
  /** Total parts at split time. */
  count: number;
  /** Data-row offset of this part's first row. */
  start: number;
  rowsPerPart: number;
}

export function isDataRow(row: ScheduleRow): boolean {
  return !row.subtotal && !row.embedded;
}

export function countDataRows(rows: readonly ScheduleRow[]): number {
  return rows.filter(isDataRow).length;
}

/**
 * Plan a split: either an explicit rows-per-part or a part count
 * (rows per part derived, last part takes the remainder). Returns
 * the part specs, or a refusal reason — splitting into one part or
 * past the row count is refused honestly, not silently clamped.
 */
export function planScheduleSplit(
  dataRows: number,
  opts: { rowsPerPart?: number; parts?: number },
): { ok: true; parts: SchedulePartSpec[] } | { ok: false; reason: string } {
  if (!Number.isFinite(dataRows) || dataRows < 2) {
    return { ok: false, reason: `This schedule has ${Math.max(0, dataRows)} data row(s) — there is nothing to split.` };
  }
  let rowsPerPart: number;
  if (opts.rowsPerPart !== undefined) {
    rowsPerPart = Math.floor(opts.rowsPerPart);
    if (!Number.isFinite(rowsPerPart) || rowsPerPart < 1) {
      return { ok: false, reason: "Rows per part must be at least 1." };
    }
    if (rowsPerPart >= dataRows) {
      return { ok: false, reason: `${rowsPerPart} rows per part covers all ${dataRows} rows — that is one part, not a split.` };
    }
  } else {
    const parts = Math.floor(opts.parts ?? 0);
    if (!Number.isFinite(parts) || parts < 2) {
      return { ok: false, reason: "Split into at least 2 parts." };
    }
    if (parts > dataRows) {
      return { ok: false, reason: `Cannot split ${dataRows} rows into ${parts} parts — a part would be empty.` };
    }
    rowsPerPart = Math.ceil(dataRows / parts);
  }
  const count = Math.ceil(dataRows / rowsPerPart);
  const parts: SchedulePartSpec[] = [];
  for (let i = 0; i < count; i++) {
    parts.push({ index: i + 1, count, start: i * rowsPerPart, rowsPerPart });
  }
  return { ok: true, parts };
}

/** "Name (2 of 3)" — every part is titled, first included. */
export function schedulePartTitle(name: string, part: SchedulePartSpec): string {
  return `${name} (${part.index} of ${part.count})`;
}

function isGroupHeader(row: ScheduleRow): boolean {
  return !!row.subtotal && !row.subtotalValues;
}

function isGroupFooter(row: ScheduleRow): boolean {
  return !!row.subtotal && !!row.subtotalValues;
}

/**
 * The display rows for one part of a run. `defn` supplies the
 * grouping levels for repeated "(continued)" headers. An empty
 * result means the run no longer reaches this part (the caller
 * prints the honest placeholder).
 */
export function sliceSchedulePart(
  defn: Pick<ScheduleDefinition, "grouping">,
  rows: readonly ScheduleRow[],
  part: SchedulePartSpec,
): ScheduleRow[] {
  // Locate the first data row of this part.
  let dataSeen = 0;
  let firstIdx = -1;
  let firstData: ScheduleRow | null = null;
  for (let i = 0; i < rows.length; i++) {
    if (!isDataRow(rows[i])) continue;
    if (dataSeen === part.start) {
      firstIdx = i;
      firstData = rows[i];
      break;
    }
    dataSeen++;
  }
  if (!firstData || firstIdx < 0) return [];

  const out: ScheduleRow[] = [];
  // Group headers directly preceding the first data row belong to
  // this part as printed (the part starts exactly at a group start).
  const leadingHeaders: ScheduleRow[] = [];
  for (let i = firstIdx - 1; i >= 0 && isGroupHeader(rows[i]); i--) {
    leadingHeaders.unshift(rows[i]);
  }
  out.push(...leadingHeaders);

  let inPart = 0;
  for (let i = firstIdx; i < rows.length; i++) {
    const row = rows[i];
    if (isDataRow(row)) {
      if (inPart >= part.rowsPerPart) break;
      out.push(row);
      inPart++;
      continue;
    }
    if (row.embedded) {
      // Embedded rows stay with their parent.
      const last = out[out.length - 1];
      if (last && (isDataRow(last) || last.embedded)) out.push(row);
      continue;
    }
    if (isGroupFooter(row)) {
      // A footer closing a group whose data this part printed rides
      // along — including directly after the part's last data row
      // (the loop breaks on the NEXT data row, so trailing footers
      // are still seen here).
      out.push(row);
      continue;
    }
    if (isGroupHeader(row)) {
      // A header for a group starting inside this part prints here,
      // unless the part is already full (the next part repeats it
      // as "(continued)" only when it starts mid-group; at a clean
      // group start the original header leads that part instead).
      if (inPart < part.rowsPerPart) out.push(row);
      continue;
    }
  }

  // Repeat group headers when the part starts mid-group: levels of
  // the first data row's group path not already led by an original
  // header get a "(continued)" header.
  const levels = defn.grouping ?? [];
  const path = firstData.groupPath ?? [];
  if (levels.length && path.length) {
    const covered = new Set(leadingHeaders.map((h) => h.depth ?? 0));
    const headers: ScheduleRow[] = [];
    for (let lvl = 0; lvl < Math.min(levels.length, path.length); lvl++) {
      if (levels[lvl].header === false || covered.has(lvl)) continue;
      headers.push({
        id: `group-continued:${path.slice(0, lvl + 1).join("|")}`,
        source: "mixed",
        values: { [levels[lvl].key]: `${path[lvl]} (continued)` },
        groupPath: path.slice(0, lvl + 1),
        depth: lvl,
        subtotal: true,
      });
    }
    out.splice(leadingHeaders.length, 0, ...headers);
  }
  return out;
}
