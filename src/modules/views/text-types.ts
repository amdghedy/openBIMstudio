/**
 * Text types (Batch 5 Wave 2) — named, project-persisted text types.
 *
 * Before this wave a text note had no type at all: Plan Workspace notes
 * printed at whatever size the active DIMENSION style happened to carry
 * (NOTE_H read the dimension style), in one fixed colour, left-aligned,
 * leaderless; canonical (Views-panel) notes carried a frozen sizePt /
 * colour / anchor triple that no UI could edit, and a leader model
 * (leader / leaderTarget / arrowhead) that no UI ever created. This
 * module is the one registry both records now name:
 *
 *  - a plan note and a canonical note both carry `typeId`;
 *  - the seed types ARE the old defaults (2.5 mm #334155 for the plan
 *    workspace — ANNOTATION_TEXT_MM; 3 mm #111827 for canonical notes),
 *    so a project saved before types existed resolves every note to
 *    the style it was drawn with — migration, not reset. A canonical
 *    note with non-default frozen fields keeps them: resolveNoteStyle
 *    synthesises its legacy style instead of restyling it silently;
 *  - editing a type restyles only the notes that name it, because
 *    rendering resolves the type per note at draw time;
 *  - the registry persists in the project document through the
 *    module-state registry (key "textTypes"), so types travel with
 *    the project and never leak into the next one.
 *
 * Width factor scales the text run horizontally on the canvas and
 * in SVG export, and wrapping measures with it on every surface, so
 * a condensed type wraps later everywhere. The PDF exporter cannot
 * scale glyphs (pdf-lib has no horizontal-scale text operator), so
 * PDF text prints at natural width — bold, italic, alignment,
 * wrapping and line spacing do reach the PDF.
 */

import { notifyModuleStateChanged } from "../projects/module-state";

export type TextAlign = "left" | "centre" | "right";
export type LeaderArrow = "arrow" | "dot" | "none";

export interface TextType {
  id: string;
  name: string;
  /** Paper text height, mm. */
  sizeMm: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: TextAlign;
  /** Line pitch multiplier (1 = single spacing). */
  lineSpacing: number;
  /** Horizontal glyph scale (1 = normal, 0.8 = condensed). */
  widthFactor: number;
  /** Arrowhead a leader of this type ends in (note may override). */
  leaderArrow: LeaderArrow;
  /** True for the migrated defaults. Seeds can be edited and renamed;
   *  they cannot be deleted while they are the last type standing. */
  seed?: boolean;
}

/**
 * The migrated defaults. Plan Workspace notes drew 2.5 mm #334155
 * left-aligned (ANNOTATION_TEXT_MM, the sheet projection's constant);
 * canonical notes were placed 3 mm #111827 anchor-start. The title
 * seed is the one new style — a heading size users previously had to
 * fake with a dimension style change.
 */
export const SEED_TEXT_TYPES: TextType[] = [
  { id: "text-2.5", name: "Note · 2.5 mm", sizeMm: 2.5, bold: false, italic: false, color: "#334155", align: "left", lineSpacing: 1, widthFactor: 1, leaderArrow: "arrow", seed: true },
  { id: "text-3", name: "Note · 3 mm", sizeMm: 3, bold: false, italic: false, color: "#111827", align: "left", lineSpacing: 1, widthFactor: 1, leaderArrow: "arrow", seed: true },
  { id: "text-title", name: "Title · 5 mm", sizeMm: 5, bold: true, italic: false, color: "#111827", align: "left", lineSpacing: 1, widthFactor: 1, leaderArrow: "arrow", seed: true },
];

export const DEFAULT_TEXT_TYPE_ID = "text-2.5";
/** Canonical notes were placed at 3 mm; their seed is text-3. */
export const DEFAULT_CANONICAL_TEXT_TYPE_ID = "text-3";

let types: TextType[] = SEED_TEXT_TYPES.map((t) => ({ ...t }));
const listeners = new Set<() => void>();
let seq = 0;

function emit(dirty = true): void {
  if (dirty) notifyModuleStateChanged();
  for (const cb of listeners) {
    try { cb(); } catch { /* listener errors never break the store */ }
  }
  if (!dirty) return;
  try {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("obs:text-types-changed"));
    }
  } catch { /* */ }
}

export function onTextTypesChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function listTextTypes(): TextType[] {
  return types.map((t) => ({ ...t }));
}

/** The type a note names; unknown/absent ids fall back to the first
 *  seed so a note from a newer build still draws. */
export function getTextType(id: string | null | undefined): TextType {
  const found = id ? types.find((t) => t.id === id) : undefined;
  return { ...(found ?? types[0] ?? SEED_TEXT_TYPES[0]) };
}

export function hasTextType(id: string): boolean {
  return types.some((t) => t.id === id);
}

function uniqueName(base: string, exceptId?: string): string {
  const taken = new Set(
    types.filter((t) => t.id !== exceptId).map((t) => t.name.trim().toLowerCase()),
  );
  const root = base.trim() || "Text type";
  if (!taken.has(root.toLowerCase())) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function newTypeId(): string {
  seq += 1;
  return `texttype-${Date.now().toString(36)}-${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

const ALIGNS: TextAlign[] = ["left", "centre", "right"];
const ARROWS: LeaderArrow[] = ["arrow", "dot", "none"];

/** Clamp a partial edit into the model's honest ranges. */
export function normalizeTextTypePatch(
  patch: Partial<TextType>,
): Partial<TextType> {
  const out: Partial<TextType> = {};
  if (patch.name !== undefined) out.name = String(patch.name);
  if (patch.sizeMm !== undefined && Number.isFinite(patch.sizeMm)) {
    out.sizeMm = Math.min(25, Math.max(1, patch.sizeMm));
  }
  if (patch.bold !== undefined) out.bold = !!patch.bold;
  if (patch.italic !== undefined) out.italic = !!patch.italic;
  if (patch.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(patch.color))) {
    out.color = String(patch.color);
  }
  if (patch.align !== undefined && ALIGNS.includes(patch.align)) out.align = patch.align;
  if (patch.lineSpacing !== undefined && Number.isFinite(patch.lineSpacing)) {
    out.lineSpacing = Math.min(3, Math.max(0.5, patch.lineSpacing));
  }
  if (patch.widthFactor !== undefined && Number.isFinite(patch.widthFactor)) {
    out.widthFactor = Math.min(2, Math.max(0.3, patch.widthFactor));
  }
  if (patch.leaderArrow !== undefined && ARROWS.includes(patch.leaderArrow)) {
    out.leaderArrow = patch.leaderArrow;
  }
  return out;
}

export function createTextType(patch: Partial<TextType> = {}): TextType {
  const base = getTextType(DEFAULT_TEXT_TYPE_ID);
  const clean = normalizeTextTypePatch(patch);
  const type: TextType = {
    ...base,
    ...clean,
    id: newTypeId(),
    name: uniqueName(clean.name ?? "New text type"),
    seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

export function duplicateTextType(id: string): TextType | null {
  const src = types.find((t) => t.id === id);
  if (!src) return null;
  const type: TextType = {
    ...src,
    id: newTypeId(),
    name: uniqueName(`${src.name} copy`),
    seed: false,
  };
  types.push(type);
  emit();
  return { ...type };
}

/** Rename; refuses empty or duplicate names instead of silently
 *  uniquifying what the user typed. Returns an error string or null. */
export function renameTextType(id: string, name: string): string | null {
  const type = types.find((t) => t.id === id);
  if (!type) return "That text type no longer exists.";
  const trimmed = name.trim();
  if (!trimmed) return "A text type needs a name.";
  if (types.some((t) => t.id !== id && t.name.trim().toLowerCase() === trimmed.toLowerCase())) {
    return `A text type named "${trimmed}" already exists.`;
  }
  type.name = trimmed;
  emit();
  return null;
}

export function updateTextType(
  id: string, patch: Partial<TextType>,
): TextType | null {
  const type = types.find((t) => t.id === id);
  if (!type) return null;
  const clean = normalizeTextTypePatch(patch);
  if (clean.name !== undefined) {
    const err = renameTextType(id, clean.name);
    if (err) return null;
    delete clean.name;
  }
  Object.assign(type, clean);
  emit();
  return { ...type };
}

/**
 * Delete a type. The caller (dialog) checks usage first and says how
 * many notes name it; notes left naming a deleted type draw in the
 * fallback type rather than vanishing. The last type standing cannot
 * be deleted — every note needs a type to draw with.
 */
export function deleteTextType(id: string): string | null {
  if (types.length <= 1) return "The last text type cannot be deleted.";
  const i = types.findIndex((t) => t.id === id);
  if (i < 0) return "That text type no longer exists.";
  types.splice(i, 1);
  emit();
  return null;
}

/* ── Project persistence (module-state provider) ──────────────────── */

function typesAreSeed(): boolean {
  if (types.length !== SEED_TEXT_TYPES.length) return false;
  return types.every((t, i) => {
    const s = SEED_TEXT_TYPES[i];
    return t.id === s.id && t.name === s.name && t.sizeMm === s.sizeMm &&
      t.bold === s.bold && t.italic === s.italic && t.color === s.color &&
      t.align === s.align && t.lineSpacing === s.lineSpacing &&
      t.widthFactor === s.widthFactor && t.leaderArrow === s.leaderArrow;
  });
}

/** Snapshot for the project document; undefined while all-seed, so an
 *  untouched project carries no registry and reseeds on open. */
export function serializeTextTypes(): TextType[] | undefined {
  if (typesAreSeed()) return undefined;
  return types.map((t) => ({ ...t }));
}

function normalizeType(raw: unknown): TextType | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id) return null;
  const seed = SEED_TEXT_TYPES.find((s) => s.id === r.id);
  const base: TextType = seed
    ? { ...seed }
    : { ...SEED_TEXT_TYPES[0], id: r.id, seed: false };
  const clean = normalizeTextTypePatch(r as Partial<TextType>);
  return {
    ...base,
    ...clean,
    id: r.id,
    name: typeof r.name === "string" && r.name.trim() ? r.name : base.name,
    seed: !!seed,
  };
}

export function restoreTextTypes(data: unknown): void {
  const arr = Array.isArray(data) ? data : [];
  const restored: TextType[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const t = normalizeType(raw);
    if (t && !seen.has(t.id)) { seen.add(t.id); restored.push(t); }
  }
  // A registry that lost a seed (hand-edited file, older build) gets
  // it back: notes naming that seed must keep drawing as placed.
  for (const seed of SEED_TEXT_TYPES) {
    if (!seen.has(seed.id)) restored.push({ ...seed });
  }
  types = restored.length ? restored : SEED_TEXT_TYPES.map((t) => ({ ...t }));
  emit(false);
}

export function resetTextTypes(): void {
  types = SEED_TEXT_TYPES.map((t) => ({ ...t }));
  emit(false);
}

/* ── Note style resolution + wrapping ─────────────────────────────── */

/** The style a note actually draws with: its type, with the note's
 *  own alignment / leader-arrow overrides applied. */
export interface NoteStyle {
  typeId: string;
  sizeMm: number;
  bold: boolean;
  italic: boolean;
  color: string;
  align: TextAlign;
  lineSpacing: number;
  widthFactor: number;
  leaderArrow: LeaderArrow;
}

export interface NoteStyleFields {
  typeId?: string;
  align?: TextAlign;
  leaderArrow?: LeaderArrow;
  /** Legacy canonical frozen fields (pre-type records). */
  sizePt?: number;
  color?: string;
  anchor?: "start" | "middle" | "end";
}

/**
 * Resolve a note's style. A note naming a type draws in that type
 * (note-level align / leaderArrow override it). A pre-type canonical
 * note keeps its frozen size/colour/anchor as a synthesised legacy
 * style — migration must not restyle existing drawings; assigning it
 * a type in the UI is what moves it onto the registry. A pre-type
 * plan note (no frozen fields) resolves to the 2.5 mm seed, exactly
 * what it drew before.
 */
export function resolveNoteStyle(note: NoteStyleFields): NoteStyle {
  if (note.typeId && hasTextType(note.typeId)) {
    const t = getTextType(note.typeId);
    return {
      typeId: t.id,
      sizeMm: t.sizeMm,
      bold: t.bold,
      italic: t.italic,
      color: t.color,
      align: note.align ?? t.align,
      lineSpacing: t.lineSpacing,
      widthFactor: t.widthFactor,
      leaderArrow: note.leaderArrow ?? t.leaderArrow,
    };
  }
  if (note.typeId) {
    // Names a type this project no longer has (deleted): fallback
    // type, same contract as dimensions.
    const t = getTextType(note.typeId);
    return {
      typeId: t.id, sizeMm: t.sizeMm, bold: t.bold, italic: t.italic,
      color: t.color, align: note.align ?? t.align,
      lineSpacing: t.lineSpacing, widthFactor: t.widthFactor,
      leaderArrow: note.leaderArrow ?? t.leaderArrow,
    };
  }
  const legacyAlign: TextAlign = note.anchor === "middle" ? "centre"
    : note.anchor === "end" ? "right" : "left";
  return {
    typeId: DEFAULT_TEXT_TYPE_ID,
    sizeMm: typeof note.sizePt === "number" && note.sizePt > 0 ? note.sizePt : 2.5,
    bold: false,
    italic: false,
    color: note.color ?? "#334155",
    align: note.align ?? legacyAlign,
    lineSpacing: 1,
    widthFactor: 1,
    leaderArrow: note.leaderArrow ?? "arrow",
  };
}

/** SVG text-anchor for an alignment. */
export function alignAnchor(align: TextAlign): "start" | "middle" | "end" {
  return align === "centre" ? "middle" : align === "right" ? "end" : "start";
}

/**
 * Estimated advance width of a string on paper, mm. Arial/system-ui
 * average glyph advance is ~0.55 em for mixed case; narrow/wide
 * glyphs are weighted so wrapping breaks where the drawn text
 * actually ends, not where a character count guesses.
 */
export function textWidthMm(text: string, sizeMm: number, widthFactor = 1): number {
  let em = 0;
  for (const ch of text) {
    if (ch === " " || ch === "i" || ch === "l" || ch === "j" || ch === "." || ch === "," || ch === ":" || ch === ";" || ch === "'" || ch === "|") em += 0.28;
    else if (ch === "m" || ch === "w" || ch === "M" || ch === "W") em += 0.85;
    else if (ch >= "A" && ch <= "Z") em += 0.68;
    else if (ch >= "0" && ch <= "9") em += 0.56;
    else em += 0.52;
  }
  return em * sizeMm * widthFactor;
}

/**
 * Wrap a note's text to a paper width (mm). Explicit newlines are
 * paragraph breaks and survive; words longer than the width break
 * mid-word rather than overflowing the box the user set. No width
 * (or a non-positive one) means unwrapped — the pre-type behaviour.
 */
export function wrapNoteText(
  text: string,
  widthMm: number | null | undefined,
  sizeMm: number,
  widthFactor = 1,
): string[] {
  const paragraphs = String(text ?? "").split("\n");
  if (!widthMm || !Number.isFinite(widthMm) || widthMm <= 0) return paragraphs;
  const out: string[] = [];
  for (const para of paragraphs) {
    if (!para.trim()) { out.push(""); continue; }
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    const fits = (s: string) => textWidthMm(s, sizeMm, widthFactor) <= widthMm;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) { line = candidate; continue; }
      if (line) { out.push(line); line = ""; }
      if (fits(word)) { line = word; continue; }
      // One word wider than the box: break it by characters.
      let chunk = "";
      for (const ch of word) {
        if (chunk && !fits(chunk + ch)) { out.push(chunk); chunk = ch; }
        else chunk += ch;
      }
      line = chunk;
    }
    if (line) out.push(line);
  }
  return out.length ? out : [""];
}
