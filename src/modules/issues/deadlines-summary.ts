/**
 * Overdue issues, as a list the assistant can read out.
 *
 * The project brief counts late issues ("2 overdue") but cannot name them, so a
 * question like "what is late and who owns it" could only be answered with a
 * number. This turns the same issue list into bounded rows: id, title, assignee
 * and how many days late, most late first.
 *
 * Pure and DOM-free; the lateness rule is the issues panel's own `isOverdue`,
 * so the list can never disagree with the red chip on a card.
 */
import { daysUntilDue, isOverdue } from "./deadlines";
import type { Issue } from "./types";

export interface OverdueIssue {
  id: string;
  title: string;
  assignee: string | null;
  /** Whole days past the deadline; 1 means it was due yesterday. */
  daysLate: number;
}

/** More than this is a report, not an answer: the tool summarizes past it. */
export const OVERDUE_MAX_ROWS = 20;

export interface OverdueSummary {
  total: number;
  rows: OverdueIssue[];
  /** True when rows were dropped to stay within the cap. */
  truncated: boolean;
}

/** Late issues, most late first, capped. Ties keep the order they were given. */
export function summarizeOverdue(
  issues: readonly Issue[],
  now: number = Date.now(),
  limit: number = OVERDUE_MAX_ROWS,
): OverdueSummary {
  const late: OverdueIssue[] = [];
  for (const issue of issues) {
    if (!isOverdue(issue, now)) continue;
    late.push({
      id: issue.id,
      title: String(issue.title ?? ""),
      assignee: issue.assignee ? String(issue.assignee) : null,
      // daysUntilDue is negative when the deadline has passed; lateness is its size.
      daysLate: Math.max(1, -daysUntilDue(issue.dueDate as number, now)),
    });
  }
  late.sort((a, b) => b.daysLate - a.daysLate);
  const cap = Math.max(0, Math.floor(limit));
  return {
    total: late.length,
    rows: late.slice(0, cap),
    truncated: late.length > cap,
  };
}

/** One line the assistant can quote, or null when nothing is late. */
export function describeOverdue(summary: OverdueSummary): string | null {
  if (!summary.total) return null;
  const head = `${summary.total} issue${summary.total === 1 ? "" : "s"} past the due date`;
  const rows = summary.rows
    .map((r) => `${r.title} (${r.assignee ?? "unassigned"}, ${r.daysLate} d late)`)
    .join("; ");
  const tail = summary.truncated ? `; +${summary.total - summary.rows.length} more` : "";
  return `${head}: ${rows}${tail}`;
}
