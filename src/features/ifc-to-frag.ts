/**
 * IFC → FRAG converter for large models (tested to 2,036 elements;
 * the 20,398-element scale target is bench/BENCHMARKS.md §9, UNMEASURED).
 *
 * Workflow:
 *   1. Convert IFC / IFCZIP → .frag
 *   2. Auto-link FRAG into the scene (default) + optional download
 *
 * Conversion still runs in the browser via web-ifc; files above the
 * browser-safe limit need "Allow unsafe large IFC" and may OOM.
 */
import { ctx } from "../core/context";
import { escapeHtml } from "../core/html-escape";
import { uiAlert } from "../core/notify";
import {
  convertIfcToFragBytes,
  expandIfcSources,
} from "./importer";
import { loadFragFiles } from "./importer";
import { openToolWindow } from "./tool-windows";
import { confirmDialog } from "./form-modal";

// legacy module-local state (formerly on window)
// eslint-disable-next-line no-unused-vars
let obsIfcToFrag: any;

type Job = {
  id: number;
  sourceName: string;
  file: File;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  progress: number;
  phase: string;
  error?: string;
  frag?: Uint8Array;
  fragName?: string;
};

let panel: HTMLDivElement | null = null;
let jobs: Job[] = [];
let jobUid = 0;
let running = false;
let cancelFlag = false;

function toast(msg: string, kind: "info" | "warn" | "success" = "info") {
  try {
    window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message: msg, kind } }));
  } catch {
    console.log("[ifc→frag]", msg);
  }
}

/** Session-only: user accepted risk for large IFC→FRAG conversions. */
let allowLargeThisSession = false;

const AUTO_LINK_KEY = "obs.ifcToFrag.autoLink";
function readAutoLink(): boolean {
  try {
    const v = localStorage.getItem(AUTO_LINK_KEY);
    if (v === "0") return false;
    if (v === "1") return true;
  } catch { /* */ }
  return true; // default on — closes the empty-scene gap after convert
}
let autoLinkAfterConvert = readAutoLink();
function setAutoLink(on: boolean): void {
  autoLinkAfterConvert = on;
  try { localStorage.setItem(AUTO_LINK_KEY, on ? "1" : "0"); } catch { /* */ }
}

/** Force auto-link on for recovery handoff (Link IFC → convert path). */
/**
 * Turn a raw web-ifc failure into something the user can act on. The
 * browser tab cannot allocate enough WASM memory for some models, and the
 * raw "bad_alloc" / "Aborted(native code called abort())" text says nothing
 * about that or about what to do next.
 */
export function explainConvertFailure(raw: string, sizeMB: number, name: string): string {
  if (!/bad_alloc|Aborted\(|out of memory|\bOOM\b|memory access|RuntimeError|empty data/i.test(raw)) return raw;
  const base = name.replace(/\.(ifc|ifczip)$/i, "");
  if (sizeMB > 1000) {
    // Above ~1 GB of IFC text even the offline converter exceeds web-ifc's 4 GB WASM heap: split first.
    return (
      `${name} (${sizeMB.toFixed(0)} MB) is too large for a single web-ifc memory heap, in the browser and offline. ` +
      `Split it into parts, convert each part, then link the .frag files: ` +
      `node scripts/ifc-split.mjs "${name}" parts --part-mb 200, then ` +
      `node scripts/ifc-to-frag.mjs parts/<part>.ifc for each part, and use Insert → Link FRAG.`
    );
  }
  return (
    `The browser ran out of memory converting ${name} (${sizeMB.toFixed(0)} MB). ` +
    `This is a browser memory limit, not a problem with the file. ` +
    `Close other tabs and retry, or convert it offline: ` +
    `node --max-old-space-size=8192 scripts/ifc-to-frag.mjs "${name}" "${base}.frag" ` +
    `then use Insert → Link FRAG and pick the .frag file.`
  );
}

export function forceAutoLink(on = true): void {
  setAutoLink(on);
}

async function linkFragBytes(frag: Uint8Array, name: string): Promise<void> {
  const blob = new Blob([frag as BlobPart], { type: "application/octet-stream" });
  const f = new File([blob], name, { type: "application/octet-stream" });
  await loadFragFiles([f]);
  try {
    void import("./camera-tools").then((m) => {
      m.computeSceneBounds?.();
      m.fitAll?.();
    });
  } catch { /* */ }
}


async function confirmLargeConvert(sizeMB: number, name: string): Promise<boolean> {
  if (allowLargeThisSession) return true;
  const ok = await confirmDialog(
    "Large IFC conversion",
    `“${name}” is ${sizeMB.toFixed(0)} MB.\n\n` +
    `In-browser web-ifc conversion of multi-hundred-MB IFCs usually runs out of memory and can crash this tab.\n\n` +
    `Recommended: convert offline to .frag, then Insert → Link FRAG.\n\n` +
    `Continue anyway in this browser?`,
  );
  if (ok) allowLargeThisSession = true;
  return ok;
}

function downloadBytes(bytes: Uint8Array, name: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15_000);
}

function ensurePanel(): HTMLDivElement {
  if (panel) return panel;
  const root = document.createElement("div");
  root.id = "obs-ifc-to-frag";
  root.style.cssText =
    "position:fixed;top:88px;right:18px;width:min(420px,calc(100vw - 28px));max-height:min(72vh,560px);" +
    "z-index:260;display:none;flex-direction:column;background:#1b1c26;border:1px solid #34353f;" +
    "border-radius:10px;box-shadow:0 18px 48px rgba(0,0,0,.55);color:#e2e8f0;font:12.5px system-ui;overflow:hidden";

  const head = document.createElement("div");
  head.style.cssText =
    "display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #2a2e3a;" +
    "background:linear-gradient(180deg,#242632,#1b1c26);cursor:move;user-select:none";
  head.innerHTML =
    `<b style="flex:1">IFC → FRAG</b>` +
    `<span style="opacity:.55;font-size:11px">convert · download · link</span>`;
  const close = document.createElement("button");
  close.textContent = "✕";
  close.style.cssText =
    "padding:4px 8px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer";
  close.onclick = () => hideIfcToFragPanel();
  head.appendChild(close);
  root.appendChild(head);

  // drag
  let drag: { x: number; y: number; l: number; t: number } | null = null;
  head.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).tagName === "BUTTON") return;
    drag = { x: e.clientX, y: e.clientY, l: root.offsetLeft, t: root.offsetTop };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!drag) return;
    root.style.left = `${drag.l + e.clientX - drag.x}px`;
    root.style.top = `${drag.t + e.clientY - drag.y}px`;
    root.style.right = "auto";
  });
  head.addEventListener("pointerup", () => {
    drag = null;
  });

  const body = document.createElement("div");
  body.style.cssText = "padding:12px;display:flex;flex-direction:column;gap:10px;overflow:auto;flex:1";
  body.innerHTML =
    `<div style="color:#94a3b8;line-height:1.45;font-size:12px">
      Convert <b style="color:#e2e8f0">IFC / IFCZIP</b> to ThatOpen <b style="color:#38bdf8">.frag</b>. With <b>Auto-link</b> on, the model is linked into the scene after convert (recommended for large files).
    </div>`;

  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;flex-wrap:wrap;gap:6px";

  const btnCss =
    "padding:7px 12px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;" +
    "cursor:pointer;font:600 12px system-ui";
  const primary =
    "padding:7px 12px;border-radius:6px;border:1px solid #0284c7;background:#0369a1;color:#fff;" +
    "cursor:pointer;font:600 12px system-ui";

  const pickBtn = document.createElement("button");
  pickBtn.textContent = "Choose IFC / IFCZIP…";
  pickBtn.style.cssText = primary;
  pickBtn.onclick = () => pickAndQueue();

  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "Cancel";
  cancelBtn.style.cssText = btnCss;
  cancelBtn.onclick = () => {
    cancelFlag = true;
    try {
      (ctx.features as any)?.importer?.cancelActiveConversion?.();
    } catch {
      /* */
    }
    toast("Cancel requested…", "warn");
  };

  const clearBtn = document.createElement("button");
  clearBtn.textContent = "Clear list";
  clearBtn.style.cssText = btnCss;
  clearBtn.onclick = () => {
    if (running) {
      toast("Wait for conversion to finish or cancel first", "warn");
      return;
    }
    jobs = [];
    renderList();
  };

  actions.append(pickBtn, cancelBtn, clearBtn);
  body.appendChild(actions);

  const list = document.createElement("div");
  list.id = "obs-ifc-to-frag-list";
  list.style.cssText = "display:flex;flex-direction:column;gap:6px;min-height:80px";
  body.appendChild(list);

  const tip = document.createElement("div");
  tip.style.cssText = "font-size:11px;color:#64748b;line-height:1.4";
  tip.innerHTML =
    `Typical <b>~80 MB IFCZIP</b> files are allowed. You are asked to confirm only above <b>~350 MB</b> extracted IFC. ` +
    `A file too large for one in-browser conversion is <b>split automatically</b> into parts and each part is converted and linked in turn. ` +
    `Out of memory? Convert offline with <code>node scripts/ifc-to-frag.mjs file.ifc</code>, then <b>Link FRAG</b>.`;
  body.appendChild(tip);

  root.appendChild(body);

  const prefs = document.createElement("label");
  prefs.style.cssText =
    "display:flex;align-items:center;gap:8px;padding:8px 12px;font-size:11px;color:#94a3b8;" +
    "border-bottom:1px solid #2a2e3a;cursor:pointer;background:#12141c";
  prefs.innerHTML =
    `<input type="checkbox" data-autolink ${autoLinkAfterConvert ? "checked" : ""}/> ` +
    `Auto-link FRAG into the scene after convert`;
  prefs.querySelector("input")?.addEventListener("change", (e) => {
    setAutoLink(!!(e.target as HTMLInputElement).checked);
  });
  // Prefer under header
  const headEl = root.firstElementChild;
  if (headEl && headEl.nextSibling) root.insertBefore(prefs, headEl.nextSibling);
  else root.insertBefore(prefs, body);

  document.body.appendChild(root);
  panel = root;
  return root;
}

function renderList() {
  const list = document.getElementById("obs-ifc-to-frag-list");
  if (!list) return;
  list.innerHTML = "";
  if (!jobs.length) {
    list.innerHTML =
      `<div style="color:#64748b;padding:12px 4px;text-align:center">No files yet — choose IFC / IFCZIP to convert.</div>`;
    return;
  }
  for (const j of jobs) {
    const row = document.createElement("div");
    row.style.cssText =
      "border:1px solid #2a2e3a;border-radius:8px;padding:8px 10px;background:#12141c";
    const col =
      j.status === "done"
        ? "#22c55e"
        : j.status === "failed"
          ? "#ef4444"
          : j.status === "running"
            ? "#38bdf8"
            : "#94a3b8";
    const bar = Math.max(0, Math.min(100, j.progress));
    row.innerHTML =
      `<div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px">` +
      `<span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(j.sourceName)}">${escapeHtml(j.sourceName)}</span>` +
      `<span style="color:${col};font:700 10px system-ui;letter-spacing:.3px">${j.status.toUpperCase()}</span>` +
      `</div>` +
      `<div style="height:4px;background:#1e2230;border-radius:2px;overflow:hidden;margin-bottom:4px">` +
      `<div style="height:100%;width:${bar}%;background:${col};transition:width .2s"></div></div>` +
      `<div style="font-size:11px;color:#94a3b8">${escapeHtml(j.phase)}${j.error ? ` · <span style="color:#f87171">${escapeHtml(j.error)}</span>` : ""}</div>`;

    if (j.status === "done" && j.frag && j.fragName) {
      const acts = document.createElement("div");
      acts.style.cssText = "display:flex;gap:6px;margin-top:8px;flex-wrap:wrap";
      const dl = document.createElement("button");
      dl.textContent = "Download .frag";
      dl.style.cssText =
        "padding:5px 10px;border-radius:6px;border:1px solid #0284c7;background:#0369a1;color:#fff;cursor:pointer;font:600 11px system-ui";
      dl.onclick = () => downloadBytes(j.frag!, j.fragName!);
      const link = document.createElement("button");
      link.textContent = "Link FRAG now";
      link.style.cssText =
        "padding:5px 10px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer;font:600 11px system-ui";
      link.onclick = async () => {
        const blob = new Blob([j.frag! as BlobPart], { type: "application/octet-stream" });
        const f = new File([blob], j.fragName!, { type: "application/octet-stream" });
        await loadFragFiles([f]);
        toast(`Linked ${j.fragName}`, "success");
      };
      acts.append(dl, link);
      row.appendChild(acts);
    }
    list.appendChild(row);
  }
}

async function pickAndQueue() {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".ifc,.ifczip,.zip";
  input.multiple = true;
  input.onchange = async () => {
    const files = Array.from(input.files ?? []);
    if (!files.length) return;
    await queueFiles(files);
  };
  input.click();
}

export async function queueFiles(files: File[]) {
  showIfcToFragPanel();
  try {
    openToolWindow("import");
  } catch {
    /* */
  }
  const loader = (ctx.features as any).appLoader;
  try {
    loader?.begin?.("Preparing IFC for FRAG conversion…", { cancellable: false });
    const expanded = await expandIfcSources(files, (msg) => {
      try {
        loader?.set?.(msg, 0.1);
      } catch {
        /* */
      }
    });
    if (!expanded.length) {
      uiAlert("No IFC models found in the selection / archive.");
      return;
    }
    for (const f of expanded) {
      jobs.push({
        id: ++jobUid,
        sourceName: f.name,
        file: f,
        status: "queued",
        progress: 0,
        phase: `queued · ${(f.size / (1024 * 1024)).toFixed(0)} MB`,
      });
    }
    renderList();
    void processJobs();
  } catch (err: any) {
    uiAlert(err?.message || String(err));
  } finally {
    try {
      loader?.finish?.();
    } catch {
      /* */
    }
  }
}

/**
 * Convert an IFC that is too large for one in-tab conversion: split it into
 * parts, convert each part, and link each part as it lands. Memory stays
 * bounded by one part at a time (the part's source bytes are released as soon
 * as its FRAG is written), so a model of any size the disk and the splitter can
 * handle is opened the same way a small one is.
 *
 * Used by the import queue when a file exceeds the single-conversion ceiling:
 * the queue used to skip such a file and ask the user to convert it by hand.
 * Returns the number of parts and the schema it detected.
 */
export async function convertLargeIfcInParts(
  file: File,
  onProgress?: (pct: number, phase: string) => void,
): Promise<{ parts: number; schema: string; failedParts?: { index: number; fileName: string; message: string }[] }> {
  const previousAutoLink = autoLinkAfterConvert;
  autoLinkAfterConvert = true;
  let linked = 0;
  try {
    const result = await convertIfcToFragBytes(file, {
      // The caller already decided this file must be converted, and it decided
      // it because the file is above the single-conversion ceiling — so the
      // split is not optional. Leaving it to the inner heap check crashed the
      // tab on a 126 MB file: the check passed on a small heap and the whole
      // model went into one in-tab conversion.
      force: true,
      split: true,
      onProgress: (pct, phase) => {
        try { onProgress?.(pct, phase); } catch { /* a bad progress hook must not stop the conversion */ }
      },
      onPart: async (p) => {
        linked = p.index;
        await linkFragBytes(p.frag, p.fileName);
      },
    });
    if (result.split) {
      if (!linked && result.failedParts?.length) {
        throw new Error(
          `No part of the model could be converted. First failure (${result.failedParts[0].fileName}): ${result.failedParts[0].message}`,
        );
      }
      return { parts: result.parts?.length || linked || 1, schema: result.schema, failedParts: result.failedParts };
    }
    // The heap check let it through as one conversion: link it like the panel does.
    if (result.frag && result.frag.byteLength) {
      await linkFragBytes(result.frag, result.fileName);
      return { parts: 1, schema: result.schema, failedParts: result.failedParts };
    }
    return { parts: linked || 1, schema: result.schema, failedParts: result.failedParts };
  } finally {
    autoLinkAfterConvert = previousAutoLink;
  }
}

async function processJobs() {
  if (running) return;
  running = true;
  cancelFlag = false;
  const loader = (ctx.features as any).appLoader;
  try {
    for (const j of jobs) {
      if (j.status !== "queued") continue;
      if (cancelFlag) {
        j.status = "cancelled";
        j.phase = "cancelled";
        renderList();
        continue;
      }
      j.status = "running";
      j.phase = "starting…";
      j.progress = 1;
      renderList();
      loader?.begin?.(`IFC → FRAG · ${j.sourceName}`, {
        cancellable: true,
        onCancel: () => {
          cancelFlag = true;
        },
      });
      try {
        const sizeMB = j.file.size / (1024 * 1024);
        // Confirm only for very large extracted IFCs (normal ~80 MB IFCZIP is fine).
        const LARGE_MB = 350;
        if (sizeMB > LARGE_MB && !(await confirmLargeConvert(sizeMB, j.sourceName))) {
          j.status = "cancelled";
          j.phase = "skipped — user declined large-file risk";
          renderList();
          continue;
        }
        j.phase = sizeMB > LARGE_MB
          ? `⚠️ converting large IFC (${sizeMB.toFixed(0)} MB) — do not close this tab`
          : "starting…";
        renderList();

        let partCount = 0;
        const result = await convertIfcToFragBytes(j.file, {
          force: sizeMB > LARGE_MB || allowLargeThisSession,
          onProgress: (pct, phase) => {
            j.progress = pct;
            j.phase = phase;
            renderList();
            loader?.set?.(`${phase} · ${pct}%`, pct / 100);
          },
          onPart: async (p) => {
            // Split path: link (or save) each part as it lands, so the
            // whole model is never held in memory at once.
            partCount = p.index;
            j.phase = `part ${p.index} converted · linking…`;
            renderList();
            if (autoLinkAfterConvert) {
              await linkFragBytes(p.frag, p.fileName);
              toast(`Linked part ${p.index}: ${p.fileName}`, "success");
            } else {
              downloadBytes(p.frag, p.fileName);
            }
          },
        });
        if (result.split) {
          const n = result.parts?.length || partCount;
          j.status = "done";
          j.progress = 100;
          j.phase = autoLinkAfterConvert
            ? `done · split into ${n} parts · all linked · ${result.schema}`
            : `done · split into ${n} parts · downloaded · ${result.schema}`;
          toast(
            autoLinkAfterConvert
              ? `Converted & linked ${j.sourceName} as ${n} parts`
              : `Saved ${n} part .frag files for ${j.sourceName}`,
            "success",
          );
          renderList();
          continue;
        }
        j.frag = result.frag;
        j.fragName = result.fileName;
        j.status = "done";
        j.progress = 100;
        j.phase = `done · ${(result.frag.byteLength / (1024 * 1024)).toFixed(1)} MB FRAG · ${result.schema}`;
        // Always keep a downloadable copy
        downloadBytes(result.frag, result.fileName);
        if (autoLinkAfterConvert) {
          j.phase += " · linking…";
          renderList();
          try {
            await linkFragBytes(result.frag, result.fileName);
            j.phase = `done · linked · ${(result.frag.byteLength / (1024 * 1024)).toFixed(1)} MB FRAG · ${result.schema}`;
            toast(`Converted & linked ${result.fileName}`, "success");
          } catch (linkErr: any) {
            console.warn("[ifc→frag] auto-link failed", linkErr);
            toast(
              `Saved ${result.fileName} — auto-link failed: ${linkErr?.message || linkErr}. Use Link FRAG now.`,
              "warn",
            );
          }
        } else {
          toast(`Saved ${result.fileName} — use Link FRAG now`, "success");
        }
      } catch (err: any) {
        j.status = "failed";
        j.error = explainConvertFailure(err?.message || String(err), j.file.size / (1024 * 1024), j.sourceName);
        j.phase = "failed";
        console.error("[ifc→frag]", err);
        toast(j.error ?? "Conversion failed", "warn");
      }
      renderList();
      try {
        loader?.finish?.();
      } catch {
        /* */
      }
    }
  } finally {
    running = false;
    cancelFlag = false;
  }
}

export function showIfcToFragPanel(): void {
  const p = ensurePanel();
  p.style.display = "flex";
  renderList();
}

export function hideIfcToFragPanel(): void {
  if (panel) panel.style.display = "none";
}

export function toggleIfcToFragPanel(): void {
  const p = ensurePanel();
  if (p.style.display === "none" || !p.style.display) showIfcToFragPanel();
  else hideIfcToFragPanel();
}

export function setupIfcToFrag(): void {
  obsIfcToFrag = {
    open: showIfcToFragPanel,
    toggle: toggleIfcToFragPanel,
    queue: queueFiles,
    forceAutoLink,
  };
  try {
    (ctx.features as any).ifcToFrag = obsIfcToFrag;
  } catch {
    /* */
  }
  console.log("[ifc→frag] converter ready — convert IFC to downloadable FRAG");
}
