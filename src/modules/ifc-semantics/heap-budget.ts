/**
 * Pre-conversion heap budget for IFC → FRAG (P0-09).
 *
 * Before P0-09 the importer buffered a whole IFC, handed it to a
 * single-threaded WASM conversion, and only discovered OOM when the tab
 * crashed — the "browser-safe" ceiling (2,300 MB) was far above what a
 * browser tab can actually convert. This module is the pre-check that
 * runs *before* the WASM call: it estimates how much heap a conversion
 * needs and refuses (fail-closed) when the tab cannot plausibly hold it,
 * pointing at the FRAG-cache / offline-convert path instead.
 *
 * The estimate is a heuristic, stated as one, not a guarantee:
 * - Fixed overhead ~300 MB — measured: a 56 KB fixture grew the heap
 *   by +272 MB (bench/results/browser-after.json), dominated by the
 *   web-ifc WASM reservation and the fragments core, before any real
 *   geometry existed.
 * - Per-MB factor 2× the source file — the source bytes, the FRAG
 *   buffer, and the scene geometry it becomes. After the P0-09
 *   triple-copy fix the FRAG buffer is held once, not three times, so
 *   2× is the post-fix allowance, not a measured rate.
 * - When Chromium exposes `performance.memory.jsHeapSizeLimit` that is
 *   the budget; when it does not (Firefox / Safari) a conservative
 *   2,048 MB budget is used and a refusal still happens — the check
 *   degrades to a warning only when `performance.memory` itself is
 *   absent, in which case there is nothing to measure against.
 *
 * Density term (bench/scale-baseline.md): measured conversion memory is NOT
 * a fixed multiple of source bytes. Three fixtures, measured with the
 * production parser in Node, one process per fixture, peak process RSS
 * (observed range over repeated runs in brackets):
 *   17.6 MiB / 291,566 STEP records   -> 330-357 MB
 *   49.2 MiB / 291,566 records (pad)  -> 427-494 MB   same records, 2.8x bytes
 *   124.8 MiB / 2,003,223 records     -> 944-1,110 MB
 * The same-record padded pair shows bytes matter on their own; the record
 * term is what a byte-only estimate cannot see. Both are kept as a SUM, not
 * a maximum, because the measurements show both moving independently. The
 * fit is weakly constrained by three points and run-to-run variance of up
 * to ~15% (WASM allocation is not deterministic), so the constants are set
 * to cover the UPPER end of the observed range:
 *   ~250 MB fixed + ~4.4 MB per MiB of source + ~0.17 MB per 1,000 records
 * That puts every measured point 3-18% below the estimate: conservative,
 * without runaway overshoot.
 *
 * `estimateConversionHeapMB` is left EXACTLY as it was (fixed + 2x source)
 * so no existing caller changes behaviour. The measured model lives in
 * `estimateConversionAdmissionMB`, which is advisory: it feeds
 * `conversionPressure`, and callers surface it as a warning, never as a
 * refusal. Whether the tighter model should ever gate an import is a
 * decision for a browser-measured follow-up, not for this estimate.
 *
 * This is a conservative ADMISSION ESTIMATE, not a measured browser process
 * ceiling: it comes from the Node WASM parser on one machine with one
 * fixture family, it is not a browser process budget, and
 * `jsHeapSizeLimit` is a JS-heap figure while most of the measured growth is
 * WASM linear memory that the JS heap limit does not describe. Nothing here
 * treats a JS heap limit or `deviceMemory` as real headroom.
 *
 * Dependency-free, so the Node test suites can compile and exercise it
 * directly, like step-preflight.
 */
export const CONVERSION_HEAP_FIXED_OVERHEAD_MB = 300;
/** Heap needed per MB of source IFC, on top of the fixed overhead. */
export const CONVERSION_HEAP_PER_SOURCE_MB = 2;
/** Budget used when the browser does not expose a JS heap limit. */
export const CONVERSION_HEAP_UNKNOWN_LIMIT_MB = 2048;

/**
 * The original byte-only estimate: fixed overhead + 2x the source size.
 * Kept exactly as it was — `checkHeapBeforeConversion` still decides with
 * this number, so no import is refused that was allowed before. The
 * measured, density-aware number is `estimateConversionAdmissionMB`.
 */
export function estimateConversionHeapMB(sizeMB: number): number {
  const size = Number.isFinite(sizeMB) && sizeMB > 0 ? sizeMB : 0;
  return CONVERSION_HEAP_FIXED_OVERHEAD_MB + CONVERSION_HEAP_PER_SOURCE_MB * size;
}
/**
 * Measured admission model (bench/scale-baseline.md). Conservative: the
 * constants are the fit through three measured points, rounded up.
 */
export const CONVERSION_ADMISSION_FIXED_MB = 250;
/** Measured MB per MB of source IFC, on top of the fixed overhead. */
export const CONVERSION_ADMISSION_PER_SOURCE_MB = 4.4;
/** Measured MB per 1,000 STEP data records, on top of the fixed overhead. */
export const CONVERSION_ADMISSION_PER_1K_RECORDS_MB = 0.17;

/**
 * Conservative admission estimate for one conversion, in MB.
 *
 * `dataRecords` is the DATA-section record count from `preflightStep`
 * (`StepPreflightResult.dataRecords`); pass null/undefined when it is not
 * known, and the record term is left out. Advisory only — see the module
 * comment: callers surface this, they do not refuse on it.
 */
export function estimateConversionAdmissionMB(sizeMB: number, dataRecords?: number | null): number {
  const size = Number.isFinite(sizeMB) && sizeMB > 0 ? sizeMB : 0;
  const records = Number.isFinite(dataRecords as number) && (dataRecords as number) > 0 ? (dataRecords as number) : 0;
  return (
    CONVERSION_ADMISSION_FIXED_MB +
    CONVERSION_ADMISSION_PER_SOURCE_MB * size +
    (records / 1000) * CONVERSION_ADMISSION_PER_1K_RECORDS_MB
  );
}

export type ConversionPressureLevel = "ok" | "watch" | "high";

export interface ConversionPressure {
  level: ConversionPressureLevel;
  /** Conservative admission estimate for the conversion, in MB. */
  estimatedMB: number;
  /** MB the tab reports as free inside its JS heap, or null when unknown. */
  reportedHeadroomMB: number | null;
  /** Always set: what the level means, in words safe to show a user. */
  reason: string;
}

/**
 * Classify conversion pressure for MESSAGING only — never a refusal.
 *
 * `usedMB` / `limitMB` come from `performance.memory` when the browser
 * exposes it. That figure is the JS heap: the measured conversion cost is
 * mostly WASM linear memory, so `limit - used` is NOT the tab's real
 * headroom. Callers must treat "high" as "tell the user this may end in a
 * crash or a split", not as permission to block the import, and must not
 * present the reported headroom as free memory.
 */
export function conversionPressure(
  estimatedMB: number,
  usedMB: number | null,
  limitMB: number | null,
): ConversionPressure {
  const estimate = Number.isFinite(estimatedMB) && estimatedMB > 0 ? estimatedMB : 0;
  const haveSignal =
    usedMB !== null && Number.isFinite(usedMB) && limitMB !== null && Number.isFinite(limitMB) && (limitMB as number) > 0;
  if (!haveSignal) {
    return {
      level: "watch",
      estimatedMB: estimate,
      reportedHeadroomMB: null,
      reason:
        `This browser reports no heap figures; the conversion is estimated at about ${estimate.toFixed(0)} MB ` +
        `and may still end in a crash on a large model.`,
    };
  }
  const headroom = Math.max(0, (limitMB as number) - (usedMB as number));
  const level: ConversionPressureLevel = estimate > headroom ? "high" : estimate > headroom * 0.6 ? "watch" : "ok";
  const reason =
    level === "high"
      ? `Estimated conversion memory is about ${estimate.toFixed(0)} MB, above the ${headroom.toFixed(0)} MB ` +
        `the JS heap reports as free, so the tab may crash on this model; converting in parts keeps memory bounded.`
      : level === "watch"
        ? `Estimated conversion memory is about ${estimate.toFixed(0)} MB against ${headroom.toFixed(0)} MB the JS heap reports as free.`
        : `Estimated conversion memory is about ${estimate.toFixed(0)} MB, within the ${headroom.toFixed(0)} MB the JS heap reports as free.`;
  return { level, estimatedMB: estimate, reportedHeadroomMB: headroom, reason };
}

export interface HeapCheckResult {
  ok: boolean;
  /** Estimated heap the conversion needs, in MB. */
  estimatedMB: number;
  /** Human-readable reason; empty when ok and nothing to warn about. */
  reason: string;
}

/**
 * Fail-closed pre-check. `usedMB` / `limitMB` come from
 * `performance.memory` (Chromium); pass `null` for either when the
 * browser does not expose it.
 */
export function checkHeapBeforeConversion(
  sizeMB: number,
  usedMB: number | null,
  limitMB: number | null,
): HeapCheckResult {
  const estimatedMB = estimateConversionHeapMB(sizeMB);
  if (usedMB === null || !Number.isFinite(usedMB)) {
    return {
      ok: true,
      estimatedMB,
      reason:
        "Heap usage is not measurable in this browser (performance.memory is unavailable), " +
        "so no pre-conversion heap check ran — a very large file can still crash the tab. " +
        "Convert to .frag offline for files above 700 MB.",
    };
  }
  const budgetMB =
    limitMB !== null && Number.isFinite(limitMB) && limitMB > 0
      ? limitMB
      : CONVERSION_HEAP_UNKNOWN_LIMIT_MB;
  if (usedMB + estimatedMB > budgetMB) {
    return {
      ok: false,
      estimatedMB,
      reason:
        `Not enough heap to convert this ${sizeMB.toFixed(0)} MB IFC in the browser: ` +
        `about ${estimatedMB.toFixed(0)} MB is needed on top of the ${usedMB.toFixed(0)} MB already in use, ` +
        `against a ${budgetMB.toFixed(0)} MB budget. ` +
        `Use Convert & link (IFC→FRAG) once — the next Link IFC will use the FRAG cache — ` +
        `or convert to .frag offline and use Link FRAG.`,
    };
  }
  return { ok: true, estimatedMB, reason: "" };
}

/** Read the current heap from `performance.memory`, or nulls when unavailable. */
export function readHeapMB(): { usedMB: number | null; limitMB: number | null } {
  try {
    const m = (performance as any)?.memory;
    if (!m) return { usedMB: null, limitMB: null };
    const usedMB = typeof m.usedJSHeapSize === "number" ? m.usedJSHeapSize / (1024 * 1024) : null;
    const limitMB = typeof m.jsHeapSizeLimit === "number" ? m.jsHeapSizeLimit / (1024 * 1024) : null;
    return { usedMB, limitMB };
  } catch {
    return { usedMB: null, limitMB: null };
  }
}
