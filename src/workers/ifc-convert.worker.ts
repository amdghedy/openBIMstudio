/// <reference lib="webworker" />
/**
 * IFC → FRAG conversion worker.
 *
 * Why this exists: the conversion runs web-ifc single-threaded, so on the
 * main thread a large part blocks the page — measured on the live site, a
 * 150 MB model's parts blocked the main thread in bursts of 90 s+, with no
 * repaint and no way to cancel (the app's own `import-timeout.ts` records
 * this as "REMAINING RISK"). In a worker the same conversion leaves the page
 * responsive, progress messages keep the row honest, and a stuck WASM call
 * can be stopped for real by terminating the worker.
 *
 * Protocol (structured clone, bytes transferred both ways):
 *   in : { type: "warm", wasmBase?: string }            (optional, MT probe)
 *        { type: "convert", bytes: ArrayBuffer, wasmBase?: string,
 *          coordToPlace?: [number, number, number], multiThread?: boolean }
 *   out: { type: "warm-result", multiThread: boolean }
 *   out: { type: "progress", pct: number, phase: string }
 *        { type: "log", text: string }
 *        { type: "done", bytes: ArrayBuffer, ms: number }
 *        { type: "error", message: string }
 */
import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { patchWebIfc, applyImporterDefaults, forceSingleThreadEnvironment } from "../modules/ifc-semantics/web-ifc-patches";
import { installPthreadScript, multiThreadCapable, MT_INIT_TIMEOUT_MS } from "../modules/ifc-semantics/ifc-multi-thread";

type ConvertIn = {
  type: "convert";
  bytes: ArrayBuffer;
  wasmBase?: string;
  coordToPlace?: [number, number, number];
  /** Convert with web-ifc's multi-thread build (the page must be isolated). */
  multiThread?: boolean;
};

type WarmIn = {
  type: "warm";
  wasmBase?: string;
};

const post = (m: any, transfer?: Transferable[]) => (self as any).postMessage(m, transfer ?? []);
const log = (text: string) => post({ type: "log", text });

/** web-ifc progress -> the app's (pct, phase) shape. */
function describe(data: any): string {
  if (!data || typeof data !== "object") return "converting";
  const state = typeof data.state === "string" ? data.state : "";
  if (data.process === "geometries") {
    return `geometries${data.class ? " · " + data.class : ""}${state ? ": " + state : ""}`;
  }
  if (data.process === "attributes") return `attributes${state ? ": " + state : ""}`;
  return data.process ? `${data.process}${state ? ": " + state : ""}` : "converting";
}

function normalizeProgress(p: any): number {
  if (typeof p === "number") return Math.max(0, Math.min(100, p <= 1 ? Math.round(p * 100) : Math.round(p)));
  if (p && typeof p.current === "number" && p.total) return Math.round((p.current / p.total) * 100);
  return 0;
}

let importer: any = null;

/**
 * Bring web-ifc's multi-thread module up, or say that it did not come up.
 *
 * web-ifc caches its module choice for the lifetime of this worker, so a
 * machine whose thread pool never starts cannot fall back inside this one:
 * the client throws the worker away and converts on one thread in a fresh
 * worker. That is why the probe answers before any bytes are transferred.
 */
async function warmMultiThread(wasmBase?: string): Promise<boolean> {
  if (!multiThreadCapable()) return false;
  patchWebIfc(WEBIFC, log, { multiThread: true });
  installPthreadScript();
  const cap = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), MT_INIT_TIMEOUT_MS));
  const work = (async () => {
    const api = new (WEBIFC as any).IfcAPI();
    try {
      api.SetWasmPath(wasmBase || "/web-ifc/", true);
    } catch {
      /* */
    }
    await api.Init(undefined, false);
    return !!api.wasmModule;
  })().catch((err: any) => {
    log("multi-thread init failed: " + String(err?.message ?? err));
    return false;
  });
  const ok = await Promise.race([work, cap]);
  if (ok) log("web-ifc multi-thread ready");
  return ok;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data as ConvertIn | WarmIn;
  if (!msg) return;
  if (msg.type === "warm") {
    post({ type: "warm-result", multiThread: await warmMultiThread(msg.wasmBase) });
    return;
  }
  if (msg.type !== "convert") return;
  try {
    const multiThread = msg.multiThread === true;
    patchWebIfc(WEBIFC, log, { multiThread });
    if (multiThread) installPthreadScript();
    else forceSingleThreadEnvironment();
    const Any = FRAGS as any;
    if (typeof Any.IfcImporter !== "function") throw new Error("IfcImporter missing from @thatopen/fragments");
    importer = new Any.IfcImporter();
    applyImporterDefaults(importer, msg.wasmBase);

    const t0 = Date.now();
    let lastPct = -1;
    const settings: any = {
      bytes: new Uint8Array(msg.bytes),
      progressCallback: (p: any, data: any) => {
        const pct = normalizeProgress(p);
        // Keep the message rate sane on a big model: one per point, plus the
        // phase text whenever it changes.
        const phase = describe(data);
        if (pct === lastPct && !/finish|start/.test(phase)) return;
        lastPct = pct;
        post({ type: "progress", pct, phase });
      },
    };
    if (msg.coordToPlace) settings.coordToPlace = msg.coordToPlace;

    const raw: any = await importer.process(settings);
    const out = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    if (!out.byteLength) throw new Error("converter returned empty data (often out-of-memory)");
    const buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
    post({ type: "done", bytes: buf, ms: Date.now() - t0 }, [buf]);
    try { importer?.dispose?.(); } catch { /* */ }
    importer = null;
  } catch (err: any) {
    post({ type: "error", message: String(err?.message ?? err) });
    try { importer?.dispose?.(); } catch { /* */ }
    importer = null;
  }
};
