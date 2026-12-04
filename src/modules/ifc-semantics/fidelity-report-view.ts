/**
 * Per-entity IFC fidelity report — UI view helpers (#106, X-8).
 *
 * Pure, DOM-free helpers shared by the fidelity report dialog
 * (src/features/fidelity-report-dialog.ts) and the export wiring
 * (src/modules/export/native-twin-ifc.ts). The dialog itself is DOM code
 * and is covered by the browser spec; these helpers are covered by
 * tests/ifc-fidelity-report-ui.test.cjs.
 *
 * Row identity: import rows carry the STEP express id, which is the same
 * id the FRAG model uses as localId, so a Locate link can select the
 * object in the viewer. Export rows carry the EMITTED express id, which
 * belongs to the exported file, not the live model — export rows have no
 * Locate link; the dialog says so.
 */
import type {
  EntityFidelityRow,
  ExportFidelityReport,
  ExportFidelityRow,
  ExportSourceElement,
  ImportFidelityReport,
} from "./per-entity-report";

/** Reports the dialog presents: import or export (round-trip nests these). */
export type DialogFidelityReport = ImportFidelityReport | ExportFidelityReport;

export type FidelityRow = EntityFidelityRow | ExportFidelityRow;

export function isPreservedRow(row: FidelityRow): boolean {
  return row.status === "preserved";
}

/** Rows that are not preserved — the ones a user needs to see first. */
export function nonPreservedRows(report: DialogFidelityReport): FidelityRow[] {
  return report.rows.filter((r) => r.status !== "preserved");
}

/**
 * Rows to render in the dialog. `onlyNonPreserved` (default) shows the
 * degraded + lost rows; `cap` bounds the DOM (large models have hundreds
 * of rows — the full report is always one Download-JSON click away).
 */
export function visibleReportRows(
  report: DialogFidelityReport,
  opts: { onlyNonPreserved?: boolean; cap?: number } = {},
): { rows: FidelityRow[]; total: number; shown: number; capped: boolean } {
  const onlyNonPreserved = opts.onlyNonPreserved ?? true;
  const cap = Math.max(1, opts.cap ?? 500);
  const all = onlyNonPreserved ? nonPreservedRows(report) : [...report.rows];
  const rows = all.slice(0, cap);
  return { rows, total: all.length, shown: rows.length, capped: all.length > cap };
}

/** Download file name for the machine-readable report. */
export function fidelityDownloadName(fileName: string): string {
  const stem = (fileName || "model").replace(/\.[^.]+$/, "") || "model";
  return `${stem}-fidelity-report.json`;
}

/**
 * Map a native-twin conversion report's per-element entries to the
 * export-fidelity builder's source list. Structural input (no import of
 * the export module) so this stays compilable in isolation.
 */
export function exportSourcesFromConversionElements(
  elements: Array<{
    globalId: string;
    name: string;
    sourceEntity: string | null;
    propertySets: string[];
    geometry: { triangles: number };
  }>,
): ExportSourceElement[] {
  return elements.map((e) => ({
    globalId: e.globalId || null,
    name: e.name || undefined,
    sourceType: e.sourceEntity ?? "",
    propertySets: [...(e.propertySets ?? [])],
    hasGeometry: (e.geometry?.triangles ?? 0) > 0,
  }));
}

/** Type guard: is this an import report (rows carry express ids)? */
export function isImportReport(report: DialogFidelityReport): report is ImportFidelityReport {
  return report.kind === "import";
}

/** Type guard: is this an export report? */
export function isExportReport(report: DialogFidelityReport): report is ExportFidelityReport {
  return report.kind === "export";
}
