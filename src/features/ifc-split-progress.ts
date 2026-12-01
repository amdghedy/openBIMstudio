/**
 * Overall-progress mapping for the in-browser IFC split path
 * (`convertIfcToFragSplit` in `importer.ts`).
 *
 * The splitter (`modules/ifc-semantics/ifc-splitter.ts`) reports four kinds of
 * progress: indexing the STEP instance table, assembling part bytes, the
 * relationship pass, and each part becoming ready. Until this module existed,
 * the importer forwarded only the "indexing" events, so the import row sat at
 * "indexing entities… 100%" for the whole assembly and relationship pass. On a
 * large model that pass is minutes long, and the frozen row is indistinguishable
 * from a hung conversion — measured on the live site with a 150 MB / 80,000-
 * product IFC, the row read "indexing entities… 100%" for more than five
 * minutes with no further update.
 *
 * The bands below keep the bar monotone across the whole split: indexing
 * 8→20, part assembly pinned at 20 (the phase label carries the part number),
 * the relationship pass 20→30, and part conversion 30→98.
 */

export interface SplitProgressLike {
  /** 0..1 within the reported phase. */
  frac: number;
  /** Splitter phase text, e.g. "indexing", "assembling part 3", "relationships". */
  phase: string;
}

export interface SplitProgressStep {
  /** Overall import progress, 0..100. */
  pct: number;
  /** Row label shown to the user. */
  label: string;
}

const INDEX_FROM = 8;
const INDEX_TO = 20;
const ASSEMBLE_AT = 20;
const REL_FROM = 20;
const REL_TO = 30;
const PARTS_FROM = 30;
const PARTS_TO = 98;

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const band = (from: number, to: number, frac: number): number => Math.round(from + (to - from) * clamp01(frac));
const pct100 = (frac: number): number => Math.round(clamp01(frac) * 100);

/**
 * Map one splitter progress event onto the import task's overall bar + label.
 *
 * `convertedParts` is how many parts have already been handed to web-ifc;
 * `estParts` is the byte-budget estimate used for the bar. The bar never
 * exceeds 98 here — the caller reports 100 only when the split is finished.
 */
export function describeSplitProgress(
  p: SplitProgressLike,
  convertedParts: number,
  estParts: number,
): SplitProgressStep {
  const frac = clamp01(p.frac);
  if (p.phase === "indexing") {
    return { pct: band(INDEX_FROM, INDEX_TO, frac), label: `indexing entities… ${pct100(frac)}%` };
  }
  if (p.phase.startsWith("assembling")) {
    // Part assembly walks every product once; the part number in the phase
    // text is the useful signal, so the bar holds and the label moves.
    return { pct: ASSEMBLE_AT, label: p.phase };
  }
  if (p.phase === "relationships") {
    return { pct: band(REL_FROM, REL_TO, frac), label: `linking relationships… ${pct100(frac)}%` };
  }
  const total = Math.max(1, estParts, convertedParts + 1);
  return { pct: band(PARTS_FROM, PARTS_TO, convertedParts / total), label: p.phase };
}
