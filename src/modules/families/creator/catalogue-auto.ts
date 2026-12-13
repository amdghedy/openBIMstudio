/**
 * catalogue-auto.ts
 *
 * Free family creator: read an ordinary catalogue size table without a hand-written profile.
 *
 * The shape looked for is the common one. A header line names the size columns, then one line per
 * dimension starts with a row label (W, D, H, A, B ... or a model number like "601,602 & 603")
 * followed by one value per column. A value is a number, a fraction ("1-1/2"), a number with its
 * other-unit equivalent in brackets ("6-7/16 (164)"), or "x" (the sheet gives no value there).
 *
 * Real sheets are not tidy, so two things are deliberately loose:
 *  - Rows are found by how many values they carry, not by sitting next to each other. A page that
 *    prints a second column of notes beside the table puts other lines between the rows; those lines
 *    are simply not rows, and the table still holds together.
 *  - The row label may be several words ("System Connection (150#)"), and a row may carry notes
 *    after its values ("E 21.4 ... (BacNET, LONWorks Optional)"). The values are the longest run of
 *    value-shaped tokens on the line; everything before it is the label.
 *
 * Three rules hold everywhere in this file:
 *  - Nothing is invented. A cell is a number printed in the text, or null for "x". A column that
 *    lacks a mapped value is left out with the reason.
 *  - Nothing is picked for the person: not a table, not which row is width, depth or height, not a
 *    column, not the unit. The unit found in the text is only a suggestion; the mapping carries it.
 *  - Every value keeps its page and line (1-based) and the exact line text, for the Sources view.
 *
 * Pure: no DOM, no store, no network.
 */
import { validateSpec, type ProductSpec } from "./build";

export type Unit = "in" | "mm" | "cm";

/** Metres per unit, for the caller that turns a stated unit into a mapping. */
export const METRES_PER_UNIT: Record<Unit, number> = { in: 0.0254, mm: 0.001, cm: 0.01 };

export interface UnitHint { unit: Unit; page: number; line: number; text: string }

export interface TableCandidate {
  /** Stable for one text: header page, header line and first row line. */
  id: string;
  /** Page and line (1-based) of the header line. */
  page: number;
  line: number;
  headerText: string;
  /** One label per size column, as printed. */
  labels: string[];
  /** Row labels in the order they appear. A label that appears twice stays twice, so readTable can refuse it. */
  rowKeys: string[];
  /** Line (1-based, same page) of the first row. */
  firstRowLine: number;
  /** The unit the text near the table suggests, or null when it names none or names more than one. A suggestion only. */
  unit: Unit | null;
  /** Every unit word seen near the table, with where. */
  unitHints: UnitHint[];
}

export interface TableCell { value: number | null; page: number; line: number; text: string }
export interface TableColumn { id: string; label: string; cells: Record<string, TableCell> }

export interface ReadTable {
  ok: boolean;
  reason?: string;
  candidate: TableCandidate;
  /** Every column, in header order, with every row's cell. A cell holds null where the sheet printed "x". */
  columns: TableColumn[];
  rowKeys: string[];
}

export interface TableMapping {
  /** Row labels for overall width, depth and height. Three different rows. */
  widthRow: string; depthRow: string; heightRow: string;
  /** Metres per sheet unit, stated by the person. */
  metresPerUnit: number;
  /** Every spec of one table uses this template. "box" when not given, so the sizes can share one family. */
  templateId?: NonNullable<ProductSpec["templateId"]>;
  /** The family name. "Product" when not given. */
  namePrefix?: string;
}

export interface TableSizeEntry { spec: ProductSpec; label: string; columnId: string }
export interface TableSizesResult {
  ok: boolean;
  reason?: string;
  specs: TableSizeEntry[];
  skipped: Array<{ columnId: string; reason: string }>;
}

const NUM = "\\d+(?:\\.\\d+)?";
const FRAC = "\\d+(?:-\\d+\\/\\d+|\\/\\d+)";
/** A value as printed: a number or a fraction, an optional inch mark, and an optional other-unit value in brackets. */
const CELL_RE = new RegExp(`^(?:${NUM}|${FRAC})(?:["\u201d])?(?:\\s*\\(${NUM}\\))?$`);
const BRACKETED = new RegExp(`^\\(${NUM}\\)$`);
const isX = (s: string) => s === "x" || s === "X" || s === "-" || s === "\u2013";
const isCell = (s: string) => CELL_RE.test(s) || isX(s);
const UNIT_WORDS = new Set(["in", "inch", "inches", "mm", "cm", "m", "ft"]);

/** The number a cell prints, in the sheet's own unit. Null for "x" or a dash. Fractions are added up. */
export function cellValue(tok: string): number | null {
  const t = tok.trim();
  if (!t || isX(t)) return null;
  const bare = t.replace(/\s*\([^)]*\)\s*$/, "").replace(/["\u201d]$/, "");
  if (new RegExp(`^${NUM}$`).test(bare)) return Number(bare);
  const mixed = bare.match(/^(\d+)-(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const plain = bare.match(/^(\d+)\/(\d+)$/);
  if (plain) return Number(plain[1]) / Number(plain[2]);
  return null;
}

interface Row { label: string; cells: string[]; idx: number; text: string }

/**
 * The row on one line, or null. The values are the longest run of value-shaped tokens; the label is
 * whatever precedes it, up to four words. A bracketed number directly after a value belongs to that
 * value ("6-7/16 (164)" is one cell), and free text after the run is a note, not part of the row.
 */
export function parseRow(text: string): Row | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const raw = trimmed.split(/\s+/);
  const tok: string[] = [];
  for (const t of raw) {
    if (BRACKETED.test(t) && tok.length && isCell(tok[tok.length - 1])) tok[tok.length - 1] = `${tok[tok.length - 1]} ${t}`;
    else tok.push(t);
  }
  let bestStart = -1, bestLen = 0, runStart = -1;
  for (let i = 0; i <= tok.length; i++) {
    if (i < tok.length && isCell(tok[i])) { if (runStart < 0) runStart = i; continue; }
    if (runStart >= 0) {
      const len = i - runStart;
      if (len > bestLen) { bestLen = len; bestStart = runStart; }
      runStart = -1;
    }
  }
  if (bestLen < 2 || bestStart < 1) return null;
  const label = tok.slice(0, bestStart).join(" ");
  if (!label || label.split(/\s+/).length > 4) return null;
  return { label, cells: tok.slice(bestStart, bestStart + bestLen), idx: -1, text: trimmed };
}

interface Block { page: number; lines: string[]; n: number; rows: Row[] }

/** How many lines a table's rows may be apart and still belong to one table (a page with a second column of notes puts text between them). */
const ROW_GAP = 6;

/** Tables: rows of the same width on one page, up to ROW_GAP lines apart, two rows or more. */
function blocks(pages: string[]): Block[] {
  const out: Block[] = [];
  pages.forEach((pg, p) => {
    const lines = String(pg ?? "").split(/\r?\n/);
    let cur: Block | null = null;
    lines.forEach((raw, idx) => {
      const text = raw.trim();
      if (!text) return;
      const row = parseRow(text);
      if (row) {
        row.idx = idx;
        if (cur && row.cells.length === cur.n && idx - cur.rows[cur.rows.length - 1].idx <= ROW_GAP) { cur.rows.push(row); return; }
        // A line of a different width inside the gap belongs to something else on the page (a note, a
        // second table): it is skipped, and the table it interrupts carries on.
        if (cur && idx - cur.rows[cur.rows.length - 1].idx <= ROW_GAP) return;
        if (cur && cur.rows.length >= 2) out.push(cur);
        cur = { page: p + 1, lines, n: row.cells.length, rows: [row] };
        return;
      }
      if (cur && idx - cur.rows[cur.rows.length - 1].idx > ROW_GAP) {
        if (cur.rows.length >= 2) out.push(cur);
        cur = null;
      }
    });
    if (cur && (cur as Block).rows.length >= 2) out.push(cur);
  });
  return out;
}

const unitsIn = (text: string): Unit[] => {
  const u: Unit[] = [];
  if (/\bmm\b|\bmillimet(?:re|er)s?\b/i.test(text)) u.push("mm");
  if (/\bcm\b|\bcentimet(?:re|er)s?\b/i.test(text)) u.push("cm");
  if (/\binch(?:es)?\b|\(\s*in\s*\)|\[\s*in\s*\]|\bin\.(?!\w)/i.test(text)) u.push("in");
  return u;
};

/**
 * Header lines that could name the columns of a block: the two non-blank lines above it that are not
 * rows themselves. Row lines between the header and the first row are skipped rather than ending the
 * search, because a page that prints a second column beside the table puts its lines in between.
 * A header carries the N column labels, plus at most one leading word ("Model", "Size").
 */
function headerLines(b: Block): number[] {
  const out: number[] = [];
  let seen = 0;
  let scanned = 0;
  for (let i = b.rows[0].idx - 1; i >= 0 && seen < 2 && scanned < 8; i--, scanned++) {
    const text = b.lines[i].trim();
    if (!text) continue;
    if (parseRow(text)) continue;
    seen++;
    const tok = text.split(/\s+/);
    if (tok.length < b.n || tok.length > b.n + 1) continue;
    const labels = tok.slice(tok.length - b.n);
    // "Values in mm" is a note, not a header: unit words are never size labels.
    if (labels.every((l) => UNIT_WORDS.has(l.toLowerCase()))) continue;
    // A line whose last words are values is a row, not a header.
    if (labels.every((l) => isCell(l))) continue;
    out.push(i);
  }
  return out;
}

/**
 * Every table candidate in the pages: a header line with two or more labels above two or more rows.
 * When two lines above the rows could both be the header, both are listed, nearest first, and the
 * person chooses. The unit is a suggestion read from the text near the table, never applied.
 */
export function findTables(pages: string[]): TableCandidate[] {
  const out: TableCandidate[] = [];
  if (!Array.isArray(pages)) return out;
  for (const b of blocks(pages)) {
    if (b.n < 2) continue;
    const last = b.rows[b.rows.length - 1].idx;
    for (const h of headerLines(b)) {
      const headerText = b.lines[h].trim();
      const tok = headerText.split(/\s+/);
      const hints: UnitHint[] = [];
      for (let i = Math.max(0, h - 2); i <= Math.min(b.lines.length - 1, last + 2); i++) {
        for (const unit of unitsIn(b.lines[i])) hints.push({ unit, page: b.page, line: i + 1, text: b.lines[i].trim() });
      }
      const distinct = [...new Set(hints.map((x) => x.unit))];
      out.push({
        id: `p${b.page}-h${h + 1}-r${b.rows[0].idx + 1}`,
        page: b.page, line: h + 1, headerText,
        labels: tok.slice(tok.length - b.n),
        rowKeys: b.rows.map((r) => r.label),
        firstRowLine: b.rows[0].idx + 1,
        unit: distinct.length === 1 ? distinct[0] : null,
        unitHints: hints,
      });
    }
  }
  return out;
}

/**
 * Every row's value for every column of one candidate, each with its page, line and line text.
 * Refuses (ok false, with the reason) when the text no longer matches the candidate, or when a row
 * label appears twice, since then no row could be told apart.
 */
export function readTable(pages: string[], candidate: TableCandidate): ReadTable {
  const fail = (reason: string): ReadTable => ({ ok: false, reason, candidate, columns: [], rowKeys: [] });
  const b = blocks(pages).find((x) => x.page === candidate.page && x.rows[0].idx + 1 === candidate.firstRowLine);
  if (!b) return fail(`The table at page ${candidate.page}, line ${candidate.line} is not in the text any more.`);
  const header = (b.lines[candidate.line - 1] ?? "").trim();
  if (header !== candidate.headerText) return fail(`The header at page ${candidate.page}, line ${candidate.line} changed.`);
  const seen = new Set<string>();
  for (const r of b.rows) {
    if (seen.has(r.label)) return fail(`Row ${r.label} appears twice in the table, so its values cannot be told apart.`);
    seen.add(r.label);
  }
  const ids = new Set<string>();
  const columns: TableColumn[] = candidate.labels.map((label, c) => {
    let id = label;
    for (let k = 2; ids.has(id); k++) id = `${label}#${k}`;
    ids.add(id);
    const cells: Record<string, TableCell> = {};
    for (const r of b.rows) cells[r.label] = { value: cellValue(r.cells[c] ?? ""), page: b.page, line: r.idx + 1, text: r.text };
    return { id, label, cells };
  });
  return { ok: true, candidate, columns, rowKeys: b.rows.map((r) => r.label) };
}

/**
 * One ProductSpec per column, from the three rows the person mapped to Width, Depth and Height and the
 * unit the person stated. A column with no number in one of those rows ("x") is left out, with the reason,
 * and so is one that fails validateSpec or repeats an earlier type name. All specs share one template and one
 * family name, so they can go to buildFamilyFromSpecs together. Each spec's sources carry page, line and text.
 */
export function specsFromTable(table: ReadTable, mapping: TableMapping): TableSizesResult {
  const none = (reason: string): TableSizesResult => ({ ok: false, reason, specs: [], skipped: [] });
  if (!table.ok) return none(table.reason ?? "Table not read");
  const mpu = mapping.metresPerUnit;
  if (typeof mpu !== "number" || !Number.isFinite(mpu) || mpu <= 0) return none("The unit of the table is not stated.");
  const rows = [["Width", mapping.widthRow], ["Depth", mapping.depthRow], ["Height", mapping.heightRow]] as const;
  for (const [what, key] of rows) if (!table.rowKeys.includes(key)) return none(`Row ${key || "(none)"} for ${what} is not in the table.`);
  if (new Set(rows.map((r) => r[1])).size !== 3) return none("Width, depth and height need three different rows.");
  const familyName = mapping.namePrefix?.trim() || "Product";
  const templateId = mapping.templateId ?? "box";
  const specs: TableSizeEntry[] = [];
  const skipped: TableSizesResult["skipped"] = [];
  const taken = new Map<string, string>();
  for (const col of table.columns) {
    const sources: NonNullable<ProductSpec["sources"]> = [];
    const m: Record<string, number> = {};
    let why = "";
    for (const [what, key] of rows) {
      const cell = col.cells[key];
      if (!cell || cell.value === null) { why = `Row ${key} (${what}) has no value for ${col.label}`; break; }
      m[what] = cell.value * mpu;
      sources.push({ label: what, valueM: m[what], page: cell.page, line: cell.line, sourceText: cell.text });
    }
    if (why) { skipped.push({ columnId: col.id, reason: why }); continue; }
    const spec: ProductSpec = { name: familyName, widthM: m.Width, depthM: m.Depth, heightM: m.Height, templateId, sources };
    const problems = validateSpec(spec);
    if (problems.length) { skipped.push({ columnId: col.id, reason: problems.map((p) => `${p.field}: ${p.message}`).join("; ") }); continue; }
    const clash = taken.get(col.label.toLowerCase());
    if (clash) { skipped.push({ columnId: col.id, reason: `Same type name "${col.label}" as ${clash}` }); continue; }
    taken.set(col.label.toLowerCase(), col.id);
    specs.push({ spec, label: col.label, columnId: col.id });
  }
  return { ok: true, specs, skipped };
}

