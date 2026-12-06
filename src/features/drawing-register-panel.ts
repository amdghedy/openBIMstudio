/**
 * Drawing Register Panel UI.
 *
 * Provides a formal drawing transmittal and sheet register table with CSV and HTML exports.
 *
 * Every row also says whether the sheet still matches the revision that covers
 * it ("Revision currency"). A sheet that changed after its revision was
 * recorded, or was never stamped, gets a "Bump rev" action that records a new
 * revision carrying the sheet's current content fingerprint — so a transmittal
 * can never quietly carry a stale sheet under an old revision label.
 */

import { buildDrawingRegister, registerToCSV, registerToHTML, type DrawingRegisterRow } from "../modules/sheets/sheet-register";
import { getSheet, listSheets, updateViewport } from "../modules/sheets/sheets";
import { recordRevisionForSheets, sheetsNeedingRevision } from "../modules/revisions/currency";
import { registerCommand } from "./command-palette";
import { promptLine } from "./form-modal";
import {
  listTransmittals,
  loadTransmittalLog,
  recordTransmittal,
} from "../modules/sheets/transmittal-log";

const CURRENCY_STYLE: Record<string, { bg: string; fg: string; title: string }> = {
  current: {
    bg: "#064e3b",
    fg: "#6ee7b7",
    title: "Sheet content matches the revision that covers it",
  },
  stale: {
    bg: "#7f1d1d",
    fg: "#fca5a5",
    title: "Sheet changed after its revision was recorded — record a new revision before issuing",
  },
  untracked: {
    bg: "#78350f",
    fg: "#fcd34d",
    title: "The covering revision predates content fingerprints — record a revision to stamp it",
  },
  "never-issued": {
    bg: "#78350f",
    fg: "#fcd34d",
    title: "No revision has ever covered this sheet",
  },
};

function currencyCell(r: DrawingRegisterRow): string {
  const s = CURRENCY_STYLE[r.currency] ?? CURRENCY_STYLE.untracked;
  return `<span title="${s.title}" style="display:inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 700; background: ${s.bg}; color: ${s.fg};">
                  ${r.currencyLabel}
                </span>`;
}

const SCALE_STYLE: Record<string, { bg: string; fg: string }> = {
  exact: { bg: "#064e3b", fg: "#6ee7b7" },
  fitted: { bg: "#78350f", fg: "#fcd34d" },
  empty: { bg: "#334155", fg: "#94a3b8" },
};

function scaleCell(r: DrawingRegisterRow): string {
  const st = SCALE_STYLE[r.scaleCheck] ?? SCALE_STYLE.empty;
  return `<span style="font-weight:600;">${r.scale}</span>
                <span title="${r.scaleNote}" style="display:inline-block; margin-inline-start:6px; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; background: ${st.bg}; color: ${st.fg};">
                  ${r.scaleCheck}
                </span>`;
}

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

function transmittalWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Issued-transmittal history, newest first. Empty state explains itself. */
function historyHtml(): string {
  const log = listTransmittals();
  if (!log.length) {
    return `<div style="color:#94a3b8; font-size:13px; padding:8px 0;">
      No transmittals issued yet. "Issue transmittal" records one here, with the sheets and revisions that went out.
    </div>`;
  }
  return log
    .slice(0, 20)
    .map((r) => {
      const revs = [...new Set(r.sheets.map((x) => x.revision).filter(Boolean))].join(", ");
      return `<div style="display:flex; gap:10px; align-items:baseline; padding:6px 0; border-bottom:1px solid #334155; font-size:13px;">
        <span style="color:#94a3b8; min-width:120px;">${esc(transmittalWhen(r.issuedAt))}</span>
        <span style="font-weight:600; min-width:130px;">${esc(r.issuedTo)}</span>
        <span>${r.sheetCount} sheet${r.sheetCount === 1 ? "" : "s"}</span>
        ${revs ? `<span style="color:#94a3b8;">${esc(revs)}</span>` : ""}
        ${r.outstanding ? `<span style="color:#fca5a5;">${r.outstanding} stale at issue</span>` : `<span style="color:#6ee7b7;">all current</span>`}
        ${r.note ? `<span style="color:#94a3b8;">${esc(r.note)}</span>` : ""}
      </div>`;
    })
    .join("");
}

function transmittalLogCsv(): string {
  const rows = [["issued_at", "issued_to", "issued_by", "format", "sheet_count", "stale_at_issue", "sheets", "note"]];
  for (const r of listTransmittals()) {
    rows.push([
      r.issuedAt,
      r.issuedTo,
      r.issuedBy,
      r.format,
      String(r.sheetCount),
      String(r.outstanding),
      r.sheets.map((s) => `${s.number} ${s.name} (${s.revision})`).join("; "),
      r.note,
    ]);
  }
  return rows.map((row) => row.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
}

function toast(message: string, kind: "success" | "error" = "success") {
  window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } }));
}

export function openDrawingRegisterPanel(): void {
  const existing = document.getElementById("obs-drawing-register-modal");
  if (existing) existing.remove();
  loadTransmittalLog();

  const sheets = listSheets();
  const rows = buildDrawingRegister(sheets);
  const outstanding = rows.filter((r) => r.currency !== "current").length;
  const notToScale = rows.filter((r) => r.scaleCheck === "fitted").length;

  const overlay = document.createElement("div");
  overlay.id = "obs-drawing-register-modal";
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(15, 23, 42, 0.65); backdrop-filter: blur(4px);
    display: flex; align-items: center; justify-content: center;
  `;

  const card = document.createElement("div");
  card.style.cssText = `
    background: #1e293b; color: #f8fafc; border-radius: 12px;
    width: 940px; max-width: 95vw; max-height: 85vh;
    display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid #334155; font-family: system-ui, sans-serif;
  `;

  card.innerHTML = `
    <div style="padding: 16px 20px; border-bottom: 1px solid #334155; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <h2 style="margin: 0; font-size: 18px; font-weight: 600; color: #38bdf8;">Drawing Register &amp; Sheet Index</h2>
        <div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">
          Total Production Sheets: <strong>${rows.length}</strong>
          &nbsp;·&nbsp;
          <span id="obs-reg-outstanding" style="color: ${outstanding ? "#fca5a5" : "#6ee7b7"}; font-weight: 600;">
            ${outstanding ? `${outstanding} need a revision` : "all sheets at a recorded revision"}
          </span>
          ${notToScale ? `&nbsp;·&nbsp;<span id="obs-reg-scale-warning" title="Those sheets fit their views to the box, so the printed scale is not the drawn scale" style="color: #fcd34d; font-weight: 600;">${notToScale} not at their stated scale</span>` : ""}
        </div>
      </div>
      <button id="obs-reg-close-btn" style="background: transparent; border: none; color: #94a3b8; font-size: 20px; cursor: pointer;">&times;</button>
    </div>

    <div style="padding: 12px 20px; background: #0f172a; border-bottom: 1px solid #334155; display: flex; gap: 12px; align-items: center;">
      <button id="obs-reg-csv-btn" style="background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;">Export CSV</button>
      <button id="obs-reg-html-btn" style="background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;">Export Transmittal HTML</button>
      <button id="obs-reg-issue-btn" title="Record this set as an issued transmittal, then download the transmittal HTML" style="background: #0f766e; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600;">Issue transmittal…</button>
      <button id="obs-reg-bump-all" ${outstanding ? "" : "disabled"} style="background: ${outstanding ? "#1d4ed8" : "#334155"}; color: ${outstanding ? "#fff" : "#94a3b8"}; border: none; padding: 6px 12px; border-radius: 6px; cursor: ${outstanding ? "pointer" : "not-allowed"}; font-size: 13px; font-weight: 600;">
        Record revision for ${outstanding} sheet${outstanding === 1 ? "" : "s"}
      </button>
    </div>

    <div style="flex: 1; overflow-y: auto; padding: 16px 20px;">
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <thead>
          <tr style="border-bottom: 1px solid #475569; text-align: start; color: #94a3b8;">
            <th style="padding: 8px;">Sheet No.</th>
            <th style="padding: 8px;">Sheet Name</th>
            <th style="padding: 8px;">Discipline</th>
            <th style="padding: 8px;">Scale</th>
            <th style="padding: 8px;">Size</th>
            <th style="padding: 8px;">Rev</th>
            <th style="padding: 8px;">Status</th>
            <th style="padding: 8px;">Revision Currency</th>
            <th style="padding: 8px;"></th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr style="border-bottom: 1px solid #334155;" data-row="${r.sheetId}">
              <td style="padding: 8px; font-weight: 700; color: #38bdf8;">${r.sheetNumber}</td>
              <td style="padding: 8px;">${r.sheetName}</td>
              <td style="padding: 8px;">${r.discipline}</td>
              <td style="padding: 8px;">${scaleCell(r)}</td>
              <td style="padding: 8px;">${r.paperSize}</td>
              <td style="padding: 8px; font-weight: 600;">${r.currentRevision}</td>
              <td style="padding: 8px;">
                <span style="display:inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; background: #334155; color: #94a3b8;">
                  ${r.status}
                </span>
              </td>
              <td style="padding: 8px;">${currencyCell(r)}</td>
              <td style="padding: 8px; text-align: end;">
                ${
                  r.scaleCheck === "fitted"
                    ? `<button data-act="hold-scale" data-id="${r.sheetId}" title="Pin every viewport on this sheet to its paper scale, so the printed scale is the drawn scale" style="background: #334155; color: #f8fafc; border: none; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600; margin-inline-end: 6px;">Hold scale</button>`
                    : ""
                }
                ${
                  r.currency === "current"
                    ? ""
                    : `<button data-act="bump" data-id="${r.sheetId}" title="Record a revision that stamps this sheet's current content" style="background: #1d4ed8; color: #fff; border: none; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600;">Bump rev</button>`
                }
              </td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>

      <div style="margin-top:18px; border-top:1px solid #334155; padding-top:12px;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
          <h3 style="margin:0; font-size:14px; font-weight:600; color:#e2e8f0;">Issued transmittals</h3>
          <button id="obs-reg-log-csv" style="background:#334155; color:#f8fafc; border:none; padding:4px 10px; border-radius:6px; cursor:pointer; font-size:12px;">Export history CSV</button>
        </div>
        <div id="obs-reg-history">${historyHtml()}</div>
      </div>
    </div>
  `;

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  card.querySelector("#obs-reg-close-btn")?.addEventListener("click", () => overlay.remove());

  // Issue: prompt for the recipient, record the snapshot, then hand over the
  // transmittal HTML. The record is written even if the download is blocked,
  // because the point of the log is what was issued, not what was saved.
  card.querySelector("#obs-reg-issue-btn")?.addEventListener("click", () => {
    void promptLine("Issue transmittal", "Issued to (name / company)", "").then((to) => {
      if (to == null) return;
      recordTransmittal({
        issuedTo: to,
        format: "html",
        outstanding,
        sheets: rows.map((r) => ({
          sheetId: r.sheetId,
          number: r.sheetNumber,
          name: r.sheetName,
          revision: r.currentRevision,
        })),
      });
      downloadFile(registerToHTML(rows), "transmittal.html", "text/html");
      toast(`Transmittal recorded — ${rows.length} sheet${rows.length === 1 ? "" : "s"}`);
      openDrawingRegisterPanel();
    });
  });

  card.querySelector("#obs-reg-log-csv")?.addEventListener("click", () => {
    downloadFile(transmittalLogCsv(), "transmittal-history.csv", "text/csv");
  });

  card.querySelector("#obs-reg-csv-btn")?.addEventListener("click", () => {
    const csv = registerToCSV(rows);
    downloadFile(csv, "drawing-register.csv", "text/csv");
  });

  card.querySelector("#obs-reg-html-btn")?.addEventListener("click", () => {
    const html = registerToHTML(rows);
    downloadFile(html, "drawing-register.html", "text/html");
  });

  card.querySelector("#obs-reg-bump-all")?.addEventListener("click", () => {
    const targets = sheetsNeedingRevision(sheets);
    const rec = recordRevisionForSheets(targets);
    if (!rec) return;
    toast(`Recorded ${rec.sequenceLabel} for ${targets.length} sheet(s)`);
    openDrawingRegisterPanel();
  });

  card.addEventListener("click", (ev) => {
    const hold = (ev.target as HTMLElement | null)?.closest?.("[data-act='hold-scale']") as HTMLElement | null;
    if (hold) {
      const sheet = getSheet(hold.dataset.id ?? "");
      if (!sheet) return;
      let n = 0;
      for (const vp of sheet.viewports ?? []) {
        if (updateViewport(sheet.id, vp.id, { fitMode: "scale" })) n++;
      }
      toast(
        n
          ? `${n} viewport(s) on ${sheet.number} now hold their paper scale`
          : `${sheet.number} has no viewports to pin`,
        n ? "success" : "error",
      );
      openDrawingRegisterPanel();
      return;
    }
    const btn = (ev.target as HTMLElement | null)?.closest?.("[data-act='bump']") as HTMLElement | null;
    if (!btn) return;
    const id = btn.dataset.id;
    const sheet = sheets.find((s) => s.id === id);
    if (!sheet) return;
    const rec = recordRevisionForSheets([sheet]);
    if (!rec) return;
    toast(`Recorded ${rec.sequenceLabel} for ${sheet.number}`);
    openDrawingRegisterPanel();
  });
}

function downloadFile(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

try {
  registerCommand({
    id: "drawings.register",
    label: "Sheets — Drawing Register & Transmittal",
    category: "Drawings",
    run: () => openDrawingRegisterPanel(),
  });
} catch {
  /* command palette deferred */
}
