/**
 * Who is carrying the open issues, per person on the project team.
 *
 * The team panel knew the roster and the issues panel knew the issues, but
 * nothing joined them: a project manager could see "Sara Fathy — MEP engineer"
 * and, separately, a list of issues, without ever seeing that one person holds
 * most of the late work. This counts it.
 *
 * Pure and DOM-free. An issue is open and late by the issues panel's own rules
 * (`isOverdue`, and the open/active statuses it uses), so a number here can
 * never disagree with the chips on the cards.
 *
 * Two things the roster alone cannot show are reported too: work assigned to
 * nobody, and work assigned to a name that is not on the roster (a typo, or
 * someone who left the project).
 */
import { isOverdue } from "../issues/deadlines";
import type { Issue } from "../issues/types";
import type { TeamMember } from "./types";

export interface MemberWorkload {
  /** Roster id, so a row can be matched back to the team panel. */
  id: string;
  name: string;
  role: string;
  /** Issues still open or active. */
  open: number;
  /** Of those, the ones past their due date. */
  late: number;
}

export interface OffRosterWorkload {
  name: string;
  open: number;
  late: number;
}

export interface WorkloadSummary {
  /** One entry per roster member, in roster order (zero counts included). */
  members: MemberWorkload[];
  unassigned: { open: number; late: number };
  /** Assignees with work but no roster entry, most open first. */
  offRoster: OffRosterWorkload[];
  totals: { open: number; late: number };
}

const OPEN_STATUSES = ["open", "active"];

/** Case/space-insensitive key so "Amr Hassan" and "amr  hassan" are one person. */
function nameKey(name: string): string {
  return String(name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function isOpen(issue: Issue): boolean {
  return OPEN_STATUSES.includes(issue.status);
}

/**
 * Count open and late issues per roster member, plus the work that is assigned
 * to nobody and the work assigned to names the roster does not have.
 */
export function summarizeWorkload(
  team: readonly TeamMember[],
  issues: readonly Issue[],
  now: number = Date.now(),
): WorkloadSummary {
  const members: MemberWorkload[] = team.map((m) => ({
    id: m.id,
    name: m.name,
    role: m.role,
    open: 0,
    late: 0,
  }));
  const byKey = new Map<string, MemberWorkload>();
  for (const m of members) byKey.set(nameKey(m.name), m);

  const unassigned = { open: 0, late: 0 };
  const offRoster = new Map<string, OffRosterWorkload>();
  const totals = { open: 0, late: 0 };

  for (const issue of issues) {
    if (!isOpen(issue)) continue;
    const late = isOverdue(issue, now);
    totals.open += 1;
    if (late) totals.late += 1;

    const assignee = String(issue.assignee ?? "").trim();
    if (!assignee) {
      unassigned.open += 1;
      if (late) unassigned.late += 1;
      continue;
    }
    const key = nameKey(assignee);
    const member = byKey.get(key);
    if (member) {
      member.open += 1;
      if (late) member.late += 1;
      continue;
    }
    const existing = offRoster.get(key) ?? { name: assignee, open: 0, late: 0 };
    existing.open += 1;
    if (late) existing.late += 1;
    offRoster.set(key, existing);
  }

  return {
    members,
    unassigned,
    offRoster: [...offRoster.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name)),
    totals,
  };
}

/** "3 open · 1 late", or "no open issues". Late work is called out on its own. */
export function describeMemberLoad(m: MemberWorkload): string {
  if (!m.open) return "no open issues";
  const open = `${m.open} open`;
  return m.late ? `${open} · ${m.late} late` : open;
}

/** One line for the panel footer, or null when there is nothing to say. */
export function describeWorkloadNotes(summary: WorkloadSummary): string | null {
  const parts: string[] = [];
  if (summary.unassigned.open) {
    const late = summary.unassigned.late ? `, ${summary.unassigned.late} late` : "";
    parts.push(`${summary.unassigned.open} open issue${summary.unassigned.open === 1 ? "" : "s"} assigned to nobody${late}`);
  }
  if (summary.offRoster.length) {
    const names = summary.offRoster.map((p) => `${p.name} (${p.open})`).join(", ");
    parts.push(`assigned to ${names}, who ${summary.offRoster.length === 1 ? "is" : "are"} not on the roster`);
  }
  return parts.length ? `${parts.join("; ")}.` : null;
}
