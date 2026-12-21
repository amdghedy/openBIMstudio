/**
 * Drawing Register / Sheet List Panel UI (Batch 6 Wave 3, audit 59).
 *
 * The register is now a true Sheet List editor: saved definitions
 * (fields in order, filter, sort, grouping) persisted with the
 * project, a live grouped table, CSV/HTML export of the chosen
 * fields, and Place-on-Sheet for a live table annotation. The
 * transmittal machinery stays: every row says whether the sheet
 * still matches the revision that covers it, a stale sheet gets a
 * "Bump rev" action stamping its current fingerprint, and issuing
 * records the transmittal snapshot.
 */

import {
  buildDrawingRegister, registerToHTML, type DrawingRegisterRow,
} from "../modules/sheets/sheet-register";
import {
  buildSheetListRows, groupSheetListRows, sheetListToCSV,
  sheetListToHTML, SHEET_LIST_FIELDS, SHEET_LIST_FIELD_LABELS,
  type SheetListDef, type SheetListField,
} from "../modules/sheets/sheet-list";
import {
  createSheetList, deleteSheetList, duplicateSheetList, getSheet,
  listSheetLists, listSheets, updateSheetListChecked, updateViewport,
} from "../modules/sheets/sheets";
import {
  pickCoverSheet, placeSheetListOnSheet,
} from "../modules/sheets/sheet-index";
import {
  recordRevisionForSheets, sheetsNeedingRevision,
} from "../modules/revisions/currency";
import { registerCommand } from "./command-palette";
import { confirmDialog, promptLine } from "./form-modal";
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
                  ${esc(r.currencyLabel)}
                </span>`;
}

const SCALE_STYLE: Record<string, { bg: string; fg: string }> = {
  exact: { bg: "#064e3b", fg: "#6ee7b7" },
  fitted: { bg: "#78350f", fg: "#fcd34d" },
  empty: { bg: "#334155", fg: "#94a3b8" },
};

function scaleCell(r: DrawingRegisterRow): string {
  const st = SCALE_STYLE[r.scaleCheck] ?? SCALE_STYLE.empty;
  return `<span style="font-weight:600;">${esc(r.scale)}</span>
                <span title="${esc(r.scaleNote)}" style="display:inline-block; margin-inline-start:6px; padding: 1px 5px; border-radius: 4px; font-size: 10px; font-weight: 700; text-transform: uppercase; background: ${st.bg}; color: ${st.fg};">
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

const BTN = "background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;";
const INPUT = "background:#0f172a; color:#f8fafc; border:1px solid #475569; border-radius:6px; padding:5px 8px; font-size:13px;";
const LBL = "font-size:11px; color:#94a3b8; text-transform:uppercase; display:block; margin-bottom:3px;";

let registerScrollTop = 0;

export function openDrawingRegisterPanel(selectedListId?: string): void {
  const existing = document.getElementById("obs-drawing-register-modal");
  if (existing) existing.remove();
  loadTransmittalLog();

  const sheets = listSheets();
  const lists = listSheetLists();
  const def: SheetListDef = lists.find((d) => d.id === selectedListId)
    ?? lists[0];
  const listRows = buildSheetListRows(sheets, def);
  const registerById = new Map(
    buildDrawingRegister(sheets).map((r) => [r.sheetId, r]),
  );
  // Register rows in list order: what the transmittal records/issues.
  const rows = listRows
    .map((r) => registerById.get(r.sheetId))
    .filter((r): r is DrawingRegisterRow => !!r);
  const outstanding = rows.filter((r) => r.currency !== "current").length;
  const allOutstanding = sheetsNeedingRevision(sheets).length;
  const notToScale = rows.filter((r) => r.scaleCheck === "fitted").length;
  const cover = pickCoverSheet(sheets);
  const disciplines = [...new Set(
    [...registerById.values()].map((r) => r.discipline),
  )].sort();
  const statuses = [...new Set(
    [...registerById.values()].map((r) => r.status),
  )].sort();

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
    width: 1040px; max-width: 96vw; max-height: 88vh;
    display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid #334155; font-family: system-ui, sans-serif;
  `;

  const fieldEditor = (): string => {
    const included = def.fields.map((field, i) => `
      <span style="display:inline-flex; gap:4px; align-items:center; background:#0f172a; border:1px solid #475569; border-radius:6px; padding:3px 6px; font-size:12px;">
        <label style="display:inline-flex; gap:4px; align-items:center; cursor:pointer;">
          <input type="checkbox" data-field="${field}" checked>
          ${esc(SHEET_LIST_FIELD_LABELS[field])}
        </label>
        <button data-move="${field}:-1" ${i === 0 ? "disabled" : ""} title="Move field left" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;">◀</button>
        <button data-move="${field}:1" ${i === def.fields.length - 1 ? "disabled" : ""} title="Move field right" style="background:transparent;border:none;color:#94a3b8;cursor:pointer;">▶</button>
      </span>`).join("");
    const excluded = SHEET_LIST_FIELDS
      .filter((f) => !def.fields.includes(f))
      .map((field) => `
      <span style="display:inline-flex; gap:4px; align-items:center; border:1px dashed #475569; border-radius:6px; padding:3px 6px; font-size:12px; color:#94a3b8;">
        <label style="display:inline-flex; gap:4px; align-items:center; cursor:pointer;">
          <input type="checkbox" data-field="${field}">
          ${esc(SHEET_LIST_FIELD_LABELS[field])}
        </label>
      </span>`).join("");
    return `<div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">${included}${excluded}</div>`;
  };

  const cellHtml = (field: SheetListField, sheetId: string): string => {
    const reg = registerById.get(sheetId);
    const row = listRows.find((r) => r.sheetId === sheetId);
    if (!reg || !row) return "";
    if (field === "scale") return scaleCell(reg);
    if (field === "currency") return currencyCell(reg);
    if (field === "number") {
      return `<strong style="color:#38bdf8;">${esc(row.values.number)}</strong>`;
    }
    if (field === "name" && row.placeholder) {
      return `${esc(row.values.name)} <span style="color:#f59e0b;">(Placeholder)</span>`;
    }
    if (field === "status") {
      return `<span style="display:inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; background: #334155; color: #94a3b8;">${esc(row.values.status)}</span>`;
    }
    return esc(row.values[field]);
  };

  const tableHtml = (): string => {
    const head = def.fields
      .map((f) => `<th style="padding: 8px;">${esc(SHEET_LIST_FIELD_LABELS[f])}</th>`)
      .join("");
    const body: string[] = [];
    for (const group of groupSheetListRows(listRows)) {
      if (def.groupBy !== "none" && group.group) {
        body.push(`<tr style="background:#0f172a;">
          <td colspan="${def.fields.length + 1}" style="padding:6px 8px; font-weight:700; color:#e2e8f0;">${esc(group.group)}</td>
        </tr>`);
      }
      for (const row of group.rows) {
        const reg = registerById.get(row.sheetId);
        if (!reg) continue;
        body.push(`<tr style="border-bottom: 1px solid #334155;" data-row="${row.sheetId}">
          ${def.fields.map((f) => `<td style="padding: 8px;">${cellHtml(f, row.sheetId)}</td>`).join("")}
          <td style="padding: 8px; text-align: end; white-space:nowrap;">
            ${reg.scaleCheck === "fitted"
              ? `<button data-act="hold-scale" data-id="${row.sheetId}" title="Pin every viewport on this sheet to its paper scale" style="background: #334155; color: #f8fafc; border: none; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600; margin-inline-end: 6px;">Hold scale</button>`
              : ""}
            ${reg.currency === "current"
              ? ""
              : `<button data-act="bump" data-id="${row.sheetId}" title="Record a revision that stamps this sheet's current content" style="background: #1d4ed8; color: #fff; border: none; padding: 4px 10px; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 600;">Bump rev</button>`}
          </td>
        </tr>`);
      }
    }
    if (!listRows.length) {
      body.push(`<tr><td colspan="${def.fields.length + 1}" style="padding:12px; color:#94a3b8;">No sheets match this list's filter.</td></tr>`);
    }
    return `<table style="width: 100%; border-collapse: collapse; font-size: 13px;">
      <thead><tr style="border-bottom: 1px solid #475569; text-align: start; color: #94a3b8;">
        ${head}<th style="padding: 8px;"></th>
      </tr></thead>
      <tbody>${body.join("")}</tbody>
    </table>`;
  };

  card.innerHTML = `
    <div style="padding: 16px 20px; border-bottom: 1px solid #334155; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <h2 style="margin: 0; font-size: 18px; font-weight: 600; color: #38bdf8;">Drawing Register &amp; Sheet List</h2>
        <div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">
          Showing <strong>${rows.length}</strong> of ${sheets.length} sheet(s)
          &nbsp;·&nbsp;
          <span id="obs-reg-outstanding" style="color: ${outstanding ? "#fca5a5" : "#6ee7b7"}; font-weight: 600;">
            ${outstanding ? `${outstanding} need a revision` : "all shown sheets at a recorded revision"}
          </span>
          ${notToScale ? `&nbsp;·&nbsp;<span id="obs-reg-scale-warning" title="Those sheets fit their views to the box, so the printed scale is not the drawn scale" style="color: #fcd34d; font-weight: 600;">${notToScale} not at their stated scale</span>` : ""}
        </div>
      </div>
      <button id="obs-reg-close-btn" style="background: transparent; border: none; color: #94a3b8; font-size: 20px; cursor: pointer;">&times;</button>
    </div>

    <div style="padding: 12px 20px; background: #0f172a; border-bottom: 1px solid #334155; display: flex; flex-direction: column; gap: 10px;">
      <div style="display:flex; gap:8px; align-items:end; flex-wrap:wrap;">
        <label><span style="${LBL}">Sheet list</span>
          <select id="obs-list-select" style="${INPUT}">
            ${lists.map((d) => `<option value="${esc(d.id)}" ${d.id === def.id ? "selected" : ""}>${esc(d.name)}</option>`).join("")}
          </select>
        </label>
        <label><span style="${LBL}">Name</span>
          <input id="obs-list-name" value="${esc(def.name)}" style="${INPUT}">
        </label>
        <button id="obs-list-new" style="${BTN}">New list</button>
        <button id="obs-list-dup" style="${BTN}">Duplicate</button>
        <button id="obs-list-del" style="${BTN}">Delete list</button>
        <label style="margin-inline-start:auto;"><span style="${LBL}">Place on sheet</span>
          <select id="obs-list-target" style="${INPUT}">
            ${sheets.map((s) => `<option value="${esc(s.id)}" ${cover && s.id === cover.id ? "selected" : ""}>${esc(s.number)} ${esc(s.name)}</option>`).join("")}
          </select>
        </label>
        <button id="obs-list-place" title="Place or update this list as a live table on the chosen sheet" style="background:#0f766e; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:13px; font-weight:600;">Place on Sheet</button>
      </div>
      <div>
        <span style="${LBL}">Fields (order = column order)</span>
        ${fieldEditor()}
      </div>
      <div style="display:flex; gap:8px; align-items:end; flex-wrap:wrap;">
        <label><span style="${LBL}">Discipline</span>
          <select id="obs-list-discipline" style="${INPUT}">
            <option value="">All disciplines</option>
            ${disciplines.map((d) => `<option value="${esc(d)}" ${def.filter.discipline === d ? "selected" : ""}>${esc(d)}</option>`).join("")}
          </select>
        </label>
        <label><span style="${LBL}">Status</span>
          <select id="obs-list-status" style="${INPUT}">
            <option value="">All statuses</option>
            ${statuses.map((d) => `<option value="${esc(d)}" ${def.filter.status === d ? "selected" : ""}>${esc(d)}</option>`).join("")}
          </select>
        </label>
        <label><span style="${LBL}">Placeholders</span>
          <select id="obs-list-placeholder" style="${INPUT}">
            <option value="include" ${def.filter.placeholder === "include" ? "selected" : ""}>Include</option>
            <option value="exclude" ${def.filter.placeholder === "exclude" ? "selected" : ""}>Exclude</option>
            <option value="only" ${def.filter.placeholder === "only" ? "selected" : ""}>Only placeholders</option>
          </select>
        </label>
        <label><span style="${LBL}">Search</span>
          <input id="obs-list-search" value="${esc(def.filter.search ?? "")}" placeholder="Number, name…" style="${INPUT}">
        </label>
        <label><span style="${LBL}">Sort by</span>
          <select id="obs-list-sort" style="${INPUT}">
            ${SHEET_LIST_FIELDS.map((f) => `<option value="${f}" ${def.sort.field === f ? "selected" : ""}>${esc(SHEET_LIST_FIELD_LABELS[f])}</option>`).join("")}
          </select>
        </label>
        <label><span style="${LBL}">Direction</span>
          <select id="obs-list-dir" style="${INPUT}">
            <option value="asc" ${def.sort.dir === "asc" ? "selected" : ""}>Ascending</option>
            <option value="desc" ${def.sort.dir === "desc" ? "selected" : ""}>Descending</option>
          </select>
        </label>
        <label><span style="${LBL}">Group by</span>
          <select id="obs-list-group" style="${INPUT}">
            <option value="none" ${def.groupBy === "none" ? "selected" : ""}>No grouping</option>
            <option value="discipline" ${def.groupBy === "discipline" ? "selected" : ""}>Discipline</option>
            <option value="status" ${def.groupBy === "status" ? "selected" : ""}>Status</option>
          </select>
        </label>
      </div>
      <div style="display: flex; gap: 12px; align-items: center; flex-wrap:wrap;">
        <button id="obs-reg-csv-btn" style="${BTN}">Export CSV (selected fields)</button>
        <button id="obs-reg-html-btn" style="${BTN}">Export HTML (selected fields)</button>
        <button id="obs-reg-issue-btn" title="Record this set as an issued transmittal, then download the transmittal HTML" style="background: #0f766e; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600;">Issue transmittal…</button>
        <button id="obs-reg-bump-all" ${allOutstanding ? "" : "disabled"} style="background: ${allOutstanding ? "#1d4ed8" : "#334155"}; color: ${allOutstanding ? "#fff" : "#94a3b8"}; border: none; padding: 6px 12px; border-radius: 6px; cursor: ${allOutstanding ? "pointer" : "not-allowed"}; font-size: 13px; font-weight: 600;">
          Record revision for ${allOutstanding} sheet${allOutstanding === 1 ? "" : "s"}
        </button>
      </div>
    </div>

    <div id="obs-reg-scroll" style="flex: 1; overflow-y: auto; padding: 16px 20px;">
      ${tableHtml()}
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

  const scrollEl = card.querySelector("#obs-reg-scroll") as HTMLElement | null;
  if (scrollEl) scrollEl.scrollTop = registerScrollTop;
  const reopen = (listId: string = def.id) => {
    registerScrollTop = scrollEl?.scrollTop ?? 0;
    openDrawingRegisterPanel(listId);
  };
  const patchDef = (patch: Partial<Omit<SheetListDef, "id">>) => {
    const result = updateSheetListChecked(def.id, patch);
    if (!result.ok) toast(result.error ?? "Sheet list update refused", "error");
    reopen();
  };

  card.querySelector("#obs-reg-close-btn")?.addEventListener("click", () => overlay.remove());
  card.querySelector("#obs-list-select")?.addEventListener("change", (ev) => {
    reopen((ev.target as HTMLSelectElement).value);
  });
  card.querySelector("#obs-list-name")?.addEventListener("change", (ev) => {
    patchDef({ name: (ev.target as HTMLInputElement).value });
  });
  card.querySelector("#obs-list-new")?.addEventListener("click", () => {
    const created = createSheetList({ cloneFromId: def.id, name: "New Sheet List" });
    reopen(created.id);
  });
  card.querySelector("#obs-list-dup")?.addEventListener("click", () => {
    const dup = duplicateSheetList(def.id);
    if (dup) reopen(dup.id);
  });
  card.querySelector("#obs-list-del")?.addEventListener("click", () => {
    void confirmDialog("Delete sheet list", `Delete "${def.name}"?`).then((ok) => {
      if (!ok) return;
      const result = deleteSheetList(def.id);
      if (!result.ok) {
        toast(result.error ?? "Delete refused", "error");
        reopen();
        return;
      }
      toast(`"${def.name}" deleted`);
      openDrawingRegisterPanel();
    });
  });
  card.querySelector("#obs-list-place")?.addEventListener("click", () => {
    const target = (card.querySelector("#obs-list-target") as HTMLSelectElement | null)?.value;
    if (!target) { toast("No sheet to place on", "error"); return; }
    const result = placeSheetListOnSheet(target, def.id);
    if (!result) { toast("Place failed — sheet or list missing", "error"); return; }
    toast(
      `${result.listName} ${result.updated ? "updated" : "placed"} on ${result.sheetNumber} — ${result.count} sheet(s), live`,
    );
    reopen();
  });

  card.querySelectorAll<HTMLInputElement>("input[data-field]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const field = cb.dataset.field as SheetListField;
      const fields = cb.checked
        ? [...def.fields, field]
        : def.fields.filter((f) => f !== field);
      if (!fields.length) {
        toast("A sheet list needs at least one field", "error");
        reopen();
        return;
      }
      patchDef({ fields });
    });
  });
  card.querySelectorAll<HTMLButtonElement>("button[data-move]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [field, dirRaw] = (btn.dataset.move ?? "").split(":");
      const i = def.fields.indexOf(field as SheetListField);
      const j = i + Number(dirRaw);
      if (i < 0 || j < 0 || j >= def.fields.length) return;
      const fields = [...def.fields];
      [fields[i], fields[j]] = [fields[j], fields[i]];
      patchDef({ fields });
    });
  });

  const filterPatch = (patch: Partial<SheetListDef["filter"]>) =>
    patchDef({ filter: { ...def.filter, ...patch } });
  card.querySelector("#obs-list-discipline")?.addEventListener("change", (ev) => {
    filterPatch({ discipline: (ev.target as HTMLSelectElement).value || undefined });
  });
  card.querySelector("#obs-list-status")?.addEventListener("change", (ev) => {
    filterPatch({ status: (ev.target as HTMLSelectElement).value || undefined });
  });
  card.querySelector("#obs-list-placeholder")?.addEventListener("change", (ev) => {
    filterPatch({
      placeholder: (ev.target as HTMLSelectElement).value as SheetListDef["filter"]["placeholder"],
    });
  });
  card.querySelector("#obs-list-search")?.addEventListener("change", (ev) => {
    filterPatch({ search: (ev.target as HTMLInputElement).value || undefined });
  });
  card.querySelector("#obs-list-sort")?.addEventListener("change", (ev) => {
    patchDef({
      sort: {
        field: (ev.target as HTMLSelectElement).value as SheetListField,
        dir: def.sort.dir,
      },
    });
  });
  card.querySelector("#obs-list-dir")?.addEventListener("change", (ev) => {
    patchDef({
      sort: {
        field: def.sort.field,
        dir: (ev.target as HTMLSelectElement).value as "asc" | "desc",
      },
    });
  });
  card.querySelector("#obs-list-group")?.addEventListener("change", (ev) => {
    patchDef({
      groupBy: (ev.target as HTMLSelectElement).value as SheetListDef["groupBy"],
    });
  });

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
      reopen();
    });
  });

  card.querySelector("#obs-reg-log-csv")?.addEventListener("click", () => {
    downloadFile(transmittalLogCsv(), "transmittal-history.csv", "text/csv");
  });

  card.querySelector("#obs-reg-csv-btn")?.addEventListener("click", () => {
    downloadFile(sheetListToCSV(def, listRows), "sheet-list.csv", "text/csv");
  });

  card.querySelector("#obs-reg-html-btn")?.addEventListener("click", () => {
    downloadFile(sheetListToHTML(def, listRows), "sheet-list.html", "text/html");
  });

  card.querySelector("#obs-reg-bump-all")?.addEventListener("click", () => {
    const targets = sheetsNeedingRevision(sheets);
    const rec = recordRevisionForSheets(targets);
    if (!rec) return;
    toast(`Recorded ${rec.sequenceLabel} for ${targets.length} sheet(s)`);
    reopen();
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
      reopen();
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
    reopen();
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
    label: "Sheets — Drawing Register & Sheet List",
    category: "Drawings",
    run: () => openDrawingRegisterPanel(),
  });
} catch {
  /* command palette deferred */
}
