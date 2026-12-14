/**
 * Minimal typings for the slice of opentype.js (1.3.4) the PDF plotters use:
 * parse a font file and walk glyph outlines. The package ships no types.
 */
declare module "opentype.js" {
  export interface Path {
    toPathData(precision?: number): string;
  }
  export interface Glyph {
    index: number;
    name: string;
    advanceWidth: number;
    getPath(x: number, y: number, fontSize: number): Path;
  }
  export interface Font {
    unitsPerEm: number;
    numGlyphs: number;
    charToGlyph(ch: string): Glyph;
  }
  export function parse(buffer: ArrayBuffer): Font;
  const opentype: { parse: typeof parse };
  export default opentype;
}
