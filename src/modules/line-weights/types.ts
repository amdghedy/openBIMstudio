/**
 * Line weights by element type — absorbed into Object Styles
 * (Batch 4 Wave 2).
 *
 * This module used to keep a private per-type width/colour table
 * that nothing rendered from and nothing persisted: the ribbon
 * showed it, and that was all. It is now a compatibility shim over
 * the project object-styles store: `get` reads the category's
 * projection object style (explicit field, else the nominal
 * default), `set` writes it, so the old feature API finally drives
 * the drawing and travels in the project document. The dialog the
 * ribbon opens is Manage ▸ Object Styles.
 */

import { toVgCategory } from "../view-templates/category-map";
import {
  defaultObjectStyle,
  explicitObjectStyle,
  lineWeightMm,
} from "../object-styles/types";
import { objectStylesStore } from "../object-styles/store";

export interface LineWeightRule {
  elementType: string;
  /** Line width in mm on paper at 1:50 (e.g. 0.35 = 0.35mm pen). */
  widthMm: number;
  /** Color (hex). */
  color: string;
}

const LEGACY_TYPES = [
  "wall", "door", "window", "column", "beam", "slab", "roof",
  "stairs", "duct", "pipe", "grid", "dimension", "annotation",
];

export function getLineWeight(elementType: string): LineWeightRule {
  const category = elementType === "annotation"
    ? "TextNotes"
    : elementType === "dimension"
      ? "Dimensions"
      : toVgCategory(elementType);
  const state = objectStylesStore.getState();
  const explicit = explicitObjectStyle(state, category)?.projection;
  const dflt = defaultObjectStyle(category).projection;
  const weight = explicit?.weight ?? dflt.weight;
  return {
    elementType,
    widthMm: lineWeightMm(state.lineWeightTable, weight, 50) ?? 0.18,
    color: explicit?.color ?? dflt.color,
  };
}

export function setLineWeight(elementType: string, widthMm: number, color?: string): void {
  const category = elementType === "annotation"
    ? "TextNotes"
    : elementType === "dimension"
      ? "Dimensions"
      : toVgCategory(elementType);
  const state = objectStylesStore.getState();
  // Nearest pen weight to the requested paper width at 1:50.
  let best = 4;
  let bestDiff = Infinity;
  for (let w = 1; w <= 16; w++) {
    const mm = lineWeightMm(state.lineWeightTable, w, 50) ?? 0;
    const diff = Math.abs(mm - widthMm);
    if (diff < bestDiff) { bestDiff = diff; best = w; }
  }
  objectStylesStore.setObjectStyleField(category, "projection", "weight", best);
  if (color) objectStylesStore.setObjectStyleField(category, "projection", "color", color);
}

export function listLineWeights(): LineWeightRule[] {
  return LEGACY_TYPES.map(getLineWeight);
}

let installed = false;
let lineWeightsApi: any = null;
export function setupLineWeights() {
  if (installed) return lineWeightsApi; installed = true;
  lineWeightsApi = { get: getLineWeight, set: setLineWeight, list: listLineWeights };
  console.log("[line-weights] ready — backed by Object Styles (Manage ▸ Object Styles).");
  return lineWeightsApi;
}
