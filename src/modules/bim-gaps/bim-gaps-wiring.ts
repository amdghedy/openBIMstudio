/**
 * BIM-gaps wiring — replaces setupBimGaps().
 *
 * Why this exists: setupBimGaps() (bim-gaps-boot.ts) was never invoked, so
 * the 31 palette commands in its table did not exist in the shipped app.
 * The GIS/georef/base-survey commands were fixed the same way, one at a
 * time, by registering them from a main.ts boot step. This module finishes
 * the job for the rest — but NOT by invoking setupBimGaps() wholesale:
 * the 14 critical-workflow-pack setups have no idempotency guard, so a
 * second run would double-register their commands and listeners (the
 * packs and the room tool are already wired individually from main.ts).
 *
 * Instead this module runs the setup steps setupBimGaps() used to run
 * that are not yet wired anywhere else, registers the commands whose
 * handlers are real, and exposes the same BIM-gaps window surface
 * (bim-experience.ts reads its `visibility` key, with a bridge fallback).
 *
 * What is NOT wired here, deliberately: nothing from the old table —
 * the five plan-graphics toggles (rg-pl-poche, rg-pl-rooms, rg-pl-roomlines,
 * rg-pl-doors, rg-pl-stairs) are wired below now that the M3 anchor work
 * exists: generatePlanScene calls the M3 view-extension hooks
 * (modules/views/generators/plan.ts), so the plan-option flags the toggles
 * flip are actually read. Poche gates the base generator's fills; the
 * other four add room tags, room boundaries, door/window marks and stair
 * symbols. Wiring plan() also enables the planExtras() defaults beyond
 * the five toggles (railings/ramps, curtain walls, roof outlines).
 */
import { ctx } from "../../core/context";
import { notify } from "../../core/notify";
import { BIM_GAPS_VERSION, buildModelIfc, exportIfc, type StepStatus } from "./bim-gaps-boot";
import { setupProjectScope } from "./project-scope";
import {
  setupVisibilityBridge, hideSelection, isolateSelection, resetTemporaryVisibility,
  promptAssignPhase, promptAssignDesignOption, tagSelection, getSelectedKeys, applyAuthored,
} from "./visibility-bridge";
import { startRoomTool, placeRoomAt, placeRoomsAutomatically, refreshRoomOverlay } from "./room-tool";
import { setupFloorFromWalls, createFloorsFromWalls } from "./floor-from-walls";
import { setupRoofCeilingFromWalls, createRoofsFromWalls, createCeilingsFromWalls } from "./roof-ceiling-from-walls";
import { setupStairsBetweenLevels, placeStairsBetweenLevels, placeRailingsOnStair } from "./stairs-between-levels";
import { setupM2Register } from "./m2-register";
import { installM2Redirects, startM2Tool, ceilingsFromRooms, createM2Element } from "./m2-tools";
import { setupM3, refreshViews, togglePlanOption } from "./m3-register";

type Any = Record<string, any>;

const status: StepStatus[] = [];

async function step(name: string, fn: () => unknown): Promise<void> {
  try {
    const r: any = await fn();
    status.push({ name, ok: r?.ok !== false, detail: r?.detail ?? "started" });
  } catch (e) {
    status.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
    console.error(`[bim-gaps] ${name} failed`, e);
  }
}

let booted = false;
/** Wire the BIM-gaps setup steps and palette commands that setupBimGaps() used to own. */
export async function setupBimGapsWiring(): Promise<StepStatus[]> {
  if (booted) return status;
  booted = true;

  await step("project-scope", setupProjectScope);
  await step("visibility-bridge", setupVisibilityBridge);
  // Room tool is already wired from main.ts (setupRoomTool has its own
  // installed guard); the room commands below only need its functions.
  await step("floor-from-walls", setupFloorFromWalls);
  await step("roof-ceiling-from-walls", setupRoofCeilingFromWalls);
  await step("stairs-between-levels", setupStairsBetweenLevels);
  await step("m2-elements", () => {
    const r = setupM2Register();
    installM2Redirects();
    return { ok: r.ok, detail: r.detail + "; ST/RA/CW/RF/CL tools and legacy shortcut buttons redirected" };
  });
  await step("m3-views", setupM3);
  await step("ifc-export", () => ({ ok: true, detail: "File > Export > Model > IFC4 / IFC2X3" }));
  await step("commands", async () => {
    const { registerCommand } = await import("../../features/command-palette");
    const cmds: Array<[string, string, string, () => unknown]> = [
      ["rg-room-place", "Room: place (click inside walls)", "Rooms", startRoomTool],
      ["rg-room-auto", "Room: place rooms automatically", "Rooms", () => placeRoomsAutomatically()],
      ["rg-floor-walls", "Floor: create from wall loops", "Architecture", () => void createFloorsFromWalls()],
      ["rg-roof-walls", "Roof: create from wall loops", "Architecture", () => void createRoofsFromWalls()],
      ["rg-ceiling-walls", "Ceiling: create from wall loops", "Architecture", () => void createCeilingsFromWalls()],
      ["rg-stairs-levels", "Stairs: between levels (auto)", "Architecture", () => placeStairsBetweenLevels()],
      ["rg-rail-stair", "Railing: on last stair", "Architecture", () => placeRailingsOnStair()],
      ["rg-stairs", "Stairs: straight run", "Architecture", () => startM2Tool("stairs", "straight")],
      ["rg-stairs-l", "Stairs: L-shape (quarter turn)", "Architecture", () => startM2Tool("stairs", "L")],
      ["rg-stairs-u", "Stairs: U-shape (half turn)", "Architecture", () => startM2Tool("stairs", "U")],
      ["rg-railing", "Railing: draw path", "Architecture", () => startM2Tool("railing")],
      ["rg-ramp", "Ramp: place", "Architecture", () => startM2Tool("ramp")],
      ["rg-curtain-wall", "Curtain wall: place", "Architecture", () => startM2Tool("curtain-wall")],
      ["rg-roof", "Roof: draw footprint (gable / shed)", "Architecture", () => startM2Tool("roof")],
      ["rg-ceiling", "Ceiling: draw outline", "Architecture", () => startM2Tool("ceiling")],
      ["rg-ceilings-rooms", "Ceiling: place one in every room of this level", "Architecture", () => ceilingsFromRooms()],
      ["rg-views-refresh", "Views: regenerate all views and sheets", "Documentation", () => { void refreshViews(); }],
      ["rg-pl-poche", "Plan graphics: toggle wall poche", "Documentation", () => togglePlanOption("poche", "Wall poche")],
      ["rg-pl-rooms", "Plan graphics: toggle room tags", "Documentation", () => togglePlanOption("roomTags", "Room tags")],
      ["rg-pl-roomlines", "Plan graphics: toggle room boundaries", "Documentation", () => togglePlanOption("roomBoundaries", "Room boundaries")],
      ["rg-pl-doors", "Plan graphics: toggle door and window marks", "Documentation", () => togglePlanOption("doorTags", "Door/window marks")],
      ["rg-pl-stairs", "Plan graphics: toggle stair symbols", "Documentation", () => togglePlanOption("stairSymbols", "Stair symbols")],
      ["rg-hide", "Visibility: hide selection", "Visibility", hideSelection],
      ["rg-isolate", "Visibility: isolate selection", "Visibility", isolateSelection],
      ["rg-reset-vis", "Visibility: reset temporary hide/isolate", "Visibility", resetTemporaryVisibility],
      ["rg-phase-created", "Phase: set 'phase created' on selection", "Phasing", () => promptAssignPhase("created")],
      ["rg-phase-demolished", "Phase: set 'phase demolished' on selection", "Phasing", () => promptAssignPhase("demolished")],
      ["rg-design-option", "Design option: assign selection", "Phasing", promptAssignDesignOption],
      ["rg-export-ifc4", "Export: model to IFC4", "Export", () => exportIfc("IFC4")],
      ["rg-export-ifc2x3", "Export: model to IFC2X3 (BIM 2020)", "Export", () => exportIfc("IFC2X3")],
      ["rg-status", "BIM gaps: show status", "Help", () => { console.table(status); notify("info", status.map((s) => `${s.ok ? "OK" : "FAILED"} ${s.name}`).join(" | "), { timeout: 6000 }); }],
    ];
    for (const [id, label, category, run] of cmds) registerCommand({ id, label, category, run });
    return { ok: true, detail: `${cmds.length} commands` };
  });

  (window as Any).__obsBIMGaps = {
    version: BIM_GAPS_VERSION, status,
    exportIfc, buildModelIfc,
    placeRoomAt, placeRoomsAutomatically, startRoomTool, refreshRoomOverlay,
    m2: { start: startM2Tool, create: createM2Element, ceilingsFromRooms },
    visibility: { hideSelection, isolateSelection, reset: resetTemporaryVisibility, tagSelection, getSelectedKeys, apply: () => applyAuthored(true) },
  };
  const failed = status.filter((s) => !s.ok);
  console.log(`[bim-gaps] ${BIM_GAPS_VERSION}: ${status.length - failed.length}/${status.length} steps started` + (failed.length ? ` - FAILED: ${failed.map((f) => `${f.name} (${f.detail})`).join("; ")}` : ""));
  if (failed.length) notify("warn", `BIM gaps: ${failed.length} step(s) failed - see console`);
  return status;
}
