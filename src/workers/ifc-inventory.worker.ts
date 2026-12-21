/// <reference lib="webworker" />
/**
 * Import inventory worker.
 *
 * Opening an IFC used to run the entity inventory, the per-entity fidelity
 * pass and the MEP reconstruction synchronously on the main thread before the
 * conversion started. Measured on the deployed build with a 49.7 MB model that
 * was one 34.2 s long task, of which 8.3 s (browser: ~30 s) was the fidelity
 * pass and the MEP reconstruction — neither needed to open the model.
 *
 * This worker runs those two passes off the main thread. The source bytes are
 * transferred in, so nothing is copied.
 *
 * Protocol (structured clone):
 *   in : { type: "inventory", bytes: ArrayBuffer, fileName: string }
 *   out: { type: "done", inventory: { interop, mep, ms } }
 *        { type: "error", message: string }
 */
import { buildImportInventory, type ImportInventory } from "../modules/ifc-semantics/import-inventory";

type InventoryIn = { type: "inventory"; bytes: ArrayBuffer; fileName: string };

const post = (m: any) => (self as any).postMessage(m);

self.onmessage = (e: MessageEvent<InventoryIn>) => {
  const msg = e.data;
  if (!msg || msg.type !== "inventory") return;
  try {
    const inventory: ImportInventory = buildImportInventory(msg.fileName, new Uint8Array(msg.bytes));
    post({ type: "done", inventory });
  } catch (err: any) {
    post({ type: "error", message: err?.message ?? String(err) });
  }
};
