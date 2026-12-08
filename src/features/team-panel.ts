/**
 * Project team panel — the roster: who is on the project and in what role.
 *
 * Opened from the command palette ("Project — Team & roles"). The roster is
 * project data (see src/modules/projects/team.ts): it survives a reload and
 * travels inside the project file, so the people an issue is assigned to are
 * the people the project actually has.
 *
 * The footer counts the open work nobody owns; opening it lets the work be
 * handed to somebody on the roster right there, through the issues module's
 * own setAssignee, so the panel and the issue card cannot disagree.
 */
import {
  TEAM_ROLES,
  addMember,
  clearTeam,
  listTeam,
  loadTeam,
  removeMember,
  setMemberRole,
} from "../modules/projects/team";
import type { TeamMember } from "../modules/projects/types";
import {
  describeMemberIssue,
  describeMemberLoad,
  describeWorkloadNotes,
  memberIssues,
  offRosterCandidates,
  unassignedIssues,
  summarizeWorkload,
  type MemberIssueRow,
  type WorkloadSummary,
} from "../modules/projects/workload";
import { getIssues, setAssignee } from "../modules/issues/issues";
import { openIssueInPanel } from "./issues-panel";
import { registerCommand } from "./command-palette";

const PANEL_ID = "obs-team-modal";

const ROLE_COLOR: Record<string, { bg: string; fg: string }> = {
  Architect: { bg: "#1e3a8a", fg: "#bfdbfe" },
  Structural: { bg: "#7c2d12", fg: "#fed7aa" },
  "MEP engineer": { bg: "#065f46", fg: "#a7f3d0" },
  Contractor: { bg: "#78350f", fg: "#fde68a" },
  Reviewer: { bg: "#5b21b6", fg: "#ddd6fe" },
  Client: { bg: "#334155", fg: "#cbd5e1" },
};

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

function rowsHtml(load: WorkloadSummary): string {
  const team = listTeam();
  if (!team.length) {
    return `<div id="obs-team-empty" style="color:#94a3b8; font-size:13px; padding:10px 0; line-height:1.6;">
      No one on the project yet. Add the people who work on it and the discipline each answers for;
      the roster travels with the project file, so an issue assigned to them here still means
      something after the project is moved or reopened.
    </div>`;
  }
  return team
    .map((m: TeamMember) => {
      const c = ROLE_COLOR[m.role] ?? { bg: "#334155", fg: "#cbd5e1" };
      const row = load.members.find((w) => w.id === m.id);
      const label = row ? describeMemberLoad(row) : "no open issues";
      const loadColor = row && row.late ? "#fca5a5" : "#94a3b8";
      return `<div data-team-row="${esc(m.id)}" style="display:flex; gap:10px; align-items:center; padding:7px 0; border-bottom:1px solid #334155; font-size:13px;">
        <span data-team-name="${esc(m.id)}" style="flex:1; color:#e2e8f0;">${esc(m.name)}</span>
        <button data-team-load="${esc(m.id)}" data-team-toggle="${esc(m.id)}" title="Show the open issues assigned to ${esc(m.name)}"
          style="background:transparent; border:none; padding:0; cursor:${row && row.open ? "pointer" : "default"}; font-size:11px; color:${loadColor}; white-space:nowrap; text-decoration:${row && row.open ? "underline dotted" : "none"};">${esc(label)}</button>
        <span style="display:inline-block; padding:1px 7px; border-radius:4px; font-size:10px; font-weight:700; text-transform:uppercase; background:${c.bg}; color:${c.fg};">${esc(m.role)}</span>
        <select data-team-role="${esc(m.id)}" aria-label="Role for ${esc(m.name)}"
          style="background:#0f172a; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:3px 6px; font-size:12px;">
          ${TEAM_ROLES.map((r) => `<option value="${esc(r)}"${r === m.role ? " selected" : ""}>${esc(r)}</option>`).join("")}
        </select>
        <button data-team-remove="${esc(m.id)}" title="Remove ${esc(m.name)} from the project team"
          style="background:transparent; border:none; color:#94a3b8; font-size:16px; cursor:pointer;">&times;</button>
      </div>
      <div data-team-issues="${esc(m.id)}" style="display:none; padding:0 0 8px 12px; border-bottom:1px solid #334155;"></div>`;
    })
    .join("");
}

/** Roster x issues: the same read the panel draws, so a test can assert on it. */
function loadWorkload(): WorkloadSummary {
  return summarizeWorkload(listTeam(), getIssues() as Parameters<typeof summarizeWorkload>[1]);
}

export function openTeamPanel(onClose?: () => void): void {
  document.getElementById(PANEL_ID)?.remove();
  loadTeam();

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
    width: 720px; max-width: 95vw; max-height: 82vh;
    display: flex; flex-direction: column; overflow: hidden;
    border: 1px solid #334155; font-family: system-ui, sans-serif;
  `;

  card.innerHTML = `
    <div style="padding: 16px 20px; border-bottom: 1px solid #334155; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <h2 style="margin: 0; font-size: 18px; font-weight: 600; color: #38bdf8;">Project team</h2>
        <div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">
          Who is on this project and the discipline each answers for. The roster travels with the project file.
        </div>
      </div>
      <button id="obs-team-close" style="background: transparent; border: none; color: #94a3b8; font-size: 20px; cursor: pointer;">&times;</button>
    </div>

    <div style="padding: 10px 20px; background: #0f172a; border-bottom: 1px solid #334155; display: flex; gap: 10px; align-items: center;">
      <input id="obs-team-name" aria-label="Team member name" placeholder="Name…"
        style="background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 6px; padding: 6px 8px; font-size: 13px; flex: 1;">
      <select id="obs-team-role" aria-label="Team member role"
        style="background: #1e293b; color: #f8fafc; border: 1px solid #334155; border-radius: 6px; padding: 6px 8px; font-size: 13px;">
        ${TEAM_ROLES.map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join("")}
      </select>
      <button id="obs-team-add" style="background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 600;">Add</button>
      <button id="obs-team-clear" style="background: #334155; color: #f8fafc; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 13px;">Clear roster</button>
    </div>

    <div style="flex: 1; overflow-y: auto; padding: 12px 20px;">
      <div id="obs-team-rows">${rowsHtml(loadWorkload())}</div>
      <div id="obs-team-load-note" style="font-size: 12px; color: #94a3b8; padding-top: 10px; line-height: 1.6;"></div>
      <div id="obs-team-add-names" style="font-size: 12px; color: #94a3b8; padding-top: 6px; line-height: 1.8; display: flex; flex-wrap: wrap; gap: 6px; align-items: center;"></div>
      <div id="obs-team-unassigned" style="padding-top: 6px;"></div>
      <div id="obs-team-hint" style="font-size: 12px; color: #7dd3fc; padding-top: 4px;"></div>
      <div id="obs-team-note" style="min-height: 18px; font-size: 12px; color: #fca5a5; padding-top: 6px;"></div>
    </div>
  `;

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const host = card.querySelector("#obs-team-rows") as HTMLElement | null;
  const note = card.querySelector("#obs-team-note") as HTMLElement | null;
  const nameInput = card.querySelector("#obs-team-name") as HTMLInputElement | null;
  const roleSelect = card.querySelector("#obs-team-role") as HTMLSelectElement | null;

  const loadNote = card.querySelector("#obs-team-load-note") as HTMLElement | null;
  const addNames = card.querySelector("#obs-team-add-names") as HTMLElement | null;
  const unassignedHost = card.querySelector("#obs-team-unassigned") as HTMLElement | null;

  /** Whether the unassigned list is open; kept so a redraw leaves it open. */
  let unassignedOpen = false;

  /** Rows for the unassigned list: each one can be handed to somebody on the roster. */
  const unassignedRowsHtml = (rows: MemberIssueRow[]) => {
    const team = listTeam();
    if (!rows.length) {
      return '<div style="font-size:12px; color:#94a3b8;">Every open issue has an owner.</div>';
    }
    if (!team.length) {
      return (
        '<div style="font-size:12px; color:#94a3b8;">Nobody is on the project team yet. ' +
        'Add the people who can own this work above, then hand it out here.</div>'
      );
    }
    return rows
      .map((r) => {
        const opts =
          '<option value="">Unassigned</option>' +
          team
            .map((m) => '<option value="' + esc(m.name) + '">' + esc(m.name) + " · " + esc(m.role) + "</option>")
            .join("");
        return (
          '<div style="display:flex; gap:10px; align-items:center; font-size:12px; color:#cbd5e1; padding:2px 0;">' +
          '<span style="flex:1;">' + esc(r.title) + '</span>' +
          '<span style="color:' + (r.daysLate ? "#fca5a5" : "#94a3b8") + ';">' + esc(describeMemberIssue(r)) + '</span>' +
          '<select data-unassigned-assign="' + esc(r.id) + '" aria-label="Assign ' + esc(r.title) + '" ' +
          'style="background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:6px; padding:2px 6px; font-size:12px;">' +
          opts +
          "</select></div>"
        );
      })
      .join("");
  };

  /** Fill the open list and wire each picker to the issues module's own setAssignee. */
  const fillUnassigned = (list: HTMLElement) => {
    list.innerHTML = unassignedRowsHtml(unassignedIssues(getIssues()));
    list.querySelectorAll<HTMLSelectElement>("[data-unassigned-assign]").forEach((sel) => {
      sel.onchange = () => {
        const id = sel.getAttribute("data-unassigned-assign") ?? "";
        const name = sel.value;
        setAssignee(id, name);
        if (note) note.textContent = name ? "Assigned to " + name + "." : "Assignee cleared.";
        redraw();
      };
    });
  };

  /** "3 open issues assigned to nobody" becomes a control that hands them out. */
  const offerUnassigned = (load: WorkloadSummary) => {
    if (!unassignedHost) return;
    const n = load.unassigned.open;
    if (!n) {
      unassignedHost.innerHTML = "";
      unassignedOpen = false;
      return;
    }
    unassignedHost.innerHTML =
      '<button data-unassigned-toggle="1" title="Show the open issues nobody is assigned to" ' +
      'style="background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:999px; ' +
      'padding:2px 10px; font-size:12px; cursor:pointer;">Show the ' + n + ' unassigned</button>' +
      '<div data-unassigned-list="1" style="display:none; padding:6px 0 0 4px;"></div>';
    const btn = unassignedHost.querySelector("[data-unassigned-toggle]") as HTMLButtonElement | null;
    const list = unassignedHost.querySelector("[data-unassigned-list]") as HTMLElement | null;
    if (!btn || !list) return;
    if (unassignedOpen) {
      list.style.display = "block";
      fillUnassigned(list);
    }
    btn.onclick = () => {
      unassignedOpen = list.style.display === "none";
      list.style.display = unassignedOpen ? "block" : "none";
      if (unassignedOpen) fillUnassigned(list);
    };
  };
  const hint = card.querySelector("#obs-team-hint") as HTMLElement | null;

  /** The footer can name off-roster work; this turns the name into the add form. */
  const offerOffRoster = (load: WorkloadSummary) => {
    if (!addNames) return;
    const names = offRosterCandidates(load);
    if (!names.length) {
      addNames.innerHTML = "";
      return;
    }
    addNames.innerHTML =
      '<span>Add to the roster:</span>' +
      names
        .map(
          (n) =>
            '<button data-offroster-add="' + esc(n) + '" title="Put ' + esc(n) + ' on the project team" ' +
            'style="background:#1e293b; color:#f8fafc; border:1px solid #334155; border-radius:999px; ' +
            'padding:2px 10px; font-size:12px; cursor:pointer;">' + esc(n) + '</button>',
        )
        .join("");
    addNames.querySelectorAll<HTMLButtonElement>("[data-offroster-add]").forEach((btn) => {
      btn.onclick = () => {
        const name = btn.getAttribute("data-offroster-add") ?? "";
        if (nameInput) {
          nameInput.value = name;
          nameInput.focus();
        }
        roleSelect?.focus();
        if (hint) hint.textContent = "Pick the discipline " + name + " answers for, then press Add.";
      };
    });
  };

  const redraw = () => {
    const load = loadWorkload();
    if (host) host.innerHTML = rowsHtml(load);
    if (loadNote) loadNote.textContent = describeWorkloadNotes(load) ?? "";
    if (hint) hint.textContent = "";
    offerOffRoster(load);
    offerUnassigned(load);
    bindRows();
  };

  const fillIssues = (id: string, detail: HTMLElement) => {
    const member = listTeam().find((m) => m.id === id);
    if (!member) return;
    const rows = memberIssues(getIssues(), member.name);
    // Each row opens the issue in the issues panel. Reading the title here and
    // having nowhere to go from it was the dead end: the status, deadline and
    // comment thread are in that panel, not in this one.
    detail.innerHTML = rows.length
      ? rows
          .map(
            (r) =>
              '<button data-team-issue-open="' + esc(r.id) + '" title="Open ' + esc(r.title) + ' in the issues panel"' +
              ' style="display:flex; gap:10px; width:100%; box-sizing:border-box; text-align:start; background:transparent;' +
              ' border:none; border-radius:5px; padding:3px 4px; cursor:pointer; font:inherit; font-size:12px; color:#cbd5e1;">' +
              '<span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-decoration:underline dotted; text-underline-offset:2px;">' + esc(r.title) + '</span>' +
              '<span style="color:' + (r.daysLate ? "#fca5a5" : "#94a3b8") + '; white-space:nowrap;">' + esc(describeMemberIssue(r)) + '</span>' +
              '<span aria-hidden="true" style="color:#64748b;">\u203a</span>' +
              '</button>',
          )
          .join("")
      : '<div style="font-size:12px; color:#94a3b8;">No open issue is assigned to ' + esc(member.name) + '.</div>';

    detail.querySelectorAll<HTMLButtonElement>("[data-team-issue-open]").forEach((btn) => {
      btn.onclick = () => {
        const issueId = btn.getAttribute("data-team-issue-open") ?? "";
        // Close this panel without its onClose: the issues panel takes over, so
        // a late list reopened underneath would sit on top of the issue.
        overlay.remove();
        if (!openIssueInPanel(issueId)) openTeamPanel();
      };
    });
  };

  const bindRows = () => {
    host?.querySelectorAll<HTMLButtonElement>("[data-team-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-team-toggle") ?? "";
        const detail = host?.querySelector<HTMLElement>('[data-team-issues="' + id + '"]');
        if (!detail) return;
        const open = detail.style.display !== "none";
        detail.style.display = open ? "none" : "block";
        if (!open) fillIssues(id, detail);
      };
    });
    host?.querySelectorAll<HTMLButtonElement>("[data-team-remove]").forEach((btn) => {
      btn.onclick = () => {
        const id = btn.getAttribute("data-team-remove") ?? "";
        removeMember(id);
        redraw();
      };
    });
    host?.querySelectorAll<HTMLSelectElement>("[data-team-role]").forEach((sel) => {
      sel.onchange = () => {
        const id = sel.getAttribute("data-team-role") ?? "";
        setMemberRole(id, sel.value);
        redraw();
      };
    });
  };

  const submit = () => {
    const name = nameInput?.value ?? "";
    if (note) note.textContent = "";
    if (!name.trim()) {
      if (note) note.textContent = "Give the person a name first.";
      nameInput?.focus();
      return;
    }
    const added = addMember(name, roleSelect?.value ?? TEAM_ROLES[0]);
    if (!added) {
      if (note) note.textContent = "That name is already on the roster.";
      return;
    }
    if (nameInput) nameInput.value = "";
    redraw();
  };

  card.querySelector("#obs-team-add")?.addEventListener("click", submit);
  nameInput?.addEventListener("keydown", (ev) => {
    if ((ev as KeyboardEvent).key === "Enter") submit();
  });
  card.querySelector("#obs-team-clear")?.addEventListener("click", () => {
    clearTeam();
    redraw();
  });

  const close = () => {
    overlay.remove();
    onClose?.();
  };
  card.querySelector("#obs-team-close")?.addEventListener("click", close);
  overlay.addEventListener("click", (ev) => {
    if (ev.target === overlay) close();
  });

  redraw();
  nameInput?.focus();
}

try {
  registerCommand({
    id: "project.team",
    label: "Project — Team & roles",
    category: "Project",
    run: () => openTeamPanel(),
  });
} catch {
  /* command palette deferred */
}
