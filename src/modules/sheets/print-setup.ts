/**
 * Print setup core (Batch 8 Wave 1, audit 70/72) — pure logic for PDF
 * output: file-name tokens, colour conversion, fit/zoom geometry,
 * print range resolution and print-set normalisation.
 *
 * No DOM, no pdf-lib, no store: the sheets store persists the defs in
 * the project document, modules/export/pdf-output.ts applies them to a
 * generated PDF, and the dialogs edit them. Everything here is unit
 * tested directly (tests/batch8-wave1-print.test.cjs).
 */
import type {
  PrintColourMode, PrintSetDef, PrintSettingsDef, SheetDef,
} from "../projects/types";
import { isPaperId, paperSizeMm } from "../../core/paper-sizes";

export type {
  PrintColourMode, PrintOutputMode, PrintRange, PrintFitMode,
  PrintSettingsDef, PrintSetDef,
} from "../projects/types";

export const DEFAULT_FILE_NAME_PATTERN = "{sheetNumber} - {sheetName}";

export const DEFAULT_PRINT_SETTINGS: PrintSettingsDef = {
  outputMode: "combined",
  range: "selected",
  colourMode: "colour",
  fitMode: "sheet",
  zoomPercent: 100,
  paperSize: "A3",
  paperOrientation: "auto",
  fileNamePattern: DEFAULT_FILE_NAME_PATTERN,
  includeCoverSheet: true,
  watermarkText: "",
};

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/** Tolerant normalisation: any stored/foreign value becomes a valid
 *  settings record; unknown fields are dropped, bad values defaulted. */
export function normalizePrintSettings(raw: unknown): PrintSettingsDef {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const zoom = typeof r.zoomPercent === "number" && Number.isFinite(r.zoomPercent)
    ? Math.min(400, Math.max(10, Math.round(r.zoomPercent)))
    : DEFAULT_PRINT_SETTINGS.zoomPercent;
  const pattern = typeof r.fileNamePattern === "string" && r.fileNamePattern.trim()
    ? r.fileNamePattern.trim().slice(0, 200)
    : DEFAULT_FILE_NAME_PATTERN;
  return {
    outputMode: oneOf(r.outputMode, ["combined", "separate"] as const, "combined"),
    range: oneOf(r.range, ["all", "selected", "current"] as const, "selected"),
    colourMode: oneOf(
      r.colourMode, ["colour", "greyscale", "black-and-white"] as const, "colour",
    ),
    fitMode: oneOf(r.fitMode, ["sheet", "fit", "zoom"] as const, "sheet"),
    zoomPercent: zoom,
    paperSize: isPaperId(r.paperSize) ? r.paperSize : DEFAULT_PRINT_SETTINGS.paperSize,
    paperOrientation: oneOf(
      r.paperOrientation, ["auto", "portrait", "landscape"] as const, "auto",
    ),
    fileNamePattern: pattern,
    includeCoverSheet: r.includeCoverSheet !== false,
    watermarkText: typeof r.watermarkText === "string" ? r.watermarkText.slice(0, 80) : "",
  };
}

export function clonePrintSettings(s: PrintSettingsDef): PrintSettingsDef {
  return normalizePrintSettings({ ...s });
}

/** Tolerant print-set normalisation; null when it has no usable identity. */
export function normalizePrintSet(raw: unknown): PrintSetDef | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id ? r.id : null;
  const name = typeof r.name === "string" && r.name.trim() ? r.name.trim() : null;
  if (!id || !name) return null;
  const sheetIds = Array.isArray(r.sheetIds)
    ? [...new Set(r.sheetIds.filter((x): x is string => typeof x === "string" && !!x))]
    : [];
  const now = Date.now();
  return {
    id,
    name: name.slice(0, 120),
    sheetIds,
    settings: normalizePrintSettings(r.settings),
    createdAt: typeof r.createdAt === "number" ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : now,
  };
}

export function clonePrintSet(s: PrintSetDef): PrintSetDef {
  return { ...s, sheetIds: [...s.sheetIds], settings: clonePrintSettings(s.settings) };
}

/** Print-set names are unique case-insensitively (like sheet numbers). */
export function printSetNameTaken(
  sets: PrintSetDef[], name: string, exceptId?: string,
): boolean {
  const key = name.trim().toLowerCase();
  return sets.some((s) => s.id !== exceptId && s.name.trim().toLowerCase() === key);
}

// ── File-name tokens ────────────────────────────────────────────────────

export interface FileNameContext {
  sheetNumber?: string;
  sheetName?: string;
  project?: string;
  projectNumber?: string;
  revision?: string;
  /** ISO date (yyyy-mm-dd); defaults to today at expansion time. */
  date?: string;
  /** 1-based position in the output set. */
  index?: number;
}

export const FILE_NAME_TOKENS = [
  "sheetNumber", "sheetName", "project", "projectNumber",
  "revision", "date", "index",
] as const;

/** Tokens in the pattern that are not recognised (they expand to ""). */
export function unknownFileNameTokens(pattern: string): string[] {
  const known = new Set<string>(FILE_NAME_TOKENS);
  const out: string[] = [];
  for (const m of pattern.matchAll(/\{([^{}]*)\}/g)) {
    const tok = m[1].trim();
    if (!known.has(tok) && !out.includes(tok)) out.push(tok);
  }
  return out;
}

/**
 * Make a string safe as one file name on Windows/macOS/Linux:
 * path separators and reserved characters become "-", runs of
 * whitespace collapse, leading/trailing dots and dashes are trimmed,
 * Windows device names get a suffix, length is capped.
 */
export function sanitizeFileName(name: string): string {
  let s = name
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/[\u0000-\u001f\u007f]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/-{2,}/g, "-")
    .replace(/^[.\-\s]+|[.\-\s]+$/g, "");
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s += "-file";
  if (s.length > 150) s = s.slice(0, 150).replace(/[.\-\s]+$/g, "");
  return s;
}

/**
 * Expand a token pattern for one sheet. Empty token values collapse
 * cleanly (no dangling " -  - "), unknown tokens expand to nothing
 * (unknownFileNameTokens names them for the dialog), and the result
 * is sanitised. Never returns "": falls back to the sheet number,
 * then "sheet".
 */
export function expandFileNamePattern(pattern: string, ctx: FileNameContext): string {
  const values: Record<string, string> = {
    sheetNumber: ctx.sheetNumber ?? "",
    sheetName: ctx.sheetName ?? "",
    project: ctx.project ?? "",
    projectNumber: ctx.projectNumber ?? "",
    revision: ctx.revision ?? "",
    date: ctx.date ?? new Date().toISOString().slice(0, 10),
    index: ctx.index !== undefined ? String(ctx.index) : "",
  };
  let out = pattern.replace(/\{([^{}]*)\}/g, (_m, tok: string) =>
    values[tok.trim()] ?? "");
  // Collapse separators left empty by blank tokens: "A -  - B" → "A - B",
  // "A - " → "A", " - B" → "B", "A__B" → "A_B".
  out = out
    .replace(/\s*-\s*(?=-)/g, "")
    .replace(/_{2,}/g, "_")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-_]+|[\s\-_]+$/g, "");
  const clean = sanitizeFileName(out);
  return clean || sanitizeFileName(ctx.sheetNumber ?? "") || "sheet";
}

/** Expand + guarantee a .pdf extension (pattern may already carry one). */
export function pdfFileName(pattern: string, ctx: FileNameContext): string {
  const base = expandFileNamePattern(pattern, ctx);
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

/** Make a list of file names unique within one delivery ("-2", "-3"…),
 *  compared case-insensitively, extension preserved. */
export function uniqueFileNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const key = name.toLowerCase();
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return name;
    const dot = name.lastIndexOf(".");
    return dot > 0 ? `${name.slice(0, dot)}-${n}${name.slice(dot)}` : `${name}-${n}`;
  });
}

// ── Colour conversion ───────────────────────────────────────────────────

/** Rec. 601 luma — the same weights CAD grayscale plotting uses. */
export function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Convert one RGB colour (0–1) for a print colour mode. */
export function convertRgb(
  r: number, g: number, b: number, mode: PrintColourMode,
): [number, number, number] {
  if (mode === "colour") return [r, g, b];
  const lum = luminance(r, g, b);
  if (mode === "greyscale") return [lum, lum, lum];
  // Black-and-white: light ink/paper tints go white, everything else
  // prints solid black (Revit's B&W behaviour for linework).
  const v = lum > 0.5 ? 1 : 0;
  return [v, v, v];
}

const fmt = (n: number): string => {
  const s = Math.min(1, Math.max(0, n)).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  return s === "" || s === "-0" ? "0" : s;
};

/**
 * Convert every vector colour operator in a PDF content stream:
 * `r g b rg/RG`, `g g/G`, `c m y k k/K`. Literal strings `(…)`,
 * hex strings `<…>` are passed through untouched, so text that
 * merely looks like an operator is never
 * rewritten. Raster image XObjects are not touched (named limitation:
 * logos/photos keep their colours — vector ink converts).
 */
export function convertContentStreamColours(
  content: string, mode: PrintColourMode,
): string {
  if (mode === "colour") return content;
  const grey = (r: number, g: number, b: number, stroke: boolean): string => {
    const [v] = convertRgb(r, g, b, mode);
    return `${fmt(v)} ${stroke ? "G" : "g"}`;
  };
  let out = "";
  let i = 0;
  const n = content.length;
  // Colour operators are matched only in operator position: a run of
  // numbers followed by the operator, bounded by whitespace/start.
  const opRe = /(-?\d*\.?\d+)(?:\s+(-?\d*\.?\d+))?(?:\s+(-?\d*\.?\d+))?(?:\s+(-?\d*\.?\d+))?\s+(rg|RG|g|G|k|K)(?=[\s\]<>\/]|$)/y;
  while (i < n) {
    const ch = content[i];
    if (ch === "(") {
      // Literal string: copy verbatim (balanced, backslash-escaped).
      let depth = 0;
      let j = i;
      while (j < n) {
        const c = content[j];
        if (c === "\\") { j += 2; continue; }
        if (c === "(") depth++;
        else if (c === ")") { depth--; if (depth === 0) { j++; break; } }
        j++;
      }
      out += content.slice(i, j);
      i = j;
      continue;
    }
    if (ch === "<" && content[i + 1] !== "<") {
      const end = content.indexOf(">", i);
      const j = end === -1 ? n : end + 1;
      out += content.slice(i, j);
      i = j;
      continue;
    }
    if ((i === 0 || /\s/.test(content[i - 1])) && /[-\d.]/.test(ch)) {
      opRe.lastIndex = i;
      const m = opRe.exec(content);
      if (m) {
        const nums = [m[1], m[2], m[3], m[4]]
          .filter((x) => x !== undefined).map(Number);
        const op = m[5];
        if ((op === "rg" || op === "RG") && nums.length === 3) {
          out += grey(nums[0], nums[1], nums[2], op === "RG");
          i += m[0].length;
          continue;
        }
        if ((op === "g" || op === "G") && nums.length === 1) {
          out += grey(nums[0], nums[0], nums[0], op === "G");
          i += m[0].length;
          continue;
        }
        if ((op === "k" || op === "K") && nums.length === 4) {
          const [c, mg, y, k] = nums;
          out += grey(
            (1 - c) * (1 - k), (1 - mg) * (1 - k), (1 - y) * (1 - k),
            op === "K",
          );
          i += m[0].length;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

// ── Fit / zoom geometry ─────────────────────────────────────────────────

export interface PrintPageTransform {
  /** Output page size, mm. */
  pageWmm: number;
  pageHmm: number;
  /** Uniform content scale (1 = sheet at true size). */
  scale: number;
  /** Content origin offset on the output page, mm (bottom-up). */
  txMm: number;
  tyMm: number;
}

/** Margin kept around fitted content, mm. */
export const PRINT_FIT_MARGIN_MM = 5;

/**
 * Where one sheet lands on its output page for the given settings.
 * "sheet": true size on its own paper. "zoom": scaled by zoomPercent,
 * centred on its own paper (over-100% crops symmetrically, as a
 * printer zoom does). "fit": whole sheet fitted inside the target
 * paper (orientation auto = follow the sheet), centred with margin.
 */
export function printPageTransform(
  settings: PrintSettingsDef, sheetMm: { w: number; h: number },
): PrintPageTransform {
  if (settings.fitMode === "zoom") {
    const scale = settings.zoomPercent / 100;
    return {
      pageWmm: sheetMm.w, pageHmm: sheetMm.h, scale,
      txMm: (sheetMm.w - sheetMm.w * scale) / 2,
      tyMm: (sheetMm.h - sheetMm.h * scale) / 2,
    };
  }
  if (settings.fitMode === "fit") {
    const orientation = settings.paperOrientation === "auto"
      ? (sheetMm.w >= sheetMm.h ? "landscape" : "portrait")
      : settings.paperOrientation;
    const paper = paperSizeMm(settings.paperSize, orientation);
    const availW = Math.max(10, paper.w - PRINT_FIT_MARGIN_MM * 2);
    const availH = Math.max(10, paper.h - PRINT_FIT_MARGIN_MM * 2);
    const scale = Math.min(availW / sheetMm.w, availH / sheetMm.h);
    return {
      pageWmm: paper.w, pageHmm: paper.h, scale,
      txMm: (paper.w - sheetMm.w * scale) / 2,
      tyMm: (paper.h - sheetMm.h * scale) / 2,
    };
  }
  return {
    pageWmm: sheetMm.w, pageHmm: sheetMm.h, scale: 1, txMm: 0, tyMm: 0,
  };
}

// ── Print range ─────────────────────────────────────────────────────────

export interface PrintRangeResult {
  sheets: SheetDef[];
  /** Selected ids that no longer exist (named, never silently dropped). */
  missingIds: string[];
  /** Placeholders excluded by an "all" range (named for the report). */
  skippedPlaceholders: SheetDef[];
}

/**
 * Resolve a print range against the sheet list.
 * - all: every real sheet (placeholders excluded and named, exactly
 *   like Publish All / default batch plot).
 * - selected: the checked sheets in sheet-list order; explicitly
 *   selected placeholders DO print (marked), missing ids are named.
 * - current: the active sheet only (placeholder prints marked; the
 *   caller confirms first).
 */
export function resolvePrintRange(
  range: PrintSettingsDef["range"],
  allSheets: SheetDef[],
  selectedIds: string[],
  currentSheetId: string | null | undefined,
): PrintRangeResult {
  if (range === "all") {
    return {
      sheets: allSheets.filter((s) => !s.placeholder),
      missingIds: [],
      skippedPlaceholders: allSheets.filter((s) => s.placeholder),
    };
  }
  if (range === "current") {
    const sheet = allSheets.find((s) => s.id === currentSheetId);
    return {
      sheets: sheet ? [sheet] : [],
      missingIds: currentSheetId && !sheet ? [currentSheetId] : [],
      skippedPlaceholders: [],
    };
  }
  const wanted = new Set(selectedIds);
  const sheets = allSheets.filter((s) => wanted.has(s.id));
  const found = new Set(sheets.map((s) => s.id));
  return {
    sheets,
    missingIds: selectedIds.filter((id) => !found.has(id)),
    skippedPlaceholders: [],
  };
}
