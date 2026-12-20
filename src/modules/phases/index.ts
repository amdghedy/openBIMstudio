/**
 * Phases module entry (Batch 4 Wave 4 adds Phase Graphics).
 *
 * Registers the palette command and returns the feature API the
 * boot registers on ctx.features (phaseGraphics).
 */

import { registerCommand } from "../../features/command-palette";
import { openPhaseGraphicsDialog } from "./dialog";
import { phasesStore } from "./phases";

export { openPhaseGraphicsDialog, closePhaseGraphicsDialog } from "./dialog";
export * from "./phases";

let installed = false;

export function setupPhaseGraphics(): {
  open: typeof openPhaseGraphicsDialog;
  store: typeof phasesStore;
} {
  const api = { open: openPhaseGraphicsDialog, store: phasesStore };
  if (installed) return api;
  installed = true;
  try {
    registerCommand({
      id: "view.phaseGraphics",
      label: "Phase Graphics…",
      category: "Manage",
      hint: "phase graphics, existing halftone, demolished dashed, phasing overrides",
      run: () => openPhaseGraphicsDialog(),
    });
  } catch (e) {
    console.warn("[phases] palette registration skipped", e);
  }
  console.log("[phases] ready — Manage ▸ Phase Graphics");
  return api;
}
