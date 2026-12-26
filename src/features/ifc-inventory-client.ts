/**
 * Main-thread client for the import inventory worker.
 *
 * The inventory (fidelity pass + MEP reconstruction) is optional enrichment,
 * so every failure path here resolves `null` and the caller decides what to do:
 * the import itself must never fail because the report could not be built.
 */
import type { ImportInventory } from "../modules/ifc-semantics/import-inventory";

/** True when this environment can host the inventory worker at all. */
export function inventoryWorkerSupported(): boolean {
  return typeof Worker !== "undefined" && typeof URL !== "undefined";
}

/**
 * Run the optional inventory for one source file off the main thread.
 *
 * Resolves `null` when no worker can be created or the worker fails; the bytes
 * are transferred (not copied) and are detached on return, so callers that
 * still need them must pass a copy.
 */
export function runInventoryInWorker(
  bytes: Uint8Array,
  fileName: string,
  timeoutMs = 180_000,
): Promise<ImportInventory | null> {
  if (!inventoryWorkerSupported()) return Promise.resolve(null);
  return new Promise<ImportInventory | null>((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("../workers/ifc-inventory.worker.ts", import.meta.url), {
        type: "module",
        name: "obs-ifc-inventory",
      });
    } catch {
      resolve(null);
      return;
    }

    let settled = false;
    const finish = (value: ImportInventory | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { worker.terminate(); } catch { /* */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);

    worker.onmessage = (e: MessageEvent<any>) => {
      const msg = e.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "done") finish((msg.inventory as ImportInventory) ?? null);
      else if (msg.type === "error") finish(null);
    };
    worker.onerror = () => finish(null);

    // Transfer the exact span when the view owns it; otherwise post a copy.
    const span = bytes.buffer;
    const owns = bytes.byteOffset === 0 && bytes.byteLength === span.byteLength;
    const payload = owns ? span : bytes.slice().buffer;
    try {
      worker.postMessage({ type: "inventory", bytes: payload, fileName }, [payload]);
    } catch {
      finish(null);
    }
  });
}
