/**
 * Revision history panel — the project's revision sequence, readable in one place.
 *
 * Revisions were recorded (the drawing register records one per sheet, and bumps
 * labels) but nothing showed them: no sequence, no issuer or approver, no list of
 * the sheets a revision covered. This panel shows exactly that, newest first,
 * copies out as text for a transmittal cover or an email, and saves the same
 * text as a file named after the project and the day.
 *
 * Deterministic: no model is called, and the rows come from the same store the
 * drawing register writes, so the panel cannot disagree with what was recorded.
 */
import { listAllRevisions } from "../modules/revisions/model";
import { formatRevisionHistory, summarizeRevisions } from "../modules/revisions/history";
import { listSheets } from "../modules/sheets/sheets";
import { getCurrentProject } from "../modules/projects/projects";
import { projectExportFileName } from "../modules/projects/export-name";
import { registerCommand } from "./command-palette";

const PANEL_ID = "obs-revision-history-modal";

function ensurePanel(): HTMLElement {
  let el = document.getElementById(PANEL_ID);
  if (el) return el;
  el = document.createElement("div");
  el.id = PANEL_ID;
  el.style.cssText = [
    "position:fixed", "inset:0", "display:none", "align-items:center", "justify-content:center",
    "background:rgba(4,6,12,.55)", "z-index:10050",
  ].join(";");
  document.body.appendChild(el);
  return el;
}

export function closeRevisionHistory(): void {
  const el = document.getElementById(PANEL_ID);
  if (el) el.style.display = "none";
}

export function openRevisionHistory(): void {
  const root = ensurePanel();
  root.style.display = "flex";
  root.innerHTML = `
    <div style="width:min(760px,94vw); max-height:86vh; overflow:auto; background:#151821; color:#e8eaf0; border:1px solid #2a2e3a; border-radius:12px; box-shadow:0 24px 60px rgba(0,0,0,.6); font:13px system-ui,sans-serif;">
      <div style="display:flex; align-items:center; gap:10px; padding:12px 16px; border-bottom:1px solid #2a2e3a; background:#11141c;">
        <strong style="font-size:14px;">Revision history</strong>
        <span style="color:#94a3b8;">every revision on record, newest first</span>
        <button id="obs-rev-close" style="margin-inline-start:auto; background:transparent; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">&times;</button>
      </div>
      <div style="padding:14px 16px;">
        <pre id="obs-rev-history-text" style="margin:0; padding:12px; background:#0d1017; border:1px solid #242938; border-radius:8px; color:#cbd5e1; font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap;">Reading the revisions…</pre>
        <div style="display:flex; gap:8px; margin-top:12px;">
          <button id="obs-rev-copy" style="background:#0f766e; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px; font-weight:600;">Copy</button>
          <button id="obs-rev-save" style="background:#334155; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px;">Save .txt</button>
          <button id="obs-rev-refresh" style="background:#334155; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px;">Refresh</button>
          <span id="obs-rev-note" style="color:#94a3b8; align-self:center;"></span>
        </div>
        <div style="margin-top:12px; color:#94a3b8; line-height:1.6;">
          Deterministic: no model is called. These are the records the drawing register writes, with the
          sheets each revision covered and how many elements it changed.
        </div>
      </div>
    </div>`;

  const textEl = root.querySelector("#obs-rev-history-text") as HTMLElement;
  const noteEl = root.querySelector("#obs-rev-note") as HTMLElement;

  const load = () => {
    textEl.textContent = "Reading the revisions…";
    try {
      const history = summarizeRevisions(listAllRevisions(), listSheets());
      textEl.textContent = formatRevisionHistory(history);
    } catch (e) {
      textEl.textContent = `Could not read the revisions: ${e instanceof Error ? e.message : String(e)}`;
    }
  };

  root.querySelector("#obs-rev-close")?.addEventListener("click", closeRevisionHistory);
  root.querySelector("#obs-rev-refresh")?.addEventListener("click", () => { noteEl.textContent = ""; load(); });
  root.querySelector("#obs-rev-save")?.addEventListener("click", () => {
    const text = textEl.textContent ?? "";
    if (!text.trim()) {
      noteEl.textContent = "Nothing to save yet.";
      return;
    }
    let projectName = "";
    try {
      projectName = String((getCurrentProject() as { name?: string } | null)?.name ?? "");
    } catch {
      /* no open project: the helper falls back to a neutral name */
    }
    const name = projectExportFileName(projectName, "revisions");
    try {
      const url = URL.createObjectURL(new Blob([`${text}\n`], { type: "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      noteEl.textContent = `Saved ${name}.`;
    } catch (e) {
      noteEl.textContent = `Could not save: ${e instanceof Error ? e.message : String(e)}`;
    }
  });

  root.querySelector("#obs-rev-copy")?.addEventListener("click", async () => {
    const text = textEl.textContent ?? "";
    try {
      await navigator.clipboard.writeText(text);
      noteEl.textContent = "Copied.";
    } catch {
      try {
        const range = document.createRange();
        range.selectNodeContents(textEl);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        noteEl.textContent = "Selected — press Ctrl+C.";
      } catch {
        noteEl.textContent = "Copy unavailable.";
      }
    }
  });

  load();
}

export function setupRevisionHistoryPanel(): void {
  try {
    registerCommand({
      id: "drawings.revisionHistory",
      label: "Drawings — Revision history",
      category: "Drawings",
      hint: "Every revision on record: label, date, status, sheets covered, who issued it",
      run: () => openRevisionHistory(),
    });
  } catch {
    /* command palette deferred */
  }
}

// Self-registering: this module is imported for its command.
if (typeof document !== "undefined") setupRevisionHistoryPanel();
