/**
 * Issue deadlines: the pure date decisions behind the issues panel's
 * assignee and due-date controls. Kept DOM-free so the boundary cases
 * (a date input meaning the end of its day, closed issues never late,
 * day counts that ignore the time of day) are testable without a browser.
 */
import type { Issue, IssueStatus } from "./types";

const DAY_MS = 86_400_000;

/** Statuses whose deadline still matters. A resolved or closed issue is never late. */
const OPEN_STATUSES: IssueStatus[] = ["open", "active"];

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * `YYYY-MM-DD` from `<input type="date">`, interpreted as the end of that local
 * day. An issue due "today" must not read as overdue the moment it is created.
 */
export function parseDueDateInput(value: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!m) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  // Reject 2026-02-31 style rollovers instead of silently shifting the deadline.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return date.getTime();
}

/** Inverse of {@link parseDueDateInput}, for the date input's own value. */
export function formatDueDateInput(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** True only for an issue that is still open or active and past its deadline. */
export function isOverdue(issue: Issue, now: number = Date.now()): boolean {
  if (!issue.dueDate || !Number.isFinite(issue.dueDate)) return false;
  if (!OPEN_STATUSES.includes(issue.status)) return false;
  return issue.dueDate < now;
}

/** Whole days from `now` to the deadline: 0 = due today, negative = late. */
export function daysUntilDue(dueDate: number, now: number = Date.now()): number {
  const startOfDay = (t: number) => {
    const d = new Date(t);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  return Math.round((startOfDay(dueDate) - startOfDay(now)) / DAY_MS);
}

/**
 * Short label for the issue row, or null when no deadline is set. Closed and
 * resolved issues show the plain date; open ones say how near or late it is.
 */
export function describeDue(issue: Issue, now: number = Date.now()): string | null {
  if (!issue.dueDate || !Number.isFinite(issue.dueDate)) return null;
  const date = new Date(issue.dueDate);
  if (Number.isNaN(date.getTime())) return null;
  if (!OPEN_STATUSES.includes(issue.status)) {
    return `due ${date.toLocaleDateString([], { month: "short", day: "numeric" })}`;
  }
  const days = daysUntilDue(issue.dueDate, now);
  if (days < 0) return `${-days} d overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} d`;
}
