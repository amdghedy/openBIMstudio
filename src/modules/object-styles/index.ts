/**
 * Object Styles module entry (Batch 4 Wave 2).
 *
 * Registers the palette command and returns the feature API the
 * boot registers on ctx.features (objectStyles, plus the legacy
 * lineWeights alias backed by the same store).
 */

import { registerCommand } from "../../features/command-palette";
import { openObjectStylesDialog } from "./dialog";
import { objectStylesStore } from "./store";
import { setupLineWeights } from "../line-weights/types";

export { openObjectStylesDialog, closeObjectStylesDialog } from "./dialog";
export { objectStylesStore } from "./store";
export * from "./types";

let installed = false;

export function setupObjectStyles(): {
  open: typeof openObjectStylesDialog;
  store: typeof objectStylesStore;
  lineWeights: ReturnType<typeof setupLineWeights>;
} {
  const api = {
    open: openObjectStylesDialog,
    store: objectStylesStore,
    lineWeights: setupLineWeights(),
  };
  if (installed) return api;
  installed = true;
  try {
    registerCommand({
      id: "view.objectStyles",
      label: "Object Styles…",
      category: "Manage",
      hint: "object styles, line patterns, line styles, line weights, subcategories",
      run: () => openObjectStylesDialog(),
    });
  } catch (e) {
    console.warn("[object-styles] palette registration skipped", e);
  }
  console.log("[object-styles] ready — Manage ▸ Object Styles");
  return api;
}
