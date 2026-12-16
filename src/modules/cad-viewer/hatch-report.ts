/**
 * What a selected hatch is, in the words the HATCHEDIT prompt prints.
 *
 * A hatch used to answer nothing: `HATCHEDIT` with hatches selected applied
 * whatever pattern the palette last held, so a user who selected a hatch to
 * look at it lost the pattern they wanted to keep. The command now reports
 * instead of overwriting, and this module decides what that report says so the
 * command line, the palette entry and the tests cannot drift apart.
 *
 * A report is never a half-truth: several hatches that differ are all named,
 * not just the first one.
 */

/** The facts a report needs, taken from the polyline's hatch record. */
export interface HatchFacts {
  pattern?: string;
  scale?: number;
  angle?: number;
  solid?: boolean;
  gradient?: boolean;
  /** Gradient style name, when the fill is a gradient. */
  gradientName?: string;
  wipeout?: boolean;
}

const DEG = "°";

/** One hatch, in the terms the HATCH command uses. */
export function hatchLabel(h: HatchFacts): string {
  if (h.wipeout) return "wipeout";
  if (h.gradient) return h.gradientName ? `gradient ${h.gradientName}` : "gradient";
  if (h.solid || !h.pattern || h.pattern.toUpperCase() === "SOLID") return "solid";
  return `${h.pattern} scale ${h.scale ?? 1} angle ${h.angle ?? 0}${DEG}`;
}

const unique = <T,>(list: T[]): T[] => list.filter((v, i) => list.indexOf(v) === i);

const joinAnd = (parts: string[]): string =>
  parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

/**
 * The report for one or more selected hatches.
 *
 * Same hatch throughout: the count and its description.
 * Different patterns: every pattern is named ("2 hatches, ANSI31 and ANSI37"),
 * which is what the user needs to see before deciding what to change.
 * Same pattern, different scale or angle: the full descriptions, because the
 * pattern name alone would hide the difference.
 */
export function describeHatches(list: HatchFacts[]): string {
  if (!list.length) return "no hatches selected";
  const n = list.length;
  const labels = list.map(hatchLabel);
  const distinct = unique(labels);
  const many = n === 1 ? "hatch" : "hatches";
  if (distinct.length === 1) return `${n} ${many} — ${distinct[0]}`;

  const patterns = list.map((h) => (h.solid || !h.pattern || h.wipeout || h.gradient ? null : h.pattern));
  const named = patterns.every((p): p is string => !!p) && unique(patterns).length === n;
  if (named && n <= 4) return `${n} hatches, ${joinAnd(patterns as string[])}`;

  // Mixed kinds, or the same pattern at different settings: say each one.
  const shown = distinct.slice(0, 4);
  const rest = distinct.length - shown.length;
  return `${n} hatches — ${shown.join("; ")}${rest > 0 ? `; and ${rest} more` : ""}`;
}

/** The sentence HATCHEDIT prints when it is asked to report rather than change. */
export function hatchReportLine(list: HatchFacts[]): string {
  return `HATCHEDIT: ${describeHatches(list)}. Nothing changed — HATCHEDIT <pattern> [scale] [angle] or HATCHEDIT APPLY changes them, HATCHEDIT REMOVE strips them.`;
}
