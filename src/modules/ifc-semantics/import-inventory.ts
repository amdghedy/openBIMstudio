/**
 * Optional import inventory: the per-entity fidelity pass (#106) and the MEP
 * connectivity reconstruction, both run over the source bytes of a freshly
 * imported IFC.
 *
 * Why this is its own module: measured on the deployed build, these two passes
 * were 8.3 s of the 9.3 s the pre-conversion inventory spent on a 49.7 MB model
 * (browser: 34.2 s of main-thread block in a single task, before the conversion
 * worker had even started). Neither pass is needed to open the model — the
 * fidelity report is an inspection view and the MEP reconstruction feeds the
 * System Browser's port graph — so the importer now runs them after the row
 * says done, in `workers/ifc-inventory.worker.ts`, and this module holds the
 * work so it can be tested without a DOM.
 */
import { buildInteropReport, type IfcInteropReport } from "./interop-report";
import { buildImportFidelityReport } from "./per-entity-report";
import { reconstructFromStepBytes, type IfcMepReconstruction } from "../mep/ifc-reconstruction";

export interface ImportInventory {
  interop: IfcInteropReport | null;
  mep: IfcMepReconstruction | null;
  /** Wall clock of both passes, for the import phase log. */
  ms: number;
}

/**
 * Build the optional inventory for one source file. Best-effort throughout:
 * a failure in either pass leaves that part null instead of failing the import,
 * exactly as the two inline passes it replaces did.
 */
export function buildImportInventory(fileName: string, bytes: Uint8Array): ImportInventory {
  const t0 = performance.now();
  let interop: IfcInteropReport | null = null;
  try {
    interop = buildInteropReport(fileName, bytes);
    try {
      const fidelity = buildImportFidelityReport(fileName, bytes);
      if (fidelity && interop) interop.fidelity = fidelity;
    } catch { /* the fidelity pass is optional */ }
  } catch { /* the inventory is optional */ }

  let mep: IfcMepReconstruction | null = null;
  try { mep = reconstructFromStepBytes(bytes) ?? null; } catch { /* MEP reconstruction is optional */ }

  return { interop, mep, ms: Math.round(performance.now() - t0) };
}
