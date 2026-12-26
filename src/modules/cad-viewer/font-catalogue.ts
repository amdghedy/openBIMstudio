/**
 * The faces the viewer draws text with, and what a drawing's font name means.
 *
 * A DWG names a face by file or family ("arial.ttf", "Calibri", "simplex.shx").
 * The viewer used to hand that name straight to CSS, so on any machine without
 * the face - every browser that is not his own Windows box - the text fell
 * through to the browser default, and the drawing did not match native CAD.
 *
 * Every shipped family is metrically compatible with the face it stands in for
 * (Arimo/Arial, Carlito/Calibri, Tinos/Times New Roman, Cousine/Courier New), so
 * a substitution keeps the line lengths, the wrap points and the word spacing
 * the drawing was made with. Core families load with the app; the rest load the
 * first time a style or the font picker asks for them.
 */
import { FONT_MANIFEST_DATA } from "./font-manifest";
import type { FontFamilyEntry, FontManifest } from "./font-catalogue-types";

export const FONT_MANIFEST: FontManifest = FONT_MANIFEST_DATA;
export type { FontFamilyEntry, FontManifest };
export const FONT_BASE = "/fonts/";

/** The face a drawing's font name resolves to, with the reason it was chosen. */
export interface FontSubstitution {
  /** Name as the drawing spells it. */
  requested: string;
  /** Shipped family that will draw it. */
  family: FontFamilyEntry;
  /** Set when the shipped family is a metric clone of a different face. */
  metricCompatible?: string;
  /** True when the requested name is the family's own name or one of its aliases. */
  exact: boolean;
}

/**
 * A name as a drawing spells it, reduced to the face behind it: "arial.ttf" and
 * "Arial" are the same face, and a duplicated style carries a numeric tail
 * ("Calibri_1", "Arial_2") that AutoCAD adds when a face is defined twice.
 */
const norm = (name: string | undefined): string =>
  String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/\.(shx|ttf|otf|ttc)$/, "")
    .replace(/_\d+$/, "");

const ALIASES = new Map<string, FontFamilyEntry>();
for (const fam of FONT_MANIFEST.families) {
  ALIASES.set(norm(fam.family), fam);
  for (const s of fam.substitutes) if (!ALIASES.has(norm(s))) ALIASES.set(norm(s), fam);
}

/** Resolve a DWG font name to a shipped family, or undefined when nothing matches. */
export function substitutionFor(name: string | undefined): FontSubstitution | undefined {
  const key = norm(name);
  if (!key) return undefined;
  const family = ALIASES.get(key);
  if (!family) return undefined;
  return {
    requested: String(name).trim(),
    family,
    metricCompatible: family.metricCompatible,
    exact: norm(family.family) === key,
  };
}

/** One sentence for the UI: "Calibri draws as Carlito (same metrics)". */
export function substitutionLabel(name: string | undefined): string | undefined {
  const s = substitutionFor(name);
  if (!s) return undefined;
  if (s.exact) return `${s.family.family} (shipped)`;
  if (s.metricCompatible) return `${s.requested} draws as ${s.family.family} (same metrics)`;
  if (s.family.closestTo?.length) return `${s.requested} draws as ${s.family.family} (closest face, metrics differ)`;
  return `${s.requested} draws as ${s.family.family}`;
}

/** CSS font-family stack for a drawing font name: the shipped face first, the original after it. */
export function fontStackFor(name: string | undefined, fallback = "sans-serif"): string {
  const s = substitutionFor(name);
  const raw = String(name ?? "").trim();
  const quoted = raw && !/\.(shx|ttf|otf|ttc)$/i.test(raw) ? `"${raw.replace(/"/g, "")}"` : "";
  if (!s) return quoted ? `${quoted}, ${fallback}` : fallback;
  return quoted && norm(raw) !== norm(s.family.family)
    ? `"${s.family.family}", ${quoted}, ${fallback}`
    : `"${s.family.family}", ${fallback}`;
}

/** The @font-face rules for one family, ready to put in a <style> element. */
export function faceRules(family: FontFamilyEntry): string {
  return family.faces
    .map(
      (f) =>
        `@font-face{font-family:"${family.family}";src:url("${FONT_BASE}${f.file}") format("woff2");` +
        `font-weight:${f.weight};font-style:${f.style};font-display:swap;}`,
    )
    .join("\n");
}

const injected = new Set<string>();

/**
 * Make a family available for drawing: inject its @font-face rules once and wait
 * for the faces the drawing will use. Resolves even when the files cannot load,
 * so a missing face never blocks a draw - the stack then falls through to the
 * next name, exactly as before this catalogue existed.
 */
export async function ensureFamily(family: FontFamilyEntry): Promise<boolean> {
  if (typeof document === "undefined") return false;
  if (!injected.has(family.family)) {
    injected.add(family.family);
    const style = document.createElement("style");
    style.dataset.fontFamily = family.family;
    style.textContent = faceRules(family);
    document.head.append(style);
  }
  try {
    const loads = family.faces.map((f) =>
      document.fonts.load(`${f.style === "italic" ? "italic " : ""}${f.weight} 16px "${family.family}"`),
    );
    await Promise.all(loads);
    return true;
  } catch {
    return false;
  }
}

/**
 * Put the core @font-face rules in the document. Synchronous and cheap: it only
 * writes the rules, the browser fetches a file when a drawing first draws with
 * that family. Doing this instead of awaiting the files keeps the faces out of
 * the startup path.
 */
export function installCoreFaceRules(): void {
  if (typeof document === "undefined") return;
  for (const family of FONT_MANIFEST.families) {
    if (family.tier !== "core" || injected.has(family.family)) continue;
    injected.add(family.family);
    const style = document.createElement("style");
    style.dataset.fontFamily = family.family;
    style.textContent = faceRules(family);
    document.head.append(style);
  }
}

/**
 * Repaint once the core faces are in. Text drawn before a face arrives uses the
 * next name in the stack, which has different metrics; one repaint after the
 * faces land puts the drawing back on the metrics it was made with.
 */
export function repaintWhenFontsReady(redraw: () => void): void {
  if (typeof document === "undefined" || !document.fonts) return;
  installCoreFaceRules();
  const core = FONT_MANIFEST.families.filter((f) => f.tier === "core");
  Promise.all(core.map((f) => ensureFamily(f))).then(() => redraw()).catch(() => {});
}

/** Load every core family. Called once when the viewer starts. */
export async function ensureCoreFamilies(): Promise<void> {
  const core = FONT_MANIFEST.families.filter((f) => f.tier === "core");
  await Promise.all(core.map((f) => ensureFamily(f)));
}

/** Load the family a drawing font name resolves to, on demand. */
export async function ensureFontFor(name: string | undefined): Promise<void> {
  const s = substitutionFor(name);
  if (s) await ensureFamily(s.family);
}

/** CSS font shorthand for a preview line, using the shipped face when one matches. */
export function previewFontCss(name: string | undefined, px: number, bold?: boolean, italic?: boolean): string {
  const s = substitutionFor(name);
  const kind = s?.family.kind;
  const fallback = kind === "serif" ? "serif" : kind === "mono" ? "monospace" : kind === "script" ? "cursive" : "sans-serif";
  return `${italic ? "italic " : ""}${bold ? "bold " : ""}${px}px ${fontStackFor(name, fallback)}`;
}

/** Every shipped family, for the font picker. */
export function fontFamilies(): readonly FontFamilyEntry[] {
  return FONT_MANIFEST.families;
}
