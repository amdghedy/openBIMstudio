/**
 * Reads a STEP/IFC file's structure off the main thread.
 *
 * `preflightStep` walks every byte of the file, which on a large IFC is tens of
 * seconds of synchronous work: on a 49.7 MB model the page was dead for about
 * 42 s before the conversion worker had even started. The walk has to happen -
 * it is what stops a corrupt file reaching the WASM parser - but it does not
 * have to happen on the thread that paints.
 *
 * The worker reads the File itself rather than taking a copy of bytes the page
 * already holds: a 50 MB structured clone is itself a main-thread stall, and a
 * transfer would detach the buffer the importer still needs for the conversion.
 */
import { preflightStep, parseStepHeader } from "../modules/ifc-semantics/step-preflight";
import { detectSchema } from "../modules/ifc-semantics/step-schema";

interface PreflightRequest {
  type: "preflight";
  file: File;
  maxDataRecords: number;
}

self.onmessage = async (ev: MessageEvent) => {
  const d = ev.data as PreflightRequest;
  if (!d || d.type !== "preflight") return;
  try {
    const bytes = new Uint8Array(await d.file.arrayBuffer());
    const pre = preflightStep(bytes, { maxDataRecords: d.maxDataRecords });
    // The header and the schema are only meaningful for a file that passed the
    // walk, and a failed walk is answered as it stands so the page can refuse
    // the file with the same message the main-thread path gave.
    const header = pre.ok ? parseStepHeader(bytes) : null;
    const schema = pre.ok ? detectSchema(bytes) : null;
    (self as unknown as Worker).postMessage({ type: "done", pre, header, schema });
  } catch (e: any) {
    (self as unknown as Worker).postMessage({ type: "error", message: String(e?.message ?? e) });
  }
};
