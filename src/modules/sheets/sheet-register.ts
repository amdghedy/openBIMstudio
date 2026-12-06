/**
 * Drawing Register & Sheet Index Generator.
 *
 * Automatically compiles all project sheets, scales, current revisions,
 * dates, statuses — and whether each sheet's content still matches the
 * revision that covers it — into a formal transmittal / sheet list.
 */

import type { SheetDef } from "../projects/types";
import { getSheetRevisions, type RevisionRecord } from "../revisions/model";
import { sheetCurrency, sheetCurrencyLabel, type SheetCurrency } from "../revisions/currency";

/**
 * Whether the scale printed in the register is the scale the sheet is drawn at.
 *
 * A viewport either holds the view's paper scale (fitMode "scale") or fits its
 * content to the box (the default). Only the first honours the declared scale,
 * so a register that prints "1:100" for a content-fitted viewport is stating
 * something the drawing does not do.
 */
export type ScaleCheck = "exact" | "fitted" | "empty";

export interface DrawingRegisterRow {
  sheetId: string;
  sheetNumber: string;
  sheetName: string;
  discipline: string;
  scale: string;
  scaleCheck: ScaleCheck;
  scaleNote: string;
  paperSize: string;
  currentRevision: string;
  revisionDate: string;
  status: string;
  /** Does the sheet still match the revision that covers it? */
  currency: SheetCurrency;
  currencyLabel: string;
}

export function buildDrawingRegister(sheets: SheetDef[]): DrawingRegisterRow[] {
  return sheets.map((s) => {
    const revs = getSheetRevisions(s.id);
    const latestRev: RevisionRecord | undefined = revs[revs.length - 1];
    const cur = sheetCurrency(s);

    let discipline = "Architectural";
    if (s.number.startsWith("S-") || s.number.startsWith("ST-")) discipline = "Structural";
    if (s.number.startsWith("M-") || s.number.startsWith("H-")) discipline = "Mechanical";
    if (s.number.startsWith("E-")) discipline = "Electrical";
    if (s.number.startsWith("P-")) discipline = "Plumbing";
    if (s.number.startsWith("C-")) discipline = "Civil";

    const vps = s.viewports ?? [];
    const fitted = vps.filter((v) => (v.fitMode ?? "content") !== "scale").length;
    const scaleCheck: ScaleCheck = vps.length === 0 ? "empty" : fitted === 0 ? "exact" : "fitted";
    const declared = vps[0]?.scale || "As noted";
    const scale = vps.length === 0 ? "As noted" : declared;
    const scaleNote =
      scaleCheck === "empty"
        ? "No views placed on this sheet"
        : scaleCheck === "exact"
          ? `Every viewport holds its paper scale (${declared})`
          : `${fitted} of ${vps.length} viewport(s) fit their content, so the drawn scale is not ${declared}`;

    return {
      sheetId: s.id,
      sheetNumber: s.number,
      sheetName: s.name,
      discipline,
      scale,
      scaleCheck,
      scaleNote,
      paperSize: s.size,
      currentRevision: latestRev?.sequenceLabel || "-",
      revisionDate: latestRev?.date || "-",
      status: latestRev?.status || "draft",
      currency: cur.state,
      currencyLabel: sheetCurrencyLabel(cur.state),
    };
  });
}

export function registerToCSV(rows: DrawingRegisterRow[]): string {
  const headers = [
    "Sheet Number",
    "Sheet Name",
    "Discipline",
    "Scale",
    "Scale Check",
    "Size",
    "Current Rev",
    "Date",
    "Status",
    "Revision Currency",
  ];
  const lines = rows.map((r) => [
    `"${r.sheetNumber}"`,
    `"${r.sheetName}"`,
    `"${r.discipline}"`,
    `"${r.scale}"`,
    `"${r.scaleCheck}"`,
    `"${r.paperSize}"`,
    `"${r.currentRevision}"`,
    `"${r.revisionDate}"`,
    `"${r.status}"`,
    `"${r.currencyLabel}"`,
  ]);
  return [headers.join(","), ...lines.map((l) => l.join(","))].join("\n");
}

export function registerToHTML(rows: DrawingRegisterRow[], projectName: string = "OpenBIM Studio Project"): string {
  const outstanding = rows.filter((r) => r.currency !== "current").length;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Drawing Register — ${projectName}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 30px; color: #0f172a; }
    h1 { font-size: 20px; border-bottom: 2px solid #0284c7; padding-bottom: 8px; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    th, td { padding: 8px 12px; border: 1px solid #cbd5e1; text-align: start; }
    th { background: #f1f5f9; font-weight: 600; }
    tr:nth-child(even) { background: #f8fafc; }
    .status { text-transform: uppercase; font-size: 11px; font-weight: 600; }
    .cur { font-size: 11px; font-weight: 700; }
    .cur-current { color: #15803d; }
    .cur-stale { color: #b91c1c; }
    .cur-untracked, .cur-never-issued { color: #b45309; }
    .scl { font-size: 11px; font-weight: 700; text-transform: uppercase; }
    .scl-exact { color: #15803d; }
    .scl-fitted { color: #b45309; }
    .scl-empty { color: #64748b; }
    .warn { margin-top: 12px; padding: 10px 14px; border: 1px solid #fca5a5; background: #fef2f2; color: #991b1b; font-size: 13px; }
  </style>
</head>
<body>
  <h1>Drawing Register &amp; Transmittal Index</h1>
  <p>Project: <strong>${projectName}</strong> | Date: <strong>${new Date().toISOString().slice(0, 10)}</strong></p>
  ${
    outstanding
      ? `<div class="warn"><strong>${outstanding} of ${rows.length} sheet(s) are not at a recorded revision.</strong> Those sheets changed since their last revision was recorded, or were never stamped. Do not issue this transmittal until they are revised.</div>`
      : `<p>All ${rows.length} sheet(s) match their recorded revision.</p>`
  }
  <table>
    <thead>
      <tr><th>Sheet No.</th><th>Sheet Title</th><th>Discipline</th><th>Scale</th><th>Scale Check</th><th>Size</th><th>Rev</th><th>Rev Date</th><th>Status</th><th>Revision Currency</th></tr>
    </thead>
    <tbody>
      ${rows
        .map(
          (r) => `
        <tr>
          <td><strong>${r.sheetNumber}</strong></td>
          <td>${r.sheetName}</td>
          <td>${r.discipline}</td>
          <td>${r.scale}</td>
          <td><span class="scl scl-${r.scaleCheck}" title="${r.scaleNote}">${r.scaleCheck}</span></td>
          <td>${r.paperSize}</td>
          <td>${r.currentRevision}</td>
          <td>${r.revisionDate}</td>
          <td><span class="status">${r.status}</span></td>
          <td><span class="cur cur-${r.currency}">${r.currencyLabel}</span></td>
        </tr>
      `
        )
        .join("")}
    </tbody>
  </table>
</body>
</html>`;
}
