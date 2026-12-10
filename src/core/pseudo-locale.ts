/**
 * Pseudo-localization (ROADMAP Phase 0).
 *
 * `?locale=xx-PS` — or the language globe button — turns every string the
 * i18n pipeline reaches into accented, ~35 % longer text wrapped in `⟦ ⟧`.
 * Anything that stays plain English is a string the pipeline never touches:
 * canvas-drawn dimensions, sheet title blocks, strings inside skipped tags
 * (code, pre, textarea), and text written straight to the DOM without going
 * through t() or the DOM translation layer. That is the point of the mode:
 * it makes un-localized spots visible instead of having to grep for them.
 *
 * Rules:
 *   - Latin letters are accented; digits, punctuation and whitespace are not.
 *   - `{placeholders}` are left exactly as they are, so interpolation bugs
 *     are not hidden by the transform.
 *   - Padding is appended inside the brackets to grow the string, which is
 *     what surfaces truncation, clipping and fixed-width overflow.
 *   - Strings with no Latin letter (numbers, units, symbols) are returned
 *     unchanged — stretching "12" teaches nothing.
 */

export const PSEUDO_LOCALE = "xx-PS";

const ACCENT: Record<string, string> = {
  a: "á", b: "ƀ", c: "ç", d: "ð", e: "é", f: "ƒ", g: "ĝ", h: "ĥ", i: "í",
  j: "ĵ", k: "ķ", l: "ļ", m: "ɱ", n: "ñ", o: "ö", p: "þ", q: "ǫ", r: "ŕ",
  s: "š", t: "ţ", u: "ü", v: "ṽ", w: "ŵ", x: "ẋ", y: "ý", z: "ž",
  A: "Á", B: "Ɓ", C: "Ç", D: "Ð", E: "É", F: "Ƒ", G: "Ĝ", H: "Ĥ", I: "Í",
  J: "Ĵ", K: "Ķ", L: "Ļ", M: "Ṁ", N: "Ñ", O: "Ö", P: "Þ", Q: "Ǫ", R: "Ŕ",
  S: "Š", T: "Ţ", U: "Ü", V: "Ṽ", W: "Ŵ", X: "Ẋ", Y: "Ý", Z: "Ž",
};

const OPEN = "⟦";
const CLOSE = "⟧";
const PAD = "·";

/** True for the pseudo locale, in any casing or separator ("xx-PS", "xx_ps"). */
export function isPseudoLocale(id: string | null | undefined): boolean {
  if (!id) return false;
  return id.replace(/_/g, "-").toLowerCase() === PSEUDO_LOCALE.toLowerCase();
}

function accentLetters(text: string): string {
  let out = "";
  for (const ch of text) out += ACCENT[ch] ?? ch;
  return out;
}

/**
 * Transform one string. Placeholders (`{name}`), already-transformed text
 * and strings without Latin letters pass through untouched.
 */
export function pseudoText(text: string): string {
  if (!text || text.includes(OPEN)) return text;
  if (!/[A-Za-z]/.test(text)) return text;
  const parts = text.split(/(\{[^}]*\})/);
  let accented = "";
  for (const part of parts) {
    accented += part.startsWith("{") && part.endsWith("}") ? part : accentLetters(part);
  }
  const pad = PAD.repeat(Math.round(accented.length * 0.35));
  return `${OPEN}${accented}${pad}${CLOSE}`;
}

/** `?locale=xx-PS` (any casing) in a query string, else null. */
export function pseudoFromSearch(search: string | null | undefined): string | null {
  if (!search) return null;
  const value = new URLSearchParams(search.startsWith("?") ? search : `?${search}`).get("locale");
  return isPseudoLocale(value) ? PSEUDO_LOCALE : null;
}
