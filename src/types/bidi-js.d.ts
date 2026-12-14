/**
 * Minimal typings for bidi-js (1.1): the Unicode bidirectional algorithm, used
 * to put shaped Arabic into the order a plotter draws glyphs.
 */
declare module "bidi-js" {
  export interface EmbeddingLevels {
    levels: Uint8Array;
    paragraphs: Array<{ start: number; end: number; level: number }>;
  }
  export interface Bidi {
    getEmbeddingLevels(text: string, direction?: "ltr" | "rtl" | "auto"): EmbeddingLevels;
    getReorderSegments(text: string, embeddingLevels: EmbeddingLevels): Array<[number, number]>;
    getMirroredCharactersMap(text: string, embeddingLevels: EmbeddingLevels): Map<number, string>;
  }
  export default function bidiFactory(): Bidi;
}
