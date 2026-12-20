/**
 * Materials module entry (Batch 4 Wave 3).
 *
 * Registers the palette command and returns the feature API the
 * boot registers on ctx.features (materialLibrary — ctx.features
 * .materials is the older material-assignment engine).
 */

import { registerCommand } from "../../features/command-palette";
import { openMaterialsDialog } from "./dialog";
import {
  addMaterial, ensureDefaultMaterials, findMaterial, getMaterial,
  listMaterials, removeMaterial, updateMaterial,
} from "./materials";

export { openMaterialsDialog, closeMaterialsDialog } from "./dialog";
export * from "./materials";
export * from "./material-graphics";

let installed = false;

export function setupMaterials(): {
  open: typeof openMaterialsDialog;
  list: typeof listMaterials;
  get: typeof getMaterial;
  find: typeof findMaterial;
  add: typeof addMaterial;
  update: typeof updateMaterial;
  remove: typeof removeMaterial;
  ensureDefaults: typeof ensureDefaultMaterials;
} {
  const api = {
    open: openMaterialsDialog,
    list: listMaterials,
    get: getMaterial,
    find: findMaterial,
    add: addMaterial,
    update: updateMaterial,
    remove: removeMaterial,
    ensureDefaults: ensureDefaultMaterials,
  };
  if (installed) return api;
  installed = true;
  try {
    registerCommand({
      id: "view.materials",
      label: "Materials…",
      category: "Manage",
      hint: "materials, material browser, material graphics, surface pattern, cut pattern",
      run: () => openMaterialsDialog(),
    });
  } catch (e) {
    console.warn("[materials] palette registration skipped", e);
  }
  console.log("[materials] ready — Manage ▸ Materials");
  return api;
}
