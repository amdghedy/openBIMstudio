/**
 * Fill pattern registry (Batch 4 Wave 3) — the one BIM documentation
 * pattern library.
 *
 * Before this module three hardcoded libraries coexisted: the tile
 * patterns in views/hatch-patterns (plan/section poché, SVG <pattern>
 * + PDF lines), the procedural detail patterns in
 * detail-patterns/hatch-patterns (filled regions) and the CAD hatch
 * library in drawings/hatch-patterns. The CAD library stays untouched
 * (it is the DXF/CAD engine's, with its own semantics); the two BIM
 * libraries are unified behind this registry, and user patterns join
 * them here:
 *
 *   source "tile"   — views/hatch-patterns built-ins (concrete, brick…)
 *   source "detail" — detail-patterns built-ins (ANSI31, CONCRETE…)
 *   source "user"   — project patterns: named line families
 *                     (angle / spacing / offset / dash), persisted in
 *                     the project document via ./store.
 *
 * Drafting vs model (Revit's distinction): a drafting pattern is
 * paper-true — its spacing is paper millimetres at every view scale.
 * A model pattern's spacing is model millimetres, so it grows and
 * shrinks with the drawing. Every built-in is drafting (that is how
 * they have always rendered); user patterns carry the flag, and
 * pattern pickers honour it: cut patterns and filled regions offer
 * drafting patterns only (Revit's rule), surface patterns offer both.
 * A stored pattern id always renders whatever its kind — the picker
 * restricts what can be chosen, never what existing data draws.
 *
 * Pure apart from the two built-in libraries it bridges (both pure):
 * node tests compile it standalone. The store (./store) holds the
 * project's user patterns; renderers pass them in or read the store.
 */

import {
  HATCH_PATTERNS,
  MAX_HATCH_PATTERN_LINES,
  generateHatchDots,
  generateHatchLines,
} from "../views/hatch-patterns";
import {
  listPatterns as listDetailPatterns,
  getPattern as getDetailPattern,
} from "../detail-patterns/hatch-patterns";

export { MAX_HATCH_PATTERN_LINES };

/** Sentinel pattern id meaning "no pattern" in VG / object-style rows
 *  (where null already means "default / inherit"). Material graphics
 *  use an explicit null for the same meaning. */
export const FILL_PATTERN_NONE = "none";

export type FillPatternKind = "drafting" | "model";

/** One parallel-line family of a user pattern. */
export interface FillPatternLineFamily {
  /** Line direction in the drawing plane, degrees (0 = horizontal). */
  angleDeg: number;
  /** Perpendicular spacing between lines, mm (paper for drafting
   *  patterns, model for model patterns). */
  spacingMm: number;
  /** Perpendicular shift of the family, mm (same basis as spacing). */
  offsetMm?: number;
  /** Dash pattern along each line, mm on/off pairs; null/absent = solid. */
  dashMm?: number[] | null;
}

export interface UserFillPattern {
  id: string;
  name: string;
  kind: FillPatternKind;
  lines: FillPatternLineFamily[];
}

export type FillPatternSource = "tile" | "detail" | "user";

export interface FillPatternInfo {
  id: string;
  name: string;
  kind: FillPatternKind;
  builtin: boolean;
  source: FillPatternSource;
  description?: string;
}

/** The built-in BIM patterns: tile library first, then detail library. */
export function builtinFillPatterns(): FillPatternInfo[] {
  const out: FillPatternInfo[] = [];
  for (const p of Object.values(HATCH_PATTERNS)) {
    out.push({ id: p.id, name: p.name, kind: "drafting", builtin: true, source: "tile" });
  }
  for (const p of listDetailPatterns()) {
    out.push({
      id: p.id, name: p.name, kind: "drafting", builtin: true,
      source: "detail", description: p.description,
    });
  }
  return out;
}

export function isBuiltinFillPattern(id: string): boolean {
  return id in HATCH_PATTERNS || getDetailPattern(id) !== undefined;
}

/** Every pattern a picker may offer: built-ins, then the project's own. */
export function allFillPatterns(user: readonly UserFillPattern[] = []): FillPatternInfo[] {
  const builtins = builtinFillPatterns();
  const seen = new Set(builtins.map((p) => p.id));
  const out = [...builtins];
  for (const p of user) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push({ id: p.id, name: p.name, kind: p.kind, builtin: false, source: "user" });
  }
  return out;
}

/**
 * Patterns offered in one picker context. "drafting" contexts (cut
 * patterns, filled regions) exclude model patterns, exactly as Revit
 * does; "surface" offers both kinds.
 */
export function fillPatternsForContext(
  context: "drafting" | "surface",
  user: readonly UserFillPattern[] = [],
): FillPatternInfo[] {
  const all = allFillPatterns(user);
  return context === "drafting" ? all.filter((p) => p.kind === "drafting") : all;
}

export function findFillPattern(
  id: string | null | undefined,
  user: readonly UserFillPattern[] = [],
): FillPatternInfo | null {
  if (!id || id === FILL_PATTERN_NONE) return null;
  return allFillPatterns(user).find((p) => p.id === id) ?? null;
}

/* ── Validation (editor input + untrusted project files) ─────────── */

const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Slug id for a pattern name ("My Cross Hatch" → "my-cross-hatch"). */
export function fillPatternIdForName(name: string): string {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return slug || "pattern";
}

export interface FillPatternValidation {
  ok: boolean;
  pattern?: UserFillPattern;
  errors: string[];
}

/**
 * Validate one user pattern. Never throws; every problem is named so
 * the editor can show it instead of silently dropping the pattern.
 * `existing` is the project's other patterns (for id/name uniqueness);
 * pass the pattern's own previous id as `selfId` when editing.
 */
export function validateUserFillPattern(
  raw: unknown,
  existing: readonly UserFillPattern[] = [],
  selfId?: string,
): FillPatternValidation {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["Pattern is not an object"] };
  }
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!name) errors.push("Pattern needs a name");
  if (name.length > 80) errors.push("Pattern name is longer than 80 characters");
  const id = typeof r.id === "string" && r.id ? r.id : fillPatternIdForName(name);
  if (!SAFE_ID.test(id)) errors.push(`Pattern id "${id}" must be lowercase letters, digits and dashes`);
  if (id === FILL_PATTERN_NONE) errors.push(`Pattern id "${FILL_PATTERN_NONE}" is reserved for "no pattern"`);
  if (isBuiltinFillPattern(id)) errors.push(`"${id}" is a built-in pattern id and cannot be reused`);
  if (existing.some((p) => p.id === id && p.id !== selfId)) {
    errors.push(`A pattern with id "${id}" already exists in this project`);
  }
  if (name && existing.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.id !== selfId)) {
    errors.push(`A pattern named "${name}" already exists in this project`);
  }
  const kind: FillPatternKind = r.kind === "model" ? "model" : "drafting";
  if (r.kind !== undefined && r.kind !== "drafting" && r.kind !== "model") {
    errors.push(`Pattern kind must be "drafting" or "model"`);
  }
  const lines: FillPatternLineFamily[] = [];
  if (!Array.isArray(r.lines) || !r.lines.length) {
    errors.push("Pattern needs at least one line family");
  } else if (r.lines.length > 8) {
    errors.push("Pattern has more than 8 line families");
  } else {
    r.lines.forEach((lineRaw, i) => {
      const label = `Line family ${i + 1}`;
      if (!lineRaw || typeof lineRaw !== "object" || Array.isArray(lineRaw)) {
        errors.push(`${label} is not an object`);
        return;
      }
      const l = lineRaw as Record<string, unknown>;
      const angleDeg = Number(l.angleDeg);
      const spacingMm = Number(l.spacingMm);
      const offsetMm = l.offsetMm === undefined ? 0 : Number(l.offsetMm);
      if (!Number.isFinite(angleDeg)) errors.push(`${label}: angle must be a number`);
      if (!Number.isFinite(spacingMm) || spacingMm < 0.2 || spacingMm > 10000) {
        errors.push(`${label}: spacing must be between 0.2 and 10000 mm`);
      }
      if (!Number.isFinite(offsetMm) || Math.abs(offsetMm) > 10000) {
        errors.push(`${label}: offset must be between -10000 and 10000 mm`);
      }
      let dashMm: number[] | null = null;
      if (l.dashMm !== undefined && l.dashMm !== null) {
        if (!Array.isArray(l.dashMm) || !l.dashMm.length || l.dashMm.length > 12
          || l.dashMm.length % 2 !== 0) {
          errors.push(`${label}: dash must be on/off pairs (an even number of lengths)`);
        } else {
          const dash = l.dashMm.map((n) => Number(n));
          if (dash.every((n) => Number.isFinite(n) && n > 0 && n <= 10000)) dashMm = dash;
          else errors.push(`${label}: dash lengths must be positive millimetres`);
        }
      }
      lines.push({
        angleDeg: Number.isFinite(angleDeg) ? ((angleDeg % 360) + 360) % 360 : 0,
        spacingMm: Number.isFinite(spacingMm) ? spacingMm : 3,
        ...(offsetMm ? { offsetMm } : {}),
        ...(dashMm ? { dashMm } : {}),
      });
    });
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, pattern: { id, name, kind, lines }, errors: [] };
}

/** Validate a stored pattern list; invalid entries drop, never throw. */
export function normalizeUserFillPatterns(raw: unknown): UserFillPattern[] {
  if (!Array.isArray(raw)) return [];
  const out: UserFillPattern[] = [];
  for (const entry of raw) {
    const v = validateUserFillPattern(entry, out);
    if (v.ok && v.pattern) out.push(v.pattern);
  }
  return out;
}

/* ── Line generation ─────────────────────────────────────────────── */

export interface FillPatternGeometry {
  lines: Array<{ x0: number; y0: number; x1: number; y1: number }>;
  dots: Array<{ x: number; y: number; radius: number }>;
}

/** Safety valve for pathological spacing/bbox combinations. */
const MAX_PATTERN_LINES = 8000;

function polygonBBox(polygon: Array<[number, number]>) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}

/**
 * Line families of one user pattern across a polygon's bounding box,
 * in world units (metres in scene space). Lines are NOT clipped to
 * the polygon — callers clip (clipLinesToPolygon) or use an SVG
 * clipPath, the same contract the tile generator has always had.
 * `viewScale` is the view scale denominator (50 for 1:50): drafting
 * spacing is paper mm, model spacing is model mm.
 */
export function userPatternLines(
  pattern: UserFillPattern,
  polygon: Array<[number, number]>,
  viewScale: number,
): Array<{ x0: number; y0: number; x1: number; y1: number }> {
  if (polygon.length < 3) return [];
  const scale = Math.max(1, Number(viewScale) || 1);
  const mmToWorld = pattern.kind === "drafting" ? scale / 1000 : 1 / 1000;
  const bb = polygonBBox(polygon);
  const cx = (bb.minX + bb.maxX) / 2;
  const cy = (bb.minY + bb.maxY) / 2;
  const diag = Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY);
  if (!(diag > 0)) return [];
  const out: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];

  for (const family of pattern.lines) {
    const spacing = family.spacingMm * mmToWorld;
    if (!(spacing > 0)) continue;
    const offset = (family.offsetMm ?? 0) * mmToWorld;
    const rad = (family.angleDeg * Math.PI) / 180;
    const ux = Math.cos(rad), uy = Math.sin(rad);       // along the line
    const nx = -uy, ny = ux;                            // perpendicular
    // Perpendicular distance of the bbox centre from the origin, so the
    // family phase is anchored to the drawing origin (patterns align
    // across neighbouring elements, like the tile patterns do).
    const centreDist = cx * nx + cy * ny;
    const first = Math.ceil((centreDist - diag / 2 - offset) / spacing);
    const last = Math.floor((centreDist + diag / 2 - offset) / spacing);
    const dash = family.dashMm?.length
      ? family.dashMm.map((d) => d * mmToWorld)
      : null;
    const dashPeriod = dash ? dash.reduce((a, b) => a + b, 0) : 0;
    for (let i = first; i <= last; i++) {
      if (out.length >= MAX_PATTERN_LINES) return out;
      const d = offset + i * spacing;
      // Point on this line closest to the bbox centre, then run the
      // line across the whole diagonal so clipping decides the rest.
      const px = cx + nx * (d - centreDist);
      const py = cy + ny * (d - centreDist);
      const half = diag / 2 + spacing;
      if (!dash || !(dashPeriod > 0)) {
        out.push({
          x0: px - ux * half, y0: py - uy * half,
          x1: px + ux * half, y1: py + uy * half,
        });
        continue;
      }
      // Dashed: walk the dash cycle along the line, anchored to the
      // origin's projection so dashes align across elements.
      const centreAlong = cx * ux + cy * uy;
      let t = -half;
      // Phase of the dash cycle at t = -half, relative to the origin.
      let phase = ((centreAlong + t) % dashPeriod + dashPeriod) % dashPeriod;
      let segIndex = 0;
      while (phase >= dash[segIndex]) {
        phase -= dash[segIndex];
        segIndex = (segIndex + 1) % dash.length;
      }
      let remaining = dash[segIndex] - phase;
      while (t < half) {
        const segEnd = Math.min(half, t + remaining);
        if (segIndex % 2 === 0 && segEnd > t) {
          out.push({
            x0: px + ux * t, y0: py + uy * t,
            x1: px + ux * segEnd, y1: py + uy * segEnd,
          });
          if (out.length >= MAX_PATTERN_LINES) return out;
        }
        t = segEnd;
        segIndex = (segIndex + 1) % dash.length;
        remaining = dash[segIndex];
      }
    }
  }
  return out;
}

export interface FillPatternPreviewFrame {
  /** Preview polygon in world units (metres). */
  polygon: Array<[number, number]>;
  /** View scale denominator to generate at. */
  viewScale: number;
  /** Multiply a world coordinate by this to get preview pixels. */
  pxPerWorldUnit: number;
}

/**
 * The one sane frame for editor pattern previews (Fill Patterns and
 * Materials dialogs). The preview is a paper window at 1:50 shown at
 * 5 px per paper millimetre, so a 260x120 px preview is 52x24 paper
 * mm, i.e. a 2.6x1.2 m world polygon (paper mm * 50/1000) — drafting
 * patterns show at true paper spacing (concrete's 8 mm tile is
 * 40 px), model patterns at true model spacing across that face
 * (300 mm coursing shows ~4 courses), and generated geometry stays
 * in the hundreds of lines. Generating over a polygon hundreds of
 * world units wide at drafting scale instead tiles millions of
 * segments and hangs the dialog; the tile cap
 * (MAX_HATCH_PATTERN_LINES) is only the backstop, not the fix.
 */
export function fillPatternPreviewFrame(
  widthPx: number,
  heightPx: number,
): FillPatternPreviewFrame {
  const viewScale = 50;
  const pxPerPaperMm = 5;
  const worldPerPaperMm = viewScale / 1000;
  const worldW = (widthPx / pxPerPaperMm) * worldPerPaperMm;
  const worldH = (heightPx / pxPerPaperMm) * worldPerPaperMm;
  return {
    polygon: [[0, 0], [worldW, 0], [worldW, worldH], [0, worldH]],
    viewScale,
    pxPerWorldUnit: pxPerPaperMm / worldPerPaperMm,
  };
}

/**
 * Pattern geometry for any registry pattern id (tile, detail or
 * user), in world units across the polygon's bounding box, unclipped.
 * Unknown ids and "none"/"poche" (solid) return empty geometry —
 * callers paint the solid colour themselves. Every path is bounded:
 * tile lines/dots truncate at MAX_HATCH_PATTERN_LINES, user line
 * families at MAX_PATTERN_LINES, detail patterns refuse oversize
 * frames — no caller can hang the browser with a huge polygon.
 */
export function generateFillPatternGeometry(
  patternId: string | null | undefined,
  polygon: Array<[number, number]>,
  viewScale: number,
  user: readonly UserFillPattern[] = [],
): FillPatternGeometry {
  const empty: FillPatternGeometry = { lines: [], dots: [] };
  if (!patternId || patternId === FILL_PATTERN_NONE || patternId === "poche") return empty;
  if (polygon.length < 3) return empty;
  const scale = Math.max(1, Number(viewScale) || 1);

  if (patternId in HATCH_PATTERNS) {
    return {
      lines: generateHatchLines(patternId, polygon, scale)
        .map((l) => ({ x0: l.x0, y0: l.y0, x1: l.x1, y1: l.y1 })),
      dots: generateHatchDots(patternId, polygon, scale),
    };
  }
  const detail = getDetailPattern(patternId);
  if (detail) {
    // Detail generators work in paper millimetres; map the bbox into
    // that frame and the lines back (the filled-region convention).
    const unitPerMm = scale / 1000;
    const bb = polygonBBox(polygon);
    const paper = {
      minX: bb.minX / unitPerMm, minY: bb.minY / unitPerMm,
      maxX: bb.maxX / unitPerMm, maxY: bb.maxY / unitPerMm,
    };
    if ((paper.maxX - paper.minX) / 3 > MAX_PATTERN_LINES) return empty;
    return {
      lines: detail.generate(paper, 1, 0).map((l) => ({
        x0: l.x1 * unitPerMm, y0: l.y1 * unitPerMm,
        x1: l.x2 * unitPerMm, y1: l.y2 * unitPerMm,
      })),
      dots: [],
    };
  }
  const userPattern = user.find((p) => p.id === patternId);
  if (userPattern) {
    return { lines: userPatternLines(userPattern, polygon, scale), dots: [] };
  }
  return empty;
}
