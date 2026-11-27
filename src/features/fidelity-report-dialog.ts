/**
 * Per-entity IFC fidelity report — in-application UI (#106, X-8).
 *
 * Before this, the report was computed on import but rendered only as
 * plain-text lines inside the Entity-inventory `<details>` block, with no
 * per-entity rows, no download, and no link back to the model; the export
 * leg was never shown at all. This dialog is the UI the issue requires:
 *
 *   - an accessible summary (counts + per-type aggregates + scope),
 *   - a per-entity table of non-preserved rows (status + reason codes),
 *   - a Locate link per import row (STEP express id == FRAG localId, so
 *     the row selects and frames the live model object),
 *   - a machine-readable download (deterministic JSON).
 *
 * Export rows carry the EMITTED express id, which belongs to the exported
 * file, not the live model — export rows have no Locate link, and the
 * dialog says so. The dialog closes on Locate so the user sees the model;
 * reopen it from the import queue row (import) or re-export (export).
 */
import { fidelityReportToJson } from "../modules/ifc-semantics/per-entity-report";
import {
  fidelityDownloadName,
  isExportReport,
  isImportReport,
  visibleReportRows,
  type DialogFidelityReport,
  type FidelityRow,
} from "../modules/ifc-semantics/fidelity-report-view";
import { registerEscapeScope } from "../core/escape-all";

export interface FidelityReportDialogOptions {
  /** Title suffix, e.g. the file name. Defaults to the report's fileName. */
  title?: string;
  /**
   * Locate handler for import rows (row -> select + frame the object).
   * Omitted for export reports, whose rows have no live-model id.
   */
  locate?: (row: FidelityRow) => void | Promise<void>;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c],
  );

const STATUS_COLOR: Record<string, string> = {
  preserved: "#22c55e",
  transformed: "#f59e0b",
  approximated: "#f59e0b",
  unsupported: "#f87171",
  skipped: "#f87171",
  failed: "#f87171",
};

let overlay: HTMLDivElement | null = null;
let unregisterEscape: (() => void) | null = null;
let opener: HTMLElement | null = null;

function rowCells(row: FidelityRow, kind: "import" | "export"): string {
  const color = STATUS_COLOR[row.status] ?? "#94a3b8";
  if (kind === "import") {
    const r = row as Extract<FidelityRow, { expressId: number }>;
    return `
      <td><code title="${esc(r.globalId ?? "")}">${esc(r.globalId ?? "—")}</code><br><span style="opacity:.65">${esc(r.name ?? "")}</span></td>
      <td>${esc(r.ifcType)}</td>
      <td><b style="color:${color}">${esc(r.status)}</b></td>
      <td>${esc(r.reasonCodes.join(", ") || "—")}</td>
      <td>geometry ${esc(r.geometry)}<br>placement ${esc(r.placement)}</td>`;
  }
  const r = row as Extract<FidelityRow, { emittedType: string | null }>;
  return `
    <td><code title="${esc(r.sourceGlobalId ?? "")}">${esc(r.sourceGlobalId ?? "—")}</code><br><span style="opacity:.65">${esc(r.sourceName ?? "")}</span></td>
    <td>${esc(r.sourceType)}</td>
    <td><b style="color:${color}">${esc(r.status)}</b></td>
    <td>${esc(r.reasonCodes.join(", ") || "—")}</td>
    <td>emitted ${esc(r.emittedType ?? "—")}${r.proxyFallback ? " · proxy" : ""}<br>geometry ${r.geometrySurvived === null ? "—" : r.geometrySurvived ? "kept" : "lost"}${r.propertySetsLost.length ? ` · psets lost: ${esc(r.propertySetsLost.join(", "))}` : ""}</td>`;
}

function renderRows(report: DialogFidelityReport, onlyNonPreserved: boolean, locate: FidelityReportDialogOptions["locate"]): void {
  const body = overlay?.querySelector<HTMLElement>("#obs-fidelity-rows");
  const note = overlay?.querySelector<HTMLElement>("#obs-fidelity-rows-note");
  if (!body || !overlay) return;
  const kind = isImportReport(report) ? "import" : "export";
  const { rows, total, shown, capped } = visibleReportRows(report, { onlyNonPreserved });
  const filterBtns = overlay.querySelectorAll<HTMLButtonElement>("[data-filter]");
  filterBtns.forEach((b) => {
    const active = (b.dataset.filter === "nonpreserved") === onlyNonPreserved;
    b.setAttribute("aria-pressed", String(active));
    b.style.background = active ? "#38bdf8" : "";
    b.style.color = active ? "#082f49" : "";
  });
  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6" style="opacity:.65;padding:12px 8px">${onlyNonPreserved ? "Every entity is preserved — nothing to list. Switch to “All entities” to see the full table." : "No entities in this report."}</td></tr>`;
  } else {
    body.innerHTML = rows.map((row) => {
      const locateCell = kind === "import" && locate
        ? `<td><button data-act="locate" data-express-id="${(row as { expressId: number }).expressId}" style="cursor:pointer;background:none;border:1px solid #38bdf8;color:#38bdf8;border-radius:6px;padding:3px 8px;font-size:11px">Locate</button></td>`
        : `<td></td>`;
      return `<tr>${rowCells(row, kind)}${locateCell}</tr>`;
    }).join("");
  }
  if (note) {
    note.textContent = capped
      ? `Showing ${shown} of ${total} ${onlyNonPreserved ? "non-preserved" : ""} rows — download the JSON for the full report.`
      : `${total} ${onlyNonPreserved ? "non-preserved" : ""} row${total === 1 ? "" : "s"}.`;
  }
  body.querySelectorAll<HTMLButtonElement>("button[data-act='locate']").forEach((b) => {
    b.addEventListener("click", async () => {
      const id = Number(b.dataset.expressId);
      const row = report.rows.find((r) => (r as { expressId?: number }).expressId === id);
      if (!row || !locate) return;
      try { await locate(row); } finally { closeFidelityReportDialog(); }
    });
  });
}

export function openFidelityReportDialog(report: DialogFidelityReport, opts: FidelityReportDialogOptions = {}): void {
  closeFidelityReportDialog();
  opener = (document.activeElement as HTMLElement | null) ?? null;
  const kind = isImportReport(report) ? "import" : "export";
  const fileName = opts.title ?? (isImportReport(report) ? report.fileName : "export");
  const t = report.totals;
  const totalProducts = isImportReport(report) ? report.totalProducts : report.sourceCount;
  const locate = kind === "import" ? opts.locate : undefined;

  const el = document.createElement("div");
  el.className = "obs-modal-overlay";
  el.id = "obs-fidelity-report";
  el.innerHTML = `
    <div class="obs-modal" role="dialog" aria-modal="true" aria-labelledby="obs-fidelity-title" style="width:min(860px,94vw)">
      <div class="obs-modal__header">
        <div>
          <div class="obs-modal__eyebrow">IFC FIDELITY REPORT · #106</div>
          <h2 id="obs-fidelity-title">Per-entity IFC report — ${esc(fileName)}</h2>
          <p>${kind === "import" ? "Import fidelity" : "Export fidelity"}: what survived the ${kind}, per entity, with a reason for every loss or transformation.</p>
        </div>
        <button class="obs-modal__close" id="obs-fidelity-close" aria-label="Close">×</button>
      </div>
      <div class="obs-modal__body" style="max-height:70vh;overflow:auto">
        <section id="obs-fidelity-summary" aria-label="Summary">
          <p style="margin:0 0 8px"><b>${totalProducts}</b> ${kind === "import" ? "products" : "source elements"} —
            <b style="color:#22c55e">${t.preserved} preserved (${t.preservedPct}%)</b> ·
            <b style="color:#f59e0b">${t.transformed + t.approximated} degraded (${t.degradedPct}%)</b> ·
            <b style="color:#f87171">${t.unsupported + t.skipped + t.failed} lost (${t.lostPct}%)</b></p>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead><tr style="text-align:start;opacity:.65"><th>Type</th><th>Total</th><th>Preserved</th><th>Degraded</th><th>Lost</th></tr></thead>
            <tbody>
              ${report.byType.map((a) => `<tr><td>${esc(a.type)}</td><td>${a.total}</td><td>${a.preserved}</td><td>${a.transformed + a.approximated}</td><td>${a.unsupported + a.skipped + a.failed}</td></tr>`).join("")}
            </tbody>
          </table>
          <p style="opacity:.7;font-size:12px;margin:8px 0 0">${esc(report.scope)}</p>
          ${isExportReport(report) ? `<p style="opacity:.7;font-size:12px;margin:4px 0 0">Emitted express ids belong to the exported file, not the live model — Locate is available on import reports only.</p>` : ""}
        </section>
        <section style="margin-top:14px" aria-label="Entities">
          <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">
            <button data-filter="nonpreserved" aria-pressed="true" style="cursor:pointer;border:1px solid #38bdf8;border-radius:6px;padding:4px 10px;font-size:12px">Non-preserved (${nonPreservedCount(report)})</button>
            <button data-filter="all" aria-pressed="false" style="cursor:pointer;border:1px solid #38bdf8;border-radius:6px;padding:4px 10px;font-size:12px">All entities (${totalProducts})</button>
            <span id="obs-fidelity-rows-note" style="opacity:.65;font-size:12px;margin-inline-start:auto"></span>
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:12px">
            <thead><tr style="text-align:start;opacity:.65"><th>GlobalId · name</th><th>Type</th><th>Status</th><th>Reason</th><th>Detail</th><th></th></tr></thead>
            <tbody id="obs-fidelity-rows"></tbody>
          </table>
        </section>
      </div>
      <div class="obs-modal__footer">
        <span style="opacity:.65;font-size:12px">Report generation never modifies the source model.</span>
        <div class="obs-modal__actions">
          <button class="obs-btn" id="obs-fidelity-download">Download report (JSON)</button>
          <button class="obs-btn obs-btn--primary" id="obs-fidelity-done">Close</button>
        </div>
      </div>
    </div>`;
  overlay = el;
  document.body.appendChild(el);
  el.classList.add("is-open");

  const close = () => closeFidelityReportDialog();
  el.addEventListener("click", (e) => { if (e.target === el) close(); });
  el.querySelector("#obs-fidelity-close")?.addEventListener("click", close);
  el.querySelector("#obs-fidelity-done")?.addEventListener("click", close);
  el.querySelector("#obs-fidelity-download")?.addEventListener("click", () => {
    const blob = new Blob([fidelityReportToJson(report)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fidelityDownloadName(fileName);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  });
  let onlyNonPreserved = true;
  el.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((b) => {
    b.addEventListener("click", () => {
      onlyNonPreserved = b.dataset.filter === "nonpreserved";
      renderRows(report, onlyNonPreserved, locate);
    });
  });
  renderRows(report, onlyNonPreserved, locate);
  unregisterEscape = registerEscapeScope({
    id: "fidelity-report-dialog",
    priority: 150,
    cancel: () => {
      if (overlay) { closeFidelityReportDialog(); return true; }
      return false;
    },
  });
  (el.querySelector("#obs-fidelity-close") as HTMLButtonElement | null)?.focus();
}

function nonPreservedCount(report: DialogFidelityReport): number {
  const t = report.totals;
  return t.transformed + t.approximated + t.unsupported + t.skipped + t.failed;
}

export function closeFidelityReportDialog(): void {
  if (!overlay) return;
  overlay.remove();
  overlay = null;
  unregisterEscape?.();
  unregisterEscape = null;
  opener?.focus?.();
  opener = null;
}

export function isFidelityReportDialogOpen(): boolean {
  return overlay !== null;
}
