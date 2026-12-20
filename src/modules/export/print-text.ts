/**
 * Plot text in any script.
 *
 * The PDF plotters embed the PDF standard Helvetica, which can only encode
 * WinAnsi (Latin-1 plus the CP1252 additions). A sheet whose title block, notes
 * or revision descriptions carry Arabic text therefore failed the whole plot:
 * pdf-lib throws `WinAnsi cannot encode "م"` and no PDF comes out at all.
 *
 * This module keeps that from happening without giving up searchable Latin text:
 *
 *  - A string WinAnsi can encode is drawn as real text, exactly as before.
 *  - Anything else is shaped here and drawn as glyph outlines from a bundled
 *    Unicode face (public/fonts/NotoNaskhArabic-Regular.ttf), because a PDF
 *    viewer will not shape Arabic for us: the exporter has to hand it joined
 *    forms in visual order.
 *  - A mixed line ("مشروع سكني / Residential") is split into runs, so the Latin
 *    part stays text and only the Arabic part becomes outlines.
 *
 * The shaping is the Arabic joining algorithm over the presentation forms in
 * arabic-forms.ts; the reordering is the Unicode bidi algorithm (bidi-js) with a
 * left-to-right paragraph direction, which is what the browser gives the SVG and
 * the on-screen preview, so preview, SVG and PDF read the same.
 */
import type { PDFPage, PDFFont, RGB, Rotation } from "pdf-lib";
import bidiFactory from "bidi-js";
import { parse as parseFont } from "opentype.js";
import {
  ARABIC_LETTER_FORMS, LAM_ALEF_LIGATURES, isArabicMark, type ArabicLetterForms,
} from "./arabic-forms";

/** Bundled plotting face: Noto Naskh Arabic (SIL OFL 1.1), served from public/. */
export const PLOT_FONT_URL = "/fonts/NotoNaskhArabic-Regular.ttf";

interface OtPath { toPathData(precision?: number): string }
interface OtGlyph { index: number; advanceWidth: number; getPath(x: number, y: number, size: number): OtPath }
/** The slice of an opentype.js font this module uses. */
export interface PlotFont { unitsPerEm: number; charToGlyph(ch: string): OtGlyph }

/**
 * Code points the PDF WinAnsi encoding can carry: ASCII, Latin-1 and the CP1252
 * extras (curly quotes, en/em dash, bullet, euro...). Everything else needs
 * outlines.
 */
const WIN_ANSI_EXTRA = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160,
  0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

export function isWinAnsiSafe(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp === 0x09 || cp === 0x0a || cp === 0x0d) continue;
    if (cp >= 0x20 && cp <= 0x7e) continue;
    if (cp >= 0xa0 && cp <= 0xff) continue;
    if (WIN_ANSI_EXTRA.has(cp)) continue;
    return false;
  }
  return true;
}

/**
 * Map every Arabic letter to the presentation form its neighbours require.
 * Lam followed by an alef becomes the lam-alef ligature (final when the lam
 * itself joins to the letter before it, isolated otherwise).
 */
export function shapeArabic(text: string): string {
  const cps = Array.from(text, (c) => c.codePointAt(0) ?? 0);
  const out: number[] = [];
  const letterAt = (i: number): ArabicLetterForms | undefined =>
    i >= 0 && i < cps.length ? ARABIC_LETTER_FORMS[cps[i]] : undefined;
  const prevLetter = (from: number): ArabicLetterForms | undefined => {
    let k = from;
    while (k >= 0 && isArabicMark(cps[k])) k--;
    return letterAt(k);
  };
  const nextLetter = (from: number): ArabicLetterForms | undefined => {
    let k = from;
    while (k < cps.length && isArabicMark(cps[k])) k++;
    return letterAt(k);
  };

  for (let i = 0; i < cps.length; i++) {
    const cp = cps[i];
    // Lam + alef: one ligature glyph replaces both letters.
    if (cp === 0x0644) {
      let j = i + 1;
      while (j < cps.length && isArabicMark(cps[j])) j++;
      const lig = LAM_ALEF_LIGATURES[cps[j]];
      if (lig) {
        const prev = prevLetter(i - 1);
        out.push(prev && prev.join === "D" ? lig.final : lig.isolated);
        for (let m = i + 1; m < j; m++) out.push(cps[m]);
        i = j;
        continue;
      }
    }
    const forms = ARABIC_LETTER_FORMS[cp];
    if (!forms) {
      out.push(cp);
      continue;
    }
    const prev = prevLetter(i - 1);
    const next = nextLetter(i + 1);
    // A letter joins to the previous one when that one is dual-joining and this
    // one can join rightwards (dual- or right-joining).
    const joinsPrev = !!prev && prev.join === "D" && (forms.join === "D" || forms.join === "R");
    const joinsNext = forms.join === "D" && !!next && (next.join === "D" || next.join === "R");
    let form: number;
    if (joinsPrev && joinsNext && forms.med !== undefined) form = forms.med;
    else if (joinsPrev && forms.fin !== undefined) form = forms.fin;
    else if (joinsNext && forms.ini !== undefined) form = forms.ini;
    else form = forms.iso;
    out.push(form);
  }
  return String.fromCodePoint(...out);
}

const bidi = bidiFactory();

/**
 * Reorder shaped text into the order the glyphs are drawn, left to right.
 * Left-to-right paragraph direction matches what the browser does for the SVG
 * and the on-screen preview, so the three outputs read the same.
 */
export function reorderForPlot(text: string): string {
  const levels = bidi.getEmbeddingLevels(text, "ltr");
  const segments = bidi.getReorderSegments(text, levels);
  if (!segments.length) return text;
  const chars = Array.from(text);
  for (const [start, end] of segments) {
    const reversed = chars.slice(start, end + 1).reverse();
    chars.splice(start, end - start + 1, ...reversed);
  }
  return chars.join("");
}

/** Shaped and reordered: what a plotter has to draw, left to right. */
export function shapeForPlot(text: string): string {
  return reorderForPlot(shapeArabic(text));
}

interface Run { text: string; safe: boolean }

/**
 * Split visual-order text into WinAnsi runs (drawn as text) and outline runs.
 * A space takes the kind of the run before it, so an Arabic label is one
 * outline run whose word spaces come from the Arabic face instead of being
 * borrowed from Helvetica.
 */
export function splitRuns(visual: string): Run[] {
  const runs: Run[] = [];
  for (const ch of visual) {
    const neutral = ch === " ";
    const last = runs[runs.length - 1];
    if (last && (neutral || last.safe === isWinAnsiSafe(ch))) last.text += ch;
    else runs.push({ text: ch, safe: isWinAnsiSafe(ch) });
  }
  return runs;
}

export interface PlotTextOptions {
  x: number;
  y: number;
  size: number;
  font: PDFFont;
  color?: RGB;
  /** Rotation about the baseline origin, exactly like PDFPage.drawText's. */
  rotate?: Rotation;
  /** Fill opacity, 0..1 (watermark stamps use it). */
  opacity?: number;
}

export interface PlotTextRenderer {
  /** Draw one line, in any script. */
  draw(page: PDFPage, text: string, opts: PlotTextOptions): void;
  /** Width of that line in points, measured with the faces it is drawn with. */
  width(text: string, size: number, font: PDFFont): number;
  /** True when this line needs the bundled face. */
  needsFace(text: string): boolean;
}

function glyphRunPath(face: PlotFont, run: string, size: number): { d: string; width: number } {
  const scale = size / face.unitsPerEm;
  let d = "";
  let x = 0;
  const missing: number[] = [];
  for (const ch of run) {
    const glyph = face.charToGlyph(ch);
    if (!glyph || glyph.index === 0) {
      missing.push(x);
      x += 0.6 * size;
      continue;
    }
    d += glyph.getPath(x, 0, size).toPathData(3) + " ";
    x += glyph.advanceWidth * scale;
  }
  // Never print a silent hole: an open box says the glyph is missing, the way a
  // value the app cannot compute reads as a dash instead of 0.
  for (const bx of missing) {
    d += `M ${bx.toFixed(3)} 0 L ${(bx + 0.4 * size).toFixed(3)} 0 ` +
      `L ${(bx + 0.4 * size).toFixed(3)} ${(-0.6 * size).toFixed(3)} ` +
      `L ${bx.toFixed(3)} ${(-0.6 * size).toFixed(3)} Z `;
  }
  return { d: d.trim(), width: x };
}

export function createPlotTextRenderer(face: PlotFont | null): PlotTextRenderer {
  const needsFace = (text: string): boolean => !isWinAnsiSafe(text);

  const width = (text: string, size: number, font: PDFFont): number => {
    if (isWinAnsiSafe(text)) return font.widthOfTextAtSize(text, size);
    let w = 0;
    for (const run of splitRuns(shapeForPlot(text))) {
      if (run.safe) w += font.widthOfTextAtSize(run.text, size);
      else if (face) w += glyphRunPath(face, run.text, size).width;
      else w += run.text.length * 0.6 * size;
    }
    return w;
  };

  const draw = (page: PDFPage, text: string, opts: PlotTextOptions): void => {
    if (!text) return;
    if (isWinAnsiSafe(text)) {
      page.drawText(text, opts);
      return;
    }
    if (!face) {
      throw new Error(
        "Cannot plot non-Latin text: the plotting font did not load (" + PLOT_FONT_URL + ").",
      );
    }
    // Runs advance along the (possibly rotated) baseline, so a
    // vertical Arabic tag does not stair-step sideways (Wave 3).
    const rot = opts.rotate && String(opts.rotate.type) === "degrees"
      ? (opts.rotate.angle * Math.PI) / 180 : 0;
    const ux = Math.cos(rot), uy = Math.sin(rot);
    let x = opts.x;
    let y = opts.y;
    for (const run of splitRuns(shapeForPlot(text))) {
      if (run.safe) {
        page.drawText(run.text, { ...opts, x, y });
        const w = opts.font.widthOfTextAtSize(run.text, opts.size);
        x += w * ux; y += w * uy;
      } else {
        const path = glyphRunPath(face, run.text, opts.size);
        if (path.d) {
          page.drawSvgPath(path.d, {
            x, y, color: opts.color, rotate: opts.rotate, opacity: opts.opacity,
          });
        }
        x += path.width * ux; y += path.width * uy;
      }
    }
  };

  return { draw, width, needsFace };
}

let facePromise: Promise<PlotFont | null> | null = null;

/** Load and parse the bundled plotting face once per session. */
export function loadPlotFont(url: string = PLOT_FONT_URL): Promise<PlotFont | null> {
  if (!facePromise) {
    facePromise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = await res.arrayBuffer();
        return parseFont(bytes) as unknown as PlotFont;
      } catch (err) {
        console.warn("[export] plotting font unavailable:", err);
        return null;
      }
    })();
  }
  return facePromise;
}

/** Test seam: drop the cached face so the next load runs again. */
export function resetPlotFontForTests(): void {
  facePromise = null;
}
