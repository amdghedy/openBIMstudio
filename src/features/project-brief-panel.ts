/**
 * Project brief panel — what this project contains, in one block you can quote.
 *
 * The AI assistant answers from tools, and its system prompt forbids inventing
 * project facts. This panel is the same brief the assistant reads through the
 * `get_project_brief` tool, shown to the person: counts and names for the
 * model, levels, sheets, revisions and issues, with a Copy button for pasting
 * into a chat, an email or a review.
 *
 * It is deterministic: no model is called, so it works with no API key and it
 * says exactly what the project holds.
 */
import { briefFileName, collectProjectBrief, formatProjectBrief, type ProjectBriefFacts } from "../modules/ai/project-brief";
import { registerCommand } from "./command-palette";
import { openLateIssues } from "./late-issues-panel";
import { openDrawingRegisterPanel } from "./drawing-register-panel";
import { openRevisionHistory } from "./revision-history-panel";
import { openTeamPanel } from "./team-panel";
import { openActivityPanel } from "./activity-panel";

const PANEL_ID = "obs-project-brief-modal";

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
}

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

export function closeProjectBrief(): void {
  const el = document.getElementById(PANEL_ID);
  if (el) el.style.display = "none";
}

export async function openProjectBrief(): Promise<void> {
  const root = ensurePanel();
  root.style.display = "flex";
  root.innerHTML = `
    <div style="width:min(680px,94vw); max-height:86vh; overflow:auto; background:#151821; color:#e8eaf0; border:1px solid #2a2e3a; border-radius:12px; box-shadow:0 24px 60px rgba(0,0,0,.6); font:13px system-ui,sans-serif;">
      <div style="display:flex; align-items:center; gap:10px; padding:12px 16px; border-bottom:1px solid #2a2e3a; background:#11141c;">
        <strong style="font-size:14px;">Project brief</strong>
        <span style="color:#94a3b8;">what this project contains, as facts</span>
        <button id="obs-brief-close" style="margin-inline-start:auto; background:transparent; border:none; color:#94a3b8; font-size:20px; cursor:pointer;">&times;</button>
      </div>
      <div style="padding:14px 16px;">
        <pre id="obs-brief-text" style="margin:0; padding:12px; background:#0d1017; border:1px solid #242938; border-radius:8px; color:#cbd5e1; font:12.5px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap;">Reading the project…</pre>
        <div style="display:flex; gap:8px; margin-top:12px;">
          <button id="obs-brief-copy" style="background:#0f766e; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px; font-weight:600;">Copy</button>
          <button id="obs-brief-save" style="background:#334155; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px;">Save .txt</button>
          <button id="obs-brief-refresh" style="background:#334155; color:#f8fafc; border:none; padding:7px 14px; border-radius:6px; cursor:pointer; font-size:13px;">Refresh</button>
          <span id="obs-brief-note" style="color:#94a3b8; align-self:center;"></span>
        </div>
        <div id="obs-brief-open" style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; align-items:center;">
          <span style="color:#94a3b8; font-size:12px;">Go to</span>
          <button data-brief-open="late" title="Open the late issues panel" style="background:#334155; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px;">Late issues ›</button>
          <button data-brief-open="register" title="Open the drawing register" style="background:#334155; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px;">Drawing register ›</button>
          <button data-brief-open="revisions" title="Open the revision history" style="background:#334155; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px;">Revision history ›</button>
          <button data-brief-open="team" title="Open the project team" style="background:#334155; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px;">Project team ›</button>
          <button data-brief-open="activity" title="Open the project activity log" style="background:#334155; color:#f8fafc; border:none; padding:6px 12px; border-radius:6px; cursor:pointer; font-size:12px;">Activity log ›</button>
        </div>
        <div style="margin-top:12px; color:#94a3b8; line-height:1.6;">
          Deterministic: no model is called. The AI assistant reads the same facts through its
          <code>get_project_brief</code> tool, so a question about project scope is answered from these numbers.
        </div>
      </div>
    </div>`;

  const textEl = root.querySelector("#obs-brief-text") as HTMLElement;
  const noteEl = root.querySelector("#obs-brief-note") as HTMLElement;

  let lastFacts: ProjectBriefFacts | null = null;

  // Reading the project takes a few seconds on a cold project (measured: about
  // 3.5 s on the deployed build). Until it finishes the panel shows the
  // placeholder "Reading the project…", so Copy and Save must not be usable:
  // otherwise the clipboard or the .txt file holds that placeholder instead of
  // the brief, which is a plausible-looking wrong answer.
  const copyBtn = root.querySelector("#obs-brief-copy") as HTMLButtonElement | null;
  const saveBtn = root.querySelector("#obs-brief-save") as HTMLButtonElement | null;
  const setBusy = (busy: boolean) => {
    for (const b of [copyBtn, saveBtn]) {
      if (!b) continue;
      b.disabled = busy;
      b.style.opacity = busy ? "0.55" : "1";
      b.title = busy ? "Wait until the project has been read" : "";
    }
  };

  const load = async () => {
    lastFacts = null;
    setBusy(true);
    textEl.textContent = "Reading the project…";
    try {
      const facts = await collectProjectBrief();
      lastFacts = facts;
      textEl.textContent = formatProjectBrief(facts);
    } catch (e) {
      textEl.textContent = `Could not read the project: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      setBusy(false);
    }
  };

  root.querySelector("#obs-brief-close")?.addEventListener("click", closeProjectBrief);
  // The brief counts things (late issues, sheets, revisions, people, events);
  // each count has a screen behind it, and the brief sits above those panels,
  // so it closes first and then opens the one that was asked for.
  root.querySelectorAll<HTMLButtonElement>("[data-brief-open]").forEach((btn) => {
    btn.onclick = () => {
      const target = btn.getAttribute("data-brief-open") ?? "";
      closeProjectBrief();
      if (target === "late") void openLateIssues();
      else if (target === "register") openDrawingRegisterPanel();
      else if (target === "revisions") openRevisionHistory();
      else if (target === "team") openTeamPanel();
      else if (target === "activity") openActivityPanel();
    };
  });
  root.querySelector("#obs-brief-refresh")?.addEventListener("click", () => { noteEl.textContent = ""; void load(); });
  root.querySelector("#obs-brief-save")?.addEventListener("click", () => {
    const text = textEl.textContent ?? "";
    if (lastFacts === null || !text.trim()) {
      noteEl.textContent = "Nothing to save yet — the project has not been read.";
      return;
    }
    const name = briefFileName(lastFacts?.project.name ?? "");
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

  root.querySelector("#obs-brief-copy")?.addEventListener("click", async () => {
    const text = textEl.textContent ?? "";
    if (lastFacts === null) {
      noteEl.textContent = "Nothing to copy yet — the project has not been read.";
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      noteEl.textContent = "Copied.";
    } catch {
      // Clipboard blocked (permissions / non-secure context): select the text so
      // the user can copy it with the keyboard instead of losing it.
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

export function setupProjectBriefPanel(): void {
  try {
    registerCommand({
      id: "project.brief",
      label: "AI — Project brief",
      category: "Project",
      hint: "What this project contains, as facts the assistant can quote",
      run: () => { void openProjectBrief(); },
    });
  } catch {
    /* command palette deferred */
  }
}

// Self-registering: this module is imported for its command, so it must work
// whether or not boot reaches a setup call.
if (typeof document !== "undefined") setupProjectBriefPanel();
