/**
 * The conversion admission estimate, recorded where it can be read.
 *
 * The estimate existed only as a conditional `console.warn` that fired when
 * pressure was already high, so on an ordinary import nothing was printed and
 * the measurement was invisible in production (reported on the live build:
 * no estimate line on any import). A measurement nobody can read is not a
 * measurement, so every import now records one entry here and logs one line,
 * whatever the pressure level.
 *
 * Dependency-free: the importer calls it, the Node tests compile it directly.
 */
import { estimateConversionAdmissionMB, conversionPressure, type ConversionPressureLevel } from "./heap-budget";

export interface ImportEstimateRecord {
  /** Source file name. */
  file: string;
  /** Source size in MB. */
  sizeMB: number;
  /** DATA-section record count from preflight, null when not known. */
  records: number | null;
  /** Conservative admission estimate, MB. */
  estimateMB: number;
  /** Pressure classification; "ok" is a normal import. */
  level: ConversionPressureLevel;
  /** MB the JS heap reported as free, null when the browser exposes no figure. */
  headroomMB: number | null;
  /** Wall-clock ms. */
  at: number;
  /** The sentence shown to the user / written to the console. */
  reason: string;
}

const MAX_RECORDS = 50;
const log: ImportEstimateRecord[] = [];

/**
 * Record one import's estimate and print it.
 *
 * Always prints: an "ok" import is exactly the case that used to be silent,
 * and that is the case a reader wants to see when checking that the estimate
 * is running at all. Returns the record so a caller can act on it.
 */
export function recordImportEstimate(input: {
  file: string;
  sizeMB: number;
  records?: number | null;
  usedMB: number | null;
  limitMB: number | null;
  now?: number;
}): ImportEstimateRecord {
  const records = Number.isFinite(input.records as number) ? (input.records as number) : null;
  const estimateMB = estimateConversionAdmissionMB(input.sizeMB, records);
  const pressure = conversionPressure(estimateMB, input.usedMB, input.limitMB);
  const rec: ImportEstimateRecord = {
    file: input.file,
    sizeMB: input.sizeMB,
    records,
    estimateMB,
    level: pressure.level,
    headroomMB: pressure.reportedHeadroomMB,
    at: input.now ?? Date.now(),
    reason: pressure.reason,
  };
  log.push(rec);
  if (log.length > MAX_RECORDS) log.shift();
  try {
    console.info(
      `[importer] estimate · ${rec.file} · ${rec.sizeMB.toFixed(1)} MB · ` +
      `${rec.records ?? "unknown"} STEP records · conversion estimate ${rec.estimateMB.toFixed(0)} MB · ` +
      `pressure ${rec.level} · ${rec.reason}`,
    );
  } catch { /* console unavailable */ }
  return rec;
}

/** The newest recorded estimate, or null before the first import. */
export function lastImportEstimate(): ImportEstimateRecord | null {
  return log.length ? log[log.length - 1] : null;
}

/** Every recorded estimate, oldest first (bounded to the last 50). */
export function listImportEstimates(): ImportEstimateRecord[] {
  return log.map((r) => ({ ...r }));
}

/** Test seam: forget everything. */
export function resetImportEstimates(): void {
  log.length = 0;
}
