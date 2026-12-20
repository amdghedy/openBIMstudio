/**
 * Material graphics resolution (Batch 4 Wave 3): an element's
 * material assignment → its MaterialDef graphics → the cut/surface
 * style the 2D generators paint.
 *
 * Precedence for a cut face (lowest first):
 *   name heuristic (plan-poche pocheStyleFor)
 *   < object style fill pattern (applied at VG restyle time)
 *   < material cut foreground/background layers
 *   < VG category cutPattern < VG subcategory < filter
 * The material layer is applied here, at generation; object style
 * and VG pattern overrides layer on top in the restyle stamp, which
 * is why the stamp must know whether a material pattern is present
 * (PlanFill.fromMaterial / hatch entity source resolution) — see
 * view-templates/vg-apply resolveFillPattern.
 *
 * Element material signals, in order: properties.materialId,
 * properties.material, properties.Material (name or id), then
 * params.material. An assignment that names no library material
 * still feeds the heuristic by name, exactly as before.
 */

import type { MaterialDef } from "../projects/types";
import {
  applyPatternLayers,
  pocheStyleFor,
  surfaceStyleFromLayers,
  type PocheStyle,
} from "../drawings/plan-poche";
import { ensureDefaultMaterials, findMaterial } from "./materials";

export interface MaterialElementInput {
  type?: string;
  name?: string;
  properties?: Record<string, unknown>;
  params?: Record<string, unknown>;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** The material name/id an element declares, or "". */
export function elementMaterialRef(el: MaterialElementInput): string {
  const props = el.properties ?? {};
  const params = el.params ?? {};
  return (
    str(props.materialId) ||
    str(props.material) ||
    str(props.Material) ||
    str(params.materialId) ||
    str(params.material)
  );
}

/** The library material an element is assigned, or null. */
export function materialForElement(el: MaterialElementInput): MaterialDef | null {
  const ref = elementMaterialRef(el);
  if (!ref) return null;
  ensureDefaultMaterials();
  return findMaterial(ref);
}

/**
 * Cut style for an element: heuristic base (type + name + wall type
 * + material name, as before), overlaid field-by-field with the
 * assigned material's cut layers when it defines any.
 */
export function cutStyleForElement(el: MaterialElementInput): PocheStyle {
  const props = el.properties ?? {};
  const material = materialForElement(el);
  const base = pocheStyleFor(
    el.type ?? "",
    el.name ?? "",
    str(props.wallType),
    material?.name ?? elementMaterialRef(el),
  );
  if (!material?.graphics) return base;
  return applyPatternLayers(
    base,
    material.graphics.cutForeground,
    material.graphics.cutBackground,
  );
}

/**
 * Surface style for an element, or null when its material defines
 * no surface graphics (projection faces stay outline-only, as
 * before). VG surfacePattern overrides layer on top at restyle.
 */
export function surfaceStyleForElement(el: MaterialElementInput): PocheStyle | null {
  const material = materialForElement(el);
  if (!material?.graphics) return null;
  return surfaceStyleFromLayers(
    material.graphics.surfaceForeground,
    material.graphics.surfaceBackground,
  );
}
