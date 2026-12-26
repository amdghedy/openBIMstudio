/** Shapes for the shipped font catalogue (kept apart so the manifest and the catalogue never import each other). */
export interface FontFaceFile {
  file: string;
  weight: number;
  style: "normal" | "italic";
}

export interface FontFamilyEntry {
  family: string;
  kind: "sans" | "serif" | "mono" | "script" | "display";
  tier: "core" | "on-demand";
  licence: string;
  licenceFile: string;
  metricCompatible?: string;
  /** Names this family is the closest shipped face for, without carrying their metrics. */
  closestTo?: string[];
  substitutes: string[];
  faces: FontFaceFile[];
}

export interface FontManifest {
  version: number;
  note?: string;
  core: string[];
  families: FontFamilyEntry[];
}
