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
 * Dependency-free, so the Node test suites can compile and exercise it
 * directly, like step-preflight.
 */
export const CONVERSION_HEAP_FIXED_OVERHEAD_MB = 300;
/** Heap needed per MB of source IFC, on top of the fixed overhead. */
export const CONVERSION_HEAP_PER_SOURCE_MB = 2;
/** Budget used when the browser does not expose a JS heap limit. */
export const CONVERSION_HEAP_UNKNOWN_LIMIT_MB = 2048;

export function estimateConversionHeapMB(sizeMB: number): number {
  const size = Number.isFinite(sizeMB) && sizeMB > 0 ? sizeMB : 0;
  return CONVERSION_HEAP_FIXED_OVERHEAD_MB + CONVERSION_HEAP_PER_SOURCE_MB * size;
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
