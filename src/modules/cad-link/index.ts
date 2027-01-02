/**
 * CAD link engine (runtime): DWG / DXF links shown in 3D and in plan views,
 * placed with RVT-style options (units, positioning, rotation, level),
 * with per-layer visibility, snapping, persistence and reload.
 *
 * Pure maths lives in ./core.ts; this file owns the THREE group, the link
 * registry, file reading and the link dialog.
 */
import { assertFileAllowed, readHead } from "../../core/file-guard";
import { domT } from "../../core/dom-translate";
import * as THREE from "three";
import { ctx } from "../../core/context";
import type { DxfDocument } from "../drawings/dxf-types";
import { dxfCompleteness } from "../drawings/dxf-complete";
import { parseDxf } from "../drawings/dxf-reader";
import {
  appendAll, buildGeometry, clipSegmentsToWindow, collectLayerSegments, computePlacement, DEFAULT_LINK_OPTIONS, layerLooksLikeWalls, mapPoint, snapSegments,
  type LinkGeometry, type LinkOptions, type Placement, type PlacementEnv, type Theme, type WindowRect,
} from "./core";
import { surveyToProject } from "../project-base-point/types";
import { setUnderlaySegments, clearUnderlayData } from "../../features/cad-underlay-snap";
import { getSceneBackground } from "../../features/view-graphics";
import { uiAlert } from "../../core/notify";
import {
  validateDwgFailure, validateDwgParseSuccess, validateDwgThumbSuccess,
} from "./dwg-reader-protocol";
import { registerWorker, unregisterWorker, setWorkerBusy } from "../../core/worker-registry";
import { blockExpansionOption } from "./dwg-parse-core";
import { registerEmbeddedPictures, sessionOnlyKey } from "../drawings/embedded-pictures";

export * from "./core";

type Any = Record<string, any>;

export interface CadLink {
  id: string;
  name: string;
  format: "dxf" | "dwg";
  doc: DxfDocument;
  /** Human readable import summary (counts, skipped entity types). */
  summary: string;
  options: LinkOptions;
  /** Whole link on/off. */
  visible: boolean;
  /** Layer name -> visible (missing = visible). */
  layerVisible: Record<string, boolean>;
  placement: Placement;
  /** World geometry for the 3D view (theme follows the scene background). */
  geo3d: LinkGeometry;
  /** World geometry for plan views (light theme). */
  geoPlan: LinkGeometry;
  /** Persistence id (aux blob) or null when not stored with a project. */
  modelId: string | null;
  group: THREE.Group | null;
  loadedAt: number;
}

const links = new Map<string, CadLink>();
const listeners = new Set<() => void>();
let root: THREE.Group | null = null;
let counter = 0;

const uid = () => (crypto as Any).randomUUID?.() ?? `cl-${Date.now()}-${Math.random().toString(16).slice(2)}`;

function toast(message: string, kind: "info" | "warn" | "success" | "error" = "info") {
  try { window.dispatchEvent(new CustomEvent("obs-toast", { detail: { message, kind } })); } catch { /* */ }
  console.log(`[cad-link] ${kind}: ${message}`);
}

function ext(name: string): string { return (name.split(".").pop() ?? "").toLowerCase(); }

/* ------------------------------------------------------------------ */
/* Events                                                              */
/* ------------------------------------------------------------------ */
export function onCadLinksChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function emit(kind: "added" | "changed" = "changed") {
  for (const cb of listeners) { try { cb(); } catch { /* */ } }
  try { window.dispatchEvent(new CustomEvent("obs:cad-links-changed", { detail: { kind } })); } catch { /* */ }
}

/* ------------------------------------------------------------------ */
/* Reading files                                                       */
/* ------------------------------------------------------------------ */

/**
 * DWG parsing runs in a dedicated module worker (see dwg-reader-worker.ts).
 * Root cause fixed here: the LibreDWG wasm registers its whole API through
 * emscripten embind, whose invoker generation uses `new Function` at startup —
 * JavaScript evaluation the main-document CSP (no 'unsafe-eval') must block.
 * The worker document has its own scoped CSP; this thread stays strict.
 */
const DWG_PARSE_TIMEOUT_MS = 120_000;
/** Backstop for a wedged worker that never acks a parse (e.g. wasm init hang). */
const DWG_START_BACKSTOP_MS = 60_000;

interface DwgParseSuccess { doc: DxfDocument; summary: string; version: string; entityCount: number }
interface DwgThumbSuccess { mime: string; dataB64: string }

let readerWorker: Worker | null = null;
let readerWorkerFailed = false;
let nextParseId = 0;
/**
 * Bumped by cancelDwgParses(). A parse remembers the generation it started
 * under and fails fast once it is stale, so pressing Cancel drops the parse
 * that is running and any queued behind it instead of letting the next one
 * start on the fresh worker.
 */
let dwgGeneration = 0;
/** DWG parses run serially: the reader worker handles one message at a time,
 *  so without a queue the second file's timeout would also cover the first
 *  file's whole parse (dropping several drawings made every timer dishonest). */
let parseChain: Promise<void> = Promise.resolve();
const pendingParses = new Map<number, {
  kind: "parse" | "thumbnail";
  resolve: (r: DwgParseSuccess | DwgThumbSuccess) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  fileName: string;
}>();

function failAllPending(message: string): void {
  for (const [, p] of pendingParses) { clearTimeout(p.timer); p.reject(new Error(message)); }
  pendingParses.clear();
}

/** Registry id of the live reader worker (Performance panel + idle sweeper). */
let readerWorkerRegId: string | null = null;

function markReaderBusy(): void { if (readerWorkerRegId) setWorkerBusy(readerWorkerRegId, true); }
function markReaderIdle(): void { if (readerWorkerRegId) setWorkerBusy(readerWorkerRegId, false); }

function resetReaderWorker(): void {
  if (readerWorker) { try { readerWorker.terminate(); } catch { /* */ } }
  readerWorker = null;
  if (readerWorkerRegId) { unregisterWorker(readerWorkerRegId); readerWorkerRegId = null; }
}

/**
 * Cancel every DWG parse in flight — the Cancel button on the "Reading DWG…"
 * overlay. Terminating the reader worker is the only way to stop a LibreDWG
 * parse that is stuck inside one synchronous wasm call (the same reason the
 * 120 s timeout terminates it), and every queued parse fails fast.
 */
export function cancelDwgParses(): void {
  dwgGeneration++;
  failAllPending("cancelled by user");
  resetReaderWorker();
}

/** True while this parse's generation is still current (no Cancel since). */
function dwgCancelledError(fileName: string): Error {
  return new Error(`${fileName}: DWG read cancelled`);
}

function describeDwgError(res: { code: string; message: string; detail?: string }): string {
  if (res.code === "parse-failed" && res.detail) return `${res.message} - ${res.detail}`;
  if (res.code !== "init-failed" && res.code !== "invalid-file" && res.detail) {
    return `${res.message} (${res.detail})`;
  }
  return res.message;
}

function ensureReaderWorker(): Worker {
  if (readerWorker) return readerWorker;
  if (readerWorkerFailed) {
    throw new Error("the DWG reader worker could not start in this browser (Web Workers unavailable)");
  }
  try {
    readerWorker = new Worker(new URL("./dwg-reader-worker.ts", import.meta.url), {
      type: "module",
      name: "obs-dwg-reader-worker",
    });
  } catch (err) {
    readerWorkerFailed = true;
    throw new Error(`the DWG reader worker could not start: ${err instanceof Error ? err.message : String(err)}`);
  }
  readerWorkerRegId = registerWorker("dwg-reader", "DWG reader", () => { resetReaderWorker(); });
  readerWorker.addEventListener("message", (ev: MessageEvent<any>) => {
    const res = ev.data;
    const p = res && typeof res.id === "number" ? pendingParses.get(res.id) : undefined;
    if (!p) return;
    if (res.kind === "started") {
      // The worker picked up this parse: now (and only now) does the parse
      // timeout start — earlier requests in the queue must not eat into it.
      clearTimeout(p.timer);
      p.timer = setTimeout(() => {
        pendingParses.delete(res.id);
        resetReaderWorker(); // cancel = terminate the parser; the next import gets a fresh worker
        p.reject(new Error(
          `${p.fileName}: the DWG parser did not finish within ${Math.round(DWG_PARSE_TIMEOUT_MS / 1000)}s and was cancelled. The drawing may be very large — retry once (the reader warms up), or re-save it from DWG (SAVEAS, R2018) which usually shrinks the file.`,
        ));
      }, DWG_PARSE_TIMEOUT_MS);
      return;
    }
    pendingParses.delete(res.id);
    clearTimeout(p.timer);
    pendingParses.delete(res.id);
    clearTimeout(p.timer);
    if (p.kind === "thumbnail") {
      const t = res as { ok?: boolean; mime?: string; dataB64?: string; code?: string; message?: string; detail?: string };
      if (t.ok) {
        // Validate the success payload (issue #90): a worker that answers
        // `ok: true` with a non-string thumbnail must fail closed, not hand
        // garbage to the caller. A malformed reply distrusts the worker, so
        // the next parse gets a fresh one.
        const checked = validateDwgThumbSuccess(res);
        if (checked.ok === false) { resetReaderWorker(); p.reject(new Error(checked.message)); return; }
        p.resolve({ mime: checked.data.mime, dataB64: checked.data.dataB64 });
      } else {
        const checked = validateDwgFailure(res);
        if (checked.ok === false) { resetReaderWorker(); p.reject(new Error(checked.message)); return; }
        p.reject(new Error(describeDwgError({ code: checked.code, message: checked.message, detail: checked.detail })));
      }
      return;
    }
    if (res.ok) {
      const checked = validateDwgParseSuccess(res);
      if (checked.ok === false) { resetReaderWorker(); p.reject(new Error(checked.message)); return; }
      const data = checked.data;
      // The drawing's own pictures came out of the worker with the document; hold
      // them under the digest of the bytes they came from, so a frame on this
      // document can find its own picture and a same-named different file cannot.
      if (data.pictures?.length && data.picturesDigest) {
        const held = new Map<string, { kind: string; bytes: Uint8Array }>();
        for (const pic of data.pictures) {
          const bin = atob(pic.bytesB64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          held.set(pic.handle.toLowerCase(), { kind: pic.kind, bytes });
        }
        const key = data.picturesDigest || sessionOnlyKey();
        registerEmbeddedPictures(key, held as never);
        (data.doc as DxfDocument).sourceDigest = key;
      }
      if (data.picturesSkipped?.length) {
        (data.doc as DxfDocument).embeddedPicturesSkipped = [...data.picturesSkipped];
      }
      p.resolve({ doc: data.doc as DxfDocument, summary: data.summary, version: data.version, entityCount: data.entityCount });
    } else {
      const checked = validateDwgFailure(res);
      if (checked.ok === false) { resetReaderWorker(); p.reject(new Error(checked.message)); return; }
      p.reject(new Error(describeDwgError({ code: checked.code, message: checked.message, detail: checked.detail })));
    }
  });
  readerWorker.addEventListener("error", (ev: ErrorEvent) => {
    failAllPending(`the DWG reader worker crashed: ${ev.message || "unknown error"}`);
    resetReaderWorker(); // next import respawns a fresh worker and retries
  });
  readerWorker.addEventListener("messageerror", () => {
    failAllPending("the DWG reader returned a malformed response");
    resetReaderWorker();
  });
  return readerWorker;
}

/** Read a DWG through the isolated reader worker; converts to a DxfDocument. */
export async function readDwg(
  file: File,
  opts: ReadCadOptions = {},
  generation: number = dwgGeneration,
): Promise<{ doc: DxfDocument; summary: string }> {
  assertFileAllowed("dwg", file.name, file.size, await readHead(file, 32));
  const bytes = await file.arrayBuffer();
  const id = ++nextParseId;
  const run = (): Promise<{ doc: DxfDocument; summary: string }> =>
    generation !== dwgGeneration
      ? Promise.reject(dwgCancelledError(file.name))
      : new Promise((resolve, reject) => {
      const worker = ensureReaderWorker();
      // Backstop until the worker acks; replaced by the real parse timeout on "started".
      const timer = setTimeout(() => {
        pendingParses.delete(id);
        resetReaderWorker();
        reject(new Error(`${file.name}: the DWG reader did not start within ${Math.round(DWG_START_BACKSTOP_MS / 1000)}s. Reload the page and retry.`));
      }, DWG_START_BACKSTOP_MS);
      markReaderBusy();
      pendingParses.set(id, {
        kind: "parse",
        resolve: ((r: DwgParseSuccess | DwgThumbSuccess) => { markReaderIdle(); (resolve as (v: DwgParseSuccess | DwgThumbSuccess) => void)(r); }),
        reject: (e: Error) => { markReaderIdle(); reject(e); },
        timer,
        fileName: file.name,
      });
      try {
        worker.postMessage({ id, kind: "parse", bytes, fileName: file.name, ...blockExpansionOption(opts.nativeBlocks) } satisfies import("./dwg-reader-protocol").DwgParseRequest, [bytes]);
      } catch (e) {
        pendingParses.delete(id);
        clearTimeout(timer);
        resetReaderWorker();
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  const result = parseChain.then(run, run);
  parseChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/**
 * Extract a DWG's embedded preview bitmap through the reader worker
 * (LibreDWG thumbnail extraction) — no geometry conversion, just the thumbnail.
 */
export async function readDwgThumbnail(file: File): Promise<DwgThumbSuccess> {
  assertFileAllowed("dwg", file.name, file.size, await readHead(file, 32));
  const bytes = await file.arrayBuffer();
  const id = ++nextParseId;
  const run = (): Promise<DwgThumbSuccess> =>
    new Promise((resolve, reject) => {
      const worker = ensureReaderWorker();
      const timer = setTimeout(() => {
        pendingParses.delete(id);
        resetReaderWorker();
        reject(new Error(`${file.name}: the DWG thumbnail reader did not start within ${Math.round(DWG_START_BACKSTOP_MS / 1000)}s. Reload the page and retry.`));
      }, DWG_START_BACKSTOP_MS);
      markReaderBusy();
      pendingParses.set(id, {
        kind: "thumbnail",
        resolve: ((r: DwgParseSuccess | DwgThumbSuccess) => { markReaderIdle(); (resolve as (v: DwgParseSuccess | DwgThumbSuccess) => void)(r); }),
        reject: (e: Error) => { markReaderIdle(); reject(e); },
        timer,
        fileName: file.name,
      });
      try {
        worker.postMessage({ id, kind: "thumbnail", bytes, fileName: file.name }, [bytes]);
      } catch (e) {
        pendingParses.delete(id);
        clearTimeout(timer);
        resetReaderWorker();
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  const result = parseChain.then(run, run);
  parseChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export interface ReadCadOptions {
  /** Keep block references native (INSERT entities + `doc.blocks`) instead of expanding them (editor open path). */
  nativeBlocks?: boolean;
  /**
   * Refuse DXF files that are structurally incomplete instead of recovering what can be read. Used when merging
   * into an existing drawing, where partial junk geometry must never be added.
   */
  requireComplete?: boolean;
}

/** DXF text, refused up front when the caller requires a structurally complete file (merge/attach paths). */
async function readDxfText(file: File, opts: ReadCadOptions): Promise<string> {
  const text = await file.text();
  if (opts.requireComplete) {
    const c = dxfCompleteness(text);
    if (!c.complete) throw new Error(`${c.reason}. Nothing was imported.`);
  }
  return text;
}

export async function readCadFile(file: File, opts: ReadCadOptions = {}): Promise<{ doc: DxfDocument; summary: string; format: "dxf" | "dwg" }> {
  const e = ext(file.name);
  // .bak and .sv$ are DWG drawing backup / autosave files — same DWG
  // container, so native CAD opens them directly ("recover from backup").
  const isDwg = e === "dwg" || e === "bak" || e === "sv$";
  if (isDwg) {
    // A DWG parse can run for the full 120 s timeout with no way out, so the
    // reading overlay offers Cancel: it terminates the reader worker and drops
    // every queued parse. The generation is captured here so a parse started
    // before the click cannot sneak through on the fresh worker.
    const generation = dwgGeneration;
    const loader = (ctx.features as Any)?.appLoader as
      | { begin?: (msg: string, o?: { cancellable?: boolean; onCancel?: () => void }) => void; finish?: () => void }
      | undefined;
    try { loader?.begin?.(`Reading ${file.name}…`, { cancellable: true, onCancel: () => cancelDwgParses() }); } catch { /* */ }
    try {
      const r = await readDwg(file, opts, generation);
      const suffix = e === "dwg" ? "" : ` — recovered from DWG ${e === "bak" ? "backup" : "autosave"} (.${e})`;
      return { ...r, summary: `${r.summary}${suffix}`, format: "dwg" };
    } finally {
      try { loader?.finish?.(); } catch { /* */ }
    }
  }
  if (e === "dxf") {
    assertFileAllowed("dxf", file.name, file.size, await readHead(file, 256));
    const doc = parseDxf(await readDxfText(file, opts), blockExpansionOption(opts.nativeBlocks));
    const skipped = doc.skipped
      ? Object.entries(doc.skipped).map(([k, v]) => `${v}×${k}`).join(", ") : "";
    // Proxy objects are drawn as stand-in frames, so they are not in the "not
    // drawn" census any more: name them here or the count of what the file
    // holds would silently shrink.
    const proxyCount = Object.values(doc.placeholders ?? {}).reduce((a, b) => a + b, 0);
    const proxyClasses = Object.entries(doc.placeholders ?? {})
      .sort((a, b) => b[1] - a[1])
      .map(([cls, n]) => (n > 1 ? `${n}\u00d7 ${cls}` : cls))
      .join(", ");
    const summary = `${doc.entities.length} ${domT("drawable entities on")} ${doc.layers.length} ${domT("layers")}` +
      (skipped ? `; ${domT("not drawn:")} ${skipped}` : "") +
      (proxyCount ? `; ${proxyCount} proxy object(s) drawn as dashed placeholder frames (${proxyClasses})` : "");
    return { doc, summary, format: "dxf" };
  }
  if (e === "xml") throw new Error("LandXML files import as survey points — use LANDXMLIN or drop the .xml onto a drawing");
  throw new Error(`unsupported CAD format .${e} (use .dwg or .dxf)`);
}

/* ------------------------------------------------------------------ */
/* Placement environment                                               */
/* ------------------------------------------------------------------ */
function modelCenter(): { x: number; z: number } {
  const box = new THREE.Box3();
  try {
    for (const [, m] of (ctx.fragments?.list ?? new Map()) as Map<string, Any>) {
      if (m?.object) {
        const b = new THREE.Box3().setFromObject(m.object);
        if (!b.isEmpty()) box.union(b);
      }
    }
  } catch { /* */ }
  try {
    const a: Any = (ctx.features as Any)?.authoring;
    for (const el of a?.getElements?.() ?? []) {
      const b = a.getElementWorldBox?.(el);
      if (b && !b.isEmpty()) box.union(b);
    }
  } catch { /* */ }
  if (box.isEmpty()) return { x: 0, z: 0 };
  const c = box.getCenter(new THREE.Vector3());
  return { x: c.x, z: c.z };
}

function env(): PlacementEnv {
  return {
    modelCenter: modelCenter(),
    surveyToProject: (e, n) => { const p = surveyToProject(e, 0, n); return [p[0], p[2]]; },
  };
}

function theme3d(): Theme {
  try { return getSceneBackground() === "paper" ? "light" : "dark"; } catch { return "dark"; }
}

/* ------------------------------------------------------------------ */
/* 3D                                                                  */
/* ------------------------------------------------------------------ */
function ensureRoot(): THREE.Group | null {
  if (root) return root;
  const scene = (ctx as Any).world?.scene?.three as THREE.Scene | undefined;
  if (!scene) return null;
  root = new THREE.Group();
  root.name = "obs-cad-links";
  root.userData.obsHelper = true;
  scene.add(root);
  return root;
}

function disposeGroup(link: CadLink) {
  if (!link.group) return;
  link.group.parent?.remove(link.group);
  link.group.traverse((o: Any) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
  link.group = null;
}

function applyVisibility(link: CadLink) {
  if (!link.group) return;
  link.group.visible = link.visible;
  for (const ch of link.group.children as Any[]) {
    ch.visible = link.layerVisible[ch.userData.layer] !== false;
  }
}

function build3D(link: CadLink) {
  disposeGroup(link);
  const geo = link.geo3d;
  const r = ensureRoot();
  if (!r || !geo.bounds || !geo.groups.length) return;

  // Positions are stored relative to the link's centre: survey-sized
  // coordinates would otherwise lose precision in float32 and jitter.
  const ox = (geo.bounds.minX + geo.bounds.maxX) / 2;
  const oz = (geo.bounds.minZ + geo.bounds.maxZ) / 2;
  const oy = link.options.elevation;

  const g = new THREE.Group();
  g.name = `obs-cad-link:${link.name}`;
  g.position.set(ox, oy, oz);
  g.userData.obsHelper = true;
  g.userData.cadLinkId = link.id;

  for (const grp of geo.groups) {
    const pos = new Float32Array(grp.segs.length);
    for (let i = 0; i < grp.segs.length; i += 3) {
      pos[i] = grp.segs[i] - ox;
      pos[i + 1] = grp.segs[i + 1] - oy;
      pos[i + 2] = grp.segs[i + 2] - oz;
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    bg.computeBoundingSphere();
    const ls = new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: grp.rgb }));
    ls.userData.layer = grp.layer;
    ls.renderOrder = -1;
    // Underlays must never intercept picking (zoom-to-cursor, selection).
    ls.raycast = () => { /* not pickable */ };
    g.add(ls);
  }
  r.add(g);
  link.group = g;
  applyVisibility(link);
}

/** World box of all visible links (null when none). */
export function getCadLinksBox(): THREE.Box3 | null {
  const box = new THREE.Box3();
  for (const l of links.values()) {
    if (!l.visible || !l.geo3d.bounds) continue;
    const b = l.geo3d.bounds;
    box.expandByPoint(new THREE.Vector3(b.minX, l.options.elevation, b.minZ));
    box.expandByPoint(new THREE.Vector3(b.maxX, l.options.elevation, b.maxZ));
  }
  return box.isEmpty() ? null : box;
}

/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */
export interface CadLinkPlanItem {
  link: CadLink;
  geo: LinkGeometry;
  isLayerVisible: (layer: string) => boolean;
}

/** Visible links as plan geometry. `levelElevation` filters links limited to their level. */
export function getCadLinkPlanItems(levelElevation?: number): CadLinkPlanItem[] {
  const out: CadLinkPlanItem[] = [];
  for (const l of links.values()) {
    if (!l.visible) continue;
    if (
      l.options.planScope === "level" && levelElevation != null &&
      Math.abs(l.options.elevation - levelElevation) > 0.05
    ) continue;
    out.push({ link: l, geo: l.geoPlan, isLayerVisible: (n) => l.layerVisible[n] !== false });
  }
  return out;
}

/** Plan X/Z bounds of all visible links (for fitting the plan view). */
export function getCadLinksPlanBounds(levelElevation?: number):
  { minX: number; minZ: number; maxX: number; maxZ: number } | null {
  let r: { minX: number; minZ: number; maxX: number; maxZ: number } | null = null;
  for (const it of getCadLinkPlanItems(levelElevation)) {
    const b = it.geo.bounds;
    if (!b) continue;
    r = r
      ? { minX: Math.min(r.minX, b.minX), minZ: Math.min(r.minZ, b.minZ), maxX: Math.max(r.maxX, b.maxX), maxZ: Math.max(r.maxZ, b.maxZ) }
      : { ...b };
  }
  return r;
}

/* ------------------------------------------------------------------ */
/* Snapping                                                            */
/* ------------------------------------------------------------------ */
function refreshSnap() {
  const flat: number[] = [];
  for (const l of links.values()) {
    if (!l.visible) continue;
    appendAll(flat, snapSegments(l.geoPlan, (n) => l.layerVisible[n] !== false));
  }
  if (flat.length) setUnderlaySegments(flat);
  else clearUnderlayData();
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */
const LS_PREFIX = "obs.cad-link.";

function saveMeta(link: CadLink) {
  if (!link.modelId) return;
  try {
    localStorage.setItem(LS_PREFIX + link.modelId, JSON.stringify({
      options: link.options, layerVisible: link.layerVisible, visible: link.visible,
    }));
  } catch { /* */ }
}

function loadMeta(modelId: string): Any | null {
  try { const raw = localStorage.getItem(LS_PREFIX + modelId); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}

function markDirty() {
  try { (ctx.features as Any).projects?.markDirty?.(); } catch { /* */ }
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */
function rebuild(link: CadLink) {
  link.placement = computePlacement(link.doc, link.options, env());
  link.geo3d = buildGeometry(link.doc, link.placement, link.options, theme3d());
  link.geoPlan = buildGeometry(link.doc, link.placement, link.options, "light");
  build3D(link);
}

export interface AddLinkInput {
  name: string;
  format: "dxf" | "dwg";
  doc: DxfDocument;
  summary?: string;
  options?: Partial<LinkOptions>;
  /** Original file bytes: stored with the project so the link survives reopen. */
  bytes?: Uint8Array | null;
  modelId?: string | null;
  visible?: boolean;
  layerVisible?: Record<string, boolean>;
}

export function addCadLink(input: AddLinkInput): CadLink {
  const options: LinkOptions = {
    ...DEFAULT_LINK_OPTIONS, ...input.options,
    manual: { ...DEFAULT_LINK_OPTIONS.manual, ...(input.options?.manual ?? {}) },
  };
  const modelId = input.modelId ?? (input.bytes ? `aux-cadlink-${uid()}` : null);
  const link = {
    id: `cad-link-${++counter}`,
    name: input.name,
    format: input.format,
    doc: input.doc,
    summary: input.summary ?? "",
    options,
    visible: input.visible ?? true,
    layerVisible: { ...(input.layerVisible ?? {}) },
    modelId,
    group: null,
    loadedAt: Date.now(),
  } as CadLink;
  rebuild(link);
  links.set(link.id, link);

  if (input.bytes && modelId) {
    try { (ctx.features as Any).projects?.onModelImported?.(modelId, input.name, input.bytes); } catch { /* */ }
  }
  saveMeta(link);
  refreshSnap();
  markDirty();
  emit("added");
  return link;
}

export function listCadLinks(): CadLink[] { return [...links.values()]; }
export function getCadLink(id: string): CadLink | null { return links.get(id) ?? null; }

export function updateCadLink(id: string, patch: Partial<LinkOptions>): void {
  const l = links.get(id);
  if (!l) return;
  l.options = { ...l.options, ...patch, manual: { ...l.options.manual, ...(patch.manual ?? {}) } };
  rebuild(l);
  saveMeta(l);
  refreshSnap();
  markDirty();
  emit();
}

export function setCadLinkVisible(id: string, on: boolean): void {
  const l = links.get(id);
  if (!l) return;
  l.visible = on;
  applyVisibility(l);
  saveMeta(l);
  refreshSnap();
  emit();
}

export function setCadLayerVisible(id: string, layer: string, on: boolean): void {
  const l = links.get(id);
  if (!l) return;
  l.layerVisible[layer] = on;
  applyVisibility(l);
  saveMeta(l);
  refreshSnap();
  emit();
}

export function removeCadLink(id: string): void {
  const l = links.get(id);
  if (!l) return;
  disposeGroup(l);
  links.delete(id);
  if (l.modelId) {
    try { localStorage.removeItem(LS_PREFIX + l.modelId); } catch { /* */ }
    try { (ctx.features as Any).projects?.onModelRemoved?.(l.modelId); } catch { /* */ }
  }
  refreshSnap();
  markDirty();
  emit();
}

/** Replace the drawing of an existing link (Reload), keeping its placement and layer choices. */
export async function reloadCadLink(id: string, file: File): Promise<boolean> {
  const l = links.get(id);
  if (!l) return false;
  const parsed = await readCadFile(file);
  l.doc = parsed.doc;
  l.summary = parsed.summary;
  l.format = parsed.format;
  l.name = file.name;
  rebuild(l);
  if (l.modelId) {
    try {
      (ctx.features as Any).projects?.onModelImported?.(l.modelId, file.name, new Uint8Array(await file.arrayBuffer()));
    } catch { /* */ }
  }
  saveMeta(l);
  refreshSnap();
  markDirty();
  emit();
  return true;
}

/** Re-theme and re-place every link (scene background changed, model moved...). */
export function refreshCadLinks(): void {
  for (const l of links.values()) rebuild(l);
  refreshSnap();
  emit();
}

export async function zoomToCadLink(id: string): Promise<void> {
  const l = links.get(id);
  const b = l?.geo3d.bounds;
  if (!l || !b) return;
  try {
    const cam: Any = await import("../../features/camera-tools");
    cam.computeSceneBounds?.();
    const box = new THREE.Box3(
      new THREE.Vector3(b.minX, l.options.elevation - 0.5, b.minZ),
      new THREE.Vector3(b.maxX, l.options.elevation + 0.5, b.maxZ),
    );
    cam.focusOnBox?.(box);
  } catch (e) { console.warn("[cad-link] zoom failed", e); }
}

/** Re-create a link from a stored blob when a project is opened. */
export async function restoreCadLinkFromBlob(blob: Blob, name: string, modelId?: string): Promise<CadLink | null> {
  try {
    const file = new File([blob], name);
    const parsed = await readCadFile(file);
    const meta = modelId ? loadMeta(modelId) : null;
    return addCadLink({
      name, format: parsed.format, doc: parsed.doc, summary: parsed.summary,
      options: meta?.options, visible: meta?.visible ?? true, layerVisible: meta?.layerVisible,
      modelId: modelId ?? null, bytes: null,
    });
  } catch (e) {
    console.warn(`[cad-link] could not restore "${name}"`, e);
    toast(`Could not restore linked CAD "${name}": ${e instanceof Error ? e.message : e}`, "warn");
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Dialog (RVT "Link CAD Formats")                                   */
/* ------------------------------------------------------------------ */
interface DialogInput {
  title: string;
  fileName: string;
  doc: DxfDocument;
  summary: string;
  initial: LinkOptions;
  confirmLabel: string;
}

async function levelChoices(): Promise<Array<{ name: string; elevation: number }>> {
  try {
    const m: Any = await import("../../features/authoring");
    return (m.getLevels?.() ?? []).map((l: Any) => ({ name: String(l.name), elevation: Number(l.elevation) }));
  } catch { return []; }
}

export async function openLinkDialog(input: DialogInput): Promise<LinkOptions | null> {
  const levels = await levelChoices();
  return new Promise((resolve) => {
    const o: LinkOptions = { ...input.initial, manual: { ...input.initial.manual } };
    const back = document.createElement("div");
    back.style.cssText = "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;font:13px system-ui,sans-serif";
    const win = document.createElement("div");
    win.style.cssText = "background:#1e2029;border:1px solid #2a2e3a;border-radius:8px;width:460px;max-width:92vw;max-height:90vh;overflow:auto;color:#e8eaf0;box-shadow:0 20px 50px rgba(0,0,0,.5)";
    back.appendChild(win);

    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
    const declared = input.doc.units && input.doc.units !== "unitless" ? input.doc.units : null;
    win.innerHTML =
      `<div style="padding:12px 16px;border-bottom:1px solid #2a2e3a;background:#161a22;border-radius:8px 8px 0 0;font-weight:700;font-size:15px">${esc(input.title)}</div>` +
      `<div style="padding:12px 16px;color:#8b949e;font-size:12px;line-height:1.5"><b style="color:#e8eaf0">${esc(input.fileName)}</b><br>${esc(input.summary)}<br>` +
      `Units in file: ${declared ? declared : "<span style='color:#f59e0b'>not declared</span>"}</div>`;

    const body = document.createElement("div");
    body.style.cssText = "padding:4px 16px 12px;display:grid;grid-template-columns:150px 1fr;gap:8px 10px;align-items:center";
    win.appendChild(body);

    const inputCss = "background:#0f1117;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:5px 7px;font:12px system-ui;min-width:0";
    const label = (t: string) => { const d = document.createElement("div"); d.textContent = t; d.style.color = "#c9d1d9"; body.appendChild(d); };
    const select = (opts: Array<[string, string]>, value: string, on: (v: string) => void) => {
      const s = document.createElement("select"); s.style.cssText = inputCss;
      for (const [v, t] of opts) { const op = document.createElement("option"); op.value = v; op.textContent = t; s.appendChild(op); }
      s.value = value; s.onchange = () => on(s.value); body.appendChild(s); return s;
    };
    const number = (value: number, step: string, on: (v: number) => void) => {
      const i = document.createElement("input"); i.type = "number"; i.step = step; i.value = String(value); i.style.cssText = inputCss;
      i.oninput = () => { const n = Number(i.value); if (Number.isFinite(n)) on(n); };
      body.appendChild(i); return i;
    };

    label("Import units");
    select(
      [["auto", declared ? `Auto-detect (${declared})` : "Auto-detect (will guess from size)"],
       ["mm", "Millimetres"], ["cm", "Centimetres"], ["m", "Metres"], ["in", "Inches"], ["ft", "Feet"]],
      o.units, (v) => { o.units = v as LinkOptions["units"]; });

    label("Positioning");
    const manualRow: HTMLElement[] = [];
    const pos = select(
      [["origin", "Auto - Origin to Origin"], ["center", "Auto - Center to Center"],
       ["shared", "Auto - By Shared Coordinates"], ["manual", "Manual - Offset from origin"]],
      o.positioning, (v) => { o.positioning = v as LinkOptions["positioning"]; syncManual(); });

    label("Offset X / Z (m)");
    const mx = number(o.manual.x, "0.001", (v) => { o.manual.x = v; });
    const mz = number(o.manual.z, "0.001", (v) => { o.manual.z = v; });
    mx.style.gridColumn = "2"; body.removeChild(mz);
    const mzWrap = document.createElement("div"); mzWrap.style.cssText = "grid-column:2";
    const mxWrap = document.createElement("div"); mxWrap.style.cssText = "display:flex;gap:6px";
    body.removeChild(mx); mxWrap.append(mx, mz); body.appendChild(mxWrap);
    manualRow.push(mx, mz);
    const syncManual = () => { for (const el of manualRow) (el as HTMLInputElement).disabled = o.positioning !== "manual"; };
    syncManual(); void pos; void mzWrap;

    label("Rotation (deg, CCW)");
    number(o.rotationDeg, "0.1", (v) => { o.rotationDeg = v; });

    label("Place at level");
    const elev = document.createElement("input"); elev.type = "number"; elev.step = "0.001"; elev.value = String(o.elevation); elev.style.cssText = inputCss;
    elev.oninput = () => { const n = Number(elev.value); if (Number.isFinite(n)) o.elevation = n; };
    if (levels.length) {
      const wrap = document.createElement("div"); wrap.style.cssText = "display:flex;gap:6px";
      const sel = document.createElement("select"); sel.style.cssText = inputCss + ";flex:1";
      const custom = document.createElement("option"); custom.value = ""; custom.textContent = "Custom elevation (m)"; sel.appendChild(custom);
      for (const lv of levels) { const op = document.createElement("option"); op.value = String(lv.elevation); op.textContent = `${lv.name}  (${lv.elevation} m)`; sel.appendChild(op); }
      const match = levels.find((lv) => Math.abs(lv.elevation - o.elevation) < 1e-6);
      sel.value = match ? String(match.elevation) : "";
      sel.onchange = () => { if (sel.value !== "") { o.elevation = Number(sel.value); elev.value = sel.value; } };
      elev.style.width = "90px"; wrap.append(sel, elev); body.appendChild(wrap);
    } else body.appendChild(elev);

    label("Elevations (Z)");
    select([["flat", "Flat in plan, like the CAD drawing"], ["keep", "Keep each object's drawing Z (3D drawing)"]], o.flatten === false ? "keep" : "flat", (v) => { o.flatten = v !== "keep"; });

    label("Show in plan views");
    select([["all", "All plan views"], ["level", "Placement level only"]], o.planScope, (v) => { o.planScope = v as LinkOptions["planScope"]; });

    label("Colors");
    select([["preserve", "Preserve"], ["bw", "Black and white"], ["invert", "Invert"]], o.colors, (v) => { o.colors = v as LinkOptions["colors"]; });

    label("Layers");
    select([["all", "All"], ["visible", "Visible only (skip frozen/off)"]], o.layers, (v) => { o.layers = v as LinkOptions["layers"]; });

    const foot = document.createElement("div");
    foot.style.cssText = "padding:12px 16px;border-top:1px solid #2a2e3a;display:flex;justify-content:flex-end;gap:8px;background:#161a22;border-radius:0 0 8px 8px";
    const mk = (text: string, primary: boolean) => {
      const b = document.createElement("button"); b.textContent = text;
      b.style.cssText = `padding:6px 16px;border:none;border-radius:4px;cursor:pointer;font:600 12px system-ui;background:${primary ? "#38bdf8" : "#2a2e3a"};color:${primary ? "#0b0d12" : "#e8eaf0"}`;
      return b;
    };
    const cancel = mk("Cancel", false), ok = mk(input.confirmLabel, true);
    const done = (v: LinkOptions | null) => { back.remove(); window.removeEventListener("keydown", onKey, true); resolve(v); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
    cancel.onclick = () => done(null);
    ok.onclick = () => done(o);
    window.addEventListener("keydown", onKey, true);
    foot.append(cancel, ok);
    win.appendChild(foot);
    document.body.appendChild(back);
  });
}

/* ------------------------------------------------------------------ */
/* Interactive link / settings                                          */
/* ------------------------------------------------------------------ */
/** RVT-style: read the file, ask for placement, create the link. */
export async function linkCadFileInteractive(file: File): Promise<CadLink | null> {
  toast(`Reading ${file.name}...`, "info");
  let parsed: Awaited<ReturnType<typeof readCadFile>>;
  try {
    parsed = await readCadFile(file);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[cad-link] read failed", e);
    uiAlert(
      `Could not read "${file.name}":\n${msg}\n\n` +
      (ext(file.name) === "dwg"
        ? "Tip: in DWG use SAVEAS and choose a DXF (ASCII, R2013 or R2018), then link the DXF."
        : "The file may not be an ASCII DXF. Binary DXF is not supported - save as ASCII DXF."),
    );
    return null;
  }
  if (!parsed.doc.entities.length) {
    uiAlert(
      `"${file.name}" was read but contains no geometry this viewer can draw.\n\n${parsed.summary}\n\n` +
      "Check that the drawing has model-space geometry (not only paper-space layouts, hatches or images).",
    );
    return null;
  }
  const options = await openLinkDialog({
    title: "Link CAD Formats", fileName: file.name, doc: parsed.doc,
    summary: parsed.summary, initial: DEFAULT_LINK_OPTIONS, confirmLabel: "Link",
  });
  if (!options) return null;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const link = addCadLink({
    name: file.name, format: parsed.format, doc: parsed.doc, summary: parsed.summary, options, bytes,
  });
  const note = link.placement.unitsGuessed
    ? ` Units were not in the file; assumed ${link.placement.unitsUsed} - use Manage Links to correct.` : "";
  toast(`Linked ${file.name}: ${parsed.summary}.${note}`, link.placement.unitsGuessed ? "warn" : "success");
  void zoomToCadLink(link.id);
  try { (await import("../../features/camera-tools") as Any).computeSceneBounds?.(); } catch { /* */ }
  return link;
}

/**
 * Link several DWG/DXF files in one step. The link dialog is shown once (for the first readable file) and the
 * same placement options (units, insertion, layers) are applied to every file, so all files share one origin.
 * Unreadable or empty files are skipped and listed in a single summary instead of one dialog each.
 */
export async function linkCadFilesBatch(files: File[]): Promise<CadLink[]> {
  if (files.length === 1) { const l = await linkCadFileInteractive(files[0]); return l ? [l] : []; }
  const done: CadLink[] = [];
  const skipped: string[] = [];
  let options: Awaited<ReturnType<typeof openLinkDialog>> = null;
  let asked = false;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    toast(`Reading ${file.name} (${i + 1} of ${files.length})...`, "info");
    let parsed: Awaited<ReturnType<typeof readCadFile>>;
    try { parsed = await readCadFile(file); } catch (e) { skipped.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`); continue; }
    if (!parsed.doc.entities.length) { skipped.push(`${file.name}: no drawable model-space geometry`); continue; }
    if (!asked) {
      asked = true;
      options = await openLinkDialog({
        title: `Link ${files.length} CAD files (same settings for all)`, fileName: file.name, doc: parsed.doc,
        summary: parsed.summary, initial: DEFAULT_LINK_OPTIONS, confirmLabel: `Link ${files.length} files`,
      });
      if (!options) return done; // cancelled: nothing linked
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    done.push(addCadLink({ name: file.name, format: parsed.format, doc: parsed.doc, summary: parsed.summary, options: options!, bytes }));
  }
  if (done.length) void zoomToCadLink(done[done.length - 1].id);
  const msg = `Linked ${done.length} of ${files.length} CAD file(s) with the same settings.` + (skipped.length ? ` Skipped ${skipped.length}: ${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? "; …" : ""}` : "");
  if (skipped.length) uiAlert(msg); else toast(msg, "success");
  return done;
}

/** Change placement of an existing link (Manage Links -> Settings). */
export async function editCadLinkInteractive(id: string): Promise<void> {
  const l = links.get(id);
  if (!l) return;
  const options = await openLinkDialog({
    title: "Link settings", fileName: l.name, doc: l.doc, summary: l.summary,
    initial: l.options, confirmLabel: "Apply",
  });
  if (options) updateCadLink(id, options);
}

/* ------------------------------------------------------------------ */
/* Walls from CAD                                                      */
/* ------------------------------------------------------------------ */
/** Create walls (or beams) along the lines of chosen layers of a link. Returns the count created. */
/**
 * The model-space window each paper layout shows, in plan metres.
 *
 * A drawing of a whole sheet set keeps every sheet's content in model space,
 * laid out side by side, so "the drawing" is not one plan: the farmhouse DWG
 * spans 522 x 997 m across twenty-five sheets. Each layout's viewport already
 * says which window of model space that sheet shows, and that is what a person
 * means by "model this sheet". Windows are read from the file, never guessed.
 */
export function linkSheetWindows(l: CadLink): Array<{ name: string; rect: WindowRect; w: number; h: number }> {
  const out: Array<{ name: string; rect: WindowRect; w: number; h: number }> = [];
  for (const ly of l.doc.layouts ?? []) {
    let best: any = null;
    for (const vp of ly.viewports ?? []) {
      if (!vp || !(vp.viewHeight > 0) || !(vp.width > 0) || !(vp.height > 0)) continue;
      const sheetArea = vp.width * vp.height;
      if (sheetArea < 40) continue;            // legend strips and title-block boxes
      if (!best || vp.viewHeight * sheetArea > best.viewHeight * best.width * best.height) best = vp;
    }
    if (!best) continue;
    const hModel = best.viewHeight;
    const wModel = hModel * (best.width / best.height);
    const cx = best.viewCenter?.x ?? 0, cy = best.viewCenter?.y ?? 0;
    const a = mapPoint(l.placement, cx - wModel / 2, cy - hModel / 2, 0);
    const b = mapPoint(l.placement, cx + wModel / 2, cy + hModel / 2, 0);
    out.push({
      name: String(ly.name ?? "layout"),
      rect: { minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[2], b[2]), maxZ: Math.max(a[2], b[2]) },
      w: Math.abs(b[0] - a[0]), h: Math.abs(b[2] - a[2]),
    });
  }
  return out;
}

export async function createElementsFromCad(id: string): Promise<number> {
  const l = links.get(id);
  if (!l) return 0;
  const names = l.geoPlan.groups.map((g) => g.layer).filter((v, i, a) => a.indexOf(v) === i);
  const { detectWalls } = await import("./wall-detect");
  const windows = linkSheetWindows(l);

  // Which layers hold walls is a property of the line work, not of the layer
  // name. A professional drawing puts its walls on layers called "1".."5" or
  // "A-WALL-FULL" or anything else, so pre-checking by name found nothing on the
  // farmhouse set. Probe every layer with the wall detector and offer what it
  // actually pairs out, with the count next to the name.
  // A layer of a whole sheet set can hold tens of thousands of lines; probing one
  // of those with the detector takes seconds and tells nobody anything, so past
  // PROBE_LIMIT the dialog reports the line count and asks for the sheet's area.
  const PROBE_LIMIT = 20000;
  const probe = new Map<string, { lines: number; walls: number; paired: number; skipped: boolean }>();
  for (const n of names) {
    const segs = collectLayerSegments(l.geoPlan, new Set([n]), 0.02);
    if (segs.length > PROBE_LIMIT) {
      probe.set(n, { lines: segs.length, walls: 0, paired: 0, skipped: true });
      continue;
    }
    const res = segs.length ? detectWalls(segs, { includeSingleLines: false }) : null;
    probe.set(n, {
      lines: segs.length,
      walls: res?.walls.length ?? 0,
      paired: res?.stats.pairedWalls ?? 0,
      skipped: false,
    });
  }
  // A wall layer's line work is mostly wall faces: at least four pairs, and the
  // pairs account for most of what is drawn there. Testing the pairs against the
  // walls they produced (the first version of this) pre-checked almost every
  // layer, because that ratio is always close to one.
  const pairDominant = (n: string) => {
    const p = probe.get(n);
    if (!p || p.skipped) return false;
    return layerLooksLikeWalls({ walls: p.lines, paired: p.paired });
  };

  const cfg = await new Promise<{
    layers: Set<string>; type: string; thickness: number; height: number;
    minThickness: number; maxThickness: number; bridgeGap: number; includeSingles: boolean;
    windowName: string;
  } | null>((resolve) => {
    const back = document.createElement("div");
    back.style.cssText = "position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;font:13px system-ui,sans-serif";
    const win = document.createElement("div");
    win.style.cssText = "background:#1e2029;border:1px solid #2a2e3a;border-radius:8px;width:460px;max-width:92vw;max-height:90vh;overflow:auto;color:#e8eaf0;padding:16px";
    win.innerHTML = `<div style="font-weight:700;font-size:15px;margin-bottom:8px">Create from CAD lines</div><div style="color:#8b949e;font-size:12px;margin-bottom:8px">A wall is drawn as two parallel face lines; the pair becomes one wall on its centre line, with the thickness the two faces are apart. The count beside each layer is what the detector finds on that layer alone.</div>`;
    let windowSel: HTMLSelectElement | null = null;
    if (windows.length) {
      const wrap = document.createElement("div");
      wrap.style.cssText = "margin:6px 0 10px";
      const lbl = document.createElement("div");
      lbl.style.cssText = "color:#8b949e;font-size:12px;margin-bottom:4px";
      lbl.textContent = "Area of the drawing to work on";
      const sel = document.createElement("select");
      sel.style.cssText = "background:#0f1117;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px 6px;width:100%";
      const whole = document.createElement("option");
      whole.value = ""; whole.textContent = "Whole drawing (every sheet in model space)";
      sel.appendChild(whole);
      for (const w of windows) {
        const o = document.createElement("option");
        o.value = w.name;
        o.textContent = `${w.name} - ${w.w.toFixed(1)} x ${w.h.toFixed(1)} m`;
        sel.appendChild(o);
      }
      windowSel = sel;
      wrap.append(lbl, sel);
      win.appendChild(wrap);
    }
    const checks = new Map<string, HTMLInputElement>();
    for (const n of names) {
      const p = probe.get(n);
      const lab = document.createElement("label");
      lab.style.cssText = "display:block;padding:2px 0";
      const cb = document.createElement("input"); cb.type = "checkbox";
      cb.checked = pairDominant(n) || /wall|a-wall|mur|walls/i.test(n);
      const hint = document.createElement("span");
      hint.style.cssText = "color:#8b949e;font-size:11px";
      hint.textContent = !p || !p.lines
        ? " \u2014 no lines"
        : p.skipped
          ? ` \u2014 ${p.lines.toLocaleString()} line(s), too many to probe here. Pick the sheet's area below.`
          : ` \u2014 ${p.paired} paired line(s), ${p.walls} wall(s)` + (p.paired * 2 < p.lines ? ", most lines here are not wall faces" : "");
      checks.set(n, cb); lab.append(cb, " " + n, hint); win.appendChild(lab);
    }
    const row = (t: string, el: HTMLElement): HTMLDivElement => { const d = document.createElement("div"); d.style.cssText = "display:flex;justify-content:space-between;align-items:center;margin-top:8px"; d.append(t, el); win.appendChild(d); return d; };
    const css = "background:#0f1117;color:#e8eaf0;border:1px solid #2a2e3a;border-radius:4px;padding:4px 6px;width:120px";
    const type = document.createElement("select"); type.style.cssText = css;
    for (const t of ["wall", "beam"]) { const o = document.createElement("option"); o.value = t; o.textContent = t; type.appendChild(o); }
    const th = document.createElement("input"); th.type = "number"; th.step = "0.01"; th.value = "0.2"; th.style.cssText = css;
    const ht = document.createElement("input"); ht.type = "number"; ht.step = "0.1"; ht.value = "3"; ht.style.cssText = css;
    const minT = document.createElement("input"); minT.type = "number"; minT.step = "0.01"; minT.value = "0.05"; minT.style.cssText = css;
    const maxT = document.createElement("input"); maxT.type = "number"; maxT.step = "0.01"; maxT.value = "0.6"; maxT.style.cssText = css;
    const gap = document.createElement("input"); gap.type = "number"; gap.step = "0.1"; gap.value = "1.2"; gap.style.cssText = css;
    const singles = document.createElement("input"); singles.type = "checkbox"; singles.checked = false;
    const minRow = row("Thinnest wall (m)", minT); const maxRow = row("Thickest wall (m)", maxT);
    const gapRow = row("Bridge openings up to (m)", gap);
    const singleRow = row("Unpaired lines become walls", singles);
    const thickRow = row("Beam thickness (m)", th);
    row("Create", type); row("Height (m)", ht);
    const syncRows = () => {
      const wall = type.value === "wall";
      for (const r of [minRow, maxRow, gapRow, singleRow]) r.style.display = wall ? "flex" : "none";
      thickRow.style.display = wall ? "none" : "flex";
    };
    type.onchange = syncRows; syncRows();
    const foot = document.createElement("div"); foot.style.cssText = "display:flex;justify-content:flex-end;gap:8px;margin-top:14px";
    const mk = (t: string, p: boolean) => { const b = document.createElement("button"); b.textContent = t; b.style.cssText = `padding:6px 16px;border:none;border-radius:4px;cursor:pointer;font:600 12px system-ui;background:${p ? "#38bdf8" : "#2a2e3a"};color:${p ? "#0b0d12" : "#e8eaf0"}`; return b; };
    const c = mk("Cancel", false), ok = mk("Create", true);
    c.onclick = () => { back.remove(); resolve(null); };
    ok.onclick = () => {
      back.remove();
      resolve({
        layers: new Set([...checks].filter(([, cb]) => cb.checked).map(([n]) => n)),
        type: type.value, thickness: Number(th.value) || 0.2, height: Number(ht.value) || 3,
        minThickness: Number(minT.value) || 0.05, maxThickness: Number(maxT.value) || 0.6,
        bridgeGap: Number(gap.value) || 0, includeSingles: singles.checked,
        windowName: windowSel?.value ?? "",
      });
    };
    foot.append(c, ok); win.appendChild(foot); back.appendChild(win); document.body.appendChild(back);
  });
  if (!cfg || !cfg.layers.size) return 0;
  const auth: Any = (ctx.features as Any).authoring ?? await import("../../features/authoring");
  const chosen = cfg.windowName ? windows.find((w) => w.name === cfg.windowName) ?? null : null;
  const win = chosen?.rect ?? null;
  const where = chosen ? ` inside ${chosen.name}` : " in the whole drawing";

  // Beams are single lines: keep the plain line-to-element path for them.
  if (cfg.type !== "wall") {
    const segs = clipSegmentsToWindow(collectLayerSegments(l.geoPlan, cfg.layers), win);
    if (!segs.length) { toast("No lines on the chosen layers.", "warn"); return 0; }
    if (segs.length > 500 && !(await (await import("../../features/form-modal")).confirmDialog("Create elements", `Create ${segs.length} elements?`))) return 0;
    let made = 0;
    for (const s of segs) {
      try {
        await auth.addLinearElement(cfg.type, s.x1, s.z1, s.x2, s.z2, l.options.elevation, { thickness: cfg.thickness, height: cfg.height });
        made++;
      } catch (e) { console.warn("[cad-link] element failed", e); }
    }
    toast(`Created ${made} ${cfg.type}(s) from CAD.`, made ? "success" : "warn");
    return made;
  }

  const segs = clipSegmentsToWindow(collectLayerSegments(l.geoPlan, cfg.layers, 0.02), win);
  if (!segs.length) { toast(`No lines on the chosen layers${where}.`, "warn"); return 0; }
  // Detection is a pairing pass, not a scan: on a whole sheet set it runs for
  // minutes and the button looks dead. Refuse, and say what to do instead.
  if (!win && segs.length > 20000) {
    toast(
      `${segs.length.toLocaleString()} lines on the chosen layers - too many to pair up at once. ` +
      "Pick the sheet's area in the list above (each layout's window is offered), then create.",
      "warn",
    );
    return 0;
  }
  toast(`Detecting walls in ${segs.length.toLocaleString()} line(s)${where}...`, "info");
  const res = detectWalls(segs, {
    minThickness: cfg.minThickness, maxThickness: cfg.maxThickness,
    bridgeGap: cfg.bridgeGap, includeSingleLines: cfg.includeSingles, defaultThickness: cfg.thickness,
  });
  if (!res.walls.length) {
    toast(
      `No walls${where}: ${res.stats.inputSegments} line(s) found, none paired into wall faces. ` +
      "Pick the area that holds the plan and the layer that holds the wall faces, widen the thickness range, or turn on unpaired lines.",
      "warn",
    );
    return 0;
  }
  if (res.walls.length > 3000) {
    toast(`${res.walls.length} walls detected${where} - too many to create at once. Pick the sheet's area, restrict the layers or the thickness range.`, "warn");
    return 0;
  }
  if (res.walls.length > 500 && !(await (await import("../../features/form-modal")).confirmDialog("Create walls", `Create ${res.walls.length} walls?`))) return 0;

  // Detected lines are centre lines: model them on the centre line, then put the user's setting back.
  const prevLine = auth.getWallLocationLine?.(); const prevOff = auth.getWallOffset?.();
  try { auth.setWallLocationLine?.("wall-centerline"); auth.setWallOffset?.(0); } catch { /* */ }
  let made = 0;
  try {
    for (const w of res.walls) {
      try {
        await auth.addLinearElement("wall", w.x1, w.z1, w.x2, w.z2, l.options.elevation, { thickness: w.thickness, height: cfg.height });
        made++;
      } catch (e) { console.warn("[cad-link] wall failed", e); }
    }
  } finally {
    try { if (prevLine) auth.setWallLocationLine?.(prevLine); if (prevOff != null) auth.setWallOffset?.(prevOff); } catch { /* */ }
  }
  const th = Object.entries(res.stats.thicknesses).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, n]) => `${t} m x${n}`).join(", ");
  toast(
    `Created ${made} wall(s) from CAD${where}: ${res.stats.pairedWalls} from paired faces, ${res.stats.singleLineWalls} from single lines` +
    (th ? `. Thicknesses: ${th}.` : "."),
    made ? "success" : "warn",
  );
  return made;
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */
let installed = false;
export function setupCadLinks(): void {
  if (installed) return;
  installed = true;
  ensureRoot();
  const api = {
    list: listCadLinks, get: getCadLink, add: addCadLink, update: updateCadLink,
    remove: removeCadLink, reload: reloadCadLink, setVisible: setCadLinkVisible,
    setLayerVisible: setCadLayerVisible, zoomTo: zoomToCadLink, getBox: getCadLinksBox,
    getPlanItems: getCadLinkPlanItems, getPlanBounds: getCadLinksPlanBounds,
    linkFile: linkCadFileInteractive, linkFiles: linkCadFilesBatch, createElements: createElementsFromCad, edit: editCadLinkInteractive, refresh: refreshCadLinks,
    restoreFromBlob: restoreCadLinkFromBlob, onChange: onCadLinksChanged,
  };
  (ctx.features as Any).cadLinks = api;
  window.addEventListener("obs:scene-background", () => refreshCadLinks());
  console.log("[cad-link] ready");
}
