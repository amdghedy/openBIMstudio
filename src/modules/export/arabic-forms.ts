/**
 * Arabic letter joining table for the PDF plotters.
 *
 * GENERATED - do not hand-edit. Source: Unicode 16.0.0
 *   UnicodeData.txt      (decomposition of U+FE70..U+FEFC -> base letter + form)
 *   ArabicShaping.txt    (joining type per letter: R right, D dual, U non-joining)
 * Regenerate with the snippet in tests/print-text-arabic.test.cjs header.
 *
 * A PDF plot cannot rely on the viewer to shape Arabic, so the exporter maps each
 * letter to the presentation form the font must draw (isolated/final/initial/medial)
 * and lets the font's own outlines carry the joins.
 */

export interface ArabicLetterForms {
  /** R joins only to the right (alef, dal...), D joins both ways, U never joins. */
  join: "R" | "D" | "U";
  iso: number;
  fin?: number;
  ini?: number;
  med?: number;
}

/** Base Arabic letter code point -> its four presentation forms. */
export const ARABIC_LETTER_FORMS: Record<number, ArabicLetterForms> = {
  1569: { join: "U", iso: 65152 },
  1570: { join: "R", iso: 65153, fin: 65154 },
  1571: { join: "R", iso: 65155, fin: 65156 },
  1572: { join: "R", iso: 65157, fin: 65158 },
  1573: { join: "R", iso: 65159, fin: 65160 },
  1574: { join: "D", iso: 65161, fin: 65162, ini: 65163, med: 65164 },
  1575: { join: "R", iso: 65165, fin: 65166 },
  1576: { join: "D", iso: 65167, fin: 65168, ini: 65169, med: 65170 },
  1577: { join: "R", iso: 65171, fin: 65172 },
  1578: { join: "D", iso: 65173, fin: 65174, ini: 65175, med: 65176 },
  1579: { join: "D", iso: 65177, fin: 65178, ini: 65179, med: 65180 },
  1580: { join: "D", iso: 65181, fin: 65182, ini: 65183, med: 65184 },
  1581: { join: "D", iso: 65185, fin: 65186, ini: 65187, med: 65188 },
  1582: { join: "D", iso: 65189, fin: 65190, ini: 65191, med: 65192 },
  1583: { join: "R", iso: 65193, fin: 65194 },
  1584: { join: "R", iso: 65195, fin: 65196 },
  1585: { join: "R", iso: 65197, fin: 65198 },
  1586: { join: "R", iso: 65199, fin: 65200 },
  1587: { join: "D", iso: 65201, fin: 65202, ini: 65203, med: 65204 },
  1588: { join: "D", iso: 65205, fin: 65206, ini: 65207, med: 65208 },
  1589: { join: "D", iso: 65209, fin: 65210, ini: 65211, med: 65212 },
  1590: { join: "D", iso: 65213, fin: 65214, ini: 65215, med: 65216 },
  1591: { join: "D", iso: 65217, fin: 65218, ini: 65219, med: 65220 },
  1592: { join: "D", iso: 65221, fin: 65222, ini: 65223, med: 65224 },
  1593: { join: "D", iso: 65225, fin: 65226, ini: 65227, med: 65228 },
  1594: { join: "D", iso: 65229, fin: 65230, ini: 65231, med: 65232 },
  1601: { join: "D", iso: 65233, fin: 65234, ini: 65235, med: 65236 },
  1602: { join: "D", iso: 65237, fin: 65238, ini: 65239, med: 65240 },
  1603: { join: "D", iso: 65241, fin: 65242, ini: 65243, med: 65244 },
  1604: { join: "D", iso: 65245, fin: 65246, ini: 65247, med: 65248 },
  1605: { join: "D", iso: 65249, fin: 65250, ini: 65251, med: 65252 },
  1606: { join: "D", iso: 65253, fin: 65254, ini: 65255, med: 65256 },
  1607: { join: "D", iso: 65257, fin: 65258, ini: 65259, med: 65260 },
  1608: { join: "R", iso: 65261, fin: 65262 },
  1609: { join: "D", iso: 65263, fin: 65264 },
  1610: { join: "D", iso: 65265, fin: 65266, ini: 65267, med: 65268 },
};

/** Lam + alef ligatures: alef code point -> the two forms the font draws. */
export const LAM_ALEF_LIGATURES: Record<number, { isolated: number; final: number }> = {
  1570: { isolated: 65269, final: 65270 },
  1571: { isolated: 65271, final: 65272 },
  1573: { isolated: 65273, final: 65274 },
  1575: { isolated: 65275, final: 65276 },
};

/** Arabic diacritics: transparent for joining - they neither break nor cause a join. */
export function isArabicMark(cp: number): boolean {
  return (cp >= 0x064B && cp <= 0x065F) || cp === 0x0670 || (cp >= 0x06D6 && cp <= 0x06ED);
}
