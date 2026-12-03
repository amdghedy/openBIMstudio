/**
 * Main-thread client for the IFC → FRAG conversion worker.
 *
 * The conversion itself lives in `workers/ifc-convert.worker.ts`; this module
 * owns the lifecycle: start, relay progress, and — the point of the exercise —
 * a real kill. `terminate()` stops a conversion that is stuck inside one
 * synchronous WASM call, which the main-thread path cannot do (see
 * `modules/ifc-semantics/import-timeout.ts`, "REMAINING RISK").
 *
 * Multi-threaded conversion is asked for per job. The worker is warmed first
 * and the bytes are only transferred once the thread pool is up, so a machine
 * where web-ifc's multi-thread build never starts costs one discarded worker
 * and a single-thread retry, not the import.
 */

import { MT_INIT_TIMEOUT_MS } from "../modules/ifc-semantics/ifc-multi-thread";

export interface WorkerConvertOptions {
  /** Absolute base URL of the web-ifc WASM folder, e.g. "/web-ifc/0.0.77/". */
  wasmBase?: string;
  coordToPlace?: [number, number, number];
  /** Convert with web-ifc's multi-thread build. Only honoured on an isolated page. */
  multiThread?: boolean;
  /** Conversion progress, 0..100 plus the phase text web-ifc reports. */
  onProgress?: (pct: number, phase: string) => void;
  /** Worker-side diagnostics (the web-ifc patch log). */
  onLog?: (text: string) => void;
  /**
   * The multi-thread build did not come up and the import is continuing on one
   * thread. The caller turns the setting off so the next import skips the probe.
   */
  onMultiThreadUnavailable?: () => void;
  /**
   * Handed a kill function as soon as the worker is running. Calling it
   * terminates the worker and rejects the promise with "Cancelled by user".
   */
  onStarted?: (kill: (reason?: string) => void) => void;
}

/** True when this environment can host the conversion worker at all. */
export function workerConversionSupported(): boolean {
  return typeof Worker !== "undefined" && typeof URL !== "undefined";
}

/** Head-room over the worker's own multi-thread probe before the client gives up on it. */
const MT_WARM_TIMEOUT_MS = MT_INIT_TIMEOUT_MS + 5000;

function spawnWorker(): Worker {
  return new Worker(new URL("../workers/ifc-convert.worker.ts", import.meta.url), {
    type: "module",
    name: "obs-ifc-convert",
  });
}

/**
 * Convert IFC bytes to FRAG in a worker.
 *
 * The caller's buffer is transferred (not copied) when the view spans it
 * exactly, so the bytes are detached on return — callers that still need them
 * must pass a copy.
 */
export function convertIfcInWorker(bytes: Uint8Array, opts: WorkerConvertOptions = {}): Promise<Uint8Array> {
  return new Promise<Uint8Array>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = spawnWorker();
    } catch (e: any) {
      reject(new Error("conversion worker unavailable: " + (e?.message ?? e)));
      return;
    }

    let settled = false;
    let warmTimer: ReturnType<typeof setTimeout> | null = null;

    const clearWarm = () => {
      if (warmTimer) {
        clearTimeout(warmTimer);
        warmTimer = null;
      }
    };

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearWarm();
      try {
        worker.terminate();
      } catch {
        /* */
      }
      fn();
    };

    const sendConvert = (multiThread: boolean) => {
      const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
      const payload = whole ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
      try {
        worker.postMessage(
          {
            type: "convert",
            bytes: payload,
            wasmBase: opts.wasmBase,
            coordToPlace: opts.coordToPlace,
            multiThread,
          },
          [payload],
        );
      } catch (e: any) {
        finish(() => reject(new Error("could not hand the IFC to the conversion worker: " + (e?.message ?? e))));
      }
    };

    /**
     * web-ifc locks a worker onto the module it picked at the first Init, so a
     * failed multi-thread probe means a new worker. The bytes are still ours
     * here, which is why the probe runs before they are transferred.
     */
    const fallBackToSingleThread = () => {
      clearWarm();
      opts.onMultiThreadUnavailable?.();
      try {
        worker.terminate();
      } catch {
        /* */
      }
      try {
        worker = spawnWorker();
      } catch (e: any) {
        finish(() => reject(new Error("conversion worker unavailable: " + (e?.message ?? e))));
        return;
      }
      attach();
      sendConvert(false);
    };

    const attach = () => {
      worker.onmessage = (ev: MessageEvent) => {
        const d: any = ev.data;
        if (!d || typeof d !== "object") return;
        if (d.type === "warm-result") {
          if (d.multiThread === true) sendConvert(true);
          else fallBackToSingleThread();
        } else if (d.type === "progress") opts.onProgress?.(Number(d.pct) || 0, String(d.phase || "converting"));
        else if (d.type === "log") opts.onLog?.(String(d.text || ""));
        else if (d.type === "done") finish(() => resolve(new Uint8Array(d.bytes as ArrayBuffer)));
        else if (d.type === "error") finish(() => reject(new Error(String(d.message || "conversion failed"))));
      };
      worker.onerror = (ev: ErrorEvent) => {
        finish(() => reject(new Error("conversion worker failed: " + (ev?.message || "unknown error"))));
      };
      worker.onmessageerror = () => finish(() => reject(new Error("conversion worker message could not be read")));
    };

    attach();
    opts.onStarted?.((reason) => finish(() => reject(new Error(reason || "Cancelled by user"))));

    if (opts.multiThread !== true) {
      sendConvert(false);
      return;
    }

    warmTimer = setTimeout(fallBackToSingleThread, MT_WARM_TIMEOUT_MS);
    try {
      worker.postMessage({ type: "warm", wasmBase: opts.wasmBase });
    } catch (e: any) {
      finish(() => reject(new Error("could not start the conversion worker: " + (e?.message ?? e))));
    }
  });
}
