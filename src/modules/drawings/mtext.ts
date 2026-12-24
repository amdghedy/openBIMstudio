/**
 * MTEXT / TEXT inline-format decoder (DWG codes) -> plain text with "\n" line breaks.
 * Pure. Handles paragraph breaks, stacked fractions, unicode escapes, %% symbols and strips
 * font/height/colour/width/oblique/tracking/alignment/underline/overline/strike codes.
 *
 * `mtextRuns` is the structured view of the same decoder: inline `\C`/`\c` colours and
 * `\f` bold/italic flags become run boundaries so the viewer can paint native-looking
 * multi-colour, multi-weight MTEXT instead of flattening every note to one style.
 */
export interface MTextRunStyle {
  text: string;
  /** ACI colour (1-255) from an inline `\C<n>;` code. */
  color?: number;
  /** 0xRRGGBB true colour from an inline `\c<n>;` code (high bookkeeping byte masked off). */
  rgb?: number;
  /** `\fName|b1;` bold flag. */
  bold?: boolean;
  /** `\fName|i1;` italic flag. */
  italic?: boolean;
  /** `\H<n>x;` relative height (n x the note's height). */
  heightScale?: number;
  /** `\H<n>;` absolute height, in drawing units. */
  heightAbs?: number;
  /** `\W<n>;` width factor (n/100). */
  widthFactor?: number;
  /** `%%u` toggle in force over this run: the glyphs are underlined. */
  underline?: boolean;
  /** `%%o` toggle in force over this run: the glyphs are overlined. */
  overline?: boolean;
  /**
   * `\S1^2;` stacked fraction. `bar` is false for the `^` separator, which
   * stacks without a line, and true for `/` or `#`.
   */
  stack?: { num: string; den: string; bar: boolean };
}

const SYMBOL: Record<string, string> = { c: "Ø", d: "°", p: "±" };

export type MTextParagraphAlign = "left" | "center" | "right";

/** `\p` alignment sub-code letter -> paragraph alignment (j/d are justified, drawn left). */
const PARA_ALIGN: Record<string, MTextParagraphAlign> = { l: "left", c: "center", r: "right", j: "left", d: "left" };

/**
 * Body of a `\p` paragraph-properties code, starting just after the `p`.
 * AutoCAD writes `\pxqc;`, but other writers drop the closing semicolon and run
 * the code straight into the next one (`\pxqa0.75,qc\P...` — seen on a real
 * reflected-ceiling drawing), so the body ends at the first `;`, backslash or
 * end of string. Returns the body and the index of its last character.
 */
function paragraphBody(s: string, from: number): { body: string; next: number } {
  let end = from;
  while (end < s.length && s[end] !== ";" && s[end] !== "\\") end++;
  // Continue on the code's last character (or its ';' when it has one) so the
  // caller's own i++ steps past the whole code.
  return { body: s.slice(from, end), next: s[end] === ";" ? end : end - 1 };
}

/**
 * Paragraph alignment an MTEXT carries in its `\p...` codes (`\pxqc;`, `\pxqa0.75,qc`).
 * AutoCAD applies it per paragraph inside the column; the drawing model justifies the
 * whole note, so the first alignment code in the string wins.
 */
export function mtextParagraphAlign(src: string): MTextParagraphAlign | undefined {
  const s = String(src ?? "");
  for (let i = 0; i < s.length - 1; i++) {
    if (s[i] !== "\\" || s[i + 1] !== "p") continue;
    const { body } = paragraphBody(s, i + 2);
    const m = /q([lcrjd])/.exec(body);
    if (m) return PARA_ALIGN[m[1]];
    i += 1;
  }
  return undefined;
}

/** Runs of an MTEXT string with the inline colour / weight state they were written in. */
export function mtextRuns(src: string): MTextRunStyle[] {
  const s = String(src ?? "");
  const runs: MTextRunStyle[] = [];
  let buf = "";
  let color: number | undefined, rgb: number | undefined, bold: boolean | undefined, italic: boolean | undefined;
  let heightScale: number | undefined, heightAbs: number | undefined, widthFactor: number | undefined;
  // %%u / %%o are toggles that hold until the next toggle, exactly like the
  // underline and overline a native CAD shows: they are run state, not letters.
  let underline = false, overline = false;
  /** The style the runs written from here carry, so a stack run is styled like its neighbours. */
  const styleOf = () => ({
    ...(color != null ? { color } : {}),
    ...(rgb != null ? { rgb } : {}),
    ...(bold ? { bold: true } : {}),
    ...(italic ? { italic: true } : {}),
    ...(heightScale != null ? { heightScale } : {}),
    ...(heightAbs != null ? { heightAbs } : {}),
    ...(widthFactor != null ? { widthFactor } : {}),
    ...(underline ? { underline: true } : {}),
    ...(overline ? { overline: true } : {}),
  });
  const flush = () => {
    if (!buf) return;
    runs.push({ text: buf, ...styleOf() });
    buf = "";
  };
  const setStyle = (next: {
    color?: number; rgb?: number; bold?: boolean; italic?: boolean;
    heightScale?: number; heightAbs?: number; widthFactor?: number;
    underline?: boolean; overline?: boolean;
  }) => {
    const ul = next.underline ?? underline, ol = next.overline ?? overline;
    if (
      next.color === color && next.rgb === rgb && next.bold === bold && next.italic === italic &&
      next.heightScale === heightScale && next.heightAbs === heightAbs && next.widthFactor === widthFactor &&
      ul === underline && ol === overline
    ) return;
    flush();
    color = next.color;
    rgb = next.rgb;
    bold = next.bold;
    italic = next.italic;
    heightScale = next.heightScale;
    heightAbs = next.heightAbs;
    widthFactor = next.widthFactor;
    underline = ul;
    overline = ol;
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      const n = s[i + 1];
      if (n === undefined) break;
      if (n === "P") { buf += "\n"; i++; continue; }
      if (n === "~") { buf += " "; i++; continue; }
      if (n === "\\" || n === "{" || n === "}") { buf += n; i++; continue; }
      if (n === "U" && s[i + 2] === "+") {
        const m = /^[0-9A-Fa-f]{4}/.exec(s.slice(i + 3));
        if (m) { buf += String.fromCharCode(parseInt(m[0], 16)); i += 6; continue; }
      }
      if (n === "M" && s[i + 2] === "+") { const m = /^[0-9A-Fa-f]{5}/.exec(s.slice(i + 3)); if (m) { i += 7; continue; } }
      if (n === "S") {
        const end = s.indexOf(";", i + 2);
        if (end > 0) {
          const body = s.slice(i + 2, end).replace(/\\\//g, "\u0000");
          const m = /^(.*?)([\/#^])(.*)$/.exec(body);
          const clean = (v: string) => v.replace(/\u0000/g, "/").replace(/\\\^/g, "^").replace(/\\#/g, "#");
          if (m) {
            // A stacked fraction is two rows in one line, not "1 2": the run keeps
            // both parts so the painter can stack them, and its text is what the
            // wrap and the box measure.
            flush();
            const num = clean(m[1]), den = clean(m[3]);
            const bar = m[2] !== "^";
            // `text` stays the plain reading the rest of the app already uses
            // ("1/2", or "1 2" for the bar-less form); `stack` is what the canvas
            // needs to draw the two rows.
            runs.push({ text: num + (bar ? "/" : " ") + den, ...styleOf(), stack: { num, den, bar } });
          } else {
            buf += clean(body);
          }
          i = end; continue;
        }
      }
      // Paragraph properties (\p...): alignment, indents, tab stops, line spacing.
      // Consumed here rather than through the generic ';'-terminated path so a code
      // written without its semicolon never leaks into the note as literal text.
      if (n === "p") {
        i = paragraphBody(s, i + 2).next;
        continue;
      }
      // Codes terminated by ';' (font, height, colour, width, oblique, tracking, align, ...)
      if ("fFHhCcWwQTtAa".includes(n)) {
        const end = s.indexOf(";", i + 2);
        if (end > 0 && !s.slice(i + 2, end).includes("\\")) {
          const body = s.slice(i + 2, end);
          if (n === "f" || n === "F") {
            // \fName|b1|i1|c0|p2; — the bold/italic flags ride on the font code.
            const m = /^([^|]*)((?:\|[a-z]-?\d+)*)/.exec(body);
            const flag = (k: string) => (m ? new RegExp("\\|" + k + "(-?\\d+)").exec(m[2] ?? "")?.[1] : undefined);
            setStyle({
              color, rgb,
              bold: flag("b") === "1" || undefined,
              italic: flag("i") === "1" || undefined,
            });
          } else if (n === "C") {
            const v = Number(body);
            setStyle({ color: v >= 1 && v <= 255 ? v : undefined, rgb, bold, italic });
          } else if (n === "c") {
            const v = Number(body);
            setStyle({
              color: v >= 1 && v <= 255 ? v : undefined,
              rgb: v > 255 ? v & 0xffffff : rgb,
              bold, italic,
            });
          } else if (n === "H" || n === "h") {
            // \H2.5x; is 2.5x the note's height; \H2.5; is an absolute height.
            const rel = /^\s*([0-9.]+)\s*[xX]\s*$/.exec(body);
            const abs = /^\s*([0-9.]+)\s*$/.exec(body);
            const relV = rel ? Number(rel[1]) : NaN;
            const absV = abs ? Number(abs[1]) : NaN;
            setStyle({
              color, rgb, bold, italic, widthFactor,
              heightScale: relV > 0 ? relV : undefined,
              heightAbs: !rel && absV > 0 ? absV : undefined,
            });
          } else if (n === "W" || n === "w") {
            const v = Number(body);
            setStyle({
              color, rgb, bold, italic, heightScale, heightAbs,
              widthFactor: v > 0 ? v / 100 : undefined,
            });
          }
          i = end; continue;
        }
      }
      if ("LlOoKk".includes(n)) { i++; continue; } // underline / overline / strike toggles (no terminator)
      if (n === "N") { buf += "\n"; i++; continue; }
      // Unknown escape: drop the backslash, keep the character.
      buf += n; i++; continue;
    }
    if (ch === "{" || ch === "}") continue;
    if (ch === "%" && s[i + 1] === "%") {
      const k = s[i + 2];
      if (k === "%") { buf += "%"; i += 2; continue; }
      if (k !== undefined) {
        const sym = SYMBOL[k.toLowerCase()];
        if (sym) { buf += sym; i += 2; continue; }
        // %%u / %%o are toggles: they change the run's style and print nothing.
        if (k === "u" || k === "U") { setStyle({ ...styleOf(), underline: !underline }); i += 2; continue; }
        if (k === "o" || k === "O") { setStyle({ ...styleOf(), overline: !overline }); i += 2; continue; }
        if (k === "k" || k === "K") { i += 2; continue; }
        const m = /^\d{3}/.exec(s.slice(i + 2));
        if (m) { buf += String.fromCharCode(parseInt(m[0], 10)); i += 4; continue; }
      }
    }
    if (ch === "\r") continue;
    buf += ch;
  }
  flush();
  return runs;
}

/**
 * Structured fields a reader should attach to the flattened TEXT built from an MTEXT:
 * the column wrap, the line-spacing factor and the styled runs. Widths/factors that are
 * missing or meaningless are simply omitted, so callers can pass candidates straight through.
 */
export function mtextExtras(
  src: string,
  width?: unknown,
  spacing?: unknown,
): { wrapWidth?: number; lineSpacing?: number; runs?: MTextRunStyle[] } {
  const runs = mtextRuns(src);
  const styled = runs.length > 1 || runs.some((r) => r.color != null || r.rgb != null || r.bold || r.italic);
  const w = typeof width === "number" ? width : Number(width);
  const sp = typeof spacing === "number" ? spacing : Number(spacing);
  return {
    ...(Number.isFinite(w) && w > 0 ? { wrapWidth: w } : {}),
    ...(Number.isFinite(sp) && sp > 0 && Math.abs(sp - 1) > 1e-9 ? { lineSpacing: sp } : {}),
    ...(styled ? { runs } : {}),
  };
}

/**
 * Paragraph codes of a raw string as line breaks: `\P` and `\N` end a line, `\\` is a
 * literal backslash. A note typed in the editor keeps its codes exactly as written
 * (the DXF writer puts `\P` back for every newline), so whoever draws it has to break
 * the line rather than print the code. Anything else is left alone.
 */
export function mtextLineBreaks(src: string): string {
  const s = String(src ?? "");
  if (!s.includes("\\")) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch !== "\\") { out += ch; continue; }
    const n = s[i + 1];
    if (n === "P" || n === "N") { out += "\n"; i++; continue; }
    if (n === "\\") { out += "\\"; i++; continue; }
    out += ch;
  }
  return out;
}

export function cleanText(src: string): string {
  const joined = mtextRuns(src).map((r) => r.text).join("");
  return joined.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]+/g, "\n").trim();
}

/**
 * Runs of a plain (single-line) string with AutoCAD's `%%` control codes
 * decoded: `%%c` diameter, `%%d` degree, `%%p` plus/minus, `%%%` a literal
 * percent, `%%nnn` a character by code, and the `%%u` / `%%o` underline and
 * overline toggles, which become run state instead of letters.
 *
 * A value with no `%%` comes back as the one run it already was, so the
 * common case costs nothing. The stored entity keeps its codes: this decodes
 * for the screen, the measurer and the hit test, never for the file.
 */
export function percentRuns(src: string): MTextRunStyle[] {
  const s = String(src ?? "");
  if (!s.includes("%%")) return s ? [{ text: s }] : [];
  const runs: MTextRunStyle[] = [];
  let buf = "";
  let underline = false, overline = false;
  const flush = () => {
    if (!buf) return;
    runs.push({ text: buf, ...(underline ? { underline: true } : {}), ...(overline ? { overline: true } : {}) });
    buf = "";
  };
  const toggle = (next: { underline: boolean; overline: boolean }) => {
    if (next.underline === underline && next.overline === overline) return;
    flush();
    underline = next.underline;
    overline = next.overline;
  };
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "%" && s[i + 1] === "%") {
      const k = s[i + 2];
      if (k === "%") { buf += "%"; i += 2; continue; }
      if (k !== undefined) {
        const sym = SYMBOL[k.toLowerCase()];
        if (sym) { buf += sym; i += 2; continue; }
        if (k === "u" || k === "U") { toggle({ underline: !underline, overline }); i += 2; continue; }
        if (k === "o" || k === "O") { toggle({ underline, overline: !overline }); i += 2; continue; }
        if (k === "k" || k === "K") { i += 2; continue; }
        const m = /^\d{3}/.exec(s.slice(i + 2));
        if (m) { buf += String.fromCharCode(parseInt(m[0], 10)); i += 4; continue; }
      }
    }
    buf += s[i];
  }
  flush();
  return runs;
}

/** Visual lines of a cleaned text value. */
export function textLines(value: string): string[] {
  return String(value ?? "").split("\n");
}

/** First inline font code `\\fName|b1|i1|...;` of an MTEXT string (font family + bold/italic), if any. */
export function mtextFont(src: string): { font?: string; bold?: boolean; italic?: boolean } {
  const m = /\\[fF]([^|;\\]+)((?:\|[a-z]-?\d+)*);/.exec(String(src ?? ""));
  if (!m) return {};
  const flag = (k: string) => new RegExp("\\|" + k + "(-?\\d+)").exec(m[2])?.[1];
  return { font: m[1].trim(), bold: flag("b") === "1" || undefined, italic: flag("i") === "1" || undefined };
}

/** Inline width factor `\\W0.8;` (first occurrence) of an MTEXT string. */
export function mtextWidthFactor(src: string): number | undefined {
  const m = /\\W(\d*\.?\d+);/.exec(String(src ?? ""));
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > 0 ? v : undefined;
}

/**
 * First inline colour of an MTEXT string:
 * `\\C<aci>;` (ACI 1-255) or `\\c<truecolour>;` (0xRRGGBB decimal, writers
 * sometimes set the high bookkeeping byte — masked off). BYLAYER/BYBLOCK
 * special values are ignored so the entity keeps inheriting properly.
 */
export function mtextColor(src: string): { color?: number; rgb?: number } {
  const s = String(src ?? "");
  const mC = /\\C(\d+);/.exec(s);
  if (mC) {
    const v = Number(mC[1]);
    if (v >= 1 && v <= 255) return { color: v };
  }
  const mc = /\\c(\d+);/.exec(s);
  if (mc) {
    const v = Number(mc[1]);
    if (v > 255) return { rgb: v & 0xffffff };
    if (v >= 1 && v <= 255) return { color: v };
  }
  return {};
}
