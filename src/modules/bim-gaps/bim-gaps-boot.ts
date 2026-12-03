/**
 * BIM-gaps boot (Milestones 1, 2 and 3) — IFC export only.
 *
 * This file used to hold setupBimGaps(), which wired the per-project
 * store persistence, real visibility, wall-bounded rooms, the M2 element
 * types and the authored-model IFC export, and registered the 31 palette
 * commands. It was never invoked, so none of that existed in the shipped
 * app; the packs and the room tool were wired individually from main.ts,
 * and the rest now lives in bim-gaps-wiring.ts (same boot-step pattern).
 * setupBimGaps() was deleted rather than left behind: the pack setups
 * have no idempotency guard, so invoking it after the individual steps
 * would double-register their commands and listeners.
 *
 * What remains here is the authored-model IFC export (buildModelIfc /
 * exportIfc), used by the wiring module and by ifc-semantics-service.
 */
import { ctx } from "../../core/context";
import { notify } from "../../core/notify";
import { roomsStore } from "../rooms/rooms";
import { exportAuthoredToIfc, type IfcExportOptions, type IfcSchema } from "./authored-ifc";
import { buildIfcClassifications } from "../classification";

type Any = Record<string, any>;
export interface StepStatus { name: string; ok: boolean; detail: string }
export const BIM_GAPS_VERSION = "2.7.0-pack14";

const authoring = (): Any | null => ((ctx.features as Any).authoring ?? null);

/** Build the IFC text for the current authored model + rooms. */
export async function buildModelIfc(schema: IfcSchema = "IFC4") {
  const a = authoring();
  if (!a) throw new Error("Authoring is not ready");
  let project: Any | null = null;
  try { project = (await import("../projects/projects")).getCurrentProject(); } catch { /* */ }
  const name: string = project?.name || "OpenBIMStudio";
  const spaces = roomsStore.listRooms().map((r) => ({
    id: r.id, name: r.name, number: r.number, levelId: r.levelId, boundary: r.boundary,
    holes: (r.properties?.holes as Array<Array<{ x: number; z: number }>> | undefined) ?? [],
    height: r.height, area: r.area, department: r.department,
  }));
  const elements = a.getElements?.() ?? [];
  const opts: IfcExportOptions = {
    schema, projectName: name, projectId: project?.id, levels: a.getLevels?.() ?? [], spaces,
    classifications: buildIfcClassifications(elements),
    georef: (await import("../export/ifc-georef")).getGeoref(),
    fileName: `${name.replace(/[^\w.-]+/g, "_")}_${schema}.ifc`,
  };
  return { opts, ...exportAuthoredToIfc(elements, opts) };
}

/** Export the authored model to an .ifc download. */
export async function exportIfc(schema: IfcSchema = "IFC4"): Promise<void> {
  try {
    const r = await buildModelIfc(schema);
    if (!r.stats.elements && !r.stats.spaces) { notify("warn", "Nothing to export - the authored model is empty"); return; }
    const blob = new Blob([r.text], { type: "application/x-step" });
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement("a"), { href: url, download: r.opts.fileName });
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    const skipped = r.stats.skipped.length;
    notify(skipped ? "warn" : "success",
      `${schema}: ${r.stats.elements} element(s), ${r.stats.spaces} room(s), ${r.stats.openings} opening(s)` + (skipped ? ` - ${skipped} not exported (see console)` : ""), { timeout: 4500 });
    if (skipped) console.table(r.stats.skipped);
    if (r.stats.georefNote) notify("warn", r.stats.georefNote, { timeout: 6000 });
  } catch (e) {
    console.error("[bim-gaps] IFC export failed", e);
    notify("error", "IFC export failed: " + (e instanceof Error ? e.message : String(e)));
  }
}
