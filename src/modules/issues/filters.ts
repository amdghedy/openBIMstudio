/**
 * Issue filters: which issues a person is looking at, and the counts behind the
 * filter row.
 *
 * The issues panel lists every issue the project has. On a real project that
 * list is long, and the two questions an engineer actually asks are "which of
 * these are mine" and "which are late". Both are pure decisions over the issue
 * list, so they live here — DOM-free, testable, and shared by the panel's
 * filter row and its header counts.
 */
import { isOverdue } from "./deadlines";
import type { Issue } from "./types";

export type IssueFilter = "all" | "open" | "mine" | "overdue";

export const ISSUE_FILTERS: IssueFilter[] = ["all", "open", "mine", "overdue"];

export const ISSUE_FILTER_LABEL: Record<IssueFilter, string> = {
  all: "All",
  open: "Open",
  mine: "Mine",
  overdue: "Overdue",
};

export interface IssueCounts {
  all: number;
  open: number;
  mine: number;
  overdue: number;
}

const isOpen = (issue: Issue): boolean => issue.status !== "closed" && issue.status !== "resolved";

/** The same name comparison the panel uses for the author, case-insensitive. */
const sameName = (a: string | undefined, b: string | undefined): boolean =>
  String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/** True when the issue passes the filter for the person named `author`. */
export function matchesFilter(issue: Issue, filter: IssueFilter, author: string, now: number = Date.now()): boolean {
  switch (filter) {
    case "open":
      return isOpen(issue);
    case "mine":
      return !!String(author ?? "").trim() && sameName(issue.assignee, author);
    case "overdue":
      return isOverdue(issue, now);
    case "all":
    default:
      return true;
  }
}

/** The issues a filter shows, in the order they were given. */
export function filterIssues(
  issues: readonly Issue[],
  filter: IssueFilter,
  author: string,
  now: number = Date.now(),
): Issue[] {
  return issues.filter((i) => matchesFilter(i, filter, author, now));
}

/** How many issues each filter would show. Counts are over the whole list. */
export function issueCounts(issues: readonly Issue[], author: string, now: number = Date.now()): IssueCounts {
  const counts: IssueCounts = { all: 0, open: 0, mine: 0, overdue: 0 };
  for (const issue of issues) {
    counts.all++;
    if (isOpen(issue)) counts.open++;
    if (matchesFilter(issue, "mine", author, now)) counts.mine++;
    if (isOverdue(issue, now)) counts.overdue++;
  }
  return counts;
}
