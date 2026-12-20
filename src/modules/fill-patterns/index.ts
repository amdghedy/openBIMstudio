/**
 * Fill Patterns module entry (Batch 4 Wave 3).
 *
 * Registers the palette command and returns the feature API the
 * boot registers on ctx.features (fillPatterns).
 */

import { registerCommand } from "../../features/command-palette";
import { openFillPatternsDialog } from "./dialog";
import { fillPatternsStore } from "./store";

export { openFillPatternsDialog, closeFillPatternsDialog } from "./dialog";
export { fillPatternsStore } from "./store";
export * from "./types";

let installed = false;

export function setupFillPatterns(): {
  open: typeof openFillPatternsDialog;
  store: typeof fillPatternsStore;
} {
  const api = { open: openFillPatternsDialog, store: fillPatternsStore };
  if (installed) return api;
  installed = true;
  try {
    registerCommand({
      id: "view.fillPatterns",
      label: "Fill Patterns…",
      category: "Manage",
      hint: "fill patterns, drafting pattern, model pattern, hatch pattern editor, line families",
      run: () => openFillPatternsDialog(),
    });
  } catch (e) {
    console.warn("[fill-patterns] palette registration skipped", e);
  }
  console.log("[fill-patterns] ready — Manage ▸ Fill Patterns");
  return api;
}
