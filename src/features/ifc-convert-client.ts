/**
 * Main-thread client for the IFC → FRAG conversion worker.
 *
 * The conversion itself lives in `workers/ifc-convert.worker.ts`; this module
 * owns the lifecycle: start, relay progress, and — the point of the exercise —
 * a real kill. `terminate()` stops a conversion that is stuck inside one
 * synchronous WASM call, which the main-thread path cannot do (see
 * `modules/ifc-semantics/import-timeout.ts`, "REMAINING RISK").
 */

export interface WorkerConvertOptions {
  /** Absolute base URL of the web-ifc WASM folder, e.g. "/web-ifc/0.0.77/". */
  wasmBase?: string;
  coordToPlace?: [number, number, number];
  /** Conversion progress, 0..100 plus the phase text web-ifc reports. */
  onProgress?: (pct: number, phase: string) => void;
  /** Worker-side diagnostics (the web-ifc patch log). */
  onLog?: (text: string) => void;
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
      worker = new Worker(new URL("../workers/ifc-convert.worker.ts", import.meta.url), {
        type: "module",
        name: "obs-ifc-convert",
      });
    } catch (e: any) {
      reject(new Error("conversion worker unavailable: " + (e?.message ?? e)));
      return;
    }

    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      try { worker.terminate(); } catch { /* */ }
      fn();
    };

    opts.onStarted?.((reason) => finish(() => reject(new Error(reason || "Cancelled by user"))));

    worker.onmessage = (ev: MessageEvent) => {
      const d: any = ev.data;
      if (!d || typeof d !== "object") return;
      if (d.type === "progress") opts.onProgress?.(Number(d.pct) || 0, String(d.phase || "converting"));
      else if (d.type === "log") opts.onLog?.(String(d.text || ""));
      else if (d.type === "done") finish(() => resolve(new Uint8Array(d.bytes as ArrayBuffer)));
      else if (d.type === "error") finish(() => reject(new Error(String(d.message || "conversion failed"))));
    };
    worker.onerror = (ev: ErrorEvent) => {
      finish(() => reject(new Error("conversion worker failed: " + (ev?.message || "unknown error"))));
    };
    worker.onmessageerror = () => finish(() => reject(new Error("conversion worker message could not be read")));

    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength;
    const payload = whole ? (bytes.buffer as ArrayBuffer) : (bytes.slice().buffer as ArrayBuffer);
    try {
      worker.postMessage(
        { type: "convert", bytes: payload, wasmBase: opts.wasmBase, coordToPlace: opts.coordToPlace },
        [payload],
      );
    } catch (e: any) {
      finish(() => reject(new Error("could not hand the IFC to the conversion worker: " + (e?.message ?? e))));
    }
  });
}
