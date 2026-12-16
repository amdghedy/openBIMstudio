import { dimArrowEnds, type DimStyle } from "./dimension-system";

/**
 * Dimension variables typed on their own, the way AutoCAD takes them.
 *
 * `DIMSTYLE SET <style> <field> <value>` edits one field, but a user works the
 * other way round: they type `DIMBLK` to ask what the arrowheads are and
 * `DIMBLK DOT` to change them. Both forms print the same words as the
 * DIMSTYLE SET confirmation, because both are built from the same field list -
 * one place decides what a field is called and how its value reads.
 */

/** One field of a style, in the order DIMSTYLE SET prints it. */
export interface DimStyleField {
  /** The DIMSTYLE SET field name (what the command line accepts). */
  field: string;
  /** What the field is called in a report. */
  label: string;
  /** How the value reads in a report. */
  value: (st: DimStyle) => string;
  /** The value a bare assignment carries, or null when the field is not a simple value. */
  assign: (raw: string, st: DimStyle) => string | null;
}

/** An arrowhead form spelled the way DIMSTYLE SET ARROW spells it. */
const arrowForm = (raw: string): string =>
  raw.trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/^-/, "");

const num = (v: string): number | null => {
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/**
 * Every field a style carries, in the order the DIMSTYLE SET confirmation
 * prints them. The variables map below points at these entries, so a report
 * and the SET confirmation can never say different things about one field.
 */
export const DIM_STYLE_FIELDS: DimStyleField[] = [
  { field: "TH", label: "text", value: (st) => String(st.textHeight), assign: (raw) => { const n = num(raw); return n != null && n > 0 ? String(n) : null; } },
  { field: "AR", label: "tick", value: (st) => String(st.arrowSize), assign: (raw) => { const n = num(raw); return n != null && n >= 0 ? String(n) : null; } },
  { field: "PR", label: "dec", value: (st) => String(st.precision), assign: (raw) => { const n = num(raw); return n != null && n >= 0 ? String(Math.min(8, Math.round(n))) : null; } },
  { field: "SUF", label: "suffix", value: (st) => `"${st.suffix}"`, assign: (raw) => raw },
  { field: "LF", label: "factor", value: (st) => String(st.linearScale), assign: (raw) => { const n = num(raw); return n != null && n > 0 ? String(n) : null; } },
  { field: "COLOR", label: "colour", value: (st) => (st.colorAci != null ? String(st.colorAci) : "bylayer"), assign: (raw) => { const t = raw.trim().toLowerCase(); if (t === "bylayer" || t === "byblock") return t; const n = num(raw); return n != null && n >= 0 && n <= 256 ? String(Math.round(n)) : null; } },
  { field: "ARROW", label: "heads", value: (st) => st.arrowType ?? "tick", assign: (raw) => arrowForm(raw) },
  { field: "AR1", label: "heads1", value: (st) => dimArrowEnds(st).first, assign: (raw) => arrowForm(raw) },
  { field: "AR2", label: "heads2", value: (st) => dimArrowEnds(st).second, assign: (raw) => arrowForm(raw) },
  { field: "SAH", label: "separate", value: (st) => (st.arrowSeparate ? "on" : "off"), assign: (raw) => {
    const t = raw.trim().toLowerCase();
    if (t === "1" || t === "on" || t === "yes") return "on";
    if (t === "0" || t === "off" || t === "no") return "off";
    return null;
  } },
  { field: "EXO", label: "exo", value: (st) => String(st.extOffset ?? 0), assign: (raw) => { const n = num(raw); return n != null && n >= 0 ? String(n) : null; } },
  { field: "EXE", label: "exe", value: (st) => String(st.extExtend ?? "auto"), assign: (raw) => { const n = num(raw); return n != null && n >= 0 ? String(n) : null; } },
  { field: "GAP", label: "gap", value: (st) => String(st.textGap ?? "auto"), assign: (raw) => { const n = num(raw); return n != null && n >= 0 ? String(n) : null; } },
];

/** The report of one field, in the words DIMSTYLE SET uses. */
export function fieldReport(st: DimStyle, field: DimStyleField): string {
  return `${st.name}: ${field.label} ${field.value(st)}`;
}

/**
 * Dimension variable -> the DIMSTYLE SET field it reports and sets.
 *
 * AutoCAD's own names, plus the short forms DIMSTYLE SET already accepts, so a
 * user can type either spelling and land on the same field.
 */
export const DIM_VARIABLES: Record<string, string> = {
  DIMTXT: "TH",
  DIMASZ: "AR",
  DIMDEC: "PR",
  DIMPOST: "SUF",
  DIMLFAC: "LF",
  DIMCLRD: "COLOR",
  DIMCOLOR: "COLOR",
  DIMBLK: "ARROW",
  DIMBLK1: "AR1",
  DIMBLK2: "AR2",
  DIMSAH: "SAH",
  DIMEXO: "EXO",
  DIMEXE: "EXE",
  DIMGAP: "GAP",
};

/** True when this command line names a dimension variable. */
export function dimVariableField(command: string): DimStyleField | null {
  const field = DIM_VARIABLES[command.trim().toUpperCase()];
  if (!field) return null;
  return DIM_STYLE_FIELDS.find((f) => f.field === field) ?? null;
}

/**
 * What a typed line does: report the field, set it, or nothing at all.
 *
 * No argument reports; an argument the field understands sets it; anything
 * else is rejected without changing the style.
 */
export type DimVariableStep =
  | { kind: "report"; text: string }
  | { kind: "set"; args: string[] }
  | { kind: "reject"; text: string };

export function stepDimVariable(
  command: string,
  args: string[],
  style: DimStyle | null,
): DimVariableStep | null {
  const field = dimVariableField(command);
  if (!field) return null;
  const name = command.trim().toUpperCase();
  if (!style) return { kind: "reject", text: `${name}: no drawing open.` };
  if (!args.length) return { kind: "report", text: fieldReport(style, field) };
  const value = field.assign(args.join(" "), style);
  if (value == null) {
    return { kind: "reject", text: `${name}: use a ${field.label} value DIMSTYLE SET ${field.field} accepts.` };
  }
  return { kind: "set", args: ["SET", style.name, field.field, value] };
}
