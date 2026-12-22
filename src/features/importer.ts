import { preflightStep, parseStepHeader } from "../modules/ifc-semantics/step-preflight";
import { assertValidStepPreflightResult, assertValidStepFileHeader } from "../core/safeLoad";
import { detectSchema } from "../modules/ifc-semantics/step-schema";
import { preflightStepInWorker, stepPreflightWorkerSupported, type StepPreflightFacts } from "./step-preflight-client";
import { INVENTORY_MAX_SOURCE_MB, shouldReadInventorySource } from "./import-inventory-budget";
import { assertFileAllowed, guardSize } from "../core/file-guard";
import { unpackIfcArchive } from "../modules/ifc-semantics/zip-stream";
import { checkHeapBeforeConversion, readHeapMB } from "../modules/ifc-semantics/heap-budget";
import { recordImportEstimate, lastImportEstimate, listImportEstimates, type ImportEstimateRecord } from "../modules/ifc-semantics/import-estimate-log";
import { splitIfcParts, blobSource, bytesSource } from "../modules/ifc-semantics/ifc-splitter";
import { prefetch } from "../modules/ifc-semantics/async-prefetch";
import { partFragKey } from "../modules/ifc-semantics/part-frag-key";
import { getMemoryBudgetManager } from "../modules/streaming/memory-budget-manager";
import { getCachedFrag, setCachedFrag, hashFileKey } from "./rvt-trust-gates";
import { runInventoryInWorker } from "./ifc-inventory-client";
import { describeSplitProgress } from "./ifc-split-progress";
import { convertIfcInWorker, workerConversionSupported } from "./ifc-convert-client";
import { patchWebIfc, applyImporterDefaults, forceSingleThreadEnvironment } from "../modules/ifc-semantics/web-ifc-patches";
import { canDeflateNatively, deflateRawFrag } from "../modules/ifc-semantics/frag-deflate";
/**
 * IFC importer with 5 BIM-style positioning modes + live offset control.
 *
 * Position pinning
 * ────────────────
 * Fragments sets `matrixAutoUpdate = false` on loaded models. The pin loop
 * forces it true, writes position, and calls updateMatrix + updateMatrixWorld
 * inside renderer.render so the SDK's auto-coordinator cannot shift models.
 *
 * Offsets
 * ───────
 * Each model has an "offset" (its world position). Default is (0,0,0).
 * The alignment panel writes offsets; the pin loop enforces them forever.
 */
import * as THREE from "three";
import * as FRAGS from "@thatopen/fragments";
import { ctx } from "../core/context";
import {
  computeSceneBounds, fitAll,
  recenterSceneNow, resetOffsets, setRecenterEnabled,
} from "./camera-tools";
import { refreshModelSelectionUI } from "./clash";
import { uiAlert, notify } from "../core/notify";
import { fmtNumber } from "../core/region";
import { pauseRenderLoop } from "../core/renderer-lifecycle";
import { clearTriangleCache } from "../modules/clash/geometry";

// Injected by vite.config.ts (define) from node_modules/web-ifc/package.json.
// The WASM is served from /web-ifc/<version>/ so a build can never be paired
// with stale cached WASM bytes (service-worker precache / HTTP cache).
declare const __WEB_IFC_VERSION__: string | undefined;

export type PositioningMode =
  | "origin-to-origin"
  | "shared-coordinates"
  | "center-to-center"
  | "project-base-to-project-base"
  | "manual";

export interface PositioningModeInfo {
  id: PositioningMode;
  label: string;
  description: string;
}

export const POSITIONING_MODES: PositioningModeInfo[] = [
  {
    id: "origin-to-origin",
    label: "Origin to Origin",
    description:
      "Both files at (0,0,0). Works when the IFC were exported with Project Base Point positioning — geometry carries the shared offsets.",
  },
  {
    id: "shared-coordinates",
    label: "By Shared Coordinates",
    description:
      "Both files at (0,0,0). Same as origin-to-origin, but for IFC exported with Shared Coordinates (Survey Point).",
  },
  {
    id: "center-to-center",
    label: "Center to Center",
    description:
      "Aligns visible bounding box centers. Always stacks the models visually — use when files have different internal origins.",
  },
  {
    id: "project-base-to-project-base",
    label: "Project Base to Project Base",
    description:
      "Re-anchors each model's Project Base Point onto (0,0,0). Requires the IFC to carry PBP metadata.",
  },
  {
    id: "manual",
    label: "Manual",
    description:
      "No automatic placement. Drag models with the transform gizmo, or use the alignment panel.",
  },
];

// ── Types ──
type ImportStatus =
  | "queued" | "reading" | "converting" | "loading"
  | "done" | "failed" | "cancelled" | "skipped";

import { buildInteropReport, formatInteropReport, type IfcInteropReport } from "../modules/ifc-semantics/interop-report";
import { reconstructFromStepBytes, type IfcMepReconstruction } from "../modules/mep/ifc-reconstruction";
import { adoptGeorefFromIfcBytes } from "../modules/export/ifc-georef";
import { buildImportFidelityReport } from "../modules/ifc-semantics/per-entity-report";
import { openFidelityReportDialog } from "./fidelity-report-dialog";
import { selection } from "./selection";
import {
  computeImportTimeoutMs,
  IFC_IMPORT_STALL_MS_DEFAULT,
  IFC_IMPORT_TOTAL_MS_MIN,
  IFC_IMPORT_STALL_MS_MIN,
  IfcImportTimeoutError,
  ImportTimeout,
} from "../modules/ifc-semantics/import-timeout";

/** Georeference carried by the file (IfcProjectedCRS + IfcMapConversion): adopt it when the project has none, tell the user either way. */
function adoptFileGeoref(fileName: string, bytes: Uint8Array): void {
  const r = adoptGeorefFromIfcBytes(bytes, fileName);
  if (r.message) notify(r.action === "adopted" ? "success" : "warn", r.message);
  for (const p of r.problems) console.warn(`[importer] georef · ${fileName}: ${p}`);
}

/**
 * Attach the per-entity fidelity report (#106) to an inventory report.
 * Best-effort and isolated: a fidelity failure must never take down the
 * inventory or the import — the semantic-model pass is a second, heavier
 * parse of the same bytes, so it runs inside its own try/catch.
 */
function attachFidelity(report: IfcInteropReport | null, bytes: Uint8Array): IfcInteropReport | undefined {
  if (!report) return undefined;
  try {
    const fidelity = buildImportFidelityReport(report.fileName, bytes);
    if (fidelity) report.fidelity = fidelity;
  } catch { /* fidelity optional */ }
  return report;
}

/**
 * Reconstruct MEP connectivity from the STEP text while the file is still in
 * hand.
 *
 * The System Browser's imported-IFC section could only group by category,
 * because the port graph was never recovered at import time. The text is
 * already decoded for the interop report, so the reconstruction costs one more
 * linear pass — but it holds the whole file as a string, so it is bounded: above
 * MEP_RECONSTRUCTION_MAX_MB the import keeps the category grouping and says so.
 */
const attachMepReconstruction = reconstructFromStepBytes;

/**
 * Build the optional inventory (entity report + per-entity fidelity pass + MEP
 * port graph) after the row says done, off the main thread.
 *
 * Measured on the deployed build (100k-wall IFC, 49.7 MB, cold): the import
 * blocked the main thread for 34.2 s in a single task before the conversion
 * worker started, and 8.3 s of the 9.3 s that inventory took in isolation was
 * these two optional passes. They feed the "Fidelity report" button, the
 * expandable Entity inventory block and the System Browser's imported-IFC port
 * graph — all inspection surfaces, none needed to open the model — so they run
 * here instead, and the row says it is still reading.
 *
 * When no worker can be created the passes still run, on the main thread, but
 * only now that the model is on screen and the row has said done.
 */
function deferInventory(t: ImportTask): void {
  // First statement on purpose: above the bound nothing below runs at all, not
  // even the pending flag, so no inventory work is started or shown.
  if (!shouldReadInventorySource(t.sizeMB)) return;
  t.inventoryPending = true;
  refreshTaskRow(t);
  void (async () => {
    try {
      const bytes = new Uint8Array(await t.file.arrayBuffer());
      const result = await runInventoryInWorker(bytes, t.file.name);
      if (result) {
        if (result.interop) t.interop = result.interop;
        if (result.mep) t.mep = result.mep;
      } else if (bytes.byteLength) {
        // No worker in this environment (or it failed): keep the reports by
        // paying for them here, after the first frame rather than before it.
        try { t.interop = attachFidelity(buildInteropReport(t.file.name, bytes), bytes); } catch { /* optional */ }
        t.mep = attachMepReconstruction(bytes) ?? undefined;
      }
    } catch { /* the inventory is optional */ }
    t.inventoryPending = false;
    refreshTaskRow(t);
  })();
}

interface ImportTask {
  uid: number;
  file: File;
  sizeMB: number;
  schema: string;
  status: ImportStatus;
  progress: number;
  phase: string;
  elapsedMs: number;
  error?: string;
  fragBytes?: Uint8Array;
  modelId?: string;
  elements?: number;
  /** Per-entity STEP inventory (ifc-import-export Phase 4 report). */
  interop?: IfcInteropReport;
  /** MEP connectivity reconstructed from the file's port graph, kept for the System Browser. */
  mep?: IfcMepReconstruction;
  /**
   * The optional inventory (entity report + fidelity pass + MEP port graph) is
   * still being built in the background after the row said done. The row shows
   * that honestly instead of leaving the gap silent.
   */
  inventoryPending?: boolean;
}

export type IfcSettings = {
  // "unpkg"/"jsdelivr" were removed: they were never wired into wasmPath()
  // (dead controls) and a third-party WASM CDN would violate the app CSP
  // (connect-src). Stale localStorage values degrade to "local" in wasmPath().
  cdn: "local" | "custom";
  customPath: string;
  autoFit: boolean;
  keepFragInMemory: boolean;
  replaceExisting: boolean;
  recenter: boolean;
  maxSizeMB: number;
  /**
   * Soft ceiling for in-browser web-ifc conversion. Files above this are
   * attempted with a clear warning, never blocked (the only hard bound is the
   * splitter's 4 GiB 32-bit offset ceiling). The default 2500 MB is the user-facing
   * "link IFC up to ~2.5 GB / multi-GB with unsafe or FRAG path" contract.
   * Multi-hundred-MB IFCs may still OOM some devices —
   * the ceiling is the attempt bound, not a success promise;
   * for models that survive, Convert & link once (FRAG cache) or offline .frag is the reliable path.
   * Users can raise this further in Importer settings.
   * Rebase note (2026-11-28): the P0-09 700 MB default is NOT restored here —
   * upstream (eac1e76) deliberately raised the ceiling for multi-GB work and
   * added maxSafeDirectIfcMB(), which marks the size above which a single
   * in-tab StreamMeshes pass is unsafe (~120 MB, heap/8 capped at 120 MB);
   * above it the importer splits the file into parts and links each part as it
   * lands, so the model still opens. So the 2500 MB figure is the settings
   * gate, and a single in-tab conversion is in practice capped far below it by
   * that runtime guard plus the heap pre-check.
   */
  browserSafeMaxMB: number;
  /** User opts in to attempt conversion of files above browserSafeMaxMB. Default true (upstream multi-GB work); above maxSafeDirectIfcMB() (~120 MB) the file is split into parts and each part is linked as it lands, so no single in-tab pass is attempted. */
  allowUnsafeLargeIfc: boolean;
  /**
   * Browser conversion stall bound in ms: no progress callback for this long
   * means the conversion is stuck. 0 disables the stall bound. Values below
   * 10 s are clamped up (see import-timeout.ts). Default 120 s.
   */
  importStallTimeoutMs: number;
  /**
   * Browser conversion total bound in ms. 0 (default) means auto-scaled from
   * the file size: 5 min floor, 30 s per MB, 120 min ceiling. An explicit
   * value overrides the auto-scaling (clamped to a 1 s minimum).
   */
  importTotalTimeoutMs: number;
  useCoord: boolean;
  coordX: number; coordY: number; coordZ: number;
  positioning: PositioningMode;
};

const IFC_SETTINGS_KEY = "toc.ifc.settings.v1";
const IFC_UNSAFE_USER_OFF_KEY = "toc.ifc.unsafeUserOff.v1";

const defaultIfcSettings: IfcSettings = {
  cdn: "local", customPath: "",
  autoFit: true, keepFragInMemory: true, replaceExisting: false,
  recenter: false, maxSizeMB: 8192, browserSafeMaxMB: 2500, allowUnsafeLargeIfc: true,
  importStallTimeoutMs: IFC_IMPORT_STALL_MS_DEFAULT, importTotalTimeoutMs: 0,
  useCoord: false, coordX: 0, coordY: 0, coordZ: 0,
  positioning: "origin-to-origin",
};

let ifcSettings: IfcSettings = { ...defaultIfcSettings };
try {
  const raw = localStorage.getItem(IFC_SETTINGS_KEY);
  if (raw) {
    ifcSettings = { ...defaultIfcSettings, ...JSON.parse(raw) };
    if (!Number.isFinite(ifcSettings.browserSafeMaxMB)) ifcSettings.browserSafeMaxMB = 2500;
    // Migrate older conservative defaults that blocked normal / large IFC+IFCZIP.
    // Rebase note (2026-11-28): P0-09 had these fingerprints migrate to 700 MB;
    // upstream raised the ceiling to 2500 MB, so they now migrate straight to 2500.
    if (ifcSettings.browserSafeMaxMB > 0 && ifcSettings.browserSafeMaxMB <= 120) {
      ifcSettings.browserSafeMaxMB = 2500;
    }
    if (ifcSettings.browserSafeMaxMB === 350 || ifcSettings.browserSafeMaxMB === 550) {
      ifcSettings.browserSafeMaxMB = 2500;
    }
    // Migrate the previous 900 MB default (shipped before the 2.3 GB round) —
    // same never-personalized treatment as the 350/550 fingerprints above.
    if (ifcSettings.browserSafeMaxMB === 900) {
      ifcSettings.browserSafeMaxMB = 2500;
    }
    if (!Number.isFinite(ifcSettings.maxSizeMB) || ifcSettings.maxSizeMB < 1500) {
      ifcSettings.maxSizeMB = 8192;
    }
    // Multi-GB IFC: keep the hard ceiling at least 8 GB; never shrink below 2500 MB safe link.
    if (ifcSettings.maxSizeMB < 4096) ifcSettings.maxSizeMB = 8192;
    if (ifcSettings.browserSafeMaxMB > 0 && ifcSettings.browserSafeMaxMB < 2500) {
      ifcSettings.browserSafeMaxMB = 2500;
    }
    if (typeof ifcSettings.allowUnsafeLargeIfc !== "boolean") ifcSettings.allowUnsafeLargeIfc = false;
    // Settings saved by older builds hold an old default of OFF. Treat the flag as ON
    // unless the user explicitly unticked it after this change (recorded separately).
    try {
      if (localStorage.getItem(IFC_UNSAFE_USER_OFF_KEY) !== "1") ifcSettings.allowUnsafeLargeIfc = true;
    } catch { /* */ }
    // Import timeout bounds: fall back to defaults on garbage, clamp absurd
    // values (a 1 s stall bound would fail every real import on a slow
    // machine; see computeImportTimeoutMs for the full rule).
    if (!Number.isFinite(ifcSettings.importStallTimeoutMs) || ifcSettings.importStallTimeoutMs < 0) {
      ifcSettings.importStallTimeoutMs = IFC_IMPORT_STALL_MS_DEFAULT;
    } else if (ifcSettings.importStallTimeoutMs > 0 && ifcSettings.importStallTimeoutMs < IFC_IMPORT_STALL_MS_MIN) {
      ifcSettings.importStallTimeoutMs = IFC_IMPORT_STALL_MS_MIN;
    }
    if (!Number.isFinite(ifcSettings.importTotalTimeoutMs) || ifcSettings.importTotalTimeoutMs < 0) {
      ifcSettings.importTotalTimeoutMs = 0;
    } else if (ifcSettings.importTotalTimeoutMs > 0 && ifcSettings.importTotalTimeoutMs < IFC_IMPORT_TOTAL_MS_MIN) {
      ifcSettings.importTotalTimeoutMs = IFC_IMPORT_TOTAL_MS_MIN;
    }
    if (!Number.isFinite(ifcSettings.maxSizeMB) || ifcSettings.maxSizeMB < 500) {
      ifcSettings.maxSizeMB = Math.max(ifcSettings.maxSizeMB || 0, 1500);
    }
  }
} catch { /* */ }

function saveIfcSettings() {
  try { localStorage.setItem(IFC_SETTINGS_KEY, JSON.stringify(ifcSettings)); } catch { /* */ }
}

function wasmPath(): string {
  if (ifcSettings.cdn === "custom" && ifcSettings.customPath.trim()) {
    let c = ifcSettings.customPath.trim();
    if (!c.endsWith("/")) c += "/";
    return c;
  }
  // Versioned folder (generated by scripts/sync-web-ifc-assets.mjs). Falls
  // back to the root folder if the define is missing (e.g. non-vite builds).
  // Relative to the page's own directory, not the origin: the app may be
  // hosted under a subpath (and a published page always is), where an
  // origin-absolute /web-ifc/… would 404. At the domain root this is
  // identical to the old origin-absolute path.
  const base =
    typeof window !== "undefined"
      ? new URL(".", window.location.href).href
      : "";
  const version = typeof __WEB_IFC_VERSION__ === "undefined" ? "" : __WEB_IFC_VERSION__;
  return version ? `${base}web-ifc/${version}/` : `${base}web-ifc/`;
}

function snapshotBytes(src: any, owned = false): Uint8Array {
  try {
    // `owned`: the caller holds the only reference and may hand it on as is.
    // A worker result arrives by transfer, so nothing else points at it and a
    // copy would be a second full FRAG on the main thread for nothing.
    if (owned && src instanceof Uint8Array && src.byteOffset === 0 && src.byteLength === src.buffer.byteLength) return src;
    if (src instanceof Uint8Array) return src.slice();
    if (src instanceof ArrayBuffer) return new Uint8Array(src);
    if (ArrayBuffer.isView(src)) {
      const v = src as ArrayBufferView;
      return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice();
    }
  } catch { /* */ }
  return new Uint8Array(0);
}

// ── Importer lifecycle ──
let ifcImporter: any = null;
let cancelRequested = false;
let cancelAllRequested = false;
/** True when the active conversion was ended by the import timeout (not by the user). */
let importTimedOut = false;
let rejectActive: ((reason?: any) => void) | null = null;
/** Kill handle for the conversion worker of the active import, if any. */
let killActiveWorker: ((reason?: string) => void) | null = null;
/** Absolute web-ifc WASM base that actually served a valid binary (see ensureWasmAvailable). */
let resolvedWasmBase: string | null = null;

async function getImporter(): Promise<any> {
  const path = wasmPath();
  // Lazy: web-ifc is ~3.5 MB of JS and only needed when a file is actually
  // imported — never on boot (live-site remark: slow first load).
  const WEBIFC = await import("web-ifc");

  // web-ifc patches shared with the conversion worker (single-thread force,
  // Stream* arity clamp, no cross-origin-isolated MT path): the same
  // corrections have to hold in both places or the two paths drift.
  patchWebIfc(WEBIFC, (m) => console.log("[importer] " + m));
  forceSingleThreadEnvironment();

  if (!ifcImporter) {
    ifcImporter = new FRAGS.IfcImporter();
  }
  applyImporterDefaults(ifcImporter, path);
  return ifcImporter;
}

async function ensureWasmAvailable(): Promise<void> {
  // Prefer versioned path (ABI-safe). If the deploy did not materialize
  // public/web-ifc/<version>/ (prebuild skipped / cache), fall back to the
  // root public/web-ifc/ assets that are committed in-repo.
  const preferred = wasmPath();
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const candidates = [preferred];
  const rootPath = `${origin}/web-ifc/`;
  if (preferred !== rootPath) candidates.push(rootPath);

  let lastError: Error | null = null;
  for (const base of candidates) {
    const join_ = (f: string) => (base.endsWith("/") ? `${base}${f}` : `${base}/${f}`);
    const url = join_("web-ifc.wasm");
    try {
      const res = await fetch(url, { method: "GET", cache: "no-cache" });
      if (!res.ok) {
        lastError = new Error(`WASM HTTP ${res.status} at ${url}`);
        continue;
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.length > 0 && bytes[0] === 0x3c) {
        lastError = new Error(`HTML instead of WASM at ${url}. Run npm run prebuild (sync-web-ifc-assets).`);
        continue;
      }
      if (bytes.byteLength < 1000) {
        lastError = new Error(`WASM too small at ${url}`);
        continue;
      }
      // Pin importer to the base that actually served a valid WASM binary.
      if (ifcImporter) {
        ifcImporter.wasm = { absolute: true, path: base.endsWith("/") ? base : `${base}/` };
      }
      resolvedWasmBase = join_("");
      if (base !== preferred) {
        console.warn(`[importer] versioned WASM missing; using fallback ${base}`);
      }
      return;
    } catch (e: any) {
      lastError = new Error(
        `Network error fetching WASM: ${url}\n${e?.message || e}\n\n` +
        `Run: npm install && npm run dev, then confirm ` +
        `http://localhost:3000/web-ifc/web-ifc.wasm downloads a binary.`,
      );
    }
  }
  throw lastError ?? new Error("web-ifc WASM not available");
}

function disposeImporter() {
  try { ifcImporter?.dispose?.(); } catch { /* */ }
  ifcImporter = null;
}

/** Empirical ceiling for in-tab web-ifc StreamMeshes (MB of IFC bytes).
 *  Above this, Chrome/Firefox typically throw bad_alloc / Aborted in WASM.
 *  Geometry expansion is often 3–8× file size in the WASM heap. */
const WASM_STREAM_SAFE_MB = 120;

function jsHeapLimitMB(): number {
  try {
    const m = (performance as any)?.memory;
    if (m && Number.isFinite(m.jsHeapSizeLimit) && m.jsHeapSizeLimit > 0) {
      return m.jsHeapSizeLimit / (1024 * 1024);
    }
  } catch { /* */ }
  return 4096;
}

/** Max IFC size (MB) we will attempt to StreamMeshes in this browser tab. */
export function maxSafeDirectIfcMB(): number {
  // Use at most ~1/8 of the JS heap limit, never above WASM_STREAM_SAFE_MB.
  const fromHeap = Math.floor(jsHeapLimitMB() / 8);
  return Math.max(40, Math.min(WASM_STREAM_SAFE_MB, fromHeap));
}

function isWasmOomError(msg: string): boolean {
  return /bad_alloc|Aborted\(native|out of memory|\bOOM\b|memory access|RuntimeError/i.test(msg);
}

/** Smallest part the split path will shrink to before it reports a real failure. */
const MIN_PART_MB = 10;

/** Above this size (MB) the optional cache-hit inventory skips its whole-file read.
 *  buildInteropReport / attachMepReconstruction take the source bytes, so the read
 *  costs the model's size again in the JS heap; on a multi-GB model that is the
 *  read that kills the tab, and the inventory is optional. The bound and the
 *  predicate that applies it live in import-inventory-budget.ts, where they are
 *  tested. */

/**
 * A part failure that a smaller part can plausibly survive.
 *
 * A timeout or an out-of-memory says the part was too big for this machine, so
 * halving it helps. A parse error, a missing STEP header or a cancelled run
 * says the bytes or the request are wrong, and a smaller part would fail the
 * same way — those are reported as they are.
 */
function isRetryablePartFailure(message: string): boolean {
  if (/Cancelled by user/i.test(message)) return false;
  return /conversion timeout|timed out|stall|bad_alloc|Aborted\(native|out of memory|\bOOM\b|memory access|RuntimeError/i.test(message);
}



function cancelActiveConversion() {
  cancelRequested = true;
  try { killActiveWorker?.("Cancelled by user"); } catch { /* */ }
  try { rejectActive?.(new Error("Cancelled by user")); } catch { /* */ }
  disposeImporter();
}

/**
 * End the active conversion because it exceeded its import timeout.
 * Mirrors cancelActiveConversion but does NOT set cancelRequested: the
 * importer's catch must classify a timeout as a failure, never as a user
 * cancellation. Disposing the importer means the next import starts from a
 * fresh instance instead of inheriting the timed-out conversion's state.
 * Honest limit: this only unblocks the page for conversions that yield to
 * the event loop. A synchronous hang inside one WASM call cannot be
 * interrupted from the page (see import-timeout.ts).
 */
function timeoutActiveConversion(error: IfcImportTimeoutError) {
  importTimedOut = true;
  // The worker is killable, so the "cannot be interrupted from the page"
  // limit below no longer applies to the worker path.
  try { killActiveWorker?.("conversion timeout"); } catch { /* */ }
  try { rejectActive?.(error); } catch { /* */ }
  disposeImporter();
}

// ── Queue ──
const importQueue: ImportTask[] = [];
let queueUid = 0;
let processing = false;

function isActiveStatus(s: ImportStatus) {
  return s === "reading" || s === "converting" || s === "loading";
}

export const loadStatusEl = document.createElement("div");
loadStatusEl.style.cssText = "font-size:11px;margin-top:8px;color:#a5b4fc;line-height:1.4;min-height:1.2em";

export const queueSummaryEl = document.createElement("div");
queueSummaryEl.style.cssText = "margin:8px 0 4px;font-size:11px;color:#cbd5e1;line-height:1.5";

export const queueListEl = document.createElement("div");

const btnCss =
  "font:500 10px system-ui;padding:3px 8px;background:#2a2a3a;color:#e2e8f0;border:1px solid #3a3a4a;border-radius:4px;cursor:pointer";

const statusColor: Record<ImportStatus, string> = {
  queued: "#94a3b8", reading: "#a5b4fc", converting: "#38bdf8",
  loading: "#c084fc", done: "#22c55e", failed: "#ef4444",
  cancelled: "#f59e0b", skipped: "#f59e0b",
};

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
}
function truncate(s: string, n: number) { return s.length > n ? s.slice(0, n) + "…" : s; }
function fmtDur(ms: number) {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}
function errorMessage(err: any): string {
  if (err instanceof Error) return err.message;
  if (err?.message != null) return String(err.message);
  return String(err);
}
/**
 * Translate web-ifc's embind abort on an unreadable STEP value. When the
 * parser hits an invalid or unterminated STEP binary value it returns -1 for
 * the broken line, and the next C++ call rejects it ("Passing a number -1
 * from JS to C/C++ for an unsigned int"). The raw text names neither the file
 * nor the cause; the user only sees a dead import.
 */
export function explainStepReadFailure(msg: string): string {
  // The model unpacked, then the browser refused to hand the bytes back. That is
  // this tab's memory ceiling, not a damaged file, and the raw sentence ("...
  // permission problems ... after a reference to a file was acquired") reads like
  // a permissions bug. Say what actually happened.
  if (/could not be read|NotReadableError/i.test(msg)) {
    return "The browser could not read the unpacked model back into memory. " +
      "That is this tab's memory ceiling, not a damaged file: the archive unpacked and its checksum matched";
  }
  if (!/Passing a number [\-\d.]+ from JS to C\/C\+\+|Invalid or unterminated STEP/i.test(msg)) return msg;
  return (
    "web-ifc could not read this file: its parser reported an invalid or unterminated STEP binary value " +
    "(usually a corrupt embedded blob or a truncated line in the source IFC) and then aborted on the broken line. " +
    `The raw engine error was: ${msg}`
  );
}
function normalizeProgress(progress: any): number {
  let pct = 0;
  if (typeof progress === "number") pct = progress <= 1 ? Math.round(progress * 100) : Math.round(progress);
  else if (progress && typeof progress.current === "number" && progress.total) {
    pct = Math.round((progress.current / progress.total) * 100);
  }
  return Math.max(0, Math.min(100, pct));
}
function describePhase(data?: any): string {
  if (data?.state) return `${data.process || "step"}: ${data.state}`;
  if (data?.process) return String(data.process);
  return "converting";
}
/**
 * The file's STEP structure, read off the main thread where a worker exists.
 *
 * `preflightStep` walks every byte, which on a large IFC is tens of seconds of
 * synchronous work on the thread that paints. The walk still happens and every
 * gate below still decides; only its thread moved. When no worker can be
 * created the same walk runs in the page, so an environment without workers
 * behaves exactly as before.
 */
async function readStepFacts(
  file: File,
  maxDataRecords: number,
  inPageBytes: () => Uint8Array,
): Promise<StepPreflightFacts> {
  if (stepPreflightWorkerSupported()) {
    try {
      return await preflightStepInWorker(file, maxDataRecords);
    } catch (err: any) {
      console.warn(`[importer] ${file.name} · preflight worker unavailable, reading in the page:`, err?.message ?? err);
    }
  }
  const bytes = inPageBytes();
  return {
    pre: preflightStep(bytes, { maxDataRecords }),
    header: parseStepHeader(bytes),
    schema: detectSchema(bytes),
  };
}

/* ═════════════════════════════════════════════════════════════════════════
   Position pinning + per-model offsets
   ═════════════════════════════════════════════════════════════════════════ */

/** Per-model offset (world position). Enforced by the pin loop. */
const modelOffsets = new Map<string, THREE.Vector3>();
const offsetsListeners = new Set<() => void>();

function notifyOffsets() {
  for (const cb of offsetsListeners) {
    try { cb(); } catch { /* */ }
  }
}
export function onOffsetsChanged(cb: () => void): () => void {
  offsetsListeners.add(cb);
  return () => offsetsListeners.delete(cb);
}

let pinLoopRunning = false;

/** Per-model rotation about the world Y (up) axis, radians. */
const modelRotations = new Map<string, number>();

function enforcePins(): void {
  for (const [id, off] of modelOffsets) {
    const model: any = ctx.fragments.list.get(id);
    const obj = model?.object;
    if (!obj) continue;
    if (obj.matrixAutoUpdate === false) obj.matrixAutoUpdate = true;
    const p = obj.position;
    const ry = modelRotations.get(id) ?? 0;
    if (Math.abs(obj.rotation.y - ry) > 1e-9) {
      obj.rotation.y = ry;
      obj.updateMatrix();
      obj.updateMatrixWorld(true);
    }
    if (
      Math.abs(p.x - off.x) > 1e-6 ||
      Math.abs(p.y - off.y) > 1e-6 ||
      Math.abs(p.z - off.z) > 1e-6
    ) {
      p.set(off.x, off.y, off.z);
      obj.updateMatrix();
      obj.updateMatrixWorld(true);
    }
  }
}

function ensurePinLoop(): void {
  if (pinLoopRunning) return;
  pinLoopRunning = true;

  try {
    const renderer: any = (ctx.world as any)?.renderer?.three;
    if (renderer && !renderer.__pinPatched) {
      renderer.__pinPatched = true;
      const orig = renderer.render.bind(renderer);
      renderer.render = function (...args: any[]) {
        enforcePins();
        return orig(...args);
      };
    }
  } catch (e) { console.warn("[positioning] renderer hook failed", e); }

  try {
    const core: any = ctx.fragments?.core;
    if (core && typeof core.update === "function" && !core.__pinPatched) {
      core.__pinPatched = true;
      const orig = core.update.bind(core);
      core.update = function (...args: any[]) {
        const r = orig(...args);
        enforcePins();
        return r;
      };
    }
  } catch (e) { console.warn("[positioning] core.update hook failed", e); }

  // No permanent rAF loop here. The renderer.render hook and the
  // fragments.core.update hook above already cover every path through
  // which the SDK could move a model. A per-frame enforcePins() would
  // walk every loaded model on every animation frame for the whole
  // session -- the same CPU burn that camera-tools.ts explicitly warns
  // against.
}

/** Register a model. Offset defaults to (0,0,0). */
export function registerModel(modelId: string): void {
  if (!modelOffsets.has(modelId)) {
    modelOffsets.set(modelId, new THREE.Vector3(0, 0, 0));
  }
  ensurePinLoop();
  notifyOffsets();
}

export function unregisterModel(modelId: string): void {
  if (modelOffsets.delete(modelId)) notifyOffsets();
  // P0-09: the streaming budget must stop counting a model that is gone.
  try { getMemoryBudgetManager().unregisterChunk(modelId); } catch { /* budget is advisory */ }
}

/* ── Streaming memory budget (P0-09) ─────────────────────────────────────
 * One chunk per loaded FRAG model, registered on load and removed on
 * unload. The budget manager's evaluateStreaming()/enforceBudget() now
 * have real chunks to act on, and are re-run (throttled) on every camera
 * move. Honest limit: the manager can only mark a chunk non-resident /
 * impostor — there is no per-chunk unload in the fragments core, so an
 * eviction is a signal in the metrics/panel, not a disposal of geometry.
 * Budget enforcement must therefore never throw into the import path:
 * every call here is best-effort and wrapped. */
let streamingBudgetListenerInstalled = false;
let streamingBudgetLastEvalMs = 0;

export function evaluateStreamingBudget(): void {
  const now = Date.now();
  if (now - streamingBudgetLastEvalMs < 500) return;
  streamingBudgetLastEvalMs = now;
  try {
    const manager = getMemoryBudgetManager();
    const cam: any = (ctx as any)?.world?.camera?.three;
    if (cam?.position) manager.updateCamera([cam.position.x, cam.position.y, cam.position.z]);
    manager.evaluateStreaming();
  } catch { /* budget is advisory */ }
}

function installStreamingBudgetCameraListener(): void {
  if (streamingBudgetListenerInstalled) return;
  streamingBudgetListenerInstalled = true;
  try {
    const controls: any = (ctx as any)?.world?.camera?.controls;
    if (controls?.addEventListener) {
      controls.addEventListener("update", () => { try { evaluateStreamingBudget(); } catch { /* */ } });
    }
  } catch { /* budget is advisory */ }
}

export async function syncStreamingBudgetForModel(
  modelId: string,
  elementCount: number,
  memoryBytes: number,
): Promise<void> {
  try {
    const bbox = await getModelBBox(modelId);
    const manager = getMemoryBudgetManager();
    manager.registerModelChunk(modelId, Math.max(0, elementCount || 0), Math.max(0, memoryBytes || 0), bbox);
    installStreamingBudgetCameraListener();
    evaluateStreamingBudget();
  } catch { /* budget is advisory — a model must never fail to load because of it */ }
}

export function clearAllOffsets(): void {
  modelOffsets.clear();
  notifyOffsets();
}

/** Set a model's world position (the pin target). */
export function setModelOffset(modelId: string, offset: [number, number, number]): void {
  if (!modelOffsets.has(modelId)) modelOffsets.set(modelId, new THREE.Vector3());
  const v = modelOffsets.get(modelId)!;
  v.set(offset[0], offset[1], offset[2]);
  enforcePins();
  notifyOffsets();
}

/** Set a linked model's rotation about the vertical axis, in degrees. */
export function setModelRotation(modelId: string, degrees: number): void {
  modelRotations.set(modelId, (degrees * Math.PI) / 180);
  if (!modelOffsets.has(modelId)) modelOffsets.set(modelId, new THREE.Vector3());
  enforcePins();
  notifyOffsets();
}

export function getModelRotation(modelId: string): number {
  return ((modelRotations.get(modelId) ?? 0) * 180) / Math.PI;
}

export function getModelOffset(modelId: string): [number, number, number] | null {
  const v = modelOffsets.get(modelId);
  return v ? [v.x, v.y, v.z] : null;
}

export function listRegisteredModels(): string[] {
  return Array.from(modelOffsets.keys());
}

/** Measure a model's visible bbox center (world space). */
export async function getModelBBoxCenter(modelId: string): Promise<[number, number, number] | null> {
  const model: any = ctx.fragments.list.get(modelId);
  if (!model) return null;
  try {
    const ids = await model.getItemsIdsWithGeometry();
    if (!ids?.length) return null;
    const boxes = await model.getBoxes(ids);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const b of boxes) {
      if (!b || !b.min || !b.max) continue;
      if (b.min.x < minX) minX = b.min.x;
      if (b.max.x > maxX) maxX = b.max.x;
      if (b.min.y < minY) minY = b.min.y;
      if (b.max.y > maxY) maxY = b.max.y;
      if (b.min.z < minZ) minZ = b.min.z;
      if (b.max.z > maxZ) maxZ = b.max.z;
    }
    if (!isFinite(minX)) return null;
    return [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  } catch {
    return null;
  }
}

/** Measure a model's visible bbox (min/max). */
export async function getModelBBox(
  modelId: string,
): Promise<{ min: [number, number, number]; max: [number, number, number] } | null> {
  const model: any = ctx.fragments.list.get(modelId);
  if (!model) return null;
  try {
    const ids = await model.getItemsIdsWithGeometry();
    if (!ids?.length) return null;
    const boxes = await model.getBoxes(ids);
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const b of boxes) {
      if (!b || !b.min || !b.max) continue;
      if (b.min.x < minX) minX = b.min.x;
      if (b.max.x > maxX) maxX = b.max.x;
      if (b.min.y < minY) minY = b.min.y;
      if (b.max.y > maxY) maxY = b.max.y;
      if (b.min.z < minZ) minZ = b.min.z;
      if (b.max.z > maxZ) maxZ = b.max.z;
    }
    if (!isFinite(minX)) return null;
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  } catch {
    return null;
  }
}

/* ═════════════════════════════════════════════════════════════════════════
   Positioning modes
   ═════════════════════════════════════════════════════════════════════════ */

export function getPositioningMode(): PositioningMode {
  return ifcSettings.positioning;
}

export function setPositioningMode(mode: PositioningMode, persist = true): void {
  ifcSettings.positioning = mode;
  if (persist) saveIfcSettings();
  if (positioningSelect) positioningSelect.value = mode;
}

/**
 * Apply a positioning mode to every currently loaded model.
 * Called after queue finishes, after loadFragFiles, and by the alignment panel.
 */
export async function applyPositioningMode(mode: PositioningMode = ifcSettings.positioning): Promise<void> {
  const ids = Array.from(ctx.fragments.list.keys());
  if (!ids.length) return;
  console.log(`[positioning] applying "${mode}" to ${ids.length} model(s)`);

  // Always reset each model to (0,0,0) first, then compute per-mode offsets.
  for (const id of ids) setModelOffset(id, [0, 0, 0]);
  await new Promise((r) => requestAnimationFrame(r));

  try {
    if (mode === "manual") {
      // no-op — user places models themselves
    } else if (mode === "center-to-center") {
      // Measure each model's current bbox center and pin to the negative
      for (const id of ids) {
        const c = await getModelBBoxCenter(id);
        if (!c) continue;
        setModelOffset(id, [-c[0], -c[1], -c[2]]);
      }
      // Now every visible bbox center is at (0,0,0) — models overlap.
    } else if (mode === "project-base-to-project-base") {
      // Best-effort: same as origin-to-origin for IFC that carries PBP.
      for (const id of ids) setModelOffset(id, [0, 0, 0]);
    } else {
      // origin-to-origin | shared-coordinates
      // Both files at (0,0,0). Geometry carries its own shared offsets.
      for (const id of ids) setModelOffset(id, [0, 0, 0]);
    }
  } catch (err) {
    console.warn("[positioning] apply failed", err);
  }

  try { computeSceneBounds(); } catch { /* */ }
  try { fitAll(); } catch { /* */ }
  notifyOffsets();
}

// ── Positioning UI (in-panel select) ──
export const positioningSelect = document.createElement("select");
positioningSelect.style.cssText =
  "width:100%;box-sizing:border-box;padding:6px 9px;margin:4px 0 8px;" +
  "background:var(--bg-inset,#0e1017);border:1px solid var(--border-default,#2a2e3a);" +
  "border-radius:var(--r-sm,4px);color:var(--text-primary,#e8eaf0);font:12px system-ui;" +
  "cursor:pointer;outline:none";
positioningSelect.title = "How to place the next model relative to the ones already loaded";
positioningSelect.innerHTML = POSITIONING_MODES
  .map((m) => `<option value="${m.id}">Auto — ${m.label}</option>`)
  .join("");
positioningSelect.value = ifcSettings.positioning;
positioningSelect.onchange = () => {
  ifcSettings.positioning = positioningSelect.value as PositioningMode;
  saveIfcSettings();
  void applyPositioningMode(ifcSettings.positioning);
};

export function syncPositioningSelect(): void {
  positioningSelect.value = ifcSettings.positioning;
}

/* ═════════════════════════════════════════════════════════════════════════
   Task rows
   ═════════════════════════════════════════════════════════════════════════ */
function renderTaskRow(t: ImportTask): HTMLElement {
  const row = document.createElement("div");
  row.dataset.uid = String(t.uid);
  row.style.cssText =
    "border:1px solid #2a2a35;border-radius:6px;padding:8px;margin:6px 0;background:#14141c;font-size:11px";
  queueListEl.appendChild(row);
  refreshTaskRow(t);
  return row;
}

function refreshTaskRow(t: ImportTask) {
  const row = queueListEl.querySelector<HTMLElement>(`[data-uid="${t.uid}"]`);
  if (!row) return;

  const col = statusColor[t.status] ?? "#94a3b8";
  const active = isActiveStatus(t.status);
  const size = t.sizeMB >= 1 ? `${t.sizeMB.toFixed(1)} MB` : `${(t.sizeMB * 1024).toFixed(0)} KB`;
  const elements = t.elements != null ? ` · ${fmtNumber(t.elements)} elements` : "";
  const eta = active && t.progress > 3 && t.progress < 100 && t.elapsedMs > 0
    ? `ETA ~${fmtDur((t.elapsedMs / t.progress) * (100 - t.progress))}` : "";

  const actions: string[] = [];
  if (t.status === "queued") actions.push(`<button data-act="remove" style="${btnCss}">Remove</button>`);
  if (active) actions.push(`<button data-act="cancel" style="${btnCss}">Cancel</button>`);
  if (t.status === "done" && t.fragBytes && t.fragBytes.byteLength > 0)
    actions.push(`<button data-act="download" style="${btnCss}">Save .frag</button>`);
  // X-8 (#106): per-entity fidelity report UI — the full dialog (summary,
  // rows, Locate, JSON download) for the import that just finished.
  if (t.status === "done" && t.interop?.fidelity)
    actions.push(`<button data-act="fidelity" style="${btnCss}">Fidelity report</button>`);
  if (t.status === "failed" || t.status === "cancelled" || t.status === "skipped")
    actions.push(`<button data-act="retry" style="${btnCss}">Retry</button>`);

  const showBar = active || (t.progress > 0 && t.status !== "done");
  const bar = showBar
    ? `<div style="height:5px;background:#0f1117;border-radius:3px;overflow:hidden;margin:4px 0 6px">
         <div style="height:100%;width:${t.progress}%;background:${col};transition:width .25s"></div>
       </div>` : "";

  const interopHtml = !t.interop && t.inventoryPending
    ? `<div style="margin-top:4px;opacity:.55;font-size:10px">Entity inventory — reading the source in the background; the report appears here when it lands. The model is open.</div>`
    : t.interop
    ? `<details style="margin-top:4px">
         <summary style="cursor:pointer;opacity:.7;font-size:10px">Entity inventory — ${escapeHtml(t.interop.schema)} · ${fmtNumber(t.interop.totalEntities)} entities · ${t.interop.types.length} type(s)</summary>
         <pre style="margin:4px 0 0;font-size:10px;opacity:.75;white-space:pre-wrap">${escapeHtml(formatInteropReport(t.interop).join("\n"))}</pre>
       </details>`
    : "";

  row.innerHTML = `
    <div style="display:flex;align-items:center;gap:6px">
      <span style="width:8px;height:8px;border-radius:50%;background:${col};flex:none"></span>
      <span style="font-weight:600;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(t.file.name)}">${escapeHtml(t.file.name)}</span>
      <span style="opacity:.55;flex:none">${size}</span>
    </div>
    <div style="opacity:.6;margin:2px 0">${t.schema !== "—" ? escapeHtml(t.schema) + " · " : ""}${escapeHtml(t.phase)}${elements}</div>
    ${bar}
    ${interopHtml}
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <span style="color:${col};font-weight:700;font-size:10px;letter-spacing:.4px">${t.status.toUpperCase()}</span>
      ${t.elapsedMs > 0 ? `<span style="opacity:.55">${fmtDur(t.elapsedMs)}</span>` : ""}
      ${eta ? `<span style="opacity:.55">${eta}</span>` : ""}
      ${t.error ? `<span style="color:#f87171" title="${escapeHtml(t.error)}">⚠ ${escapeHtml(truncate(t.error, 64))}</span>` : ""}
      ${actions.join("")}
    </div>`;

  row.querySelectorAll<HTMLButtonElement>("button[data-act]").forEach((b) => {
    b.onclick = () => taskAction(t, b.dataset.act!);
  });
}

function taskAction(t: ImportTask, act: string) {
  if (act === "remove") {
    if (t.status !== "queued") return;
    const i = importQueue.indexOf(t);
    if (i >= 0) importQueue.splice(i, 1);
    queueListEl.querySelector(`[data-uid="${t.uid}"]`)?.remove();
    updateQueueSummary();
  } else if (act === "cancel") {
    if (t.status === "queued") {
      t.status = "cancelled"; t.phase = "cancelled";
      refreshTaskRow(t); updateQueueSummary();
    } else if (isActiveStatus(t.status)) {
      cancelActiveConversion();
    }
  } else if (act === "retry") {
    t.status = "queued";
    t.error = undefined;
    t.progress = 0;
    t.phase = "waiting";
    t.elapsedMs = 0;
    refreshTaskRow(t);
    updateQueueSummary();
    void processQueue();
  } else if (act === "download") {
    downloadFragBytes(t);
  } else if (act === "fidelity") {
    openFidelityForTask(t);
  }
}

/**
 * X-8 (#106): open the per-entity fidelity report dialog for a finished
 * import. Locate selects the row's object in the live model: the report's
 * STEP express id is the FRAG localId for the same file, so the link is
 * exact. When the model is no longer loaded (modelId gone), Locate is
 * still offered but reports that instead of selecting nothing.
 */
function openFidelityForTask(t: ImportTask) {
  const fidelity = t.interop?.fidelity;
  if (!fidelity) return;
  openFidelityReportDialog(fidelity, {
    title: t.file.name,
    locate: async (row) => {
      const expressId = (row as { expressId?: number }).expressId;
      if (typeof expressId !== "number" || !t.modelId) {
        uiAlert("That element is not in the loaded model any more.\nRe-import the file to locate it.");
        return;
      }
      try {
        selection.replace({ [t.modelId]: new Set([expressId]) });
        await selection.applyToHighlighter();
        await selection.focus();
      } catch (err) {
        console.warn("[importer] fidelity locate failed", err);
        uiAlert("Could not locate that element in the model.");
      }
    },
  });
}

function downloadFragBytes(t: ImportTask) {
  if (!t.fragBytes || t.fragBytes.byteLength === 0) {
    uiAlert("The cached .frag bytes are no longer available.\nRe-import the IFC and try Save .frag again.");
    return;
  }
  const blob = new Blob([t.fragBytes as unknown as BlobPart], { type: "application/octet-stream" });
  if (blob.size === 0) {
    uiAlert("Could not export: the byte cache was released.\nRe-import the IFC and try again.");
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${t.modelId || "model"}.frag`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function updateQueueSummary() {
  const q = importQueue.filter((t) => t.status === "queued").length;
  const act = importQueue.filter((t) => isActiveStatus(t.status)).length;
  const done = importQueue.filter((t) => t.status === "done").length;
  // Cancelled work is not a failure: a user who pressed Cancel must not read
  // "12 failed" in the summary (seen on the deployed build right after the
  // cancel landed, while every row correctly said cancelled).
  const cancelled = importQueue.filter((t) => t.status === "cancelled").length;
  const bad = importQueue.filter((t) => ["failed", "skipped"].includes(t.status)).length;
  const total = importQueue.reduce((a, t) => a + t.elapsedMs, 0);
  queueSummaryEl.innerHTML =
    `Queue: <b>${q}</b> pending · <b style="color:#38bdf8">${act}</b> active · ` +
    `<b style="color:#22c55e">${done}</b> done · <b style="color:#ef4444">${bad}</b> failed` +
    (cancelled > 0 ? ` · <b style="color:#f59e0b">${cancelled}</b> cancelled` : "") +
    (total > 0 ? ` · total ${fmtDur(total)}` : "");
}

function clearFinishedTasks() {
  for (let i = importQueue.length - 1; i >= 0; i--) {
    const t = importQueue[i];
    if (["done", "failed", "cancelled", "skipped"].includes(t.status)) {
      importQueue.splice(i, 1);
      queueListEl.querySelector(`[data-uid="${t.uid}"]`)?.remove();
    }
  }
  updateQueueSummary();
}

function cancelQueueAll() {
  cancelAllRequested = true;
  for (const t of importQueue) {
    if (t.status === "queued") {
      t.status = "cancelled"; t.phase = "cancelled";
      refreshTaskRow(t);
    }
  }
  cancelActiveConversion();
  updateQueueSummary();
}

async function nextModelId(fileName: string): Promise<string> {
  const base = fileName.replace(/\.ifc$/i, "").replace(/\.frag$/i, "").trim() || `model-${Date.now()}`;
  if (ifcSettings.replaceExisting) {
    const existing = ctx.fragments.list.get(base);
    if (existing) { try { await (existing as any).dispose?.(); } catch { /* */ } }
    return base;
  }
  if (!ctx.fragments.list.has(base)) return base;
  let i = 2;
  while (ctx.fragments.list.has(`${base} (${i})`)) i++;
  return `${base} (${i})`;
}


/** True when the payload is a ZIP (IFCZIP or misnamed .zip). */
function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
}

/**
 * Expand .ifczip / .zip into one File per embedded .ifc.
 * Large archives stream entry-by-entry to limit peak memory.
 */
export async function expandIfcSources(
  files: File[],
  onProgress?: (msg: string) => void,
): Promise<File[]> {
  const out: File[] = [];
  for (const file of files) {
    const name = file.name || "model";
    const isZipName = /\.(ifczip|zip)$/i.test(name);

    if (/\.ifc$/i.test(name) && !isZipName) {
      out.push(file);
      continue;
    }

    // Peek the magic in BOTH directions: a ZIP uploaded as .ifc (some mail
    // gateways rename it), and a plain .ifc uploaded as .zip or .ifczip. The
    // name alone is not evidence either way.
    let needUnzip = isZipName;
    if (file.size > 64) {
      try {
        const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
        if (looksLikeZip(head)) needUnzip = true;
        else if (isZipName) {
          // Named as an archive but the bytes are not one: treat it as the IFC
          // file it is, under a name the converter will accept.
          out.push(new File([file], name.replace(/\.[^.]+$/, "") + ".ifc", { type: file.type || "application/octet-stream", lastModified: file.lastModified }));
          continue;
        }
      } catch { /* */ }
    }

    if (!needUnzip) {
      if (/\.ifc$/i.test(name)) out.push(file);
      continue;
    }

    onProgress?.(`Unpacking ${name} (${(file.size / (1024 * 1024)).toFixed(0)} MB)…`);
    try {
      // Size bound BEFORE the whole archive is buffered (issue #90): a
      // multi-GB .ifczip used to be fully read before any guard ran.
      const sizeGuard = guardSize("ifc", file.size);
      if (!sizeGuard.ok) throw new Error(`${name}: ${sizeGuard.reason} The file was not opened and your project is unchanged.`);
      // Streaming ZIP reader (modules/ifc-semantics/zip-stream.ts). It reads the central
      // directory (ZIP64 included) and inflates each entry straight from Blob slices, counting
      // real bytes against the limit and checking the CRC. jszip reads ZIP sizes with a signed
      // 32-bit shift, so any entry of 2 GiB or more got a NEGATIVE declared size and failed with
      // "Bug : uncompressed data size mismatch"; it also held the whole archive and the whole
      // entry in memory. Neither happens on this path any more.
      const unpacked = await unpackIfcArchive(file, name, {
        onProgress,
        lastModified: file.lastModified,
      });
      for (const f of unpacked) out.push(f);
    } catch (err: any) {
      const msg = err?.message || String(err);
      throw new Error(`Failed to unpack "${name}": ${msg}`);
    }
  }
  return out;
}



/** When true, large Link-IFC skips open convert&link without the modal. */
const LARGE_IFC_AUTO_HANDOFF_KEY = "obs.ifc.autoHandoffFrag";
function largeIfcAutoHandoff(): boolean {
  try { return localStorage.getItem(LARGE_IFC_AUTO_HANDOFF_KEY) === "1"; } catch { return false; }
}

/** Critical large-model path: one-click handoff to IFC→FRAG instead of a dead-end alert. */
function offerLargeIfcRecovery(files: File[]): void {
  const names = files.map((f) => `• ${escapeHtml(f.name)} (${(f.size / (1024 * 1024)).toFixed(0)} MB)`).join("\n");
  try {
    const existing = document.getElementById("obs-large-ifc-recovery");
    if (existing) existing.remove();
    const overlay = document.createElement("div");
    overlay.id = "obs-large-ifc-recovery";
    overlay.style.cssText =
      "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.55);display:flex;" +
      "align-items:center;justify-content:center;font:13px system-ui,sans-serif";
    const card = document.createElement("div");
    card.style.cssText =
      "width:min(440px,92vw);background:#161922;border:1px solid #2a2e3a;border-radius:12px;" +
      "box-shadow:0 16px 50px rgba(0,0,0,.5);color:#e8eaf0;overflow:hidden";
    card.innerHTML =
      `<div style="padding:12px 14px;border-bottom:1px solid #2a2e3a;font-weight:700">Large IFC — convert to FRAG</div>` +
      `<div style="padding:12px 14px;font-size:12px;line-height:1.45;color:#c5cad6;white-space:pre-wrap">` +
      `These file(s) are above the browser-safe direct-link limit:\n\n${names}\n\n` +
      `Direct Link IFC hits web-ifc StreamMeshes and throws bad_alloc / Aborted on large models. Prefer Convert & link (IFC→FRAG). If the browser still runs out of memory, convert offline with scripts/ifc-to-frag.mjs and link the .frag file.` +
      `</div>`;
    const acts = document.createElement("div");
    acts.style.cssText = "padding:10px 14px 14px;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end";
    const mk = (label: string, primary: boolean, fn: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.style.cssText = primary
        ? "padding:7px 12px;border-radius:6px;border:1px solid #0284c7;background:#0369a1;color:#fff;font-weight:600;cursor:pointer"
        : "padding:7px 12px;border-radius:6px;border:1px solid #3a3f4d;background:#2a2e3a;color:#e8eaf0;cursor:pointer";
      b.onclick = () => { try { fn(); } finally { overlay.remove(); } };
      return b;
    };
    acts.append(
      mk("Convert & link now", true, () => {
        void import("./ifc-to-frag").then((m) => {
          m.forceAutoLink?.(true);
          m.showIfcToFragPanel?.();
          void m.queueFiles?.(files);
        }).catch((err) => {
          console.warn("[importer] ifc-to-frag open failed", err);
          try { uiAlert("Could not open IFC → FRAG converter. Use File / Insert → IFC → FRAG."); } catch { /* */ }
        });
      }),
      mk("Allow unsafe + retry", false, () => {
        ifcSettings.allowUnsafeLargeIfc = true;
        try { saveIfcSettings(); } catch { /* */ }
        enqueueIfc(files);
      }),
      mk("Close", false, () => {}),
    );
    card.appendChild(acts);
    overlay.appendChild(card);
    overlay.addEventListener("pointerdown", (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  } catch {
    try {
      uiAlert(
        `These IFC file(s) are too large for reliable in-browser link:\n\n${names}\n\n` +
        `Use IFC → FRAG converter, then Insert → Link FRAG.`,
      );
    } catch { /* */ }
  }
}

function enqueueIfc(files: File | File[]) {
  const list = Array.isArray(files) ? files : [files];
  for (const file of list) {
    if (!/\.ifc$/i.test(file.name)) continue;
    const sizeMB = file.size / (1024 * 1024);
    const t: ImportTask = {
      uid: ++queueUid, file, sizeMB, schema: "—",
      status: "queued", progress: 0, phase: "waiting in queue", elapsedMs: 0,
    };
    if (sizeMB > ifcSettings.maxSizeMB) {
      // No blocking size gate: warn and attempt anyway. The only hard bound
      // left is technical (the splitter indexes with 32-bit offsets, 4 GiB).
      t.phase = `⚠️ ${sizeMB.toFixed(0)} MB — above the ${ifcSettings.maxSizeMB} MB settings bound, attempting anyway`;
    } else if (sizeMB > ifcSettings.browserSafeMaxMB && !ifcSettings.allowUnsafeLargeIfc) {
      // Do not pre-skip: runTask checks FRAG cache first (Convert & link may have filled it).
      t.phase = `large file (${sizeMB.toFixed(0)} MB) — will use FRAG cache if available`;
    } else if (sizeMB > 80) {
      t.phase = `large file (${sizeMB.toFixed(0)} MB) — conversion may take several minutes / risk OOM`;
    }
    importQueue.push(t);
    renderTaskRow(t);
  }
  updateQueueSummary();
  // Large files go through processQueue → runTask (cache hit loads instantly;
  // cache miss opens Convert & link recovery there).
  void processQueue();
}

async function processQueue() {
  if (processing) return;
  processing = true;
  cancelAllRequested = false;

  const loader = (ctx.features as any).appLoader;
  const total = importQueue.filter((x) => x.status === "queued").length;

  // Pause the 3D render loop while the queue mutates the scene. Measured on
  // the bench harness (bench/probe-fed.mjs): with the loop live, a 4-file
  // federation spends 6.9 s in conversion + 3.6 s in fragments load; paused,
  // 1.6 s + 1.2 s — the software-GL frame cost was starving the main thread
  // on every web-ifc progress message and fragments chunk. The guard
  // composes with the plan-overlay pause (core/renderer-lifecycle.ts).
  let restoreRenderer: (() => void) | null = null;
  if (total) {
    // Full UI freeze until the queue finishes — avoids interrupting web-ifc
    // mid-StreamMeshes (OOM / abort). Progress is shown on the app loader.
    //
    // The overlay offers Cancel only when the conversion runs in the worker.
    // terminate() is the one way to stop a conversion stuck inside a single
    // synchronous WASM call, which the main-thread fallback cannot offer (see
    // modules/ifc-semantics/import-timeout.ts). Without this the overlay froze
    // the whole shell — including the import queue's own Cancel — so a slow or
    // wedged import could only be escaped by reloading the page. Cancelling
    // marks the running task and every queued task cancelled, kills the
    // worker, and the finally block below resumes the render loop.
    const killable = useConvertWorker();
    loader?.begin?.(`Linking IFC · ${total} file(s)…`, {
      cancellable: killable,
      onCancel: killable ? () => cancelQueueAll() : undefined,
    });
    try {
      restoreRenderer = pauseRenderLoop((ctx.world as any)?.renderer);
    } catch { /* rendering is optional for import */ }
  }

  try {
    for (;;) {
      const t = importQueue.find((x) => x.status === "queued");
      if (!t) break;
      if (cancelAllRequested) {
        for (const x of importQueue) {
          if (x.status === "queued") { x.status = "cancelled"; x.phase = "cancelled"; refreshTaskRow(x); }
        }
        break;
      }
      await runTask(t);
    }
  } finally {
    processing = false;
    updateQueueSummary();

    // Resume the 3D loop BEFORE positioning/fit so the final camera state
    // actually renders (the guard restores the exact prior state — see
    // pauseRenderLoop; when the plan overlay already paused the loop, this
    // restore is a no-op and the plan keeps ownership).
    try { restoreRenderer?.(); } catch { /* */ }
    restoreRenderer = null;

    // Linking sequence from working OpenBIMStudio: apply positioning, then
    // origin-to-origin identity placement (no forced recenter) — same as BIM links.
    try { await applyPositioningMode(ifcSettings.positioning); } catch (e) { console.warn(e); }
    try {
      if (ifcSettings.positioning === "origin-to-origin" || ifcSettings.positioning === "shared-coordinates") {
        const { alignOriginToOrigin } = await import("./camera-tools");
        alignOriginToOrigin();
      }
    } catch (e) { console.warn("[link-seq] alignOriginToOrigin", e); }

    if (importQueue.some((t) => t.status === "done") && ifcSettings.autoFit) {
      // Wait for the worker to stream geometry before measuring bounds.
      void (async () => {
        for (let i = 0; i < 30; i++) {
          computeSceneBounds();
          const { getSceneBox, fitAll } = await import("./camera-tools");
          const b = getSceneBox?.();
          if (b && !b.isEmpty()) { fitAll(); return; }
          await new Promise((r) => setTimeout(r, 100));
        }
        fitAll();
      })();
    }
    else computeSceneBounds();
    try { refreshModelSelectionUI(); } catch { /* */ }

    setTimeout(() => {
      try { (ctx.cam as any)?.recoverView?.(); } catch { /* */ }
    }, 400);

    loader?.finish?.();
  }
}

/**
 * Import phase record for the reproducible benchmark harness
 * (bench/bench-browser.mjs — read via the perf feature api importPhases). Keeps the
 * last 50 import results with per-phase timings — conversion (web-ifc →
 * FRAG, worker) and scene load (fragments core). Read-only diagnostics;
 * exposed through ctx.features.importer (no new window globals).
 */
interface ImportPhaseRecord {
  file: string;
  sizeMB: number;
  convertMs: number;
  fragLoadMs: number;
  totalMs: number;
  elements: number;
  schema: string | null;
  /** Set when the conversion ended by the import timeout instead of completing. */
  timedOut?: boolean;
}
const importPhaseLog: ImportPhaseRecord[] = [];
function recordImportPhase(t: ImportTask, convertMs: number, fragLoadMs: number, elements: number, opts?: { timedOut?: boolean }): ImportPhaseRecord | null {
  try {
    const entry: ImportPhaseRecord = {
      file: t.file.name,
      sizeMB: Math.round(t.sizeMB * 10) / 10,
      convertMs: Math.round(convertMs * 10) / 10,
      fragLoadMs: Math.round(fragLoadMs * 10) / 10,
      totalMs: Math.round(t.elapsedMs ?? 0),
      elements,
      schema: t.schema ?? null,
      ...(opts?.timedOut ? { timedOut: true } : {}),
    };
    importPhaseLog.push(entry);
    if (importPhaseLog.length > 50) importPhaseLog.shift();
    // Returned so a caller that records the phase before the element count is
    // known can fill it in later instead of logging -1 forever.
    return entry;
  } catch { /* diagnostics must never break the import */ }
  return null;
}

async function runTask(t: ImportTask) {
  const t0 = performance.now();
  cancelRequested = false;
  importTimedOut = false;
  const loader = (ctx.features as any).appLoader;
  // Phase instrumentation for the reproducible benchmark harness
  // (bench/bench-browser.mjs) — read-only record, no behavior change.
  let convertMs = 0;
  let fragLoadMs = 0;
  // Declared here so the catch can disarm it: a watchdog left armed after a
  // user cancel would fire during a LATER import and kill that conversion.
  let importTimeout: ImportTimeout | null = null;

  try {
    // Critical: FRAG cache hit skips convert (and unblocks large files already converted once)
    let fragBytes: Uint8Array | null = null;
    let cacheKey: string | null = null;
    try {
      cacheKey = await hashFileKey(t.file);
      const cached = await getCachedFrag(cacheKey);
      if (cached && cached.byteLength > 32) {
        fragBytes = cached;
        t.schema = "cached";
        t.phase = "loaded from FRAG cache";
        t.progress = 100;
        // Inventory even on cache hits: the source file is still on hand — but
        // only while a whole-file read cannot double the heap. A multi-GB source
        // is exactly where a 2 GB Uint8Array kills the tab, and this inventory is
        // optional, so above the bound it is skipped with a log line instead of
        // costing the model's size again in memory.
        if (t.sizeMB <= INVENTORY_MAX_SOURCE_MB) {
          try {
            const cacheBytes = new Uint8Array(await t.file.arrayBuffer());
            // The entity report, the fidelity pass and the MEP port graph are
            // deferred to the inventory worker after the row says done (see
            // deferInventory): they were 8.3 s of the 9.3 s this pre-conversion
            // inventory spent on a 49.7 MB source, measured on the deployed
            // build, and none of them is needed to open the model.
            adoptFileGeoref(t.file.name, cacheBytes);
          } catch { /* optional */ }
        } else {
          console.log(
            `[importer] inventory skipped · ${t.file.name} · ${t.sizeMB.toFixed(0)} MB ` +
            `(a whole-file read would double the heap; bound ${INVENTORY_MAX_SOURCE_MB} MB)`,
          );
        }
        refreshTaskRow(t);
        console.log(`[importer] FRAG cache hit · ${t.file.name} · ${(cached.byteLength / (1024 * 1024)).toFixed(1)} MB`);
      }
    } catch {
      /* cache optional */
    }

    if (!fragBytes && t.sizeMB > ifcSettings.browserSafeMaxMB && !ifcSettings.allowUnsafeLargeIfc) {
      // No blocking size gate: warn honestly and attempt anyway. This used to
      // skip the file with "too large for browser"; the parts path below is
      // exactly what the unsafe flag enabled, so the flag no longer blocks.
      t.phase = `⚠️ ${t.sizeMB.toFixed(0)} MB — above the ~${ifcSettings.browserSafeMaxMB} MB browser-safe bound, attempting anyway`;
      console.warn(
        `[importer] ${t.file.name} is ${t.sizeMB.toFixed(0)} MB, above the browser-safe bound ` +
        `(${ifcSettings.browserSafeMaxMB} MB); attempting anyway via the parts path.`,
      );
      refreshTaskRow(t);
    }
    if (!fragBytes && t.sizeMB > 200) {
      // Fires regardless of allowUnsafeLargeIfc: the default path attempts
      // large conversions, and the user must see the honest crash risk
      // before the tab is committed.
      t.phase = `⚠️ ${t.sizeMB.toFixed(0)} MB — high risk of tab crash`;
      refreshTaskRow(t);
    }

    if (!fragBytes) {
      const safeMb = maxSafeDirectIfcMB();
      // Refuse StreamMeshes when the file is above the realistic WASM ceiling.
      // Attempting it ends in bad_alloc / Aborted and a dead tab — hand off to FRAG.
      if (t.sizeMB > safeMb) {
        // Too large for one in-tab StreamMeshes conversion — but not too large
        // to open. The splitter converts the file in parts (150 MB by default),
        // links each part as it lands and releases that part's bytes, so memory
        // stays bounded and the model arrives. This used to skip the file with
        // "over browser mesh limit (~N MB)" and tell the user to go convert it
        // by hand, which read as "the app cannot open this model" — the parts
        // path below opens it.
        t.status = "converting";
        t.progress = 0;
        t.phase = `splitting into parts of about ${splitPartSizeMB()} MB and converting each…`;
        refreshTaskRow(t);
        loader?.set?.(`Splitting ${t.file.name} and converting each part…`, 0.15);
        try {
          const { convertLargeIfcInParts } = await import("./ifc-to-frag");
          const summary = await convertLargeIfcInParts(t.file, (pct, phase) => {
            t.progress = Math.max(0, Math.min(99, Math.round(pct)));
            t.phase = phase;
            t.elapsedMs = performance.now() - t0;
            refreshTaskRow(t);
            loader?.set?.(`${phase} · ${t.progress}%`, 0.15 + 0.7 * (t.progress / 100));
          });
          t.progress = 100;
          t.status = "done";
          t.phase = summary.parts > 1
            ? `done · split into ${summary.parts} parts and linked · ${summary.schema}`
            : `done · linked · ${summary.schema}`;
          if (summary.failedParts?.length) {
            t.phase += ` · ${summary.failedParts.length} part(s) failed to convert`;
            console.warn(
              `[importer] ${t.file.name} · failed parts:\n` +
              summary.failedParts.map((f) => `${f.fileName}: ${f.message}`).join("\n"),
            );
          }
          t.elapsedMs = performance.now() - t0;
          refreshTaskRow(t);
          console.log(`[importer] ${t.file.name} · ${t.sizeMB.toFixed(0)} MB · converted and linked in ${summary.parts} part(s)`);
        } catch (err: any) {
          const msg = explainStepReadFailure(errorMessage(err));
          t.elapsedMs = performance.now() - t0;
          t.status = cancelRequested || msg.toLowerCase().includes("cancel") ? "cancelled" : "failed";
          t.phase = t.status === "cancelled" ? "cancelled by user" : "failed";
          console.error(`[importer] ${t.file.name} · ${t.sizeMB.toFixed(0)} MB · parts conversion failed:`, err);
          t.error = t.status === "cancelled"
            ? undefined
            : `This IFC is ${t.sizeMB.toFixed(0)} MB and was being converted in parts. ` +
              `${msg}. Any parts that finished are linked already; convert the rest offline with ` +
              `"node --max-old-space-size=8192 scripts/ifc-to-frag.mjs <file.ifc>" and use Insert → Link FRAG.`;
          refreshTaskRow(t);
        }
        return;
      }

      t.status = "reading"; t.progress = 0; t.phase = "reading file…";
      refreshTaskRow(t);
      loader?.set?.(`Reading ${t.file.name}…`, 0.05);

      // Keep FRAG bytes out of memory for huge files
      if (t.sizeMB > 80) ifcSettings.keepFragInMemory = false;

      // Size bound BEFORE the whole file is buffered (issue #90); the
      // post-read assert below stays as defence in depth.
      assertFileAllowed("ifc", t.file.name, t.file.size);
      const buffer = await t.file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      // Bounded structural check BEFORE the WASM parser: corrupt STEP can make web-ifc spin for minutes.
      assertFileAllowed("ifc", t.file.name, bytes.length);
      // The walk that used to hold the page for tens of seconds now runs in a
      // worker; the row says so while it happens.
      t.phase = "reading the source in the background…";
      refreshTaskRow(t);
      const facts = await readStepFacts(
        t.file,
        ifcSettings.allowUnsafeLargeIfc ? 200_000_000 : 50_000_000,
        () => bytes,
      );
      const pre = facts.pre;
      // PE-20: the preflight result itself is schema-gated before its
      // fields are trusted, and the STEP header must carry a schema
      // identity before the bytes reach the WASM parser.
      assertValidStepPreflightResult(pre, t.file.name);
      if (!pre.ok) throw new Error(`This file is not a valid IFC (STEP) file: ${pre.reason}${pre.line ? ` (line ${pre.line})` : ""}. It was not opened.`);
      const header = facts.header!;
      if (!header.ok) throw new Error(`This file is not a valid IFC (STEP) file: ${header.error}. It was not opened.`);
      // PE-20: the parsed header is Zod-validated at the load path (the
      // preflight module itself stays dependency-free for the fuzz harness).
      assertValidStepFileHeader(header.value, t.file.name);
      t.schema = facts.schema ?? detectSchema(bytes);
      // P0-09: pre-conversion heap check — refuse before the WASM call
      // when the tab cannot plausibly hold the conversion, instead of
      // discovering OOM as a tab crash. FRAG-cache hits return before
      // this point, so a converted-once model is never blocked here.
      const heapBefore = readHeapMB();
      const heapCheck = checkHeapBeforeConversion(t.sizeMB, heapBefore.usedMB, heapBefore.limitMB);
      if (!heapCheck.ok) throw new Error(heapCheck.reason);
      if (heapCheck.reason) console.warn(`[importer] heap pre-check: ${heapCheck.reason}`);
      // Density-aware admission estimate (bench/scale-baseline.md): measured
      // conversion memory tracks the STEP record count, not only file bytes, so
      // a dense model can pass the byte check above and still exhaust the tab.
      // Messaging only — it never refuses an import the byte check accepted.
      try {
        recordImportEstimate({
          file: t.file.name,
          sizeMB: t.sizeMB,
          records: pre.dataRecords ?? null,
          usedMB: heapBefore.usedMB,
          limitMB: heapBefore.limitMB,
        });
      } catch { /* estimate is advisory */ }
      // Georeference is cheap (one short scan) and the user is told about it
      // right away; the entity inventory, the per-entity fidelity pass (#106)
      // and the MEP port graph are deferred to the inventory worker after the
      // row says done (see deferInventory).
      adoptFileGeoref(t.file.name, bytes);
      refreshTaskRow(t);

      t.status = "converting"; t.phase = "checking WASM…"; refreshTaskRow(t);
      loader?.set?.("Checking WASM…", 0.1);
      await ensureWasmAvailable();

      t.phase = "starting web-ifc worker…"; refreshTaskRow(t);
      loader?.set?.("Converting IFC → FRAG…", 0.15);

      const cancelPromise = new Promise<never>((_, rej) => { rejectActive = rej; });

      // Browser parse timeout (#231 follow-up): the conversion used to race
      // only against user cancel, so a stalled conversion wedged the queue
      // on "converting…" forever. The watchdog re-arms on every progress
      // callback and rejects through the same rejectActive the Cancel button
      // uses — but as a failure, never as a cancellation (see
      // timeoutActiveConversion). Honest limit: a synchronous hang inside
      // one WASM call cannot be interrupted from the page; that class is
      // stopped before WASM by the structural pre-flight.
      importTimeout = new ImportTimeout(
        t.file.name,
        computeImportTimeoutMs(t.sizeMB, {
          stallMs: ifcSettings.importStallTimeoutMs,
          totalMs: ifcSettings.importTotalTimeoutMs || undefined,
        }),
        { onTimeout: (error) => timeoutActiveConversion(error) },
      );

      disposeImporter(); // free previous WASM instance before a new StreamMeshes
      // Raw output + native deflate, same as the worker path: see
      // src/modules/ifc-semantics/frag-deflate.ts for the measurement.
      const nativeDeflate = canDeflateNatively();
      const settings: any = {
        bytes,
        raw: nativeDeflate,
        progressCallback: (progress: any, data?: any) => {
          // A conversion abandoned by timeout/cancel may still call back
          // from WASM later; its updates belong to no live task anymore.
          if (importTimedOut || cancelRequested) return;
          importTimeout?.poke();
          // poke() can fire the total bound synchronously (single-thread
          // conversion); stop touching the task once it has.
          if (importTimedOut || cancelRequested) return;
          t.progress = normalizeProgress(progress);
          t.phase = describePhase(data);
          t.elapsedMs = performance.now() - t0;
          refreshTaskRow(t);
          loader?.set?.(`${t.phase} · ${t.progress}%`, 0.15 + 0.7 * (t.progress / 100));
        },
      };
      if (ifcSettings.useCoord) {
        settings.coordToPlace = [ifcSettings.coordX, ifcSettings.coordY, ifcSettings.coordZ];
      }

      const convertT0 = performance.now();
      // The queued path - the file picker and drag-and-drop, which is how a
      // file actually arrives - used to call the in-page converter here. The
      // row said "starting web-ifc worker…" and then converted on the thread
      // that paints: one 67 s long task on a 49.7 MB IFC, with no worker ever
      // constructed. It now runs in the conversion worker, which is the whole
      // reason that worker exists. The in-page converter stays as the fallback
      // for an environment without workers, and it is the only path that
      // deflates here (the worker returns already-deflated bytes).
      const fromWorker = useConvertWorker();
      let rawResult: any;
      if (fromWorker) {
        // A copy: the worker takes its buffer by transfer, and this path still
        // needs its own bytes afterwards (the inventory pass and the saved
        // project read them). The copy is a memcpy, not a stall.
        const workerPromise = convertIfcInWorker(bytes.slice(), {
          wasmBase: resolvedWasmBase ?? new URL(wasmPath(), window.location.href).href,
          coordToPlace: ifcSettings.useCoord
            ? [ifcSettings.coordX, ifcSettings.coordY, ifcSettings.coordZ]
            : undefined,
          onProgress: (pct, phase) => {
            if (importTimedOut || cancelRequested) return;
            importTimeout?.poke();
            if (importTimedOut || cancelRequested) return;
            t.progress = pct;
            t.phase = phase;
            t.elapsedMs = performance.now() - t0;
            refreshTaskRow(t);
            loader?.set?.(`${t.phase} · ${t.progress}%`, 0.15 + 0.7 * (t.progress / 100));
          },
          onLog: (m) => console.log("[ifc-convert worker] " + m),
          onStarted: (kill) => { killActiveWorker = kill; },
        });
        workerPromise.catch(() => { /* raced */ });
        importTimeout.start();
        try {
          rawResult = await Promise.race([workerPromise, cancelPromise]);
        } finally {
          killActiveWorker = null;
        }
      } else {
        const processPromise = (await getImporter()).process(settings);
        processPromise.catch(() => { /* handled via race */ });
        importTimeout.start();
        rawResult = await Promise.race([processPromise, cancelPromise]);
      }
      importTimeout.clear();
      rejectActive = null;

      if (cancelRequested) throw new Error("Cancelled by user");

      // A worker result arrives by transfer and is already owned: no copy.
      fragBytes = snapshotBytes(rawResult, fromWorker);
      // Counted inside convertMs: it is part of what the row calls converting.
      if (nativeDeflate && !fromWorker) fragBytes = await deflateRawFrag(fragBytes);
      convertMs = performance.now() - convertT0;
      if (!fragBytes.byteLength) {
        throw new Error(
          "Converter returned empty data. For large IFCZIP/IFC this often means the browser ran out of memory " +
          "during web-ifc conversion — try a machine with more RAM, split the model, or pre-convert to .frag.",
        );
      }
      // Write the FRAG cache after the model is on screen: building the cache
      // entry copies the whole buffer, and doing it before load delays the
      // first frame by that copy on a large model.
      if (cacheKey) {
        // Capture both here: the narrowing above does not survive into the timer.
        const key: string = cacheKey;
        const bytes: Uint8Array = fragBytes;
        setTimeout(() => {
          Promise.resolve()
            .then(() => setCachedFrag(key, bytes))
            .catch(() => { /* the cache is best-effort */ });
        }, 0);
      }
    }

    // P0-09: ONE owned FRAG buffer, shared by reference — not three
    // copies. snapshotBytes(rawResult) is the single owning copy (the
    // WASM result must be owned before the importer is disposed).
    // projectBytes and t.fragBytes are the SAME buffer: nothing mutates
    // it afterwards — fragments.load() reads it, onModelImported() wraps
    // it in a Blob (which copies into Blob storage), and the Save-.frag
    // action wraps it in a Blob too — so sharing is safe and saves up
    // to 2× the FRAG size in heap on large models.
    const projectBytes: Uint8Array = fragBytes;
    if (ifcSettings.keepFragInMemory) t.fragBytes = fragBytes;

    t.status = "loading"; t.progress = 100; t.phase = "loading fragments into scene…";
    refreshTaskRow(t);
    loader?.set?.("Loading fragments into scene…", 0.9);

    const modelId = await nextModelId(t.file.name);
    t.modelId = modelId;

    const fragLoadT0 = performance.now();
    // fragments.core.load() hands the buffer to its worker as a transferable,
    // which detaches it here (byteLength becomes 0). projectBytes and
    // t.fragBytes share fragBytes, so load a transient copy; otherwise the
    // project is saved with an empty model blob and the model does not come
    // back after a reload.
    await ctx.fragments.core.load(fragBytes.slice(), { modelId });
    fragLoadMs = performance.now() - fragLoadT0;
    // The plan may have asked this model for triangles while it was still
    // arriving; drop whatever it cached so the next regeneration reads the
    // scene graph that now exists instead of the empty one it saw.
    clearTriangleCache();
    // The fragments list fires obs-models-changed when the model is added, which
    // is before its meshes reach the scene graph - a plan that regenerates on
    // that signal alone can ask for triangles too early and draw box footprints.
    // Announce the model again now that it is loaded, so the plan has a second
    // chance at the geometry it could not read the first time.
    notifyModelsChanged();

    registerModel(modelId);

    try { computeSceneBounds(); } catch { /* */ }

    // The row says done here, and the model is already in the scene. Counting
    // the drawable items is a worker round-trip over every item in the model —
    // seconds on a large one — so it runs behind the row (see
    // verifyImportedGeometry): the empty-scene guard, the streaming budget and
    // the project persistence all wait on the count, the first frame does not.
    t.elapsedMs = performance.now() - t0;
    t.status = "done";
    t.phase = "done";
    refreshTaskRow(t);

    const persistBytes: Uint8Array = projectBytes;
    const persistName = t.file.name;
    const phaseEntry = recordImportPhase(t, convertMs, fragLoadMs, -1);
    void verifyImportedGeometry(modelId, t, { name: persistName, bytes: persistBytes }, phaseEntry);
    deferInventory(t);
  } catch (err: any) {
    rejectActive = null;
    try { importTimeout?.clear(); } catch { /* */ }
    const msg = errorMessage(err);
    const cancelled = cancelRequested || msg.toLowerCase().includes("cancel");
    t.elapsedMs = performance.now() - t0;
    // A timeout is observable in the bench phase log (bench/bench-browser.mjs
    // reads lastImportPhases): the conversion is recorded with its elapsed
    // time and timedOut set, so the bound shows up in measurements instead
    // of vanishing. (The error message itself contains no "cancel", so the
    // classification above already puts it in the failed branch.)
    if (importTimedOut || err instanceof IfcImportTimeoutError) {
      recordImportPhase(t, t.elapsedMs, 0, -1, { timedOut: true });
    }
    if (cancelled) { t.status = "cancelled"; t.phase = "cancelled by user"; }
    else {
      console.error("[ifc-import]", err);
      // A wasm/embind BindingError about argument counts means the browser is
      // running the bundled web-ifc glue against a STALE cached WASM (old
      // service-worker / HTTP cache). Give the user the actual recovery action.
      let userMsg = msg;
      if (/BindingError|called with \d+ arguments/i.test(msg)) {
        userMsg +=
          " — your browser served a cached mix of app and WASM versions. " +
          "Hard-reload once (Ctrl+Shift+R / empty cache) and retry.";
      }
      if (isWasmOomError(msg)) {
        const safeMb = maxSafeDirectIfcMB();
        userMsg =
          `Browser ran out of memory while converting this IFC (web-ifc StreamMeshes / bad_alloc). ` +
          `In-tab conversion is only reliable under ~${safeMb} MB on this device. ` +
          `Try Insert → IFC→FRAG (Convert & link). If that also runs out of memory, convert offline with ` +
          `"node --max-old-space-size=8192 scripts/ifc-to-frag.mjs <file.ifc>" and link the .frag (Insert → Link FRAG). ` +
          `Original error: ${msg}`;
        try {
          const { showIfcToFragPanel, forceAutoLink } = await import("./ifc-to-frag");
          forceAutoLink(true);
          showIfcToFragPanel();
        } catch { /* */ }
      }
      t.status = "failed"; t.phase = "failed";
      t.error = userMsg;
      // Large IFC/IFCZIP failures were previously only visible in the queue row.
      try {
        // Prefer recovery dialog for empty-geometry / OOM — not a dead-end alert
        if (/0 drawable|out of memory|OOM|bad_alloc|Aborted|empty geometry|too large|BindingError|StreamMeshes/i.test(userMsg) || t.sizeMB > 80) {
          offerLargeIfcRecovery([t.file]);
        } else {
          uiAlert(
            `IFC import failed: ${t.file.name}\n\n${userMsg}\n\n` +
            "Open Insert → Import Setup to inspect the queue and retry.",
          );
        }
      } catch { /* */ }
    }
    refreshTaskRow(t);
    disposeImporter();
  } finally {
    rejectActive = null;
    updateQueueSummary();
  }
}

/**
 * Finish an import after the row already says done: count the model's drawable
 * items, fail the import if there are none, register the streaming budget and
 * persist the model bytes.
 *
 * Counting is a worker round-trip over every item in the model — seconds on a
 * large one — so it must not sit between the loaded scene and the first frame.
 * The model is registered before this runs, so the scene draws while the count
 * is in flight; everything that needs the count happens here.
 */
async function verifyImportedGeometry(
  modelId: string,
  t: ImportTask,
  persist: { name: string; bytes: Uint8Array },
  phaseEntry: ImportPhaseRecord | null,
): Promise<void> {
  let geomCount = -1;
  try {
    const model: any = ctx.fragments.list.get(modelId);
    if (model && typeof model.getItemsIdsWithGeometry === "function") {
      const ids = await model.getItemsIdsWithGeometry();
      geomCount = Array.isArray(ids) ? ids.length : 0;
    }
  } catch { /* count optional */ }
  if (phaseEntry) phaseEntry.elements = geomCount;

  // Critical: non-empty FRAG buffer can still have 0 drawable items (OOM / ABI).
  // Do not leave an empty scene reported as a successful import.
  if (geomCount === 0) {
    try { await (ctx.fragments.core as any)?.disposeModel?.(modelId); } catch { /* */ }
    try { unregisterModel(modelId); } catch { /* */ }
    t.status = "failed";
    t.phase = "failed";
    t.error =
      "IFC linked but the scene has 0 drawable elements (empty geometry). " +
      "This usually means the browser ran out of memory mid-conversion or " +
      "WASM/app versions are mismatched. Convert to .frag and use Link FRAG, " +
      "or hard-reload (Ctrl+Shift+R) and retry.";
    refreshTaskRow(t);
    try { offerLargeIfcRecovery([t.file]); } catch { /* */ }
    return;
  }

  if (geomCount > 0) {
    t.elements = geomCount;
    t.phase = `done · ${geomCount} elements`;
    refreshTaskRow(t);
  }

  // P0-09: register the loaded model with the streaming memory
  // budget (one chunk per FRAG model) — best-effort, never blocks the import.
  void syncStreamingBudgetForModel(modelId, geomCount, persist.bytes.byteLength);

  // Persist the model bytes last: the hook wraps the FRAG in a Blob, which
  // copies the whole buffer, so it must not run before the first frame.
  setTimeout(() => {
    try {
      (ctx.features.projects as any)?.onModelImported?.(modelId, persist.name, persist.bytes);
    } catch (e) { console.warn("[ifc] project persistence hook failed", e); }
  }, 0);
}

// ── Settings ──
const inpCss =
  "width:100%;box-sizing:border-box;padding:4px 6px;background:#1a1a24;border:1px solid #3a3a4a;border-radius:4px;color:#e2e8f0;font-size:11px";

export const settingsBox = document.createElement("details");
settingsBox.style.cssText =
  "margin:8px 0;border:1px solid #2a2a35;border-radius:6px;padding:8px;background:#14141c;font-size:11px";
settingsBox.innerHTML = `
  <summary style="cursor:pointer;font-weight:600;opacity:.85">Importer settings</summary>
  <div style="margin-top:8px;display:grid;gap:8px">
    <label style="display:grid;gap:2px">WASM source
      <select id="ifcCdn" style="${inpCss}">
        <option value="local">Local (recommended)</option>
        <option value="custom">Custom path…</option>
      </select>
    </label>
    <label id="ifcCustomRow" style="display:none;gap:2px">Custom WASM folder URL (must end with /)
      <input id="ifcCustom" style="${inpCss}" placeholder="https://my-cdn/web-ifc/">
    </label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcRecenter"> Recenter first model to origin</label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcKeep"> Keep converted .frag in memory</label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcReplace"> Replace existing model with same name</label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcFit"> Auto-fit camera after import</label>
    <label style="display:grid;gap:2px">Hard max file size (MB)
      <input id="ifcMax" type="number" min="1" style="${inpCss}">
    </label>
    <label style="display:grid;gap:2px">Browser-safe conversion limit (MB)
      <input id="ifcSafeMax" type="number" min="10" style="${inpCss}">
      <span style="opacity:.65;font-size:10px">Above this, IFC needs Convert &amp; link or "Allow unsafe large IFC". Default 2500 MB — IFC up to ~2.5 GB is accepted, and up to the 8192 MB hard bound with the unsafe flag on. A model too large for this tab to convert in one pass is split into parts and linked as each part lands, so a 130 MB model opens in 2 parts instead of crashing the tab. Honest caveat: what runs out is the browser's memory, not this setting. Measured on this site with a dense test model (one wall per ~400 bytes of IFC): 130 MB opened in 2 parts; 188 MB killed the tab during the second part, twice in a row. A part that fails with a timeout is retried at half the size, but a tab crash cannot be caught. For a dense model near or above ~130 MB, Convert &amp; link once (FRAG cache) or an offline .frag is the reliable path.</span>
    </label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcAllowUnsafe"> Allow unsafe large IFC (may crash the tab)</label>
    <label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="ifcAutoHandoff"> Auto convert+link large IFC (skip dialog)</label>
  </div>`;

function syncSettingsUI() {
  const $ = (id: string) => settingsBox.querySelector(`#${id}`) as any;
  $("ifcCdn").value = ifcSettings.cdn;
  $("ifcCustom").value = ifcSettings.customPath;
  $("ifcCustomRow").style.display = ifcSettings.cdn === "custom" ? "grid" : "none";
  $("ifcRecenter").checked = !!ifcSettings.recenter;
  $("ifcKeep").checked = ifcSettings.keepFragInMemory;
  $("ifcReplace").checked = ifcSettings.replaceExisting;
  $("ifcFit").checked = ifcSettings.autoFit;
  $("ifcMax").value = String(ifcSettings.maxSizeMB);
  $("ifcSafeMax").value = String(ifcSettings.browserSafeMaxMB ?? 2500);
  $("ifcAllowUnsafe").checked = !!ifcSettings.allowUnsafeLargeIfc;
  try { $("ifcAutoHandoff").checked = largeIfcAutoHandoff(); } catch { /* */ }
}

settingsBox.addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement;
  const rebuild = () => disposeImporter();
  switch (el.id) {
    case "ifcCdn": ifcSettings.cdn = el.value as IfcSettings["cdn"]; syncSettingsUI(); rebuild(); break;
    case "ifcCustom": ifcSettings.customPath = el.value.trim(); rebuild(); break;
    case "ifcRecenter":
      ifcSettings.recenter = el.checked;
      setRecenterEnabled(el.checked);
      if (el.checked) recenterSceneNow(); else resetOffsets();
      break;
    case "ifcKeep": ifcSettings.keepFragInMemory = el.checked; break;
    case "ifcReplace": ifcSettings.replaceExisting = el.checked; break;
    case "ifcFit": ifcSettings.autoFit = el.checked; break;
    case "ifcMax": ifcSettings.maxSizeMB = Math.max(1, Number(el.value) || 8192); break;
    case "ifcSafeMax": ifcSettings.browserSafeMaxMB = Math.max(10, Number(el.value) || 2500); break;
    case "ifcAllowUnsafe":
      ifcSettings.allowUnsafeLargeIfc = el.checked;
      try {
        if (el.checked) localStorage.removeItem(IFC_UNSAFE_USER_OFF_KEY);
        else localStorage.setItem(IFC_UNSAFE_USER_OFF_KEY, "1");
      } catch { /* */ }
      break;
    case "ifcAutoHandoff": try { localStorage.setItem(LARGE_IFC_AUTO_HANDOFF_KEY, el.checked ? "1" : "0"); } catch { /* */ } break;
  }
  saveIfcSettings();
});

export const queueButtons = document.createElement("div");
queueButtons.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;margin-top:4px";
queueButtons.innerHTML = `
  <button data-qa="cancelCurrent" style="${btnCss}">Cancel current</button>
  <button data-qa="cancelAll" style="${btnCss}">Cancel all</button>
  <button data-qa="clearFinished" style="${btnCss}">Clear finished</button>`;

// ═════════════════════════════════════════════════════════════════════════
// PUBLIC LOADERS
// ═════════════════════════════════════════════════════════════════════════

export async function loadFragFiles(files: FileList | File[]) {
  const list = Array.from(files);
  if (!list.length) return;

  const loader = (ctx.features as any).appLoader;
  loader?.begin?.(`Loading ${list.length} .frag file(s)…`, { cancellable: false });

  // Same measured contention as the IFC queue: N main-thread fragments loads
  // while the 3D loop keeps rasterizing the (hidden-by-loader) scene. Pause
  // for the loop, restore before the positioning/fit section below.
  let restoreRenderer: (() => void) | null = null;
  try {
    restoreRenderer = pauseRenderLoop((ctx.world as any)?.renderer);
  } catch { /* rendering is optional */ }

  try {
    let i = 0;
    for (const file of list) {
      i++;
      loader?.set?.(`Loading ${i} / ${list.length} · ${file.name}`, i / list.length);
      try {
        if (file.size === 0) {
          uiAlert(`"${file.name}" is empty (0 bytes).`);
          continue;
        }
        // Size bound before the FRAG bytes are buffered or handed to the
        // fragments parser (issue #90). FRAG has no public magic to check;
        // the parser itself rejects corrupt content, and a 0-element model
        // is disposed again below.
        assertFileAllowed("frag", file.name, file.size);
        const buffer = await file.arrayBuffer();
        const projectBytes = new Uint8Array(buffer.slice(0));

        const modelId = file.name.replace(/\.frag$/i, "").trim() || `model-${Date.now()}`;
        let id = modelId;
        try { if (ctx.fragments.list.has(id)) id = await nextModelId(file.name); }
        catch { id = modelId; }

        await ctx.fragments.core.load(buffer, { modelId: id });
        clearTriangleCache();
        notifyModelsChanged();
        registerModel(id);

        // Same treatment as the IFC path: the drawable-item count is a worker
        // round-trip over every item in the model, and the model is already in
        // the scene by now, so it runs behind the load instead of holding the
        // next file (or the next split part) back. The 0-element guard, the
        // streaming budget and the persistence hook all live in that pass.
        const fragName = file.name;
        void verifyLoadedFragGeometry(id, fragName, projectBytes);
      } catch (err: any) {
        console.error("[frag-load]", err);
        uiAlert(`Failed: ${file.name}\n${errorMessage(err)}`);
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    // Restore the render loop before positioning/fit so the final camera
    // state renders; the guard composes with the plan-overlay pause.
    try { restoreRenderer?.(); } catch { /* */ }
    restoreRenderer = null;

    // Linking sequence (old OpenBIMStudio FRAG linker): load as-is, apply mode,
    // then origin-to-origin so federated models stay coordinated.
    try { await applyPositioningMode(ifcSettings.positioning); } catch (e) { console.warn(e); }
    try {
      if (ifcSettings.positioning === "origin-to-origin" || ifcSettings.positioning === "shared-coordinates") {
        const { alignOriginToOrigin } = await import("./camera-tools");
        alignOriginToOrigin();
      }
    } catch (e) { console.warn("[link-seq] alignOriginToOrigin", e); }

    try { computeSceneBounds(); } catch { /* */ }
    try { fitAll(); } catch { /* */ }
    try { refreshModelSelectionUI(); } catch { /* */ }

    setTimeout(() => {
      try { (ctx.cam as any)?.recoverView?.(); } catch { /* */ }
    }, 400);
  } finally {
    // Defensive: never leave the 3D loop paused if an exception escaped the
    // try block before the normal restore point. Idempotent (null-checked).
    try { restoreRenderer?.(); } catch { /* */ }
    restoreRenderer = null;
    loader?.finish?.();
  }
}


/**
 * Convert a single IFC (or already-extracted) file to FRAG bytes without
 * loading it into the 3D scene. Used by the IFC→FRAG tool so users can
 * convert once, download .frag, and Link FRAG later (much lighter).
 */
export interface IfcToFragPartResult {
  index: number;
  fileName: string;
  /** Present when the caller did not consume parts via onPart. */
  frag?: Uint8Array;
}

export interface IfcToFragResult {
  frag: Uint8Array;
  fileName: string;
  schema: string;
  sizeMB: number;
  /** True when the file was split into parts and each part converted. */
  split?: boolean;
  parts?: IfcToFragPartResult[];
  /** Parts whose conversion failed while the rest kept going (split path). */
  failedParts?: { fileName: string; message: string }[];
}

/** Debug/test hook: force the split path for files above this many MB. */
function readForceSplitOverMB(): number | null {
  try {
    const v = Number(localStorage.getItem("obs.ifcToFrag.forceSplitOverMB"));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/**
 * Convert IFC in the worker instead of on the main thread. Default on: the
 * main-thread conversion freezes the tab for as long as one WASM call runs
 * (measured: 90 s+ per split part on a 150 MB model). `obs.ifcToFrag.useWorker
 * = "0"` forces the old path.
 */
function useConvertWorker(): boolean {
  if (!workerConversionSupported()) return false;
  try {
    if (localStorage.getItem("obs.ifcToFrag.useWorker") === "0") return false;
  } catch { /* */ }
  return true;
}

/** Part size for the split path (MB); localStorage override for tests. */
export function splitPartSizeMB(): number {
  let configured = 150;
  try {
    const v = Number(localStorage.getItem("obs.ifcToFrag.splitPartMB"));
    if (Number.isFinite(v) && v >= 1 && v <= 500) configured = v;
  } catch {
    /* */
  }
  // A part is one in-tab conversion, so it has to fit the ceiling that decides
  // whether a file can be converted at all. With the flat 150 MB default a
  // 130 MB model became a single 150 MB part: the split changed nothing and the
  // tab crashed on the deployed site (1 GB heap there, so maxSafeDirectIfcMB()
  // is ~120 MB). Three quarters of the ceiling leaves headroom for the parser's
  // working set without turning a 2 GB model into dozens of parts.
  const safe = Math.max(8, Math.round(maxSafeDirectIfcMB() * 0.75));
  return Math.min(configured, safe);
}

/**
 * Shared conversion core: bytes -> FRAG via web-ifc, with the cancel race
 * and the import-timeout watchdog of the direct path. Progress reports on
 * a 0..100 scale; callers map it into their overall range.
 */
async function convertIfcBytesCore(
  bytes: Uint8Array,
  name: string,
  sizeMB: number,
  onProgress: (pct: number, phase: string) => void,
): Promise<Uint8Array> {
  cancelRequested = false;
  importTimedOut = false;
  const cancelPromise = new Promise<never>((_, rej) => {
    rejectActive = rej;
  });

  // Same browser parse timeout as the queue path (see runTask): the
  // conversion races cancel AND the watchdog, so a stalled conversion fails
  // with the bound that fired instead of hanging the caller forever.
  const importTimeout = new ImportTimeout(
    name,
    computeImportTimeoutMs(sizeMB, {
      stallMs: ifcSettings.importStallTimeoutMs,
      totalMs: ifcSettings.importTotalTimeoutMs || undefined,
    }),
    { onTimeout: (error) => timeoutActiveConversion(error) },
  );

  const settings: any = {
    bytes,
    // Raw output + native deflate on the fallback path too; the worker does the
    // same (see src/modules/ifc-semantics/frag-deflate.ts).
    raw: canDeflateNatively(),
    progressCallback: (progress: any, data?: any) => {
      if (importTimedOut || cancelRequested) return;
      importTimeout.poke();
      // poke() can fire the total bound synchronously (single-thread
      // conversion); stop touching the task once it has.
      if (importTimedOut || cancelRequested) return;
      const pct = normalizeProgress(progress);
      onProgress(pct, describePhase(data));
    },
  };
  if (ifcSettings.useCoord) {
    settings.coordToPlace = [ifcSettings.coordX, ifcSettings.coordY, ifcSettings.coordZ];
  }

  try {
    // Two ways to run the same conversion:
    //  - worker (default): the page stays responsive and a stuck WASM call can
    //    be terminated for real (see ifc-convert-client.ts)
    //  - main thread (fallback, `obs.ifcToFrag.useWorker = "0"`): the old
    //    in-page path, kept so a worker/CSP failure can never break import
    let rawResult: any;
    const fromWorker = useConvertWorker();
    if (fromWorker) {
      const workerPromise = convertIfcInWorker(bytes, {
        // The worker has no document to resolve a relative path against, so it
        // gets the absolute base that ensureWasmAvailable() validated.
        wasmBase: resolvedWasmBase ?? new URL(wasmPath(), window.location.href).href,
        coordToPlace: ifcSettings.useCoord
          ? [ifcSettings.coordX, ifcSettings.coordY, ifcSettings.coordZ]
          : undefined,
        onProgress: (pct, phase) => {
          if (importTimedOut || cancelRequested) return;
          importTimeout.poke();
          if (importTimedOut || cancelRequested) return;
          onProgress(pct, phase);
        },
        onLog: (t) => console.log("[ifc-convert worker] " + t),
        onStarted: (kill) => { killActiveWorker = kill; },
      });
      workerPromise.catch(() => { /* raced */ });
      importTimeout.start();
      try {
        rawResult = await Promise.race([workerPromise, cancelPromise]);
      } finally {
        killActiveWorker = null;
      }
    } else {
      const processPromise = (await getImporter()).process(settings);
      processPromise.catch(() => { /* raced */ });
      importTimeout.start();
      rawResult = await Promise.race([processPromise, cancelPromise]);
    }
    importTimeout.clear();
    if (cancelRequested) throw new Error("Cancelled by user");

    // A worker result is transferred to this thread, so it is already owned:
    // skip the full copy (on a big part that copy is seconds of blocked main
    // thread right after the conversion finishes).
    let frag = snapshotBytes(rawResult, fromWorker);
    if (settings.raw && !fromWorker) frag = await deflateRawFrag(frag);
    if (!frag.byteLength) {
      throw new Error(
        "Converter returned empty data (often out-of-memory on large IFC). " +
        "Try a smaller model or a machine with more RAM.",
      );
    }
    return frag;
  } finally {
    importTimeout.clear();
    rejectActive = null;
    // Free WASM between large conversions
    try { disposeImporter(); } catch { /* */ }
  }
}

/**
 * Finish a FRAG load after the model is already in the scene: count its
 * drawable items, fail the load if there are none, register the streaming
 * budget and persist the bytes.
 *
 * The count is a worker round-trip over every item in the model — seconds on a
 * large one — so it must not sit between a loaded model and the next file. A
 * zero count still fails the load, it just does it after the scene has the
 * model: the model is disposed and unregistered, so nothing empty stays on
 * screen.
 */
async function verifyLoadedFragGeometry(id: string, fileName: string, projectBytes: Uint8Array): Promise<void> {
  let count = -1;
  try {
    const model: any = ctx.fragments.list.get(id);
    if (model?.getItemsIdsWithGeometry) {
      const ids = await model.getItemsIdsWithGeometry();
      count = Array.isArray(ids) ? ids.length : 0;
    }
  } catch { /* count optional */ }

  if (count === 0) {
    try { await (ctx.fragments.core as any)?.disposeModel?.(id); } catch { /* */ }
    try { unregisterModel(id); } catch { /* */ }
    console.error("[frag-load]", fileName, "has 0 drawable elements");
    uiAlert(`Failed: ${fileName}\nFRAG has 0 drawable elements — file may be corrupt or incomplete.`);
    return;
  }

  // P0-09: register the loaded FRAG model with the streaming budget.
  // Size from projectBytes, not the transferred buffer: core.load() detaches it.
  void syncStreamingBudgetForModel(id, count, projectBytes.byteLength);

  try {
    (ctx.features.projects as any)?.onModelImported?.(id, fileName, projectBytes);
  } catch (e) { console.warn("[frag-load] project persistence hook failed", e); }
}

/**
 * Split path for IFCs the tab cannot convert in one piece: split the file
 * into self-contained parts (ifc-splitter, browser port of
 * scripts/ifc-split.mjs), convert each part, and hand each FRAG to the
 * caller as it lands (onPart) so it can be linked and released before the
 * next part is assembled — the whole model is never held at once.
 */
async function convertIfcToFragSplit(
  file: File,
  opts:
    | {
        onProgress?: (pct: number, phase: string) => void;
        onPart?: (part: { index: number; fileName: string; frag: Uint8Array }) => Promise<void> | void;
      }
    | undefined,
  sizeMB: number,
): Promise<IfcToFragResult> {
  const onProgress = opts?.onProgress ?? (() => {});
  const base = file.name.replace(/\.ifc$/i, "") || "model";
  const partMB = splitPartSizeMB();
  const estParts = Math.max(1, Math.ceil(file.size / (partMB * 1024 * 1024)));
  onProgress(4, `splitting into parts of about ${partMB} MB…`);

  // Header preflight on a small head slice: every part inherits this header.
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer());
  const header = parseStepHeader(head);
  if (!header.ok) throw new Error(`This file is not a valid IFC (STEP) file: ${header.error}. It was not opened.`);
  assertValidStepFileHeader(header.value, file.name);
  const schema = detectSchema(head);

  onProgress(8, "checking WASM…");
  await ensureWasmAvailable();

  const results: IfcToFragPartResult[] = [];
  const failedParts: { fileName: string; message: string }[] = [];
  let converted = 0;
  let linked = 0;
  // Part size adapts to this model and this machine. A part that fails with a
  // timeout or an out-of-memory is retried at half the size, down to
  // MIN_PART_MB, and the parts still queued are assembled at the size that
  // last worked. A fixed fraction of the heap was not enough: 90 MB parts on
  // the deployed 1020 MB heap converted a 130 MB model in 2 parts, but part 3
  // of a 188 MB model hit the 120 s stall bound and a 261 MB one killed the
  // tab — a dense model needs more memory per MB than the heap figure alone
  // suggests, so the right part size can only come from measurement.
  let currentPartMB = partMB;
  const partLabel = (n: number) => `${base}_part${String(n).padStart(2, "0")}`;

  // Convert one part and link it. `bytes` is consumed (the conversion
  // transfers the buffer to the worker), so a copy is kept for a retry.
  const convertAndLink = async (bytes: Uint8Array, label: string, sourceMB: number): Promise<number> => {
    const partSizeMB = bytes.byteLength / (1024 * 1024);
    // A repeat import of the same model re-splits it, but each part comes out
    // byte-identical, so its FRAG is already on disk: key the cache on the
    // part's own bytes and skip the web-ifc conversion when it hits.
    const partKey = partFragKey(bytes);
    const cachedPart = await getCachedFrag(partKey);
    let frag: Uint8Array;
    if (cachedPart && cachedPart.byteLength > 32) {
      frag = cachedPart;
      onProgress(Math.min(98, Math.round(30 + (linked / Math.max(1, estParts)) * 68)), `${label} · loaded from FRAG cache`);
    } else {
      const keep = bytes.slice();
      try {
        frag = await convertIfcBytesCore(bytes, `${label}.ifc`, partSizeMB, (pct, phase) => {
          const overall = Math.min(98, Math.round(30 + ((linked + pct / 100) / Math.max(1, estParts)) * 68));
          onProgress(overall, `${label} · ${phase}`);
        });
        // Store this part's FRAG so the next import of the same file skips it.
        try { await setCachedFrag(partKey, frag); } catch { /* cache optional */ }
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        if (/Cancelled by user/i.test(why)) throw e;
        if (!isRetryablePartFailure(why) || partSizeMB <= MIN_PART_MB) {
          // A part that cannot be fixed by making it smaller (a corrupt STEP
          // value, a parse error) or one that already failed at the smallest
          // size must not kill the whole model: record it with a clear,
          // translated reason and keep converting the rest.
          const msg = explainStepReadFailure(why);
          failedParts.push({ fileName: `${label}.frag`, message: msg });
          console.error(`[ifc-split] ${label} (${partSizeMB.toFixed(0)} MB) failed:`, e);
          onProgress(
            Math.min(98, Math.round(30 + (linked / Math.max(1, estParts)) * 68)),
            `${label} failed · continuing with the rest`,
          );
          return 0;
        }
        const half = Math.max(MIN_PART_MB, Math.round(Math.min(sourceMB, partSizeMB) / 2));
        console.warn(`[ifc-split] ${label} (${partSizeMB.toFixed(0)} MB) failed: ${why} — retrying as ${half} MB parts`);
        // Shrink what is still queued too: same model, same machine, so the
        // next part would fail the same way.
        currentPartMB = Math.min(currentPartMB, half);
        onProgress(Math.min(98, Math.round(30 + (linked / Math.max(1, estParts)) * 68)), `${label} · retrying as ${half} MB parts`);
        let n = 0;
        for await (const sub of splitIfcParts(bytesSource(keep), { partMB: half, baseName: base })) {
          if (cancelRequested) throw new Error("Cancelled by user");
          n += await convertAndLink(sub.bytes, `${label}-${sub.index}`, half);
        }
        return n;
      }
    }
    linked++;
    const fileName = `${label}.frag`;
    if (opts?.onPart) await opts.onPart({ index: linked, fileName, frag });
    else results.push({ index: linked, fileName, frag });
    return 1;
  };

  // Assemble the next part while this one converts. The worker is busy for
  // the whole conversion and the main thread is idle, so the split of part
  // N+1 runs behind the conversion of part N instead of after it.
  for await (const part of prefetch(splitIfcParts(blobSource(file), {
    partMB: () => currentPartMB,
    baseName: base,
    onProgress: (p) => {
      // A split can take minutes; "Cancel current" has to reach it. The
      // splitter reports progress often enough (per chunk, per 50k products,
      // per 250 relationships) to make this prompt.
      if (cancelRequested) throw new Error("Cancelled by user");
      const step = describeSplitProgress(p, converted, estParts);
      onProgress(step.pct, step.label);
    },
    onInfo: (m) => console.log(`[ifc-split] ${m}`),
  }))) {
    if (cancelRequested) throw new Error("Cancelled by user");
    converted++;
    // Per-part STEP header check: a part the splitter assembled must still
    // be a parseable STEP file before it reaches web-ifc.
    const partHeader = parseStepHeader(part.bytes.subarray(0, Math.min(part.bytes.length, 4 * 1024 * 1024)));
    if (!partHeader.ok) {
      throw new Error(`Internal split error: part ${part.index} has no valid STEP header. The model was not converted.`);
    }
    await convertAndLink(part.bytes, partLabel(converted), currentPartMB);
  }
  if (linked === 0 && failedParts.length) {
    throw new Error(
      `No part of the model could be converted. First failure (${failedParts[0].fileName}): ${failedParts[0].message}`,
    );
  }
  onProgress(
    100,
    failedParts.length ? `done · ${converted} parts · ${failedParts.length} failed` : `done · ${converted} parts`,
  );
  return {
    frag: results[0]?.frag ?? new Uint8Array(0),
    fileName: `${base}.frag`,
    schema,
    sizeMB,
    split: true,
    parts: results,
    failedParts: failedParts.length ? failedParts : undefined,
  };
}

export async function convertIfcToFragBytes(
  file: File,
  opts?: {
    onProgress?: (pct: number, phase: string) => void;
    /** When true, skip the browser-safe size guard (still may OOM). */
    force?: boolean;
    /** Force (true) or refuse (false) the split path. Default: split when the heap check fails. */
    split?: boolean;
    /** Split path only: consume each part's FRAG as it lands (link + release). */
    onPart?: (part: { index: number; fileName: string; frag: Uint8Array }) => Promise<void> | void;
  },
): Promise<IfcToFragResult> {
  const sizeMB = file.size / (1024 * 1024);
  const onProgress = opts?.onProgress ?? (() => {});

  // Large-model path: reuse IndexedDB FRAG cache (RVT-class "convert once")
  try {
    const cacheKey = await hashFileKey(file);
    const cached = await getCachedFrag(cacheKey);
    if (cached && cached.byteLength > 32) {
      onProgress(100, "loaded from FRAG cache");
      return {
        frag: cached,
        fileName: file.name.replace(/\.ifc(zip)?$/i, "") + ".frag",
        schema: "cached",
        sizeMB,
      };
    }
    (opts as any).__cacheKey = cacheKey;
  } catch {
    /* cache optional */
  }

  if (sizeMB > ifcSettings.maxSizeMB) {
    // Warn, never block: the only hard bound left is the splitter's 32-bit
    // offset ceiling (4 GiB), enforced in ifc-splitter.ts.
    console.warn(
      `[ifc→frag] ${file.name} is ${sizeMB.toFixed(0)} MB, above the ${ifcSettings.maxSizeMB} MB settings bound; attempting anyway.`,
    );
  }
  if (sizeMB > ifcSettings.browserSafeMaxMB && !opts?.force && !ifcSettings.allowUnsafeLargeIfc) {
    console.warn(
      `[ifc→frag] ${file.name} is ${sizeMB.toFixed(0)} MB, above the browser-safe limit (${ifcSettings.browserSafeMaxMB} MB); ` +
      `attempting anyway. Multi-hundred-MB IFCs can crash the tab during conversion.`,
    );
  }

  onProgress(2, "reading file…");
  // Same pre-parse validation as the queued import path (issue #90): size
  // bound before the read, STEP preflight before the WASM parser, so a
  // corrupt file cannot make web-ifc spin (issue #231). The FRAG-cache hit
  // above returns first: that file was validated when it was converted.
  assertFileAllowed("ifc", file.name, file.size);

  // P0-09: pre-conversion heap check BEFORE the whole file is buffered —
  // buffering a multi-GB IFC can itself crash the tab. When the tab cannot
  // plausibly hold the conversion, the file is split into self-contained
  // parts and each part is converted in turn (in-browser equivalent of
  // scripts/ifc-split.mjs + scripts/ifc-to-frag.mjs), unless the caller
  // opted out of splitting.
  const heapBeforeDirect = readHeapMB();
  const heapCheckDirect = checkHeapBeforeConversion(sizeMB, heapBeforeDirect.usedMB, heapBeforeDirect.limitMB);
  const forceSplitOverMB = readForceSplitOverMB();
  const mustSplit =
    opts?.split === true ||
    (opts?.split !== false &&
      (!heapCheckDirect.ok || (forceSplitOverMB !== null && sizeMB > forceSplitOverMB)));
  if (mustSplit) {
    return await convertIfcToFragSplit(file, opts, sizeMB);
  }
  if (!heapCheckDirect.ok) throw new Error(heapCheckDirect.reason);
  if (heapCheckDirect.reason) console.warn(`[importer] heap pre-check: ${heapCheckDirect.reason}`);

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const facts = await readStepFacts(
    file,
    ifcSettings.allowUnsafeLargeIfc ? 200_000_000 : 50_000_000,
    () => bytes,
  );
  const pre = facts.pre;
  // PE-20: same preflight-result + header gates as the queued import path.
  assertValidStepPreflightResult(pre, file.name);
  if (!pre.ok) throw new Error(`This file is not a valid IFC (STEP) file: ${pre.reason}${pre.line ? ` (line ${pre.line})` : ""}. It was not opened.`);
  // Density-aware admission estimate — messaging only, never a refusal (the
  // heap pre-check above still owns that decision). See heap-budget.ts.
  try {
    const heapNow = readHeapMB();
    recordImportEstimate({
      file: file.name,
      sizeMB,
      records: pre.dataRecords ?? null,
      usedMB: heapNow.usedMB,
      limitMB: heapNow.limitMB,
    });
  } catch { /* estimate is advisory */ }
  const header = facts.header!;
  if (!header.ok) throw new Error(`This file is not a valid IFC (STEP) file: ${header.error}. It was not opened.`);
  // PE-20: same Zod header gate as the queued import path.
  assertValidStepFileHeader(header.value, file.name);
  const schema = facts.schema ?? detectSchema(bytes);

  onProgress(8, "checking WASM…");
  await ensureWasmAvailable();

  onProgress(12, "converting IFC → FRAG…");
  const frag = await convertIfcBytesCore(bytes, file.name, sizeMB, (pct, phase) => {
    onProgress(12 + Math.round(pct * 0.85), phase);
  });
  onProgress(100, "done");
  const base = file.name.replace(/\.ifc$/i, "") || "model";
  try {
    const ck = (opts as any)?.__cacheKey;
    if (ck) await setCachedFrag(ck, frag);
  } catch {
    /* cache optional */
  }
  return { frag, fileName: `${base}.frag`, schema, sizeMB };
}

export function loadIfcFiles(files: FileList | File[]) {
  const list = Array.from(files as FileList | File[]);
  if (!list.length) {
    uiAlert("Please select one or more .ifc / .ifczip files.");
    return;
  }
  void (async () => {
    const loader = (ctx.features as any).appLoader;
    let expanded: File[] = [];
    // The prepare overlay is closed BEFORE the queue starts. The queue opens
    // its own overlay (processQueue -> begin "Linking IFC · N file(s)…",
    // cancellable); keeping the prepare's begin/finish open across
    // enqueueIfc() interleaved the two runs, and whichever finished first
    // closed the other's overlay.
    try {
      try { (await import("./tool-windows")).openToolWindow("import"); } catch { /* */ }
      loader?.begin?.("Preparing IFC…", { cancellable: false });
      expanded = await expandIfcSources(list, (msg) => {
        try { loader?.set?.(msg, 0.08); } catch { /* */ }
      });
    } catch (err: any) {
      console.error("[importer] expandIfcSources", err);
      uiAlert(errorMessage(err));
      expanded = [];
    } finally {
      try { loader?.finish?.(); } catch { /* */ }
    }
    if (!expanded.length) {
      uiAlert("No IFC models found. For .ifczip, the archive must contain at least one .ifc entry.");
      return;
    }
    const totalMb = expanded.reduce((s, f) => s + f.size, 0) / (1024 * 1024);
    if (totalMb > ifcSettings.browserSafeMaxMB) {
      console.warn(
        `[importer] large IFC payload ${totalMb.toFixed(0)} MB — above browser-safe limit ` +
        `(${ifcSettings.browserSafeMaxMB} MB); will skip unless allowUnsafeLargeIfc is on`,
      );
    }
    enqueueIfc(expanded);
  })();
}

/**
 * Tell the rest of the app that the model list changed.
 *
 * The fragments list fires its own signal when a model is added, which happens
 * before the model's meshes are in the scene graph. Anything that reads geometry
 * - the plan above all - needs a second signal once loading has finished, or it
 * gets one early look at an empty scene graph and draws bounding-box footprints.
 */
function notifyModelsChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent("obs-models-changed"));
  } catch {
    /* non-browser context */
  }
}

export function pickFiles(
  accept: string,
  multiple: boolean,
  handler: (files: FileList) => void,
) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = multiple;
  input.onchange = () => { if (input.files?.length) handler(input.files); };
  input.click();
}

// ═════════════════════════════════════════════════════════════════════════
// Setup
// ═════════════════════════════════════════════════════════════════════════
export function setupImporter() {
  setRecenterEnabled(!!ifcSettings.recenter);
  syncSettingsUI();
  syncPositioningSelect();

  queueButtons.addEventListener("click", (e) => {
    const act = (e.target as HTMLElement).dataset?.qa;
    if (act === "cancelCurrent") cancelActiveConversion();
    else if (act === "cancelAll") cancelQueueAll();
    else if (act === "clearFinished") clearFinishedTasks();
  });

  const dropHint = document.createElement("div");
  dropHint.style.cssText =
    "position:absolute;inset:0;display:none;align-items:center;justify-content:center;" +
    "background:rgba(56,189,248,.08);border:2px dashed #38bdf8;z-index:50;" +
    "pointer-events:none;color:#38bdf8;font:600 16px system-ui,sans-serif";
  dropHint.textContent = "Drop .ifc / .ifczip / .frag files to import";
  ctx.rightHost.appendChild(dropHint);

  let dragDepth = 0;
  ctx.rightHost.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dropHint.style.display = "flex";
  });
  ctx.rightHost.addEventListener("dragover", (e) => e.preventDefault());
  ctx.rightHost.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropHint.style.display = "none";
  });
  ctx.rightHost.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropHint.style.display = "none";
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (!files.length) return;
    const fragFiles = files.filter((f) => /\.frag$/i.test(f.name));
    const ifcFiles = files.filter((f) => /\.(ifc|ifczip)$/i.test(f.name));
    if (fragFiles.length) void loadFragFiles(fragFiles);
    if (ifcFiles.length) loadIfcFiles(ifcFiles);
    // DWG/DXF has no place in the BIM scene — hand it to the CAD editor
    // (opened lazily) instead of ignoring the drop silently.
    const cadFiles = files.filter((f) => /\.(dwg|dxf)$/i.test(f.name));
    if (cadFiles.length) {
      void import("./cad-viewer").then((m) => {
        for (const f of cadFiles) m.openCadViewer(f);
      });
    }
    // Everything else (RVT, GLB/OBJ/FBX…, GeoJSON/Shapefile, ZIP…) goes through the universal importer, which
    // batches same-kind files and shows an honest message for formats it cannot read, instead of ignoring the drop.
    const others = files.filter((f) => !/\.(frag|ifc|ifczip|dwg|dxf)$/i.test(f.name));
    if (others.length) void import("./file-interop").then((m) => m.importFiles(others));
  });

  ctx.features.importer = {
    loadIfcFiles, loadFragFiles, cancelActiveConversion,
    getPositioningMode, setPositioningMode, applyPositioningMode,
    registerModel, unregisterModel, clearAllOffsets,
    setModelOffset, getModelOffset, setModelRotation, getModelRotation, listRegisteredModels,
    getModelBBox, getModelBBoxCenter,
    onOffsetsChanged,
    /** Benchmark diagnostics: per-file import phase timings (read-only). */
    lastImportPhases: (): ImportPhaseRecord[] => [...importPhaseLog],
    /** The newest conversion admission estimate, or null before the first import (read-only). */
    lastImportEstimate: (): ImportEstimateRecord | null => lastImportEstimate(),
    /** Every recorded conversion admission estimate, oldest first (read-only). */
    importEstimates: (): ImportEstimateRecord[] => listImportEstimates(),
    /** Interop reports of the last 50 imported IFC files (read-only). */
    interopReports: (): IfcInteropReport[] =>
      importQueue.map((t) => t.interop).filter(Boolean) as IfcInteropReport[],
    /** MEP connectivity reconstructed at import, keyed by the loaded model id (read-only). */
    mepReconstructions: (): Array<{ modelId?: string; file: string; reconstruction: IfcMepReconstruction }> =>
      importQueue
        .filter((t) => t.mep)
        .map((t) => ({ modelId: t.modelId, file: t.file.name, reconstruction: t.mep as IfcMepReconstruction })),
  };

  console.log("[importer] ready · positioning modes + live offset control");
  }
