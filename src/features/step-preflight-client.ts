/**
 * Main-thread client for the STEP preflight worker.
 *
 * The page asks for the file's structure and gets three small facts back; the
 * byte walk that produces them runs off the main thread. Callers keep every
 * gate and every decision they had: this only moves where the walk happens.
 */
export interface StepPreflightFacts {
  pre: ReturnType<typeof import("../modules/ifc-semantics/step-preflight").preflightStep>;
  header: ReturnType<typeof import("../modules/ifc-semantics/step-preflight").parseStepHeader> | null;
  schema: string | null;
}

/** True when this environment can host the preflight worker at all. */
export function stepPreflightWorkerSupported(): boolean {
  return typeof Worker !== "undefined" && typeof URL !== "undefined";
}

/**
 * Run the STEP preflight over `file` in a worker.
 *
 * Resolves with the same three values the main-thread path computes. A worker
 * that cannot start or that dies rejects, and the caller falls back to the
 * in-page walk so an environment without workers still opens files.
 */
export function preflightStepInWorker(file: File, maxDataRecords: number): Promise<StepPreflightFacts> {
  return new Promise<StepPreflightFacts>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("../workers/step-preflight.worker.ts", import.meta.url), {
        type: "module",
        name: "obs-step-preflight",
      });
    } catch (e: any) {
      reject(new Error("preflight worker unavailable: " + (e?.message ?? e)));
      return;
    }
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      try { worker.terminate(); } catch { /* */ }
      fn();
    };
    worker.onmessage = (ev: MessageEvent) => {
      const d: any = ev.data;
      if (!d || typeof d !== "object") return;
      if (d.type === "done") finish(() => resolve({ pre: d.pre, header: d.header ?? null, schema: d.schema ?? null }));
      else if (d.type === "error") finish(() => reject(new Error(String(d.message || "preflight failed"))));
    };
    worker.onerror = (ev: ErrorEvent) => finish(() => reject(new Error("preflight worker failed: " + (ev?.message || "unknown error"))));
    worker.onmessageerror = () => finish(() => reject(new Error("preflight worker message could not be read")));
    try {
      worker.postMessage({ type: "preflight", file, maxDataRecords });
    } catch (e: any) {
      finish(() => reject(new Error("preflight worker could not be given the file: " + (e?.message ?? e))));
    }
  });
}
