/** Floating Issues panel: create/expand/comment/status + BCF import/export. */
import { confirmDialog } from "./form-modal";
import { ctx } from "../core/context";
import {
  getIssues, createIssue, addComment, setStatus, setPriority, setAssignee, setDueDate, deleteIssue,
  goToViewpoint, getAuthor, setAuthor, onIssuesChanged,
} from "../modules/issues/issues";
import { describeDue, formatDueDateInput, isOverdue, parseDueDateInput } from "../modules/issues/deadlines";
import {
  ISSUE_FILTERS, ISSUE_FILTER_LABEL, filterIssues, issueCounts, type IssueFilter,
} from "../modules/issues/filters";
import { exportBCF, importBCF } from "../modules/issues/bcf";
import type { Issue, IssueComment, IssuePriority, IssueStatus } from "../modules/issues/types";
import { getCurrentProject } from "../modules/projects/projects";
import { uiAlert } from "../core/notify";

const panel = document.createElement("div");
panel.style.cssText = "position:absolute;top:210px;right:14px;width:310px;max-height:calc(100% - 230px);z-index:35;display:none;flex-direction:column;background:#171821;border:1px solid #2a2a35;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.5);font:12px system-ui,sans-serif;color:#e2e8f0;overflow:hidden";
panel.addEventListener("mousedown", (e) => e.stopPropagation());

const header = document.createElement("div");
header.style.cssText = "display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid #24252f;background:#1b1c26";
const body = document.createElement("div");
body.style.cssText = "overflow:auto;padding:8px;display:flex;flex-direction:column;gap:8px";
panel.append(header, body);

let expandedId: string | null = null;
let newFormOpen = false;
let bodyCollapsed = false;
let activeFilter: IssueFilter = "all";
const fileInput = document.createElement("input");
fileInput.type = "file"; fileInput.accept = ".bcfzip,.zip,.bcf"; fileInput.style.display = "none";

const STATUS_COLOR: Record<IssueStatus, string> = { open: "#38bdf8", active: "#f59e0b", resolved: "#22c55e", closed: "#6b7280" };
const PRIORITY_COLOR: Record<IssuePriority, string> = { low: "#6b7280", medium: "#f59e0b", high: "#ef4444" };
const ORDER_S: IssueStatus[] = ["open", "active", "resolved", "closed"];
const ORDER_P: IssuePriority[] = ["low", "medium", "high"];
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmtDate = (t: number) => new Date(t).toLocaleString([], { dateStyle: "short", timeStyle: "short" });

const MINI = "padding:3px 8px;background:#24252f;color:#cbd5e1;border:1px solid #34353f;border-radius:5px;cursor:pointer;font-size:10px";
const INP = "width:100%;box-sizing:border-box;padding:5px 7px;background:#12131a;border:1px solid #34353f;border-radius:5px;color:#e2e8f0;font-size:11px";

function miniBtn(label: string, onclick: () => void, title = "") {
  const b = document.createElement("button");
  b.textContent = label; b.title = title; b.style.cssText = MINI;
  b.onclick = (e) => { e.stopPropagation(); onclick(); };
  return b;
}

function renderHeader() {
  header.innerHTML = "";
  const all = getIssues();
  const counts = issueCounts(all, getAuthor());
  const title = document.createElement("span");
  title.textContent = activeFilter === "all"
    ? `🗣 Issues (${counts.all})`
    : `🗣 Issues (${filterIssues(all, activeFilter, getAuthor()).length} of ${counts.all})`;
  title.style.cssText = "font-weight:700;flex:1";
  header.appendChild(title);
  header.appendChild(miniBtn("＋ New", () => { newFormOpen = !newFormOpen; renderBody(); }, "Create issue from current view"));
  header.appendChild(miniBtn("⬇ BCF", () => {
    const p = getCurrentProject();
    void exportBCF(undefined, `${(p?.name ?? "issues").replace(/[^\w-]+/g, "_")}-issues.bcfzip`);
  }, "Export all issues as BCF 2.1"));
  header.appendChild(miniBtn("⬆", () => fileInput.click(), "Import BCF file"));
  header.appendChild(miniBtn(bodyCollapsed ? "▾" : "▴", () => {
    // Collapse/expand the panel body (this button used to be an empty handler).
    bodyCollapsed = !bodyCollapsed;
    body.style.display = bodyCollapsed ? "none" : "flex";
    renderHeader();
  }, bodyCollapsed ? "Expand the issues list" : "Collapse the issues list"));
}

function renderNewForm(container: HTMLElement) {
  if (!newFormOpen) return;
  const box = document.createElement("div");
  box.style.cssText = "border:1px solid #34353f;border-radius:8px;padding:8px;background:#1b1c26;display:grid;gap:6px";
  const t = document.createElement("input");
  t.placeholder = "Issue title…"; t.style.cssText = INP;
  const d = document.createElement("textarea");
  d.placeholder = "Description (optional)…"; d.rows = 2; d.style.cssText = INP + ";resize:vertical";
  const row = document.createElement("div");
  row.style.cssText = "display:flex;gap:6px;align-items:center";
  const create = document.createElement("button");
  create.textContent = "📷 Capture & Create";
  create.style.cssText = "flex:1;padding:6px;background:#2563eb;color:#fff;border:none;border-radius:5px;cursor:pointer;font-weight:600;font-size:11px";
  create.onclick = () => {
    if (!t.value.trim()) { t.focus(); return; }
    createIssue(t.value, d.value);
    newFormOpen = false; expandedId = null; renderBody(); renderHeader();
  };
  const authorLbl = document.createElement("span");
  authorLbl.textContent = `as ${getAuthor()}`;
  authorLbl.style.cssText = "opacity:.5;font-size:10px";
  row.append(create, authorLbl);
  box.append(t, d, row);
  container.appendChild(box);
}

function commentNode(c: IssueComment) {
  const el = document.createElement("div");
  el.style.cssText = "border-inline-start:2px solid #34353f;padding:4px 8px;margin-inline-start:4px;background:#15161d;border-radius:4px";
  el.innerHTML = `<div style="display:flex;gap:6px;font-size:10px;opacity:.65"><b>${esc(c.author)}</b><span>${fmtDate(c.date)}</span></div>
    <div style="margin-top:2px;white-space:pre-wrap">${esc(c.text)}</div>`;
  if (c.viewpoint) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:4px";
    if (c.viewpoint.thumbnail) {
      const img = document.createElement("img");
      img.src = c.viewpoint.thumbnail;
      img.style.cssText = "width:70px;border-radius:4px;border:1px solid #34353f;cursor:pointer";
      img.onclick = () => goToViewpoint(c.viewpoint!);
      row.appendChild(img);
    }
    row.appendChild(miniBtn("👁 Go to view", () => goToViewpoint(c.viewpoint!)));
    el.appendChild(row);
  }
  return el;
}

function issueNode(issue: Issue) {
  const expanded = expandedId === issue.id;
  const card = document.createElement("div");
  card.style.cssText = "border:1px solid #2a2a35;border-radius:8px;background:#1b1c26;overflow:hidden";

  const head = document.createElement("div");
  head.style.cssText = "display:flex;align-items:center;gap:8px;padding:8px;cursor:pointer";
  head.setAttribute("data-issue-head", issue.id);
  const dot = document.createElement("span");
  dot.style.cssText = `width:9px;height:9px;border-radius:50%;flex:none;background:${STATUS_COLOR[issue.status]}`;
  const title = document.createElement("span");
  title.style.cssText = "flex:1;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
  title.textContent = issue.title;
  const prio = document.createElement("span");
  prio.style.cssText = `font-size:9px;padding:2px 6px;border-radius:4px;color:#0f1117;font-weight:700;background:${PRIORITY_COLOR[issue.priority]}`;
  prio.textContent = issue.priority.toUpperCase();
  head.append(dot, title, prio);
  head.onclick = () => { expandedId = expanded ? null : issue.id; renderBody(); };

  const meta = document.createElement("div");
  meta.style.cssText = "display:flex;gap:8px;align-items:center;padding:0 8px 8px;font-size:10px;opacity:.6";
  meta.innerHTML = `<span>${esc(issue.author)}</span><span>${fmtDate(issue.createdAt)}</span><span>💬 ${issue.comments.length}</span>`;
  if (issue.viewpoint.thumbnail) {
    const img = document.createElement("img");
    img.src = issue.viewpoint.thumbnail;
    img.style.cssText = "width:44px;height:30px;object-fit:cover;border-radius:4px;border:1px solid #34353f;margin-inline-start:auto;cursor:pointer";
    img.title = "Go to viewpoint";
    img.onclick = (e) => { e.stopPropagation(); goToViewpoint(issue.viewpoint); };
    meta.appendChild(img);
  }
  // Assignment line: its own row, so a long name and the deadline stay readable
  // in a 310 px panel instead of fighting the author, date and thumbnail.
  const assignLine = document.createElement("div");
  assignLine.style.cssText = "display:flex;gap:6px;align-items:center;padding:0 8px 8px;font-size:10px";
  if (issue.assignee) {
    const who = document.createElement("span");
    who.textContent = `→ ${issue.assignee}`;
    who.title = `Assigned to ${issue.assignee}`;
    who.setAttribute("data-issue-assignee", issue.id);
    who.style.cssText = "opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1";
    assignLine.appendChild(who);
  }
  const due = describeDue(issue);
  if (due) {
    const chip = document.createElement("span");
    chip.textContent = due;
    chip.setAttribute("data-issue-due", issue.id);
    chip.style.cssText = `margin-inline-start:auto;white-space:nowrap;padding:1px 5px;border-radius:4px;font-weight:600;${isOverdue(issue)
      ? "background:#7f1d1d;color:#fecaca"
      : "background:#24252f;color:#cbd5e1"}`;
    assignLine.appendChild(chip);
  }
  if (assignLine.childElementCount) { meta.style.paddingBottom = "2px"; card.append(head, meta, assignLine); }
  else card.append(head, meta);

  if (!expanded) return card;

  const details = document.createElement("div");
  details.style.cssText = "padding:0 8px 8px;display:flex;flex-direction:column;gap:8px";
  if (issue.description) {
    const d = document.createElement("div");
    d.style.cssText = "opacity:.8;white-space:pre-wrap";
    d.textContent = issue.description;
    details.appendChild(d);
  }
  const btns = document.createElement("div");
  btns.style.cssText = "display:flex;gap:5px;flex-wrap:wrap";
  btns.append(
    miniBtn("👁 Go to view", () => goToViewpoint(issue.viewpoint)),
    miniBtn(`Status: ${issue.status}`, () => {
      const next = ORDER_S[(ORDER_S.indexOf(issue.status) + 1) % ORDER_S.length];
      setStatus(issue.id, next);
    }, "Cycle status"),
    miniBtn(`⚑ ${issue.priority}`, () => {
      const next = ORDER_P[(ORDER_P.indexOf(issue.priority) + 1) % ORDER_P.length];
      setPriority(issue.id, next);
    }, "Cycle priority"),
    miniBtn("🗑", () => { void confirmDialog("Delete issue", `Delete issue "${issue.title}"?`).then((ok) => { if (ok) { deleteIssue(issue.id); renderHeader(); } }); }, "Delete issue"),
  );
  details.appendChild(btns);

  // Assignment: BCF AssignedTo / DueDate have been in the model and the import
  // and export paths all along; this is the panel's control over them.
  const assignRow = document.createElement("div");
  assignRow.style.cssText = "display:flex;gap:6px;align-items:center";
  const whoIn = document.createElement("input");
  whoIn.value = issue.assignee ?? "";
  whoIn.placeholder = "Assignee…";
  whoIn.setAttribute("aria-label", "Issue assignee");
  whoIn.style.cssText = INP + ";flex:1";
  whoIn.onchange = () => { setAssignee(issue.id, whoIn.value); renderBody(); };
  const dueIn = document.createElement("input");
  dueIn.type = "date";
  dueIn.value = formatDueDateInput(issue.dueDate);
  dueIn.setAttribute("aria-label", "Issue due date");
  dueIn.title = "Due date";
  dueIn.style.cssText = INP + ";flex:none;width:128px";
  dueIn.onchange = () => { setDueDate(issue.id, parseDueDateInput(dueIn.value)); renderBody(); };
  assignRow.append(whoIn, dueIn);
  details.appendChild(assignRow);

  if (issue.comments.length) {
    const list = document.createElement("div");
    list.style.cssText = "display:flex;flex-direction:column;gap:6px";
    for (const c of issue.comments) list.appendChild(commentNode(c));
    details.appendChild(list);
  }

  const ta = document.createElement("textarea");
  ta.placeholder = "Add comment…"; ta.rows = 2; ta.style.cssText = INP + ";resize:vertical";
  const crow = document.createElement("div");
  crow.style.cssText = "display:flex;gap:6px;align-items:center";
  const withVp = document.createElement("label");
  withVp.style.cssText = "display:flex;align-items:center;gap:4px;font-size:10px;opacity:.75;white-space:nowrap";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  withVp.append(cb, "📷 view");
  const add = document.createElement("button");
  add.textContent = "Add";
  add.style.cssText = "padding:5px 12px;background:#2563eb;color:#fff;border:none;border-radius:5px;cursor:pointer;font-weight:600;font-size:11px";
  add.onclick = () => {
    if (!ta.value.trim()) return;
    addComment(issue.id, ta.value, cb.checked);
    renderBody();
  };
  crow.append(ta, withVp, add);
  details.append(ta, crow);

  card.appendChild(details);
  return card;
}

function renderBody() {
  body.innerHTML = "";
  const authorRow = document.createElement("div");
  authorRow.style.cssText = "display:flex;gap:6px;align-items:center;margin-bottom:2px";
  const a = document.createElement("input");
  a.value = getAuthor(); a.style.cssText = INP + ";flex:1";
  a.onchange = () => setAuthor(a.value);
  const al = document.createElement("span");
  al.textContent = "Author";
  al.style.cssText = "font-size:10px;opacity:.6;white-space:nowrap";
  authorRow.append(al, a);
  body.appendChild(authorRow);

  renderNewForm(body);

  const all = getIssues();
  if (!all.length && !newFormOpen) {
    body.innerHTML += `<div style="opacity:.5;font-size:11px;text-align:center;padding:14px;border:1px dashed #34353f;border-radius:8px">No issues yet.<br>Click <b>＋ New</b> to capture the current view as an issue.</div>`;
    return;
  }

  // Filter row: the two questions an engineer actually asks of a long list are
  // "which are mine" and "which are late", so those are one click, with counts.
  const counts = issueCounts(all, getAuthor());
  const filterRow = document.createElement("div");
  filterRow.style.cssText = "display:flex;gap:4px;flex-wrap:wrap;margin-bottom:2px";
  for (const f of ISSUE_FILTERS) {
    const b = document.createElement("button");
    b.textContent = `${ISSUE_FILTER_LABEL[f]} (${counts[f]})`;
    b.setAttribute("data-issue-filter", f);
    b.title = f === "mine" ? "Issues assigned to the author name above" : `Show ${ISSUE_FILTER_LABEL[f].toLowerCase()} issues`;
    b.style.cssText = `padding:3px 8px;border-radius:5px;cursor:pointer;font-size:10px;border:1px solid ${activeFilter === f ? "#3b82f6" : "#34353f"};background:${activeFilter === f ? "#1d4ed8" : "#24252f"};color:${activeFilter === f ? "#fff" : "#cbd5e1"}`;
    b.onclick = (e) => { e.stopPropagation(); activeFilter = f; renderAll(); };
    filterRow.appendChild(b);
  }
  body.appendChild(filterRow);

  const list = filterIssues(all, activeFilter, getAuthor());
  if (!list.length) {
    const none = document.createElement("div");
    none.style.cssText = "opacity:.5;font-size:11px;text-align:center;padding:14px;border:1px dashed #34353f;border-radius:8px";
    none.textContent = activeFilter === "mine"
      ? "No issues are assigned to this author name."
      : activeFilter === "overdue"
        ? "No open issue is past its due date."
        : activeFilter === "open"
          ? "No open issues."
          : "No issues yet.";
    body.appendChild(none);
    return;
  }
  for (const issue of list) body.appendChild(issueNode(issue));
}

function renderAll() { renderHeader(); renderBody(); }

fileInput.onchange = async () => {
  const f = fileInput.files?.[0];
  fileInput.value = "";
  if (!f) return;
  try {
    const n = await importBCF(f);
    uiAlert(`Imported ${n} issue(s) from BCF.`);
    renderAll();
  } catch (e: any) {
    uiAlert(`BCF import failed: ${e?.message ?? e}`);
  }
};

export function toggleIssuesPanel() {
  panel.style.display = panel.style.display === "none" || !panel.style.display ? "flex" : "none";
  if (panel.style.display === "flex") renderAll();
}
export function isIssuesPanelVisible() { return panel.style.display === "flex"; }

/**
 * Open the issues panel with one issue already expanded.
 *
 * The team panel lists a person's open work by title and lateness; those rows
 * are useless unless they land on the issue itself, where the status, deadline,
 * assignment and comment thread live. Returns false when the id is gone (an
 * issue deleted in another tab), so the caller can stay where it was instead of
 * showing an empty list.
 */
export function openIssueInPanel(issueId: string): boolean {
  const id = String(issueId ?? "");
  if (!id || !getIssues().some((i) => i.id === id)) return false;
  panel.style.display = "flex";
  expandedId = id;
  renderAll();
  requestAnimationFrame(() => {
    const head = panel.querySelector(`[data-issue-head="${id.replace(/["\\]/g, "\\$&")}"]`);
    head?.scrollIntoView({ block: "center" });
  });
  return true;
}

export function setupIssuesPanel() {
  ctx.rightHost.appendChild(panel);
  ctx.rightHost.appendChild(fileInput);
  onIssuesChanged(renderAll);
  ctx.features.issuesPanel = { toggle: toggleIssuesPanel, isVisible: isIssuesPanelVisible };
}