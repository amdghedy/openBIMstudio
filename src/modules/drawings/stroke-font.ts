/**
 * Stroke fonts for AutoCAD SHX text.
 *
 * SHX fonts (simplex, romans, txt, isocp…) are single-line stroke fonts; drawing them with a filled system font
 * (what the viewer did before) makes text look heavier and shaped differently from the native viewer. The Hershey
 * fonts are the public ancestors of romans/simplex/romanc/romant/italicc/scriptc, so mapping SHX names to them
 * reproduces the native thin-line look. Glyph data and its licence acknowledgement live in stroke-font-data.ts.
 *
 * Pure parsing / layout (no DOM) so it can be unit-tested in Node; the viewer builds Path2D objects from the polylines.
 */
import { HERSHEY_DATA } from "./stroke-font-data";

export const CAP_UNITS = 21;     // cap height of the Hershey glyph set
const BASE_Y = 9;                // baseline row of the Hershey glyph set
const ORIGIN = 82;               // 'R'

export interface StrokeGlyph {
  /** Advance width in glyph units. */
  adv: number;
  /** Polylines in glyph units, x from the left bound, y downwards with the baseline at 0 (caps reach -21). */
  strokes: Array<Array<[number, number]>>;
}

export interface StrokeFont {
  id: string;
  glyph(ch: string): StrokeGlyph | undefined;
}

/** SHX / TrueType file name -> Hershey data set (undefined = keep the normal font). */
export function strokeSetFor(font: string | undefined): string | undefined {
  const k = String(font ?? "").trim().toLowerCase().replace(/\.(shx|ttf|otf|ttc)$/, "");
  if (!k) return undefined;
  if (/^(simplex|romans|isocp|isocpeur|isocp2|isocp3|iso|txt|standard|simplex2|sansserif)$/.test(k)) return "rowmans";
  if (/^(romanc|romand|complex|greekc)$/.test(k)) return "rowmand";
  if (/^(romant|triplex)$/.test(k)) return "rowmant";
  if (/^(italicc|italict|italic|isocteur|isoct|isoct2|isoct3)$/.test(k)) return "timesi";
  if (/^(scriptc|scripts|script)$/.test(k)) return "scripts";
  return undefined;
}

function parseGlyph(raw: string): StrokeGlyph {
  const left = raw.charCodeAt(0) - ORIGIN, right = raw.charCodeAt(1) - ORIGIN;
  const strokes: StrokeGlyph["strokes"] = [];
  let cur: Array<[number, number]> = [];
  for (let i = 2; i + 1 < raw.length; i += 2) {
    if (raw[i] === " " && raw[i + 1] === "R") { if (cur.length) strokes.push(cur); cur = []; continue; }
    cur.push([raw.charCodeAt(i) - ORIGIN - left, raw.charCodeAt(i + 1) - ORIGIN - BASE_Y]);
  }
  if (cur.length) strokes.push(cur);
  return { adv: right - left, strokes };
}

const fonts = new Map<string, StrokeFont>();
export function strokeFont(set: string): StrokeFont | undefined {
  const data = HERSHEY_DATA[set];
  if (!data) return undefined;
  let f = fonts.get(set);
  if (!f) {
    const cache = new Map<string, StrokeGlyph>();
    f = {
      id: set,
      glyph(ch: string) {
        const code = ch.charCodeAt(0);
        if (ch.length !== 1) return undefined;
        if (code >= 32 && code <= 126 && code - 32 < data.length) {
          let g = cache.get(ch);
          if (!g) { g = parseGlyph(data[code - 32]); cache.set(ch, g); }
          return g;
        }
        let sym = cache.get(ch);
        if (!sym) { sym = symbolGlyph(ch, f!); if (sym) cache.set(ch, sym); }
        return sym;
      },
    };
    fonts.set(set, f);
  }
  return f;
}

export function strokeFontFor(font: string | undefined): StrokeFont | undefined {
  const set = strokeSetFor(font);
  return set ? strokeFont(set) : undefined;
}

/**
 * Symbols AutoCAD's own stroke faces carry and its %% control codes produce:
 * %%c (diameter), %%d (degree) and %%p (plus/minus) arrive here as Ø, ° and ±,
 * and a note that says "Ø160 mm" is a note a CAD drawing always drew in SHX
 * strokes. Without these shapes one such character flipped a whole line to a
 * browser font, which is a different typeface and weight from the rest of the
 * drawing. They are built from the set's own letters so they match its weight.
 */
function circle(cx: number, cy: number, r: number, n = 10): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

function scaled(g: StrokeGlyph | undefined, factor: number, dy: number): Array<Array<[number, number]>> {
  if (!g) return [];
  return g.strokes.map((s) => s.map(([x, y]) => [x * factor, y * factor + dy] as [number, number]));
}

/** Glyph for a character above ASCII 126, or undefined when the stroke face has no shape for it. */
function symbolGlyph(ch: string, f: StrokeFont): StrokeGlyph | undefined {
  const O = f.glyph("O"), o = f.glyph("o"), u = f.glyph("u");
  const advOf = (g: StrokeGlyph | undefined, fallback: number): number => (g ? g.adv : fallback);
  switch (ch) {
    case "\u00b0": // ° degree, %%d
      return { adv: 9, strokes: [circle(4.5, -16.5, 3.2, 8)] };
    case "\u00d8": { // Ø diameter, %%c
      const adv = advOf(O, 18);
      return { adv, strokes: [...(O?.strokes ?? []), [[0.5, 0], [adv - 0.5, -21]]] };
    }
    case "\u00f8": {
      const adv = advOf(o, 13);
      return { adv, strokes: [...(o?.strokes ?? []), [[0.5, -1], [adv - 0.5, -13]]] };
    }
    case "\u2300": // ⌀ diameter sign, what a modern font shows for %%c
      return { adv: 16, strokes: [circle(8, -10.5, 7, 12), [[1.5, -3], [14.5, -18]]] };
    case "\u00b1": // ± plus/minus, %%p
      return { adv: 12, strokes: [[[0, -9], [11, -9]], [[5.5, -17], [5.5, -1]], [[0, 3], [11, 3]]] };
    case "\u00d7": // ×
      return { adv: 12, strokes: [[[1, -15], [10, -6]], [[10, -15], [1, -6]]] };
    case "\u00f7": // ÷
      return { adv: 12, strokes: [[[0, -10], [11, -10]], [[5.5, -17], [5.5, -15.6]], [[5.5, -4.4], [5.5, -3]]] };
    case "\u00b5": { // µ
      const adv = advOf(u, 14);
      return { adv, strokes: [...(u?.strokes ?? []), [[0.5, -13], [0.5, 4]], [[0.5, 4], [4.5, 4]]] };
    }
    case "\u00b2": return { adv: advOf(f.glyph("2"), 14) * 0.62, strokes: scaled(f.glyph("2"), 0.62, -8) };
    case "\u00b3": return { adv: advOf(f.glyph("3"), 14) * 0.62, strokes: scaled(f.glyph("3"), 0.62, -8) };
    case "\u00b9": return { adv: advOf(f.glyph("1"), 14) * 0.62, strokes: scaled(f.glyph("1"), 0.62, -8) };
    case "\u2032": return { adv: 6, strokes: [[[2, -21], [4, -12]]] }; // ′ minute / foot
    case "\u2033": return { adv: 10, strokes: [[[1, -21], [3, -12]], [[6, -21], [8, -12]]] }; // ″ second / inch
    case "\u00a0": return { adv: 12, strokes: [] }; // no-break space: a gap, not a fallback
    default: return undefined;
  }
}

/** A line laid out glyph by glyph: the strokes, and where the characters with no stroke shape sit. */
export interface StrokeLineLayout {
  /** Total advance in glyph units. */
  width: number;
  /** Stroke polylines in glyph units, already offset by each glyph's advance. */
  polylines: Array<Array<[number, number]>>;
  /** Characters the stroke face has no shape for, with their position and advance in glyph units. */
  missing: Array<{ ch: string; x: number; adv: number }>;
}

/** Advance used for a character with no stroke shape when the caller cannot measure one. */
const MISSING_ADVANCE = 12;

/**
 * Lay a line out without giving up on it: a character the stroke face has no
 * shape for (an Arabic word, an uncommon sign) becomes a measured gap the
 * caller can fill with the normal font, while the rest of the line still draws
 * as CAD strokes. `advanceOf` returns that gap's width in glyph units.
 */
export function strokeLineLayout(f: StrokeFont, text: string, advanceOf?: (ch: string) => number): StrokeLineLayout {
  const out: StrokeLineLayout = { width: 0, polylines: [], missing: [] };
  let x = 0;
  for (const ch of text) {
    const g = f.glyph(ch);
    if (!g) {
      const adv = advanceOf ? Math.max(1, advanceOf(ch)) : MISSING_ADVANCE;
      out.missing.push({ ch, x, adv });
      x += adv;
      continue;
    }
    for (const s of g.strokes) out.polylines.push(s.map(([px, py]) => [px + x, py] as [number, number]));
    x += g.adv;
  }
  out.width = x;
  return out;
}

/** On-screen width in pixels of a line the stroke face draws: the same per-glyph layout drawStrokeLine uses. */
export function strokeLineWidthPx(f: StrokeFont, text: string, px: number, advanceOf?: (ch: string) => number): number {
  return (strokeLineLayout(f, text, advanceOf).width * px) / CAP_UNITS;
}

/** Width of a line in glyph units, or null when any character has no stroke glyph (caller keeps the normal font). */
export function strokeLineWidth(f: StrokeFont, text: string): number | null {
  let w = 0;
  for (const ch of text) {
    const g = f.glyph(ch);
    if (!g) return null;
    w += g.adv;
  }
  return w;
}

/** All polylines of a line of text, in glyph units, starting at x = 0; null when unsupported characters occur. */
export function strokeLinePolylines(f: StrokeFont, text: string): Array<Array<[number, number]>> | null {
  const out: Array<Array<[number, number]>> = [];
  let x = 0;
  for (const ch of text) {
    const g = f.glyph(ch);
    if (!g) return null;
    for (const s of g.strokes) out.push(s.map(([px, py]) => [px + x, py] as [number, number]));
    x += g.adv;
  }
  return out;
}
