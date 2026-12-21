/**
 * Revision history — every revision the project has recorded, newest first.
 *
 * Revisions are written (the drawing register records one per sheet, and the
 * register bumps labels) but there was no view of them: a documentation lead
 * could not see the sequence, who issued and approved each one, which sheets
 * it covered, or how many elements changed. This is that view.
 *
 * Pure and DOM-free in the summary half so the ordering and the wording are
 * testable; the panel half only draws what the summary returns.
 */
import type { RevisionRecord, RevisionStatus } from "./model";

export interface RevisionSheetRef {
  id: string;
  /** "A-101 Site plan", or the id when the sheet is gone. */
  label: string;
}

export interface RevisionRow {
  id: string;
  label: string;
  date: string;
  description: string;
  status: RevisionStatus;
  sheets: RevisionSheetRef[];
  issuedBy: string;
  issuedTo: string;
  checkedBy: string;
  approvedBy: string;
  /** How many elements the record says this revision changed. */
  elements: number;
  /** Hidden records are kept but not drawn by default. */
  visible: boolean;
}

export interface RevisionHistory {
  rows: RevisionRow[];
  /** Records hidden with `visible: false`, counted so nothing silently vanishes. */
  hiddenCount: number;
  /** Labels in order of sequence, e.g. ["Rev A", "Rev B"]. */
  sequence: string[];
}

const STATUS_ORDER: RevisionStatus[] = [
  "as-built",
  "issued-for-construction",
  "for-approval",
  "for-review",
  "draft",
  "superseded",
];

function clean(s: unknown): string {
  return String(s ?? "").trim();
}

/**
 * Build the history. Newest first by sequence, then by date, so a project that
 * records revisions out of order still reads chronologically.
 */
export function summarizeRevisions(
  records: readonly RevisionRecord[],
  sheets: readonly { id: string; number: string; name: string }[] = [],
  opts: { includeHidden?: boolean } = {},
): RevisionHistory {
  const sheetLabel = new Map<string, string>();
  for (const s of sheets) {
    const number = clean(s.number);
    const name = clean(s.name);
    sheetLabel.set(s.id, number && name ? `${number} ${name}` : number || name || s.id);
  }

  const visible = records.filter((r) => r.visible !== false);
  const hiddenCount = records.length - visible.length;
  const use = opts.includeHidden ? records.slice() : visible;

  const seqOf = new Map<string, number>();
  for (const r of records) seqOf.set(r.id, r.sequence ?? 0);

  const rows: RevisionRow[] = use
    .map((r) => ({
      id: r.id,
      label: clean(r.sequenceLabel) || `Rev ${r.sequence ?? "?"}`,
      date: clean(r.date),
      description: clean(r.description),
      status: r.status ?? "draft",
      sheets: (r.sheetIds ?? []).map((id) => ({ id, label: sheetLabel.get(id) ?? id })),
      issuedBy: clean(r.issuedBy),
      issuedTo: clean(r.issuedTo),
      checkedBy: clean(r.checkedBy),
      approvedBy: clean(r.approvedBy),
      elements: (r.elementIds ?? []).length,
      visible: r.visible !== false,
    }))
    .sort((a, b) => {
      const sa = seqOf.get(a.id) ?? 0;
      const sb = seqOf.get(b.id) ?? 0;
      if (sa !== sb) return sb - sa;
      return b.date.localeCompare(a.date);
    });

  const sequence = visible
    .slice()
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
    .map((r) => clean(r.sequenceLabel) || `Rev ${r.sequence ?? "?"}`);

  return { rows, hiddenCount, sequence };
}

/** One line per revision: "Rev B — 2026-12-07 — issued-for-construction — A-101 Site plan (12 elements)". */
export function describeRevision(row: RevisionRow): string {
  const sheets = row.sheets.length ? row.sheets.map((s) => s.label).join(", ") : "project-wide";
  const elements = row.elements ? `, ${row.elements} element${row.elements === 1 ? "" : "s"}` : "";
  const who = [
    row.issuedTo && `issued to ${row.issuedTo}`,
    row.issuedBy && `issued by ${row.issuedBy}`,
    row.checkedBy && `checked by ${row.checkedBy}`,
    row.approvedBy && `approved by ${row.approvedBy}`,
  ]
    .filter(Boolean)
    .join(", ");
  const head = `${row.label} — ${row.date || "no date"} — ${row.status} — ${sheets}${elements}`;
  return who ? `${head} — ${who}` : head;
}

/** The whole history as text, for the panel body and its Copy button. */
export function formatRevisionHistory(history: RevisionHistory): string {
  if (!history.rows.length) {
    return "No revision has been recorded yet. The drawing register records one when a sheet is issued.";
  }
  const head = `${history.rows.length} revision${history.rows.length === 1 ? "" : "s"} on record`;
  const seq = history.sequence.length ? ` — sequence: ${history.sequence.join(" → ")}` : "";
  const body = history.rows.map((r) => `• ${describeRevision(r)}${r.description ? `\n    ${r.description}` : ""}`).join("\n");
  const hidden = history.hiddenCount ? `\n\n${history.hiddenCount} hidden revision${history.hiddenCount === 1 ? "" : "s"} not shown.` : "";
  return `${head}${seq}\n\n${body}${hidden}`;
}

/** Status order used by the panel's legend, most final first. */
export const REVISION_STATUS_ORDER = STATUS_ORDER;
