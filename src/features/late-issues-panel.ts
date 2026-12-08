/**
 * Late issues panel — the issues past their due date, named, and handed out.
 *
 * The project brief counts late issues ("2 overdue") but cannot name them, so
 * the only answer to "what is late, and who owns it" used to be a number. This
 * panel shows the same rows the assistant reads through the
 * `list_overdue_issues` tool: title, owner and how many days late, most late
 * first.
 *
 * Reading the list was the end of the road: the one thing a project manager
 * does next with late work is give it to somebody. Each row carries the roster
 * as a picker, so the assignment happens where the problem is seen. The text
 * block above stays exactly what the assistant reads.
 *
 * Deterministic: no model is called, so it works with no API key, and the
 * lateness rule is the issues panel's own, so a row here can never disagree
 * with the red chip on a card.
 */
import { registerCommand } from "./command-palette";
import { openTeamPanel } from "./team-panel";
import { openIssueInPanel } from "./issues-panel";
import { listTeam } from "../modules/projects/team";
import { OVERDUE_MAX_ROWS, summarizeOverdue, type OverdueSummary } from "../modules/issues/deadlines-summary";

const PANEL_ID = "obs-late-issues-modal";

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

export function closeLateIssues(): void {
  const el = document.getElementById(PANEL_ID);
  if (el) el.style.display = "none";
}

function escAttr(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

function renderText(summary: OverdueSummary): string {
  if (!summary.total) return "No issue is past its due date.";
  const lines = summary.rows.map((r, i) => {
    const who = r.assignee ?? "unassigned";
    return `${String(i + 1).padStart(2, " ")}. ${r.title} — ${who}, ${r.daysLate} d late`;
  });
  const head =
    summary.total === 1
      ? "1 issue is past its due date."
      : `${summary.total} issues are past their due date.`;
  const tail = summary.truncated
    ? `\n\nShowing the ${summary.rows.length} latest-due of ${summary.total} (cap ${OVERDUE_MAX_ROWS}).`
    : "";
  return `${head}\n\n${lines.join("\n")}${tail}`;
}

export async function openLateIssues(): Promise<void> {
  const root = ensurePanel();
  root.style.display = "flex";
  root.innerHTML = `
    <div style="width:min(680px,94vw); max-height:86vh; overflow:auto; background:#151821; color:#e8eaf0; border:1px solid #2a2e3a; border-radius:12px; box-shadow:0 24px 60px rgba(0,0,0,.6); font:13px system-ui,sans-serif;">
      <div style="display:flex; align-items:center; gap:10px; padding:12px 16px; border-bottom:1px solid #2a2e3a; background:#11141c;">
        <strong style="font-size:14px;">Late issues</strong>
        <span style="color:#94a3b8;">open issues past their due date, most late first</span>
        <button id="obs-late-close" style="margin-inline-start:auto; background:transparent; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">&times;</button>
      </div>
      <div style="padding:14px 16px;">
        <div id="obs-late-actions" style="margin-top:12px; display:flex; flex-direction:column; gap:6px;"></div>
        <pre id="obs-late-issues-text" style="margin:0; padding:12px; background:#0d1017; border:1px solid #242938; border-radius:8px; color:#cbd5e1; font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap;">Reading the issues…</pre>
        <div style="display:flex; gap:8px; margin-top:12px;">
          <button id="obs-late-copy" style="background:#0f766e; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px; font-weight:600;">Copy</button>
          <button id="obs-late-refresh" style="background:#334155; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px;">Refresh</button>
          <span id="obs-late-note" style="color:#94a3b8; align-self:center;"></span>
        </div>
        <div style="margin-top:12px; color:#94a3b8; line-height:1.6;">
          Deterministic: no model is called. The AI assistant reads the same rows through its
          <code>list_overdue_issues</code> tool, so "what is late and who owns it" is answered from this list.
        </div>
      </div>
    </div>`;

  const textEl = root.querySelector("#obs-late-issues-text") as HTMLElement;
  const noteEl = root.querySelector("#obs-late-note") as HTMLElement;
  const actionsEl = root.querySelector("#obs-late-actions") as HTMLElement;

  /**
   * One picker per late issue, filled from the project roster. Assigning here
   * is the same call the issue card makes, so the card and this list cannot
   * disagree about who owns the work.
   */
  const renderActions = (rows: Array<{ id: string; title: string; assignee?: string }>) => {
    const team = listTeam();
    if (!rows.length) {
      actionsEl.innerHTML = "";
      return;
    }
    if (!team.length) {
      actionsEl.innerHTML =
        '<div style="font-size:12px; color:#94a3b8;">Nobody is on the project team yet. ' +
        'Add the people who can own this work, then pick an owner here.</div>' +
        '<button id="obs-late-open-team" style="align-self:flex-start; background:#334155; color:#f8fafc; ' +
        'border:none; padding:5px 12px; border-radius:6px; cursor:pointer; font-size:12px;">' +
        'Open Project — Team &amp; roles</button>';
      actionsEl.querySelector("#obs-late-open-team")?.addEventListener("click", () => {
        // The team panel is a modal of its own; this one has to step aside or it
        // covers it. Closing and reopening keeps the list the user came from.
        closeLateIssues();
        openTeamPanel(() => { void openLateIssues(); });
      });
      return;
    }
    actionsEl.innerHTML = rows
      .map((r, i) => {
        const opts =
          '<option value="">Unassigned</option>' +
          team
            .map(
              (m) =>
                '<option value="' + escAttr(m.name) + '"' + (m.name === r.assignee ? " selected" : "") + '>' +
                escAttr(m.name) + " · " + escAttr(m.role) + "</option>",
            )
            .join("");
        return (
          '<div style="display:flex; gap:8px; align-items:center; font-size:12px; color:#cbd5e1;">' +
          '<span style="min-width:18px; color:#64748b;">' + (i + 1) + '.</span>' +
          // The title opens the issue itself: the lateness and the owner are the
          // question, but the status, deadline and comment thread are on the
          // issue card in the issues panel, so a row has to lead there.
          '<button data-late-open="' + escAttr(r.id) + '" title="Open ' + escAttr(r.title) + ' in the issues panel" ' +
          'style="flex:1; text-align:start; background:transparent; border:none; padding:0; cursor:pointer; ' +
          'font:inherit; font-size:12px; color:#cbd5e1; text-decoration:underline dotted; text-underline-offset:2px;">' +
          escAttr(r.title) + ' <span aria-hidden="true" style="color:#64748b;">›</span></button>' +
          '<select data-late-assign="' + escAttr(r.id) + '" aria-label="Assign ' + escAttr(r.title) + '" ' +
          'style="background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:6px; padding:3px 6px; font-size:12px;">' +
          opts +
          "</select></div>"
        );
      })
      .join("");
    actionsEl.querySelectorAll<HTMLButtonElement>("[data-late-open]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-late-open") ?? "";
        // Close this panel first: the issues panel takes over, and a late list
        // left open would sit on top of the issue it opened.
        closeLateIssues();
        if (!openIssueInPanel(id)) void openLateIssues();
      };
    });
    actionsEl.querySelectorAll<HTMLSelectElement>("[data-late-assign]").forEach((sel) => {
      sel.onchange = async () => {
        const id = sel.getAttribute("data-late-assign") ?? "";
        const name = sel.value;
        try {
          const issuesMod = await import("../modules/issues/issues");
          issuesMod.setAssignee(id, name);
          noteEl.textContent = name ? `Assigned to ${name}.` : "Assignee cleared.";
          void load();
        } catch (e) {
          noteEl.textContent = `Could not assign: ${e instanceof Error ? e.message : String(e)}`;
        }
      };
    });
  };

  const load = async () => {
    textEl.textContent = "Reading the issues…";
    try {
      const issuesMod = await import("../modules/issues/issues");
      const issues = (issuesMod.getIssues?.() ?? []) as Parameters<typeof summarizeOverdue>[0];
      const summary = summarizeOverdue(issues);
      textEl.textContent = renderText(summary);
      renderActions(summary.rows as Array<{ id: string; title: string; assignee?: string }>);
    } catch (e) {
      textEl.textContent = `Could not read the issues: ${e instanceof Error ? e.message : String(e)}`;
      actionsEl.innerHTML = "";
    }
  };

  root.querySelector("#obs-late-close")?.addEventListener("click", closeLateIssues);
  root.querySelector("#obs-late-refresh")?.addEventListener("click", () => { noteEl.textContent = ""; void load(); });
  root.querySelector("#obs-late-copy")?.addEventListener("click", async () => {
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

  void load();
}

export function setupLateIssuesPanel(): void {
  try {
    registerCommand({
      id: "issues.late",
      label: "Issues — Late (past due)",
      category: "Issues",
      hint: "The issues past their due date, with owner and days late",
      run: () => { void openLateIssues(); },
    });
  } catch {
    /* command palette deferred */
  }
}

// Self-registering: this module is imported for its command, so it must work
// whether or not boot reaches a setup call.
if (typeof document !== "undefined") setupLateIssuesPanel();
