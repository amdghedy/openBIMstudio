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
 *   in : { type: "convert", bytes: ArrayBuffer, wasmBase?: string,
 *          coordToPlace?: [number, number, number] }
 *   out: { type: "progress", pct: number, phase: string }
 *        { type: "log", text: string }
 *        { type: "done", bytes: ArrayBuffer, ms: number }
 *        { type: "error", message: string }
 */
import * as FRAGS from "@thatopen/fragments";
import * as WEBIFC from "web-ifc";
import { patchWebIfc, applyImporterDefaults, forceSingleThreadEnvironment } from "../modules/ifc-semantics/web-ifc-patches";
import { canDeflateNatively, deflateRawFrag } from "../modules/ifc-semantics/frag-deflate";

type ConvertIn = {
  type: "convert";
  bytes: ArrayBuffer;
  wasmBase?: string;
  coordToPlace?: [number, number, number];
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

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data as ConvertIn;
  if (!msg || msg.type !== "convert") return;
  try {
    patchWebIfc(WEBIFC, log);
    forceSingleThreadEnvironment();
    const Any = FRAGS as any;
    if (typeof Any.IfcImporter !== "function") throw new Error("IfcImporter missing from @thatopen/fragments");
    importer = new Any.IfcImporter();
    applyImporterDefaults(importer, msg.wasmBase);

    const t0 = Date.now();
    // Ask for raw flatbuffer output and compress it here when the platform has
    // its own zlib: pako's JS deflate is ~560 ms of a ~5.3 s conversion on the
    // 18 MB benchmark, the native one ~125 ms. Without CompressionStream the
    // converter keeps doing it (raw: false) so the FRAG is never stored
    // uncompressed by accident.
    const nativeDeflate = canDeflateNatively();
    let lastPct = -1;
    const settings: any = {
      bytes: new Uint8Array(msg.bytes),
      raw: nativeDeflate,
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
    const frag = nativeDeflate ? await deflateRawFrag(out) : out;
    const buf = frag.buffer.slice(frag.byteOffset, frag.byteOffset + frag.byteLength);
    post({ type: "done", bytes: buf, ms: Date.now() - t0 }, [buf]);
    try { importer?.dispose?.(); } catch { /* */ }
    importer = null;
  } catch (err: any) {
    post({ type: "error", message: String(err?.message ?? err) });
    try { importer?.dispose?.(); } catch { /* */ }
    importer = null;
  }
};
