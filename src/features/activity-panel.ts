/**
 * Project activity panel — the project's own history, newest first.
 *
 * The collaboration panel shows who is connected right now; this shows what
 * happened: the project was opened or saved, revisions were recorded,
 * transmittals were issued, share links were created. The log is written by
 * the modules that own those events (projects, revisions, the drawing
 * register) and travels inside the project file.
 */
import {
  activityActor,
  clearActivity,
  listActivity,
  loadActivityLog,
  onActivityChange,
  setActivityActor,
  type ActivityEntry,
  type ActivityKind,
} from "../modules/collaboration/activity-log";
import { registerCommand } from "./command-palette";
import { openDrawingRegisterPanel } from "./drawing-register-panel";
import { openRevisionHistory } from "./revision-history-panel";
import { openCollaborationPanel } from "./collaboration-panel";
import { fmtDateTime } from "../core/region";

const PANEL_ID = "obs-activity-modal";

const KIND_STYLE: Record<ActivityKind, { bg: string; fg: string; label: string }> = {
  "project-open": { bg: "#1e3a8a", fg: "#bfdbfe", label: "Open" },
  "project-save": { bg: "#065f46", fg: "#a7f3d0", label: "Save" },
  "model-change": { bg: "#334155", fg: "#cbd5e1", label: "Model" },
  "revision-recorded": { bg: "#78350f", fg: "#fde68a", label: "Revision" },
  "sheet-issued": { bg: "#0f766e", fg: "#99f6e4", label: "Issued" },
  "share-link": { bg: "#5b21b6", fg: "#ddd6fe", label: "Share" },
};

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

function when(iso: string): string {
  try {
    return fmtDateTime(new Date(iso));
  } catch {
    return iso;
  }
}

/**
 * Where a log line came from. A revision line belongs to the revision history,
 * an issued line to the drawing register, a share line to the collaboration
 * panel; the log names the event, so the row can take the reader to it. Open
 * and save lines have no screen of their own and stay plain text.
 */
const OPENERS: Partial<Record<ActivityKind, () => void>> = {
  "revision-recorded": openRevisionHistory,
  "sheet-issued": openDrawingRegisterPanel,
  "share-link": openCollaborationPanel,
};

type KindFilter = ActivityKind | "all";

const OPEN_TITLE: Partial<Record<ActivityKind, string>> = {
  "revision-recorded": "the revision history",
  "sheet-issued": "the drawing register",
  "share-link": "the collaboration panel",
};
let activeKind: KindFilter = "all";

const FILTER_LABEL: Record<KindFilter, string> = {
  all: "All",
  "revision-recorded": "Revisions",
  "sheet-issued": "Issued",
  "share-link": "Shares",
  "project-save": "Saves",
  "project-open": "Opens",
  "model-change": "Model",
};

function countKinds(): Record<KindFilter, number> {
  const counts = { all: 0, "revision-recorded": 0, "sheet-issued": 0, "share-link": 0, "project-save": 0, "project-open": 0, "model-change": 0 } as Record<KindFilter, number>;
  for (const e of listActivity()) {
    counts.all += 1;
    if (e.kind in counts) counts[e.kind as KindFilter] += 1;
  }
  return counts;
}

function filtersHtml(): string {
  const counts = countKinds();
  const order: KindFilter[] = ["all", "revision-recorded", "sheet-issued", "share-link", "project-save", "project-open", "model-change"];
  return order
    .filter((k) => k === "all" || counts[k] > 0)
    .map((k) => {
      const on = activeKind === k;
      return `<button data-act-filter="${k}" title="Show ${FILTER_LABEL[k].toLowerCase()} entries"
        style="padding:3px 9px; border-radius:5px; cursor:pointer; font-size:11px; border:1px solid ${on ? "#3b82f6" : "#334155"}; background:${on ? "#1d4ed8" : "#1e293b"}; color:${on ? "#fff" : "#cbd5e1"};">${FILTER_LABEL[k]} (${counts[k]})</button>`;
    })
    .join(" ");
}

function rowsHtml(): string {
  const all = listActivity();
  const rows = activeKind === "all" ? all : all.filter((e) => e.kind === activeKind);
  if (!rows.length) {
    return `<div style="color:#94a3b8; font-size:13px; padding:10px 0; line-height:1.6;">
      Nothing recorded yet. Opening or saving a project, recording a revision, issuing a transmittal
      and creating a share link each add a line here, and the log travels with the project file.
    </div>`;
  }
  return rows
    .map((e: ActivityEntry) => {
      const k = KIND_STYLE[e.kind] ?? { bg: "#334155", fg: "#cbd5e1", label: e.kind };
      const opens = !!OPENERS[e.kind];
      const tag = opens ? "button" : "div";
      const openAttrs = opens
        ? ` data-act-open="${esc(e.kind)}" title="Open ${esc(OPEN_TITLE[e.kind] ?? "the screen this line came from")}"`
        : "";
      const openStyle = opens
        ? " width:100%; box-sizing:border-box; text-align:start; background:transparent; border:none; border-radius:5px; cursor:pointer; font:inherit;"
        : "";
      const chevron = opens ? `<span aria-hidden="true" style="color:#64748b;">›</span>` : "";
      return `<${tag}${openAttrs} style="display:flex; gap:10px; align-items:baseline; padding:7px 0; border-bottom:1px solid #334155; font-size:13px;${openStyle}">
        <span style="color:#94a3b8; min-width:135px;">${esc(when(e.at))}</span>
        <span style="display:inline-block; padding:1px 7px; border-radius:4px; font-size:10px; font-weight:700; text-transform:uppercase; background:${k.bg}; color:${k.fg};">${esc(k.label)}</span>
        <span style="flex:1; color:#e2e8f0;">${esc(e.summary)}</span>
        <span style="color:#94a3b8; font-size:11px;">${esc(e.actor)}</span>
        ${chevron}
      </${tag}>`;
    })
    .join("");
}

function activityCsv(): string {
  const header = ["at", "kind", "actor", "summary"];
  const lines = [header.join(",")];
  for (const e of listActivity()) {
    lines.push([e.at, e.kind, e.actor, e.summary].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","));
  }
  return lines.join("\n");
}

function downloadFile(content: string, filename: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function openActivityPanel(): void {
  document.getElementById(PANEL_ID)?.remove();
  loadActivityLog();

  const overlay = document.createElement("div");
  overlay.id = PANEL_ID;
  overlay.style.cssText = `
    position: fixed; inset: 0; z-index: 9999;
    background: rgba(15, 23, 42, 0.65); backdrop-filter: blur(4px);
    display: flex; align-items: center; justify-content: center;
  `;

  const card = document.createElement("div");
  card.style.cssText = `
    background: #1e293b; color: #f8fafc; border-radius: 12px;
    width: 820px; max-width: 95vw; max-height: 82vh;
    display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid #334155; font-family: system-ui, sans-serif;
  `;

  card.innerHTML = `
    <div style="padding: 16px 20px; border-bottom: 1px solid #334155; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <h2 style="margin: 0; font-size: 18px; font-weight: 600; color: #38bdf8;">Project activity</h2>
        <div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">
          What happened to this project, newest first. The log travels with the project file.
        </div>
      </div>
      <button id="obs-act-close" style="background: transparent; border: none; color: #94a3b8; font-size: 20px; cursor: pointer;">&times;</button>
    </div>

    <div style="padding: 10px 20px; background: #0f172a; border-bottom: 1px solid #334155; display: flex; gap: 10px; align-items: center;">
      <label style="font-size: 12px; color: #94a3b8;" for="obs-act-actor">Recorded as</label>
      <input id="obs-act-actor" value="${esc(activityActor())}" aria-label="Name recorded on new activity entries"
        style="background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 6px; padding: 4px 8px; font-size: 12px; width: 160px;">
      <button id="obs-act-csv" style="background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;">Export CSV</button>
      <button id="obs-act-clear" style="background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;">Clear log</button>
    </div>

    <div style="flex: 1; overflow-y: auto; padding: 12px 20px;">
      <div id="obs-act-filters" style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">${filtersHtml()}</div>
      <div id="obs-act-rows">${rowsHtml()}</div>
    </div>
  `;

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const redraw = () => {
    const host = card.querySelector("#obs-act-rows");
    if (host) host.innerHTML = rowsHtml();
    const filters = card.querySelector("#obs-act-filters");
    if (filters) filters.innerHTML = filtersHtml();
  };
  const off = onActivityChange(redraw);

  const close = () => {
    off();
    overlay.remove();
  };

  card.querySelector("#obs-act-filters")?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest?.("[data-act-filter]") as HTMLElement | null;
    if (!btn) return;
    activeKind = (btn.getAttribute("data-act-filter") ?? "all") as KindFilter;
    redraw();
  });

  card.querySelector("#obs-act-rows")?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest?.("[data-act-open]") as HTMLElement | null;
    if (!btn) return;
    const opener = OPENERS[(btn.getAttribute("data-act-open") ?? "") as ActivityKind];
    if (!opener) return;
    // Close this panel first: its overlay is z-index 9999 and would sit on top
    // of the screen it is opening (the same stacking mistake the team panel had).
    close();
    opener();
  });

  card.querySelector("#obs-act-close")?.addEventListener("click", close);
  overlay.addEventListener("click", (ev) => {
    if (ev.target === overlay) close();
  });

  card.querySelector("#obs-act-actor")?.addEventListener("change", (ev) => {
    setActivityActor((ev.target as HTMLInputElement).value);
  });

  card.querySelector("#obs-act-csv")?.addEventListener("click", () => {
    downloadFile(activityCsv(), "project-activity.csv", "text/csv");
  });

  card.querySelector("#obs-act-clear")?.addEventListener("click", () => {
    clearActivity();
    redraw();
  });
}

try {
  registerCommand({
    id: "project.activity",
    label: "Project — Activity log",
    category: "Project",
    run: () => openActivityPanel(),
  });
} catch {
  /* command palette deferred */
}
