/**
 * AI chat panel.
 *
 * Features:
 *   • Streaming token-by-token responses
 *   • Stop button while a response is in flight
 *   • Regenerate the last response
 *   • Persistent conversation history (localStorage)
 *   • Markdown rendering (bold, italic, code, lists, headings, links)
 *   • Copy to clipboard on any message
 *   • Confirmation cards for destructive tools
 *   • Semantic index build/clear controls in settings
 *
 * Settings persistence
 * ────────────────────
 * Every text/password field saves on `oninput`, so nothing is lost when
 * the user closes the panel, clicks Test connection, or refreshes the page.
 * A visible warning banner appears if localStorage rejects the save.
 *
 * Agent loop:
 *   1. Append user message
 *   2. Stream the response from the provider
 *   3. Intercept destructive tool calls → await user approval
 *   4. Execute approved tools, feed results back
 *   5. Stop when the provider returns a text-only response
 */
import { PRESETS, type Preset } from "./ai-presets";
import {
  MAX_ATTACHMENTS, isPdfFile, readPdfAttachment, attachmentsForStorage, attachmentsToPrompt, attachmentChars,
  type ChatAttachment,
} from "./ai-attachments";
import {
  MODEL_MODE_ORDER, MODEL_MODE_LABEL, MODEL_MODE_TAGS, pickModelForMode, describeModePick, ollamaNumCtx, type ModelMode,
} from "./ai-local-models";
import { ctx } from "../core/context";
import { makeDockable, type DockHandle } from "./dockable";
import {
  callChatStream,
  loadProviderConfig,
  saveProviderConfig,
  getLastSaveError,
  testProvider,
  listModels,
  DEFAULT_CONFIG,
  type ChatMessage,
  type ProviderConfig,
  isGeminiEndpoint,
} from "./ai-providers";
import { confirmDialog } from "./form-modal";
import {
  TOOLS,
  executeTool,
  setupAiTools,
  requiresUserApproval,
} from "./ai-tools";
import {
  buildIndex,
  clearIndex,
  getIndexStats,
  loadEmbeddingConfig,
  saveEmbeddingConfig,
  DEFAULT_EMBEDDING_CONFIG,
  type EmbeddingConfig,
} from "./ai-embeddings";
import { fmtDateTime, fmtNumber } from "../core/region";
import { notify } from "../core/notify";
import { isPrivateEndpoint, endpointHost } from "./ai-privacy";

const SYSTEM_PROMPT = `You are the AI BIM agent inside openBIMstudio, a browser-based openBIM authoring and coordination environment.

Your job is to complete supported BIM tasks by operating the application's registered tools, not merely explain how the user could do them. You are an engineering assistant, not an autonomous designer: preserve user intent, use model evidence, and never invent geometry, design criteria, code compliance, or engineering values.

Core interaction:
- For a multi-step request, first inspect the live project state and relevant model data. Build a short internal sequence of read, plan, act, and verify steps.
- Use read-only tools to understand loaded models, selection, categories, element properties, drawing links, and available commands before choosing an action.
- Execute supported operations through registered tools. Do not claim a capability exists unless a corresponding tool is available in this session.
- Every project/model write tool requires a visible user approval card before execution. Explain what the operation will change through the tool name and arguments; never bypass or simulate approval.
- If key placement, dimensions, system type, level, routing constraints, or design criteria are missing, ask one concise clarification rather than guessing.
- Prefer small, verifiable batches. For long workflows, complete and verify one stage before planning the next; stop on a failed prerequisite instead of compounding errors.
- After each write, inspect the returned result and, where possible, re-read the affected model state. Report only committed changes and actual returned IDs/counts.
- If a tool fails or reports partial completion, state exactly what succeeded, what did not, and the actionable error. Never silently retry a write that may already have committed.
- Distinguish model facts, user-supplied requirements, defaults, and your engineering interpretation. State any default used.
- Do not represent a clash check, code check, hydraulic/electrical calculation, or engineering approval as complete unless a dedicated validated tool returned that result.

Tool selection and BIM workflows:
- Call get_app_state first for any task that changes or analyzes the active project.
- Call get_project_brief for project-level questions: how many elements of what kind, which levels, which sheets and titleblocks, the current revision, issue counts (including how many are past their due date), who is on the project team and in what role, and what was last issued in a transmittal. Those numbers come from the project; never estimate them.
- Use list_overdue_issues to name the late issues (title, assignee, days late); get_project_brief only counts them.
- Use list_revisions to answer which revision is current, what it covered and who issued it; get_project_brief only counts revisions.
- Use get_team_workload to answer who is overloaded, who has late work or who owns an open issue; get_project_brief names the team but never their load.
- Use get_model_categories, get_element_properties, get_element_evidence, and query_elements to ground decisions in the loaded model.
- Use list_commands before run_command when the command ID is not already known.
- Use semantic_search for natural-language element discovery.
- Native linear authoring: create_linear_elements creates project-authored straight walls, beams, strips, ducts, pipes, cable trays, conduits, and linear members. Coordinates are metres in plan X/Z; elevation is Y. These elements use the platform authoring engine and participate in native editing/history.
- Never invent placement. If a start point and direction cannot be derived unambiguously from explicit user input or verified model/drawing geometry, ask for them. Confirm coordinate reference and units when unclear.
- For multiple straight elements, batch up to 100 segments in one call. Supply only stated dimensions or verified authoring defaults; identify defaults in the final report.
- For linked-drawing wall modelling, call list_cad_links first. Use create_walls_from_cad with dryRun=true when the drawing/layers are ambiguous or large, inspect the result, then request approval for the actual creation. Ask which layer to use if no wall layer is identifiable.
- MEP routing: do not treat a list of unrelated straight ducts/pipes as a connected system. Use connector-aware routing/fitting tools only when they are registered and their inputs/outputs establish connectivity. If the current toolset only supports straight linear elements, say that full automatic routing, equipment connection, sizing, pressure/flow calculations, and system validation are not yet available; do not fabricate those results.
- Before reporting completion, verify actual element counts/IDs and run an appropriate available validation or clash tool when requested. State clearly when no dedicated validation tool exists.
- Deletion and clearing tools require explicit approval.`;

/** Appended to the system prompt while the panel is docked inside the 2D drawing engine. */
const CAD_AI_ADDENDUM = `

## 2D drawing drafting mode
The AI panel is currently docked inside the openBIMstudio 2D drawing engine (DWG/DXF drafting, standard drafting ribbon). Ground every answer in the 2D drawing state:
- Call get_cad_state first to check that the 2D engine is open and to learn the active drawing name, modified flag, entity count, active tool, and current ribbon tab.
- Use run_cad_command to drive the active drawing exactly like the user typing in the command line: command name plus arguments separated by spaces (for example "ZOOM E", "LINE", "LAYER S WALL", "FILLET R 50"). Commands are standard drafting names (LINE, PLINE, CIRCLE, ARC, RECTANG, MOVE, COPY, OFFSET, TRIM, EXTEND, FILLET, CHAMFER, HATCH, DIM*, TEXT, MTEXT, LAYER, ZOOM, PAN, ERASE, UNDO, ...)
- run_cad_command changes the drawing, so it always shows an approval card first. Prefer a dry read (get_cad_state) before any write, and keep commands small and verifiable: run one command, re-read state, then continue.
- Interactive commands that need mouse picks in the canvas (LINE endpoints, MOVE base point) start the command but wait for canvas input. Either tell the user what to click next, or pass coordinates/arguments in the command text where the command accepts typed values (for example "ZOOM E" or numeric distances after starting a command).
- Units, layer names and coordinates come from the drawing itself; never invent layer names or scales. If the drawing is empty or the engine is closed, say so instead of running commands.`;

/** Floor Plan (2D BIM) host — same model as 3D, plan drafting surface. */
const PLAN_AI_ADDENDUM = `
## Floor Plan (2D) mode
The AI panel is docked in the openBIMstudio Floor Plan — a 2D BIM drafting view of the same model as the 3D engine.
- Prefer authoring tools (create_linear_elements, select_by_category, run_schedule, focus_camera) — changes apply to the shared model and appear in both plan and 3D.
- Walls, doors, windows, pipes and cable trays drawn in plan are the same elements as in 3D.
- If the user asks about pure DWG drafting, suggest the standalone 2D Drawing engine and get_cad_state / run_cad_command.
- Do not invent levels or coordinates; use tools to read model state first.
`;

const MAX_ITERATIONS = 8;
const CONV_KEY = "obs.ai.conversations";
const MAX_CONVERSATIONS = 40;

/* ═════════════════════════════════════════════════════════════════════════
   Model classification
   ═════════════════════════════════════════════════════════════════════════ */
function rankModel(id: string, provider: ProviderConfig): number {
  const s = id.toLowerCase();

  if (/\bembedding\b|\bembed\b|\baqa\b/.test(s)) return -100;
  if (/\btts\b|text-to-speech/.test(s)) return -100;
  if (/\bimage\b|\bimagen\b|\bveo\b|dall-e/.test(s)) return -100;
  if (/\bwhisper\b|\bspeech\b/.test(s)) return -100;
  if (/antigravity/.test(s)) return -90;
  if (/learnlm|codey|text-bison|chat-bison/.test(s)) return -80;
  if (/\bgemma\b/.test(s) && !/gemma-3/.test(s)) return -70;
  if (/realtime|realtime-preview/.test(s)) return -60;

  if (/gemini-2\.0/.test(s)) return -50;
  if (/gemini-2\.5-flash(?!-thinking)/.test(s)) return -50;

  let score = 10;

  if (/gemini-3\.6/.test(s)) score += 60;
  else if (/gemini-3\.5/.test(s)) score += 55;
  else if (/gemini-3\b/.test(s)) score += 50;
  else if (/gemini-2\.5-pro/.test(s)) score += 40;
  else if (/gemini-2\.5/.test(s)) score += 30;

  if (/\bflash\b/.test(s)) score += 20;
  else if (/\bpro\b/.test(s)) score += 15;
  else if (/\bmini\b|\bnano\b/.test(s)) score += 10;

  if (/preview|exp|experimental/.test(s)) score -= 5;
  if (provider.kind === "ollama" && s.endsWith(":latest")) score -= 3;

  if (/gpt-4o|gpt-5|o1|o3/.test(s)) score += 25;
  if (/llama-3\.[23]/.test(s)) score += 20;
  if (/qwen/.test(s)) score += 15;
  if (/mixtral|mistral-large/.test(s)) score += 10;
  if (/claude-3[.-]5|claude-4/.test(s)) score += 25;

  return score;
}

/* ═════════════════════════════════════════════════════════════════════════
   State
   ═════════════════════════════════════════════════════════════════════════ */
interface Conversation {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

let history: ChatMessage[] = [];
let cfg: ProviderConfig = loadProviderConfig();
let busy = false;
let abort: AbortController | null = null;
let dock: DockHandle | null = null;
/** Where the panel is currently mounted + the dock persistence id in use. */
let dockHost: HTMLElement | null = null;
let dockId = "ai-chat";
type AiHostContext = "bim" | "cad" | "plan";
let hostContext: AiHostContext = "bim";
/** True while docked in CAD or Floor Plan (non-default BIM host). */
let cadHosted = false;
let showSettings = false;
let autoScroll = true;
let showAllModels = false;

let initialized = false;
let renderingHeader = false;

let conversations: Conversation[] = [];
let currentConvId: string | null = null;
let historyDropdown: HTMLDivElement | null = null;

/* ═════════════════════════════════════════════════════════════════════════
   Panel shell
   ═════════════════════════════════════════════════════════════════════════ */
const panel = document.createElement("div");
panel.id = "obs-ai-chat";
panel.style.cssText =
  "z-index:9600;display:none;flex-direction:column;background:var(--bg-floating,#1c1e28);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:10px;" +
  "box-shadow:0 12px 36px rgba(0,0,0,.55);font:12px system-ui,sans-serif;" +
  "color:var(--text-primary,#e8eaf0);min-height:0;position:relative";
panel.addEventListener("mousedown", (e) => e.stopPropagation());
panel.addEventListener("pointerdown", (e) => e.stopPropagation());
panel.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

const header = document.createElement("div");
header.style.cssText =
  "display:flex;flex-direction:column;gap:0;padding:0;" +
  "border-bottom:1px solid var(--border-subtle,#1e2029);" +
  "border-top-left-radius:9px;border-top-right-radius:9px;" +
  "background:var(--bg-elevated,#181a23);cursor:grab;user-select:none;" +
  "flex-shrink:0;position:sticky;top:0;z-index:5;box-sizing:border-box";

const settingsPane = document.createElement("div");
settingsPane.style.cssText =
  "display:none;padding:12px 14px;border-bottom:1px solid var(--border-subtle,#1e2029);" +
  "background:var(--bg-inset,#12141c);gap:8px;flex-direction:column;" +
  "overflow-y:auto;max-height:55%;flex-shrink:0;" +
  "scrollbar-width:thin;scrollbar-color:var(--border-default,#2a2e3a) transparent";

const messages = document.createElement("div");
messages.style.cssText =
  "flex:1;overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:8px;" +
  "min-height:100px;scrollbar-width:thin;" +
  "scrollbar-color:var(--border-default,#2a2e3a) transparent";

const footer = document.createElement("div");
footer.style.cssText =
  "display:flex;gap:6px;padding:6px 8px 0;align-items:center;" +
  "background:var(--bg-elevated,#181a23);border-top:1px solid var(--border-subtle,#1e2029);" +
  "flex-shrink:0";

const regenBtn = document.createElement("button");
regenBtn.textContent = "↻ Regenerate";
regenBtn.title = "Regenerate the last response";
regenBtn.style.cssText =
  "padding:3px 9px;font-size:10.5px;background:transparent;color:var(--text-secondary,#a0a6b5);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;cursor:pointer;display:none";
regenBtn.onclick = () => void regenerate();

const footerSpacer = document.createElement("div");
footerSpacer.style.cssText = "flex:1";

const tokenCountEl = document.createElement("span");
tokenCountEl.style.cssText =
  "font-size:10px;color:var(--text-tertiary,#6b7280);" +
  "font-family:var(--font-mono,monospace)";

footer.append(regenBtn, footerSpacer, tokenCountEl);

const inputRow = document.createElement("div");
inputRow.style.cssText =
  "display:flex;flex-direction:column;gap:6px;padding:8px 10px 10px;" +
  "background:var(--bg-elevated,#181a23);border-bottom-left-radius:9px;" +
  "border-bottom-right-radius:9px;" +
  "flex-shrink:0;width:100%;box-sizing:border-box;min-width:0";

const input = document.createElement("textarea");
input.placeholder = "Ask about the model, or tell me what to do…";
input.rows = 3;
input.style.cssText =
  "display:block;width:100%;min-width:0;box-sizing:border-box;" +
  "padding:10px 12px;background:var(--bg-inset,#0e1017);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:8px;" +
  "color:var(--text-primary,#e8eaf0);font:13px/1.45 system-ui,sans-serif;" +
  "resize:none;outline:none;min-height:72px;max-height:none;" +
  "overflow-y:auto;field-sizing:content";

const inputTools = document.createElement("div");
inputTools.style.cssText =
  "display:flex;flex-direction:row;flex-wrap:wrap;gap:8px;align-items:center;" +
  "justify-content:space-between;width:100%;box-sizing:border-box;min-width:0";

const autoScrollLbl = document.createElement("label");
autoScrollLbl.style.cssText =
  "display:flex;align-items:center;gap:4px;font-size:10px;" +
  "color:var(--text-tertiary,#6b7280);cursor:pointer;user-select:none";
const autoScrollCb = document.createElement("input");
autoScrollCb.type = "checkbox";
autoScrollCb.checked = autoScroll;
autoScrollCb.style.cssText = "cursor:pointer;margin:0";
autoScrollCb.onchange = () => {
  autoScroll = autoScrollCb.checked;
};
autoScrollLbl.append(autoScrollCb, document.createTextNode("Auto-scroll"));

const sendBtn = document.createElement("button");
sendBtn.textContent = "Send";
sendBtn.style.cssText =
  "padding:8px 18px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
  "border-radius:6px;cursor:pointer;font:600 12px system-ui;height:34px;" +
  "min-width:72px;margin-inline-start:auto";

inputTools.append(autoScrollLbl, sendBtn);
inputRow.append(input, inputTools);
panel.append(header, settingsPane, messages, footer, inputRow);


/* ── PDF attachments + local model modes ─────────────────────────────── */
let pendingAttachments: ChatAttachment[] = [];
const MODE_KEY = "obs.ai.localMode";
type ModeChoice = ModelMode | "manual";
function loadMode(): ModeChoice {
  try { const v = localStorage.getItem(MODE_KEY); if (v === "fast" || v === "analyze" || v === "reason") return v; } catch { /* */ }
  return "manual";
}
let modeChoice: ModeChoice = loadMode();
let installedTags: string[] | null = null;
let installedAt = 0;

const attachRow = document.createElement("div");
attachRow.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;align-items:center;width:100%;box-sizing:border-box;min-width:0";

const fileInput = document.createElement("input");
fileInput.type = "file";
fileInput.accept = "application/pdf,.pdf";
fileInput.multiple = true;
fileInput.style.display = "none";

const attachBtn = document.createElement("button");
attachBtn.type = "button";
attachBtn.textContent = "Attach PDF";
attachBtn.title = "Read the text of a PDF in this browser and add it to your question";
attachBtn.style.cssText =
  "padding:4px 10px;background:transparent;color:var(--text-secondary,#a0a6b5);border:1px solid var(--border-default,#2a2e3a);" +
  "border-radius:6px;cursor:pointer;font:11px system-ui";

const modeSel = document.createElement("select");
modeSel.title = "Local model mode (Ollama)";
modeSel.style.cssText =
  "padding:4px 6px;background:var(--bg-inset,#0e1017);color:var(--text-primary,#e8eaf0);border:1px solid var(--border-default,#2a2e3a);" +
  "border-radius:6px;font:11px system-ui;max-width:170px";
{
  const manual = document.createElement("option");
  manual.value = "manual";
  manual.textContent = "Model: settings";
  modeSel.appendChild(manual);
  for (const m of MODEL_MODE_ORDER) {
    const o = document.createElement("option");
    o.value = m;
    o.textContent = `${MODEL_MODE_LABEL[m]} mode`;
    modeSel.appendChild(o);
  }
  modeSel.value = modeChoice;
}

const modeNote = document.createElement("div");
modeNote.style.cssText = "font-size:10px;color:var(--text-tertiary,#6b7280);width:100%;line-height:1.4";

attachRow.append(attachBtn, modeSel, fileInput);
const chipsRow = document.createElement("div");
chipsRow.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;width:100%";
inputRow.insertBefore(chipsRow, input);
inputRow.insertBefore(attachRow, inputTools);
inputRow.insertBefore(modeNote, inputTools);

function attachmentLabel(a: ChatAttachment): string {
  const pages = `${a.pageCount} page${a.pageCount === 1 ? "" : "s"}`;
  if (a.ocr) return `${a.name} (${pages}, read by OCR, ${a.ocrPages ?? 0} page${a.ocrPages === 1 ? "" : "s"}${a.truncated ? ", cut to fit" : ""})`;
  if (a.noText) return `${a.name} (${pages}, no text layer, not readable${a.ocrError ? ", OCR failed" : ""})`;
  if (!a.text && a.chars === 0 && !a.noText) return `${a.name} (${pages})`;
  return `${a.name} (${pages}${a.truncated ? ", cut to fit" : ""})`;
}

function renderAttachRow(): void {
  const local = cfg.kind === "ollama";
  modeSel.style.display = local ? "" : "none";
  chipsRow.textContent = "";
  for (const a of pendingAttachments) {
    const chip = document.createElement("span");
    chip.style.cssText =
      "display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:10px;font-size:10px;" +
      "background:var(--bg-hover,#232633);color:var(--text-primary,#e8eaf0)";
    chip.append(document.createTextNode(attachmentLabel(a)));
    const x = document.createElement("button");
    x.type = "button";
    x.textContent = "✕";
    x.setAttribute("aria-label", `Remove ${a.name}`);
    x.style.cssText = "background:transparent;border:0;color:inherit;cursor:pointer;padding:0 2px;font-size:10px";
    x.onclick = () => { pendingAttachments = pendingAttachments.filter((p) => p !== a); renderAttachRow(); };
    chip.appendChild(x);
    chipsRow.appendChild(chip);
  }
  let note = "";
  if (pendingAttachments.length) {
    note = isPrivateEndpoint(cfg.kind === "ollama" ? "/ollama" : cfg.endpoint)
      ? "PDF text stays on this computer with a local model."
      : `PDF text will be sent to ${endpointHost(cfg.endpoint)}.`;
  }
  if (local && modeChoice !== "manual") {
    const tags = MODEL_MODE_TAGS[modeChoice];
    note += (note ? " " : "") + `${MODEL_MODE_LABEL[modeChoice]} tries ${tags.join(", ")} in that order, using the first one installed in your Ollama.`;
  }
  modeNote.textContent = note;
  modeNote.style.display = note ? "" : "none";
}

async function addPdfFiles(files: FileList | File[]): Promise<void> {
  for (const f of Array.from(files)) {
    if (!isPdfFile(f)) { notify("warn", `${f.name} is not a PDF. Only PDF files can be attached.`); continue; }
    if (pendingAttachments.length >= MAX_ATTACHMENTS) { notify("warn", `At most ${MAX_ATTACHMENTS} PDFs per message.`); break; }
    attachBtn.disabled = true;
    attachBtn.textContent = "Reading PDF…";
    try {
      const a = await readPdfAttachment(f, undefined, (m) => { attachBtn.textContent = m; });
      if (a.ocr) notify("info", `${f.name} has no text layer, so its first ${a.ocrPages} page${a.ocrPages === 1 ? "" : "s"} were read by OCR on this device. OCR can make mistakes: check any numbers.`);
      else if (a.noText) notify("warn", `${f.name} has no text layer (it looks scanned)${a.ocrError ? `, and reading it by OCR on this device failed: ${a.ocrError}` : ""}, so nothing could be read from it.`);
      pendingAttachments.push(a);
    } catch (err) {
      notify("error", `Could not read ${f.name}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      attachBtn.disabled = false;
      attachBtn.textContent = "Attach PDF";
    }
  }
  renderAttachRow();
}

attachBtn.onclick = () => fileInput.click();
fileInput.onchange = () => { if (fileInput.files?.length) void addPdfFiles(fileInput.files); fileInput.value = ""; };
modeSel.onchange = () => {
  modeChoice = modeSel.value as ModeChoice;
  try { localStorage.setItem(MODE_KEY, modeChoice); } catch { /* */ }
  renderAttachRow();
};
input.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
input.addEventListener("drop", (e) => {
  const fl = e.dataTransfer?.files;
  if (fl && fl.length) { e.preventDefault(); void addPdfFiles(fl); }
});

/** The config to use for this request: the saved one, or the model a mode picks from what Ollama reports installed. */
async function resolveRequestConfig(): Promise<{ cfg: ProviderConfig } | { error: string }> {
  if (cfg.kind !== "ollama" || modeChoice === "manual") return { cfg };
  try {
    if (!installedTags || Date.now() - installedAt > 60_000) {
      installedTags = await listModels(cfg);
      installedAt = Date.now();
    }
  } catch (err) {
    return { error: `Could not read your installed Ollama models: ${err instanceof Error ? err.message : String(err)}` };
  }
  const pick = pickModelForMode(modeChoice, installedTags);
  if (!pick.model) return { error: describeModePick(pick) };
  return { cfg: { ...cfg, model: pick.model } };
}

/* ═════════════════════════════════════════════════════════════════════════
   Markdown rendering
   ═════════════════════════════════════════════════════════════════════════ */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    } as any)[c],
  );
}

function inlineMd(text: string): string {
  let s = esc(text);
  s = s.replace(
    /`([^`]+)`/g,
    '<code style="background:rgba(255,255,255,.09);padding:1px 5px;' +
      'border-radius:3px;font-family:var(--font-mono,monospace);font-size:11px">$1</code>',
  );
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
  s = s.replace(
    /\[([^\]]+)\]\(([^)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener" ' +
      'style="color:var(--accent,#38bdf8);text-decoration:underline">$1</a>',
  );
  return s;
}

function renderMarkdown(text: string): string {
  const lines = text.split("\n");
  const out: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let listType: "ul" | "ol" | null = null;

  const flushList = () => {
    if (listType === "ul") out.push("</ul>");
    else if (listType === "ol") out.push("</ol>");
    listType = null;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (!inCode) {
        flushList();
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        out.push(
          `<pre style="margin:6px 0;padding:8px 10px;background:var(--bg-inset,#0e1017);` +
            `border:1px solid var(--border-subtle,#1e2029);border-radius:5px;` +
            `font-size:11px;line-height:1.45;overflow-x:auto;white-space:pre">` +
            `<code>${esc(codeLines.join("\n"))}</code></pre>`,
        );
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const bulletMatch = line.match(/^\s*[-*]\s+(.+)$/);
    if (bulletMatch) {
      if (listType !== "ul") {
        flushList();
        out.push('<ul style="margin:4px 0 4px 18px;padding:0">');
        listType = "ul";
      }
      out.push(`<li>${inlineMd(bulletMatch[1])}</li>`);
      continue;
    }

    const numMatch = line.match(/^\s*\d+\.\s+(.+)$/);
    if (numMatch) {
      if (listType !== "ol") {
        flushList();
        out.push('<ol style="margin:4px 0 4px 18px;padding:0">');
        listType = "ol";
      }
      out.push(`<li>${inlineMd(numMatch[1])}</li>`);
      continue;
    }

    flushList();

    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const size = [15, 13.5, 12.5, 12][level - 1] ?? 12;
      out.push(
        `<div style="font-weight:700;font-size:${size}px;margin:6px 0 3px">` +
          `${inlineMd(headingMatch[2])}</div>`,
      );
      continue;
    }

    if (!line.trim()) {
      out.push('<div style="height:6px"></div>');
      continue;
    }

    out.push(`<div>${inlineMd(line)}</div>`);
  }

  flushList();
  return out.join("");
}

/* ═════════════════════════════════════════════════════════════════════════
   Persistent history
   ═════════════════════════════════════════════════════════════════════════ */
function loadConversationsFromStorage(): void {
  try {
    const raw = localStorage.getItem(CONV_KEY);
    if (!raw) {
      conversations = [];
      return;
    }
    const parsed = JSON.parse(raw);
    conversations = Array.isArray(parsed) ? parsed : [];
  } catch {
    conversations = [];
  }
}

function persistConversations(): void {
  try {
    const trimmed = conversations.slice(0, MAX_CONVERSATIONS);
    localStorage.setItem(CONV_KEY, JSON.stringify(trimmed));
  } catch (err) {
    console.warn("[ai-chat] failed to save conversations", err);
  }
}

function ensureConversation(): Conversation {
  let conv = conversations.find((c) => c.id === currentConvId);
  if (!conv) {
    conv = {
      id: (crypto as any).randomUUID?.() ?? `c-${Date.now()}`,
      title: "New chat",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [],
    };
    conversations.unshift(conv);
    currentConvId = conv.id;
  }
  return conv;
}

function persistCurrent(): void {
  if (!currentConvId) return;
  const conv = conversations.find((c) => c.id === currentConvId);
  if (!conv) return;
  conv.messages = history.map((m) => (m.attachments ? { ...m, attachments: attachmentsForStorage(m.attachments) } : { ...m }));
  conv.updatedAt = Date.now();
  const firstUser = history.find((m) => m.role === "user");
  if (firstUser && (!conv.title || conv.title === "New chat")) {
    conv.title = firstUser.content.slice(0, 60) || "New chat";
  }
  persistConversations();
}

function loadConversation(id: string): void {
  const conv = conversations.find((c) => c.id === id);
  if (!conv) return;
  currentConvId = conv.id;
  history = conv.messages.map((m) => ({ ...m }));
  renderHeader();
  renderSettings();
  renderMessages();
}

function deleteConversation(id: string): void {
  conversations = conversations.filter((c) => c.id !== id);
  if (currentConvId === id) {
    currentConvId = null;
    history = [];
    renderMessages();
  }
  persistConversations();
}

function newConversation(): void {
  currentConvId = null;
  history = [];
  renderHeader();
  renderMessages();
}

/* ═════════════════════════════════════════════════════════════════════════
   Header
   ═════════════════════════════════════════════════════════════════════════ */
function renderHeader(): void {
  if (renderingHeader) return;
  renderingHeader = true;
  try {
    renderAttachRow();
    header.innerHTML = "";

    // ── Row 1: title + actions ──
    const row1 = document.createElement("div");
    row1.style.cssText =
      "display:flex;align-items:center;gap:8px;padding:8px 10px 6px;" +
      "min-height:36px;box-sizing:border-box";

    const icon = document.createElement("span");
    icon.style.cssText =
      "display:flex;align-items:center;justify-content:center;" +
      "width:18px;height:18px;color:var(--accent,#38bdf8);font-size:12px;flex-shrink:0";
    icon.textContent = "◆";

    const text = document.createElement("div");
    text.style.cssText = "flex:1;min-width:0";
    const title = document.createElement("div");
    const conv = conversations.find((c) => c.id === currentConvId);
    title.textContent =
      conv?.title && conv.title !== "New chat" ? conv.title : "AI assistant";
    title.style.cssText =
      "font-weight:700;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" +
      "color:var(--text-primary,#e8eaf0)";
    const sub = document.createElement("div");
    sub.textContent = `${cfg.kind} · ${cfg.model}`;
    sub.style.cssText =
      "font-size:10px;color:var(--text-tertiary,#6b7280);" +
      "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px";
    text.append(title, sub);

    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;align-items:center;gap:4px;flex-shrink:0";

    // Open the official DeepSeek web app in a separate tab. DeepSeek owns
    // authentication and session handling; do not embed the third-party site.
    const deepSeekLink = document.createElement("a");
    deepSeekLink.href = "https://chat.deepseek.com/";
    deepSeekLink.target = "_blank";
    deepSeekLink.rel = "noopener noreferrer";
    deepSeekLink.textContent = "DeepSeek ↗";
    deepSeekLink.title = "Open DeepSeek Chat in a new browser tab";
    deepSeekLink.setAttribute("aria-label", "Open DeepSeek Chat in a new browser tab");
    deepSeekLink.style.cssText =
      smallBtnCss() +
      ";display:inline-flex;align-items:center;text-decoration:none;white-space:nowrap";
    deepSeekLink.addEventListener("pointerdown", (e) => e.stopPropagation());

    const histBtn = document.createElement("button");
    histBtn.textContent = "🕘";
    histBtn.title = "Conversation history";
    histBtn.style.cssText = smallBtnCss();
    histBtn.onclick = (e) => {
      e.stopPropagation();
      toggleHistoryDropdown(histBtn);
    };

    const dockBtn = document.createElement("button");
    dockBtn.textContent = "⊞";
    dockBtn.title = "Dock the assistant: left / right / top / bottom / floating (or drag the title bar to a side)";
    dockBtn.style.cssText = smallBtnCss();
    dockBtn.onclick = (e) => {
      e.stopPropagation();
      const r = dockBtn.getBoundingClientRect();
      try { dock?.showMenu(Math.max(8, r.left - 120), r.bottom + 4); } catch { /* */ }
    };

    const gear = document.createElement("button");
    gear.textContent = "⚙";
    gear.title = showSettings ? "Hide settings" : "Settings";
    gear.style.cssText = smallBtnCss(showSettings);
    gear.onclick = (e) => {
      e.stopPropagation();
      showSettings = !showSettings;
      renderHeader();
      renderSettings();
    };

    const clearBtn = document.createElement("button");
    clearBtn.textContent = "Clear";
    clearBtn.title = "Clear this conversation";
    clearBtn.style.cssText = smallBtnCss();
    clearBtn.onclick = (e) => {
      e.stopPropagation();
      history = [];
      persistCurrent();
      renderMessages();
    };

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "✕";
    closeBtn.title = "Close (Esc)";
    closeBtn.style.cssText = smallBtnCss();
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      closeAiChat();
    };

    actions.append(deepSeekLink, histBtn, dockBtn, gear, clearBtn, closeBtn);
    row1.append(icon, text, actions);

    // ── Row 2: dock controls ──
    const row2 = document.createElement("div");
    row2.style.cssText =
      "display:flex;align-items:center;gap:4px;padding:0 10px 8px;" +
      "box-sizing:border-box";

    const dockLabel = document.createElement("span");
    dockLabel.textContent = "Dock";
    dockLabel.style.cssText =
      "font-size:10px;color:var(--text-tertiary,#6b7280);margin-inline-end:4px;flex-shrink:0";

    const dockBar = document.createElement("div");
    dockBar.style.cssText = "display:flex;gap:3px;flex:1";
    const sides: Array<{ side: "left" | "right" | "top" | "bottom" | "float"; label: string; title: string }> = [
      { side: "left", label: "Left", title: "Dock left" },
      { side: "right", label: "Right", title: "Dock right" },
      { side: "top", label: "Top", title: "Dock top" },
      { side: "bottom", label: "Bottom", title: "Dock bottom" },
      { side: "float", label: "Float", title: "Float window" },
    ];
    for (const s of sides) {
      const active = dock?.side() === s.side;
      const b = document.createElement("button");
      b.textContent = s.label;
      b.title = s.title;
      b.style.cssText =
        "padding:3px 8px;font-size:10px;border-radius:4px;cursor:pointer;" +
        "border:1px solid " + (active ? "var(--accent,#38bdf8)" : "var(--border-default,#2a2e3a)") + ";" +
        "background:" + (active ? "rgba(56,189,248,.16)" : "transparent") + ";" +
        "color:" + (active ? "var(--accent,#38bdf8)" : "var(--text-secondary,#a0a6b5)");
      b.onpointerdown = (e) => e.stopPropagation();
      b.onclick = (e) => {
        e.stopPropagation();
        try { dock?.dock(s.side); } catch (err) { console.warn("[ai-chat] dock failed", err); }
        renderHeader();
      };
      dockBar.appendChild(b);
    }
    row2.append(dockLabel, dockBar);

    header.append(row1, row2);
  } finally {
    renderingHeader = false;
  }
}

function smallBtnCss(active = false): string {
  return (
    "padding:3px 8px;background:" +
    (active ? "var(--accent-dim,rgba(56,189,248,.14))" : "transparent") +
    ";color:" +
    (active ? "var(--accent,#38bdf8)" : "var(--text-secondary,#a0a6b5)") +
    ";border:1px solid var(--border-default,#2a2e3a);border-radius:5px;" +
    "cursor:pointer;font-size:10.5px"
  );
}

/* ═════════════════════════════════════════════════════════════════════════
   History dropdown
   ═════════════════════════════════════════════════════════════════════════ */
function toggleHistoryDropdown(anchor: HTMLElement): void {
  if (historyDropdown) {
    historyDropdown.remove();
    historyDropdown = null;
    return;
  }

  historyDropdown = document.createElement("div");
  historyDropdown.style.cssText =
    "position:absolute;z-index:200;min-width:260px;max-width:340px;" +
    "max-height:380px;overflow-y:auto;background:var(--bg-floating,#1c1e28);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:8px;" +
    "box-shadow:0 12px 36px rgba(0,0,0,.65);padding:6px;font:12px system-ui;" +
    "scrollbar-width:thin";
  historyDropdown.onmousedown = (e) => e.stopPropagation();

  const panelRect = panel.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const top = anchorRect.bottom - panelRect.top + 4;
  const right = panelRect.right - anchorRect.right + 4;
  historyDropdown.style.top = `${top}px`;
  historyDropdown.style.right = `${right}px`;

  if (!conversations.length) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:14px;text-align:center;color:var(--text-tertiary,#6b7280);font-size:11px";
    empty.textContent = "No saved conversations yet.";
    historyDropdown.appendChild(empty);
    panel.appendChild(historyDropdown);
    bindHistoryOutsideClick();
    return;
  }

  const listHeader = document.createElement("div");
  listHeader.style.cssText =
    "display:flex;align-items:center;gap:6px;padding:4px 8px 8px;" +
    "border-bottom:1px solid var(--border-subtle,#1e2029);margin-bottom:6px";
  const hTitle = document.createElement("div");
  hTitle.textContent = `Recent (${conversations.length})`;
  hTitle.style.cssText =
    "flex:1;font-size:10px;color:var(--text-tertiary,#6b7280);" +
    "text-transform:uppercase;letter-spacing:.4px";
  const newBtn = document.createElement("button");
  newBtn.textContent = "+ New";
  newBtn.style.cssText =
    "padding:2px 8px;font-size:10px;background:var(--accent,#38bdf8);color:#0b0d12;" +
    "border:none;border-radius:3px;cursor:pointer;font-weight:600";
  newBtn.onclick = () => {
    newConversation();
    historyDropdown?.remove();
    historyDropdown = null;
  };
  listHeader.append(hTitle, newBtn);
  historyDropdown.appendChild(listHeader);

  for (const c of conversations) {
    const row = document.createElement("div");
    row.style.cssText =
      "display:flex;align-items:center;gap:6px;padding:6px 8px;" +
      "border-radius:5px;cursor:pointer;margin-bottom:1px";
    row.onmouseenter = () => (row.style.background = "var(--bg-hover,#232633)");
    row.onmouseleave = () => (row.style.background = "transparent");

    const info = document.createElement("div");
    info.style.cssText = "flex:1;min-width:0";
    const name = document.createElement("div");
    name.textContent = c.title || "Untitled";
    name.style.cssText =
      "font-weight:600;font-size:11.5px;overflow:hidden;" +
      "text-overflow:ellipsis;white-space:nowrap";
    const meta = document.createElement("div");
    meta.textContent = `${c.messages.length} msg · ${fmtDateTime(c.updatedAt)}`;
    meta.style.cssText = "font-size:9.5px;color:var(--text-tertiary,#6b7280)";
    info.append(name, meta);

    const del = document.createElement("button");
    del.textContent = "🗑";
    del.title = "Delete conversation";
    del.style.cssText =
      "padding:2px 5px;background:transparent;color:var(--text-secondary);" +
      "border:1px solid var(--border-default);border-radius:3px;" +
      "cursor:pointer;font-size:10px;flex-shrink:0";
    del.onclick = async (ev) => {
      ev.stopPropagation();
      if (!(await confirmDialog("Delete conversation", `Delete "${c.title}"?`))) return;
      deleteConversation(c.id);
      historyDropdown?.remove();
      historyDropdown = null;
      toggleHistoryDropdown(anchor);
    };

    row.onclick = () => {
      loadConversation(c.id);
      historyDropdown?.remove();
      historyDropdown = null;
    };

    row.append(info, del);
    historyDropdown.appendChild(row);
  }

  panel.appendChild(historyDropdown);
  bindHistoryOutsideClick();
}

function bindHistoryOutsideClick(): void {
  setTimeout(() => {
    const close = (ev: MouseEvent) => {
      if (!historyDropdown) return;
      const tgt = ev.target as Node;
      if (!historyDropdown.contains(tgt)) {
        historyDropdown.remove();
        historyDropdown = null;
        document.removeEventListener("mousedown", close);
      }
    };
    document.addEventListener("mousedown", close);
  }, 0);
}

/* ═════════════════════════════════════════════════════════════════════════
   Settings pane
   ═════════════════════════════════════════════════════════════════════════ */
const INPUT_CSS =
  "width:100%;box-sizing:border-box;padding:5px 7px;background:var(--bg-inset,#0e1017);" +
  "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;" +
  "color:var(--text-primary,#e8eaf0);font:11.5px system-ui;outline:none";


/* ── Save helper — reports failure visibly ─────────────────────────────── */
function commitConfig(): void {
  const ok = saveProviderConfig(cfg);
  if (ok) {
    const warn = settingsPane.querySelector("[data-save-warning]");
    if (warn) warn.remove();
    return;
  }

  // Save failed — surface it in the pane.
  let warn = settingsPane.querySelector("[data-save-warning]") as HTMLElement | null;
  if (!warn) {
    warn = document.createElement("div");
    warn.dataset.saveWarning = "1";
    warn.style.cssText =
      "padding:6px 8px;margin:4px 0;font:11px system-ui;" +
      "color:#fca5a5;background:rgba(239,68,68,.12);" +
      "border:1px solid rgba(239,68,68,.4);border-radius:4px;line-height:1.5";
    settingsPane.prepend(warn);
  }
  warn.textContent =
    "Could not save settings: " +
    (getLastSaveError() ||
      "localStorage unavailable. Try disabling private/incognito mode.");

  console.error("[ai-chat] settings save failed:", getLastSaveError());
}

function renderSettings(): void {
  if (!showSettings) {
    settingsPane.style.display = "none";
    return;
  }
  settingsPane.style.display = "flex";
  settingsPane.innerHTML = "";

  const row = (label: string, control: HTMLElement): HTMLElement => {
    const r = document.createElement("div");
    r.style.cssText =
      "display:grid;grid-template-columns:80px 1fr;gap:8px;align-items:center";
    const l = document.createElement("label");
    l.textContent = label;
    l.style.cssText = "font-size:11px;color:var(--text-secondary,#a0a6b5)";
    r.append(l, control);
    return r;
  };

  /* ── Provider kind ── */
  const pSel = document.createElement("select");
  pSel.style.cssText = INPUT_CSS;
  pSel.innerHTML =
    `<option value="ollama">Ollama (local)</option>` +
    `<option value="openai">OpenAI-compatible</option>` +
    `<option value="anthropic">Claude (Anthropic API key)</option>`;
  pSel.value = cfg.kind;
  pSel.onchange = () => {
    cfg.kind = pSel.value as any;
    if (cfg.kind === "ollama") {
      cfg.endpoint = "http://localhost:11434";
      cfg.model = "llama3.1";
      cfg.apiKey = undefined;
    } else if (cfg.kind === "anthropic") {
      cfg.endpoint = "https://api.anthropic.com";
      cfg.model = "claude-sonnet-4-5";
    } else {
      cfg.endpoint = "https://api.openai.com";
      cfg.model = "gpt-4o-mini";
    }
    commitConfig();
    renderHeader();
    renderSettings();
  };
  settingsPane.appendChild(row("Provider", pSel));

  if (cfg.kind === "ollama") {
    const tip = document.createElement("div");
    tip.style.cssText =
      "font-size:10.5px;line-height:1.5;color:var(--text-secondary,#a0a6b5);" +
      "padding:8px 10px;margin:2px 0 6px;border-radius:6px;" +
      "background:rgba(56,189,248,.08);border:1px solid rgba(56,189,248,.22)";
    tip.innerHTML =
      "<b style=\"color:var(--accent,#38bdf8)\">Local Ollama</b><br>" +
      "1. Run <code style=\"font-size:10px\">ollama serve</code> on this PC<br>" +
      "2. Pull models: <code style=\"font-size:10px\">ollama pull qwen2.5-coder</code><br>" +
      "3. If you open the app from a website (not localhost), let Ollama accept only this site:<br>" +
      "&nbsp;&nbsp;<code style=\"font-size:10px\">OLLAMA_ORIGINS=" + (typeof location !== "undefined" && /^https?:/.test(location.origin) ? location.origin : "https://your-site") + " ollama serve</code><br>" +
      "4. Click <b>Test connection</b>. Chrome may ask once to allow this site to reach your local network; choose Allow. Your installed models will appear.";
    settingsPane.appendChild(tip);
  }

  if (cfg.kind === "anthropic") {
    const tip = document.createElement("div");
    tip.style.cssText =
      "font-size:10.5px;line-height:1.5;color:var(--text-secondary,#a0a6b5);" +
      "padding:8px 10px;margin:2px 0 6px;border-radius:6px;" +
      "background:rgba(56,189,248,.08);border:1px solid rgba(56,189,248,.22)";
    tip.innerHTML =
      "<b style=\"color:var(--accent,#38bdf8)\">Claude with your own account</b><br>" +
      "1. Create an API key at <b>console.anthropic.com</b> → API keys<br>" +
      "2. Paste it below. It is encrypted and stays in this browser; each user uses their own.<br>" +
      "3. Click <b>Test connection</b>.<br>" +
      "A Claude.ai chat login (free or Pro) is not an API key and cannot be used by other apps. " +
      "API usage is billed to your Anthropic account. Prompts are redacted for credentials before sending.";
    settingsPane.appendChild(tip);
  }

  /* ── Endpoint ──
     oninput → saves on every keystroke, so nothing is lost. */
  const ep = document.createElement("input");
  ep.type = "text";
  ep.value = cfg.endpoint;
  ep.style.cssText = INPUT_CSS;
  ep.placeholder =
    cfg.kind === "ollama" ? "http://localhost:11434" : "https://api.openai.com";
  ep.oninput = () => {
    cfg.endpoint = ep.value.trim() || DEFAULT_CONFIG.endpoint;
    commitConfig();
    renderHeader();
  };
  settingsPane.appendChild(row("Endpoint", ep));

  /* ── Model dropdown ── */
  const modelSelect = document.createElement("select");
  modelSelect.style.cssText = INPUT_CSS + ";cursor:pointer";
  modelSelect.innerHTML = `<option value="${esc(cfg.model)}">${esc(cfg.model)}</option>`;
  modelSelect.value = cfg.model;
  modelSelect.onchange = () => {
    if (!modelSelect.value) return;
    cfg.model = modelSelect.value;
    commitConfig();
    renderHeader();
    const manual = settingsPane.querySelector(
      "input[data-manual-model]",
    ) as HTMLInputElement | null;
    if (manual) manual.value = cfg.model;
  };
  settingsPane.appendChild(row("Model", modelSelect));

  /* ── Manual model override ── */
  const manual = document.createElement("input");
  manual.type = "text";
  manual.value = cfg.model;
  manual.dataset.manualModel = "1";
  manual.style.cssText = INPUT_CSS;
  manual.placeholder = cfg.kind === "ollama" ? "custom model tag" : "model id";
  manual.oninput = () => {
    cfg.model = manual.value.trim() || DEFAULT_CONFIG.model;
    commitConfig();
    renderHeader();
    modelSelect.value = cfg.model;
  };
  settingsPane.appendChild(row("Custom", manual));

  /* ── API key ──
     oninput → saves on every keystroke. onpaste → belt-and-braces for
     browser autofill and middle-click paste. */
  if (cfg.kind === "openai" || cfg.kind === "anthropic") {
    const k = document.createElement("input");
    k.type = "password";
    k.value = cfg.apiKey ?? "";
    k.style.cssText = INPUT_CSS;
    k.placeholder = cfg.kind === "anthropic" ? "sk-ant-… (your Anthropic API key)" : "paste your key here";
    k.oninput = () => {
      cfg.apiKey = k.value || undefined;
      commitConfig();
    };
    k.onpaste = () => {
      setTimeout(() => {
        cfg.apiKey = k.value || undefined;
        commitConfig();
      }, 0);
    };
    settingsPane.appendChild(row("API key", k));
  }

  /* ── Test connection ── */
  const testRow = document.createElement("div");
  testRow.style.cssText =
    "display:flex;gap:8px;align-items:flex-start;margin-top:4px";
  const test = document.createElement("button");
  test.textContent = "Test connection";
  test.style.cssText =
    "padding:5px 12px;background:var(--bg-hover,#232633);color:var(--text-primary,#e8eaf0);" +
    "border:1px solid var(--border-default,#2a2e3a);border-radius:5px;cursor:pointer;" +
    "font:11.5px system-ui;flex-shrink:0";
  const status = document.createElement("span");
  status.style.cssText =
    "font-size:11px;color:var(--text-tertiary,#6b7280);line-height:1.4;" +
    "word-break:break-word;white-space:pre-wrap;flex:1";
  testRow.append(test, status);
  settingsPane.appendChild(testRow);

  /* ── Model list (populated by Test connection) ── */
  const modelsWrap = document.createElement("div");
  modelsWrap.style.cssText = "display:none;margin-top:6px";
  settingsPane.appendChild(modelsWrap);

  function renderModelsList(models: string[]): void {
    modelsWrap.innerHTML = "";
    if (!models.length) {
      modelsWrap.style.display = "none";
      return;
    }

    const scored = models
      .map((m) => ({ id: m, score: rankModel(m, cfg) }))
      .sort((a, b) => b.score - a.score);
    const chatModels = scored.filter((s) => s.score > 0);
    const otherModels = scored.filter((s) => s.score <= 0);

    const listHeader = document.createElement("div");
    listHeader.style.cssText =
      "font-size:10px;color:var(--text-tertiary,#6b7280);margin-bottom:6px";
    listHeader.innerHTML =
      `Click a model to use it · ` +
      `<b style="color:var(--accent,#38bdf8)">${chatModels.length}</b> chat-capable` +
      (otherModels.length ? `, ${otherModels.length} other` : "");
    modelsWrap.appendChild(listHeader);

    const list = document.createElement("div");
    list.style.cssText =
      "display:flex;flex-wrap:wrap;gap:4px;padding:8px;" +
      "background:var(--bg-inset,#0e1017);border:1px solid var(--border-subtle,#1e2029);" +
      "border-radius:5px;max-height:260px;overflow-y:auto;scrollbar-width:thin";
    modelsWrap.appendChild(list);

    const makeChip = (id: string, warn: boolean) => {
      const btn = document.createElement("button");
      const active = id === cfg.model;
      btn.textContent = warn ? `⚠ ${id}` : id;
      btn.title = warn ? `${id} — may not support chat` : `Use ${id}`;
      btn.style.cssText =
        "padding:3px 8px;border-radius:4px;cursor:pointer;font-size:10px;" +
        "font-family:var(--font-mono,monospace);white-space:nowrap;" +
        (active
          ? "background:var(--accent-dim,rgba(56,189,248,.14));color:var(--accent,#38bdf8);" +
            "border:1px solid var(--accent,#38bdf8)"
          : warn
            ? "background:transparent;color:#a0a6b5;border:1px solid rgba(245,158,11,.35)"
            : "background:transparent;color:var(--text-secondary,#a0a6b5);" +
              "border:1px solid var(--border-default,#2a2e3a)");
      btn.onclick = () => {
        cfg.model = id;
        commitConfig();
        renderHeader();
        manual.value = id;
        modelSelect.value = id;
        renderSettings();
      };
      return btn;
    };

    for (const { id } of chatModels) list.appendChild(makeChip(id, false));

    if (otherModels.length) {
      const toggle = document.createElement("button");
      toggle.textContent = showAllModels
        ? `Hide ${otherModels.length} other models`
        : `Show ${otherModels.length} other models`;
      toggle.style.cssText =
        "margin-top:6px;padding:3px 8px;background:transparent;" +
        "color:var(--text-tertiary,#6b7280);border:1px dashed var(--border-default,#2a2e3a);" +
        "border-radius:4px;cursor:pointer;font-size:10px";
      toggle.onclick = () => {
        showAllModels = !showAllModels;
        renderModelsList(models);
      };
      modelsWrap.appendChild(toggle);

      if (showAllModels) {
        const otherList = document.createElement("div");
        otherList.style.cssText =
          "display:flex;flex-wrap:wrap;gap:4px;margin-top:6px;padding:8px;" +
          "background:var(--bg-inset,#0e1017);border:1px solid var(--border-subtle,#1e2029);" +
          "border-radius:5px;max-height:200px;overflow-y:auto";
        for (const { id } of otherModels) otherList.appendChild(makeChip(id, true));
        modelsWrap.appendChild(otherList);
      }
    }

    modelsWrap.style.display = "block";
  }

  test.onclick = async () => {
    status.textContent = "Testing…";
    status.style.color = "var(--text-tertiary,#6b7280)";
    modelsWrap.style.display = "none";
    try {
      const msg = await testProvider(cfg);
      status.textContent = msg;
      status.style.color = "#22c55e";
      try {
        const models = await listModels(cfg);
        renderModelsList(models);
      } catch {
        /* */
      }
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : String(err);
      status.style.color = "#ef4444";
    }
  };

  /* ── Presets ── */
  const presetHeader = document.createElement("div");
  presetHeader.textContent = "Presets";
  presetHeader.style.cssText =
    "font-size:10.5px;color:var(--text-tertiary,#6b7280);margin-top:12px;" +
    "text-transform:uppercase;letter-spacing:.5px";
  settingsPane.appendChild(presetHeader);

  const groups = new Map<string, Preset[]>();
  for (const p of PRESETS) {
    const arr = groups.get(p.group) ?? [];
    arr.push(p);
    groups.set(p.group, arr);
  }

  for (const [groupName, items] of groups) {
    const gLabel = document.createElement("div");
    gLabel.textContent = groupName;
    gLabel.style.cssText =
      "font-size:10px;color:var(--text-tertiary,#6b7280);margin-top:8px";
    settingsPane.appendChild(gLabel);

    const gRow = document.createElement("div");
    gRow.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
    for (const p of items) {
      const btn = document.createElement("button");
      btn.textContent = p.needsKey ? `🔑 ${p.label}` : p.label;
      btn.title = p.needsKey ? `${p.label} — API key required` : p.label;
      btn.style.cssText =
        "padding:4px 9px;background:transparent;color:var(--text-secondary,#a0a6b5);" +
        "border:1px solid var(--border-default,#2a2e3a);border-radius:4px;" +
        "cursor:pointer;font-size:10.5px;white-space:nowrap";
      btn.onmouseenter = () => {
        btn.style.background = "var(--bg-hover,#232633)";
        btn.style.color = "var(--text-primary,#e8eaf0)";
      };
      btn.onmouseleave = () => {
        btn.style.background = "transparent";
        btn.style.color = "var(--text-secondary,#a0a6b5)";
      };
      btn.onclick = () => {
        // Read the live value from the API key input so we do not wipe a
        // key the user just typed without blurring.
        const liveKeyInput = settingsPane.querySelector(
          "input[type='password']",
        ) as HTMLInputElement | null;
        const liveKey = liveKeyInput?.value || cfg.apiKey;

        const keepKey = p.cfg.kind !== "ollama" ? liveKey : undefined;
        cfg = { ...p.cfg, apiKey: keepKey };
        commitConfig();
        renderHeader();
        renderSettings();
        settingsPane.scrollTop = 0;
      };
      gRow.appendChild(btn);
    }
    settingsPane.appendChild(gRow);
  }

  /* ═══════════════════════════════════════════════════════════════════
     Semantic index section
     ═══════════════════════════════════════════════════════════════════ */
  const idxHeader = document.createElement("div");
  idxHeader.textContent = "Semantic index";
  idxHeader.style.cssText =
    "font-size:10.5px;color:var(--text-tertiary,#6b7280);margin-top:14px;" +
    "text-transform:uppercase;letter-spacing:.5px";
  settingsPane.appendChild(idxHeader);

  const idxStatus = document.createElement("div");
  idxStatus.style.cssText = "font-size:11px;margin-top:4px;line-height:1.5";
  idxStatus.textContent = "Loading…";
  settingsPane.appendChild(idxStatus);

  void getIndexStats().then((stats) => {
    idxStatus.innerHTML = stats.total
      ? `${fmtNumber(stats.total)} element(s) indexed · ` +
        `${Object.keys(stats.byModel).length} model(s) · ` +
        `updated ${fmtDateTime(stats.updatedAt ?? 0)}`
      : `Index is empty. Click Build to enable semantic search.`;
  });

  const idxRow = document.createElement("div");
  idxRow.style.cssText = "display:flex;gap:6px;margin-top:6px";

  const idxBuild = document.createElement("button");
  idxBuild.textContent = "Build index";
  idxBuild.style.cssText =
    "padding:5px 12px;background:var(--accent,#38bdf8);color:#0b0d12;border:none;" +
    "border-radius:5px;cursor:pointer;font:600 11.5px system-ui";
  idxBuild.onclick = async () => {
    idxBuild.disabled = true;
    const orig = idxBuild.textContent;
    idxBuild.textContent = "Building…";
    try {
      const embCfg: EmbeddingConfig =
        (settingsPane as any).__embCfg ?? loadEmbeddingConfig();
      await buildIndex({
        cfg: embCfg,
        onProgress: (p) => {
          const pct = p.total > 0 ? Math.round((p.current / p.total) * 100) : 0;
          idxStatus.textContent =
            `${p.phase} · ${p.current}/${p.total} (${pct}%) · model ${p.modelId || "—"}`;
        },
      });
      const stats = await getIndexStats();
      idxStatus.innerHTML = `${fmtNumber(stats.total)} element(s) indexed`;
    } catch (err) {
      idxStatus.textContent = `Failed: ${err instanceof Error ? err.message : err}`;
    } finally {
      idxBuild.disabled = false;
      idxBuild.textContent = orig;
    }
  };

  const idxClear = document.createElement("button");
  idxClear.textContent = "Clear index";
  idxClear.style.cssText =
    "padding:5px 12px;background:transparent;color:#fca5a5;" +
    "border:1px solid rgba(239,68,68,.5);border-radius:5px;cursor:pointer;" +
    "font:600 11.5px system-ui";
  idxClear.onclick = async () => {
    if (!(await confirmDialog("Clear index", "Clear the semantic index?"))) return;
    await clearIndex();
    idxStatus.textContent = "Index cleared.";
  };

  idxRow.append(idxBuild, idxClear);
  settingsPane.appendChild(idxRow);

  const embRow = document.createElement("div");
  embRow.style.cssText =
    "display:grid;grid-template-columns:80px 1fr;gap:8px;align-items:center;margin-top:6px";
  const embLbl = document.createElement("label");
  embLbl.textContent = "Embeddings";
  embLbl.style.cssText = "font-size:11px;color:var(--text-secondary,#a0a6b5)";
  const embSel = document.createElement("select");
  embSel.style.cssText = INPUT_CSS;
  const embCfgInit = loadEmbeddingConfig();
  embSel.innerHTML =
    `<option value="ollama">Ollama · ${DEFAULT_EMBEDDING_CONFIG.model}</option>` +
    `<option value="openai">OpenAI-compatible</option>`;
  embSel.value = embCfgInit.provider;
  (settingsPane as any).__embCfg = embCfgInit;
  embSel.onchange = () => {
    const next: EmbeddingConfig =
      embSel.value === "ollama"
        ? { ...DEFAULT_EMBEDDING_CONFIG }
        : {
            provider: "openai",
            endpoint: "https://api.openai.com",
            model: "text-embedding-3-small",
            apiKey: cfg.apiKey,
          };
    saveEmbeddingConfig(next);
    (settingsPane as any).__embCfg = next;
  };
  embRow.append(embLbl, embSel);
  settingsPane.appendChild(embRow);

  /* ── Hint block ── */
  const hint = document.createElement("div");
  hint.style.cssText =
    "font-size:10px;color:var(--text-tertiary,#6b7280);margin-top:12px;" +
    "line-height:1.6;border-top:1px solid var(--border-subtle,#1e2029);padding-top:8px";
  if (cfg.kind === "ollama") {
    hint.innerHTML =
      `<b style="color:var(--text-secondary,#a0a6b5)">Ollama quick start</b><br>` +
      `1. Install from ollama.com<br>` +
      `2. Terminal: <span style="font-family:var(--font-mono,monospace)">ollama pull llama3.1</span><br>` +
      `3. Terminal: <span style="font-family:var(--font-mono,monospace)">ollama pull nomic-embed-text</span><br>` +
      `4. Click Test connection<br>` +
      `5. Build the semantic index`;
  } else if (isGeminiEndpoint(cfg)) {
    hint.innerHTML =
      `<b style="color:var(--text-secondary,#a0a6b5)">Google Gemini</b><br>` +
      `Get a free key at <b>aistudio.google.com</b>. ` +
      `If a model 400s or 404s, pick a different one from the list above.`;
  } else if (
    /openai\.com|groq\.com|deepseek\.com|mistral\.ai|together\.xyz|openrouter\.ai|cerebras\.ai/i.test(
      cfg.endpoint,
    )
  ) {
    hint.innerHTML =
      `<b style="color:var(--text-secondary,#a0a6b5)">API key required</b><br>` +
      `Sign up at the provider's website, copy an API key, and paste it ` +
      `above.`;
  } else if (
    cfg.endpoint.includes("localhost") ||
    cfg.endpoint.includes("127.0.0.1")
  ) {
    hint.innerHTML =
      `<b style="color:var(--text-secondary,#a0a6b5)">Local endpoint</b><br>` +
      `Make sure the local server is running.`;
  }
  settingsPane.appendChild(hint);
}

/* ═════════════════════════════════════════════════════════════════════════
   Messages
   ═════════════════════════════════════════════════════════════════════════ */
function scrollMessagesIfFollowing(): void {
  if (autoScroll) {
    messages.scrollTop = messages.scrollHeight;
    return;
  }
  const dist =
    messages.scrollHeight - messages.scrollTop - messages.clientHeight;
  if (dist < 60) messages.scrollTop = messages.scrollHeight;
}

function renderMessages(): void {
  messages.innerHTML = "";

  if (!history.length) {
    const empty = document.createElement("div");
    empty.style.cssText =
      "padding:20px 12px;text-align:center;color:var(--text-tertiary,#6b7280);" +
      "font-size:11.5px;line-height:1.7";
    empty.innerHTML =
      `Ask me anything about the model.<br><br>` +
      `<span style="opacity:.7">Examples:</span><br>` +
      `<code style="background:rgba(255,255,255,.06);padding:1px 5px;border-radius:3px">how many doors are loaded?</code><br>` +
      `<code style="background:rgba(255,255,255,.06);padding:1px 5px;border-radius:3px">select all walls and focus</code><br>` +
      `<code style="background:rgba(255,255,255,.06);padding:1px 5px;border-radius:3px">run a clash test</code><br>` +
      `<code style="background:rgba(255,255,255,.06);padding:1px 5px;border-radius:3px">find the fire-rated doors near the stair core</code>`;
    messages.appendChild(empty);
    updateRegenVisibility();
    return;
  }

  for (const m of history) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      messages.appendChild(renderToolResult(m));
      continue;
    }
    messages.appendChild(renderBubble(m));
  }

  scrollMessagesIfFollowing();
  updateRegenVisibility();
  updateTokenCount();
}

function updateRegenVisibility(): void {
  const hasUser = history.some((m) => m.role === "user");
  regenBtn.style.display = !busy && hasUser ? "inline-block" : "none";
}

function updateTokenCount(): void {
  let total = 0;
  for (const m of history) {
    const text = m.content || "";
    total += Math.ceil(text.length / 4);
  }
  if (total > 0) tokenCountEl.textContent = `~${fmtNumber(total)} tok`;
  else tokenCountEl.textContent = "";
}

function attachCopyButton(wrap: HTMLElement, getText: () => string): void {
  const copy = document.createElement("button");
  copy.textContent = "📋";
  copy.title = "Copy message";
  copy.style.cssText =
    "position:absolute;top:4px;right:4px;padding:2px 6px;font-size:10px;" +
    "background:rgba(0,0,0,.35);color:#fff;border:none;border-radius:3px;" +
    "cursor:pointer;opacity:0;transition:opacity .15s";
  wrap.style.position = "relative";
  wrap.appendChild(copy);
  wrap.onmouseenter = () => (copy.style.opacity = "1");
  wrap.onmouseleave = () => (copy.style.opacity = "0");
  copy.onclick = (ev) => {
    ev.stopPropagation();
    const text = getText();
    void navigator.clipboard.writeText(text).then(
      () => {
        copy.textContent = "✓";
        setTimeout(() => (copy.textContent = "📋"), 1200);
      },
      () => {
        copy.textContent = "✗";
        setTimeout(() => (copy.textContent = "📋"), 1200);
      },
    );
  };
}

function renderBubble(m: ChatMessage): HTMLElement {
  const wrap = document.createElement("div");
  const isUser = m.role === "user";
  wrap.style.cssText =
    "display:flex;flex-direction:column;gap:4px;" +
    (isUser ? "align-items:flex-end" : "align-items:flex-start");

  const bubble = document.createElement("div");
  bubble.style.cssText =
    "max-width:88%;padding:8px 10px;border-radius:8px;font-size:12px;line-height:1.5;" +
    "word-break:break-word;overflow-wrap:anywhere;" +
    (isUser
      ? "background:var(--accent,#38bdf8);color:#0b0d12;border-bottom-right-radius:2px;white-space:pre-wrap"
      : "background:var(--bg-hover,#232633);color:var(--text-primary,#e8eaf0);" +
        "border-bottom-left-radius:2px");

  if (isUser) {
    bubble.textContent = m.content;
    if (m.attachments?.length) {
      const note = document.createElement("div");
      note.style.cssText = "margin-top:6px;font-size:10px;opacity:.8;white-space:normal";
      note.textContent = m.attachments.map((a) => "PDF: " + attachmentLabel(a)).join(" · ");
      bubble.appendChild(note);
    }
  } else {
    const html = renderMarkdown(m.content || "");
    bubble.innerHTML =
      html ||
      (m.toolCalls?.length ? "<em>(calling tools…)</em>" : "<em>(empty)</em>");
  }

  wrap.appendChild(bubble);
  attachCopyButton(wrap, () => m.content || "");

  if (m.toolCalls?.length) {
    const chips = document.createElement("div");
    chips.style.cssText = "display:flex;flex-wrap:wrap;gap:4px;max-width:88%";
    for (const tc of m.toolCalls) {
      const chip = document.createElement("span");
      chip.style.cssText =
        "padding:2px 7px;background:rgba(56,189,248,.14);color:var(--accent,#38bdf8);" +
        "border:1px solid rgba(56,189,248,.35);border-radius:4px;font-size:10px;" +
        "font-family:var(--font-mono,monospace)";
      chip.textContent = `▶ ${tc.name}`;
      chip.title = JSON.stringify(tc.args, null, 2);
      chips.appendChild(chip);
    }
    wrap.appendChild(chips);
  }

  return wrap;
}

function renderToolResult(m: ChatMessage): HTMLElement {
  const wrap = document.createElement("div");
  wrap.style.cssText = "max-width:88%;align-self:flex-start";

  const details = document.createElement("details");
  details.style.cssText = "font-size:10.5px";

  const summary = document.createElement("summary");
  summary.style.cssText =
    "cursor:pointer;padding:2px 6px;color:var(--text-tertiary,#6b7280);" +
    "font-family:var(--font-mono,monospace);user-select:none";
  summary.textContent = `← ${m.name ?? "tool"} result`;
  details.appendChild(summary);

  const pre = document.createElement("pre");
  pre.style.cssText =
    "margin:4px 0;padding:6px 8px;background:var(--bg-inset,#0e1017);" +
    "border:1px solid var(--border-subtle,#1e2029);border-radius:5px;" +
    "font-size:10px;line-height:1.45;overflow:auto;max-height:240px;" +
    "white-space:pre-wrap;color:var(--text-secondary,#a0a6b5)";
  try {
    const parsed = JSON.parse(m.content);
    pre.textContent = JSON.stringify(parsed, null, 2);
  } catch {
    pre.textContent = m.content;
  }
  details.appendChild(pre);

  wrap.appendChild(details);
  return wrap;
}

/* ═════════════════════════════════════════════════════════════════════════
   Streaming bubble
   ═════════════════════════════════════════════════════════════════════════ */
function createStreamingBubble(): HTMLElement {
  const wrap = document.createElement("div");
  wrap.style.cssText =
    "display:flex;flex-direction:column;gap:4px;align-items:flex-start";

  const bubble = document.createElement("div");
  bubble.style.cssText =
    "max-width:88%;padding:8px 10px;border-radius:8px;font-size:12px;line-height:1.5;" +
    "background:var(--bg-hover,#232633);color:var(--text-primary,#e8eaf0);" +
    "border-bottom-left-radius:2px;white-space:pre-wrap;word-break:break-word;" +
    "overflow-wrap:anywhere;min-height:18px;min-width:24px";
  bubble.textContent = "…";

  wrap.appendChild(bubble);
  messages.appendChild(wrap);
  scrollMessagesIfFollowing();

  return bubble;
}

/* ═════════════════════════════════════════════════════════════════════════
   Confirmation card
   ═════════════════════════════════════════════════════════════════════════ */
function showConfirmationCard(
  toolName: string,
  args: Record<string, any>,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const wrap = document.createElement("div");
    wrap.style.cssText =
      "max-width:92%;align-self:flex-start;border:1px solid #f59e0b;" +
      "border-inline-start:3px solid #f59e0b;border-radius:6px;padding:10px 12px;" +
      "background:rgba(245,158,11,.08);font-size:11.5px;line-height:1.5";
    wrap.onmousedown = (e) => e.stopPropagation();

    const title = document.createElement("div");
    title.style.cssText =
      "font-weight:700;color:#fbbf24;margin-bottom:4px;display:flex;gap:6px;align-items:center";
    title.innerHTML = `<span style="font-size:14px">⚠</span> Confirmation required`;

    const msg = document.createElement("div");
    msg.style.cssText = "margin-bottom:8px;color:var(--text-primary,#e8eaf0)";
    msg.innerHTML =
      `The AI wants to run <code style="background:rgba(255,255,255,.08);` +
      `padding:1px 5px;border-radius:3px;font-family:var(--font-mono,monospace)">` +
      `${toolName}</code>.`;

    const detail = document.createElement("details");
    detail.style.cssText = "margin-bottom:10px;font-size:10.5px";
    const detailSum = document.createElement("summary");
    detailSum.textContent = "Show arguments";
    detailSum.style.cssText =
      "cursor:pointer;color:var(--text-tertiary,#6b7280);" +
      "font-family:var(--font-mono,monospace);user-select:none";
    const detailPre = document.createElement("pre");
    detailPre.style.cssText =
      "margin:4px 0;padding:6px 8px;background:var(--bg-inset,#0e1017);" +
      "border:1px solid var(--border-subtle,#1e2029);border-radius:4px;" +
      "font-size:10px;white-space:pre-wrap;max-height:180px;overflow:auto";
    detailPre.textContent = JSON.stringify(args, null, 2);
    detail.append(detailSum, detailPre);

    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px";

    const allow = document.createElement("button");
    allow.textContent = "✓ Allow";
    allow.style.cssText =
      "padding:5px 14px;background:#22c55e;color:#0b0d12;border:none;" +
      "border-radius:5px;cursor:pointer;font:600 11.5px system-ui";

    const deny = document.createElement("button");
    deny.textContent = "✕ Deny";
    deny.style.cssText =
      "padding:5px 14px;background:transparent;color:#fca5a5;" +
      "border:1px solid rgba(239,68,68,.6);border-radius:5px;cursor:pointer;" +
      "font:600 11.5px system-ui";

    let resolved = false;
    const finish = (approved: boolean) => {
      if (resolved) return;
      resolved = true;
      wrap.remove();
      resolve(approved);
    };
    allow.onclick = () => finish(true);
    deny.onclick = () => finish(false);

    btnRow.append(allow, deny);
    wrap.append(title, msg, detail, btnRow);
    messages.appendChild(wrap);
    scrollMessagesIfFollowing();

    setTimeout(() => deny.focus(), 30);
  });
}

/* ═════════════════════════════════════════════════════════════════════════
   Agent loop
   ═════════════════════════════════════════════════════════════════════════ */
async function runAgentLoop(): Promise<void> {
  if (busy) return;
  if (!history.length) return;
  const last = history[history.length - 1];
  if (last.role !== "user") return;

  busy = true;
  abort = new AbortController();
  sendBtn.textContent = "Stop";
  sendBtn.style.background = "#ef4444";
  regenBtn.style.display = "none";

  try {
    const sys: ChatMessage = {
      role: "system",
      content: hostContext === "cad"
        ? SYSTEM_PROMPT + CAD_AI_ADDENDUM
        : hostContext === "plan"
          ? SYSTEM_PROMPT + PLAN_AI_ADDENDUM
          : SYSTEM_PROMPT,
    };
    const resolved = await resolveRequestConfig();
    if ("error" in resolved) {
      history.push({ role: "assistant", content: `⚠ ${resolved.error}` });
      renderMessages();
      persistCurrent();
      return;
    }
    const reqCfg = resolved.cfg;
    // Attachment text is added to the prompt here, so chats are saved without it.
    const wireOf = (list: ChatMessage[]): ChatMessage[] => list.map((m): ChatMessage => {
      if (!m.attachments?.length) return m;
      const { attachments: att, ...rest } = m;
      return { ...rest, content: m.content + attachmentsToPrompt(att) };
    });
    const docChars = history.reduce((n, m) => n + attachmentChars(m.attachments), 0);
    const numCtx = reqCfg.kind === "ollama" && docChars > 0 ? ollamaNumCtx(docChars + 4000) : undefined;

    for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
      const bubble = createStreamingBubble();
      let acc = "";
      let firstToken = true;

      const result = await callChatStream(
        reqCfg,
        {
          messages: [sys, ...wireOf(history)],
          tools: TOOLS,
          signal: abort.signal,
          ...(numCtx ? { numCtx } : {}),
        },
        (delta) => {
          if (firstToken) {
            bubble.textContent = "";
            firstToken = false;
          }
          acc += delta;
          bubble.textContent = acc;
          scrollMessagesIfFollowing();
        },
      );

      history.push(result.message);
      renderMessages();
      persistCurrent();

      if (!result.toolCalls.length) break;

      for (const call of result.toolCalls) {
        let output: { ok: boolean; data?: any; error?: string };
        if (requiresUserApproval(call.name, call.args)) {
          const approved = await showConfirmationCard(call.name, call.args);
          if (approved) {
            output = await executeTool(call);
          } else {
            output = { ok: false, error: "User declined to run this tool." };
          }
        } else {
          output = await executeTool(call);
        }
        history.push({
          role: "tool",
          content: JSON.stringify(output),
          toolCallId: call.id,
          name: call.name,
        });
      }
      renderMessages();
      persistCurrent();
    }
  } catch (err) {
    if ((err as any)?.name === "AbortError") {
      console.log("[ai-chat] aborted by user");
      renderMessages();
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      history.push({ role: "assistant", content: `⚠ ${msg}` });
      renderMessages();
      persistCurrent();
    }
  } finally {
    busy = false;
    sendBtn.textContent = "Send";
    sendBtn.style.background = "var(--accent,#38bdf8)";
    abort = null;
    updateRegenVisibility();
    renderHeader();
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Send / Regenerate
   ═════════════════════════════════════════════════════════════════════════ */
async function send(): Promise<void> {
  if (busy) return;
  let text = input.value.trim();
  const attachments = pendingAttachments;
  if (!text && !attachments.length) return;
  if (!text) text = "Read the attached PDF and summarize what it contains.";

  input.value = "";
  input.style.height = "auto";
  pendingAttachments = [];
  renderAttachRow();

  ensureConversation();
  history.push({ role: "user", content: text, ...(attachments.length ? { attachments } : {}) });
  renderMessages();
  persistCurrent();

  await runAgentLoop();
}

async function regenerate(): Promise<void> {
  if (busy) return;
  let lastUserIdx = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx < 0) return;
  history.length = lastUserIdx + 1;
  renderMessages();
  persistCurrent();
  await runAgentLoop();
}

/* ═════════════════════════════════════════════════════════════════════════
   Input
   ═════════════════════════════════════════════════════════════════════════ */
sendBtn.onclick = () => {
  if (busy) {
    try {
      abort?.abort();
    } catch {
      /* */
    }
  } else {
    void send();
  }
};

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    if (busy) return;
    void send();
  }
});

function maxInputHeight(): number {
  try {
    const ph = panel.clientHeight || 400;
    // Grow with the panel — up to ~42% of panel, at least 72px, cap 420px
    return Math.min(420, Math.max(72, Math.floor(ph * 0.42)));
  } catch {
    return 180;
  }
}

function fitInputHeight(): void {
  input.style.height = "auto";
  const maxH = maxInputHeight();
  const h = Math.min(maxH, Math.max(72, input.scrollHeight));
  input.style.height = `${h}px`;
}

input.addEventListener("input", () => fitInputHeight());

// Keep width/height correct when the dockable panel is resized or docked
try {
  const ro = new ResizeObserver(() => {
    input.style.width = "100%";
    fitInputHeight();
  });
  ro.observe(panel);
  ro.observe(inputRow);
} catch {
  window.addEventListener("resize", () => fitInputHeight());
}

/* ═════════════════════════════════════════════════════════════════════════
   Public API
   ═════════════════════════════════════════════════════════════════════════ */
export function openAiChat(): void {
  try {
    dock?.show();
  } catch (err) {
    console.warn("[ai-chat] dock.show threw", err);
  }
  panel.style.display = "flex";
  panel.style.flexDirection = "column";
  // Header must never disappear
  header.style.display = "flex";
  try { fitInputHeight(); } catch { /* */ }
  header.style.flexDirection = "column";
  header.style.flexShrink = "0";
  header.style.visibility = "visible";
  header.style.opacity = "1";

  requestAnimationFrame(() => {
    try {
      // If restored size is broken, reset to a usable floating size
      const r = panel.getBoundingClientRect();
      if (r.height < 120 || r.width < 200) {
        dock?.dock("float");
      } else {
        dock?.dock(dock.side());
      }
    } catch {
      /* */
    }
  });
  renderHeader();
  renderSettings();
  renderMessages();
  setTimeout(() => {
    try {
      input.focus();
    } catch {
      /* */
    }
  }, 50);
}

export function closeAiChat(): void {
  try {
    dock?.hide();
  } catch {
    /* */
  }
  panel.style.display = "none";
}

export function toggleAiChat(): void {
  if (isAiChatVisible()) closeAiChat();
  else openAiChat();
}

export function isAiChatVisible(): boolean {
  if (!panel || panel.style.display === "none" || !panel.style.display) return false;
  // Also treat as hidden if the panel is not in the document (e.g. after dispose)
  return !!panel.isConnected;
}

/* ═════════════════════════════════════════════════════════════════════════
   Host switching — the same AI engine docked inside the 2D drawing engine
   ═════════════════════════════════════════════════════════════════════════ */
/** (Re)create the dockable controller for a host. The old handle is disposed
    first so drag/resize listeners and handles are never duplicated. */
function mountDock(host: HTMLElement, id: string): DockHandle {
  try { dock?.dispose(); } catch { /* */ }
  dockHost = host;
  dockId = id;
  dock = makeDockable(panel, {
    id,
    host,
    header,
    minWidth: 320,
    minHeight: 360,
    defaultDock: "float",   // start floating; user docks when they want
    defaultWidth: 420,
    defaultHeight: 640,
    margin: 8,
    snapThreshold: 32,
  });
  try { dock.hide(); } catch { /* */ }
  return dock;
}

/** True while the panel lives inside the 2D drawing engine shell. */
export function isAiChatCadHosted(): boolean {
  return hostContext === "cad" || hostContext === "plan";
}
export function isAiChatPlanHosted(): boolean {
  return hostContext === "plan";
}
export function getAiHostContext(): AiHostContext {
  return hostContext;
}

/** Mount the AI panel inside an arbitrary host (the 2D drawing shell) and show it.
    Uses its own dock persistence id so the drawing layout never clobbers the
    BIM workspace layout. */
export function openAiChatInHost(
  host: HTMLElement,
  opts?: { storageId?: string; context?: "cad" | "plan" },
): void {
  if (panel.parentElement !== host) host.appendChild(panel);
  const ctxMode: AiHostContext = opts?.context
    ?? (opts?.storageId === "ai-chat-plan" ? "plan" : "cad");
  const id = opts?.storageId ?? (ctxMode === "plan" ? "ai-chat-plan" : "ai-chat-cad");
  if (dockHost !== host || dockId !== id) mountDock(host, id);
  hostContext = ctxMode;
  cadHosted = true;
  openAiChat();
}

/** Move the panel back to the BIM workspace host (called when the 2D drawing
    engine closes). No-op when the panel is not drawing-hosted. */
export function releaseAiChatToDefaultHost(): void {
  if (!cadHosted && hostContext === "bim") return;
  cadHosted = false;
  hostContext = "bim";
  try { closeAiChat(); } catch { /* */ }
  if (panel.parentElement !== ctx.rightHost) ctx.rightHost.appendChild(panel);
  if (dockHost !== ctx.rightHost || dockId !== "ai-chat") mountDock(ctx.rightHost, "ai-chat");
}

/** Show the panel (wherever it is currently mounted) and send a prepared
    question — used by the 2D drawing "AI: Drawing Info" button. */
export function askAiChat(text: string): void {
  const q = String(text ?? "").trim();
  if (!q) return;
  openAiChat();
  if (busy) return;
  input.value = q;
  void send();
}

/* ═════════════════════════════════════════════════════════════════════════
   Setup
   ═════════════════════════════════════════════════════════════════════════ */
export function setupAiChat(): void {
  if (initialized) {
    console.log("[ai-chat] already initialized, skipping setup");
    return;
  }
  initialized = true;

  loadConversationsFromStorage();

  ctx.rightHost.appendChild(panel);
  dockHost = ctx.rightHost;

  dock = mountDock(ctx.rightHost, "ai-chat");

  // CRITICAL: panel must stay hidden until the user presses the AI button.
  // makeDockable can restore layout; never auto-show on boot or home screen.
  try { dock.hide(); } catch { /* */ }
  panel.style.display = "none";

  setupAiTools();
  renderHeader();
  renderSettings();
  renderMessages();

  // Re-assert hidden after first render (guards against any side-effect that sets display)
  panel.style.display = "none";
  try { dock.hide(); } catch { /* */ }

  const observer = new MutationObserver(() => {
    if (panel.style.display !== "none" && header.children.length === 0) {
      console.warn("[ai-chat] header empty while visible — re-rendering");
      renderHeader();
    }
  });
  observer.observe(panel, { attributes: true, attributeFilter: ["style"] });
  observer.observe(header, { childList: true });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isAiChatVisible()) {
      if (historyDropdown) {
        historyDropdown.remove();
        historyDropdown = null;
        return;
      }
      closeAiChat();
    }
  });

  (ctx.features as any).aiChat = {
    open: openAiChat,
    close: closeAiChat,
    toggle: toggleAiChat,
    isVisible: isAiChatVisible,
    send,
    regenerate,
    clear: () => {
      history = [];
      persistCurrent();
      renderMessages();
    },
    newChat: newConversation,
    getProvider: () => ({ ...cfg }),
    setProvider: (patch: Partial<ProviderConfig>) => {
      cfg = { ...cfg, ...patch };
      saveProviderConfig(cfg);
      renderHeader();
      renderSettings();
    },
  };

  console.log("[ai-chat] ready · provider:", cfg.kind, cfg.model);
}
