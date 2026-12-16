/**
 * -DIMSTYLE typed in pieces.
 *
 * The documented command-line form is one line:
 *   DIMSTYLE ? | DIMSTYLE <style> | DIMSTYLE SET <style> <field> <value>
 * Typing at speed splits it: "DIMSTYLE" goes in on its own, which opens the
 * manager, and the rest of the line arrives afterwards where it used to land as
 * an unknown command. These helpers keep the prompt open after a bare DIMSTYLE
 * and put the pieces back together, and they release any line that is really
 * the next command instead of eating it.
 */

export type DimStyleStep =
  /** Not part of a DIMSTYLE line: the caller runs it as typed. */
  | { kind: "idle" }
  /** Absorbed; the prompt is still owed these arguments. */
  | { kind: "owe"; args: string[]; prompt: string }
  /** Complete; hand `args` to dimStyleCmd. */
  | { kind: "run"; args: string[] };

export interface DimStyleFacts {
  /** the token is a known drawing-workspace command */
  isCommand: (token: string) => boolean;
  /** a dimension style with this name exists */
  hasStyle: (name: string) => boolean;
}

/** A guard against one pasted block being swallowed argument by argument. */
const MAX_ARGS = 16;

const split = (line: string): string[] => line.trim().split(/\s+/).filter(Boolean);

/** Is this argument list a complete -DIMSTYLE form? */
export function dimStyleArgsStep(args: string[]): DimStyleStep {
  const head = (args[0] ?? "").toUpperCase();
  if (head !== "SET") return { kind: "run", args };
  if (args.length >= 4) return { kind: "run", args };
  const name = args[1] ?? "";
  const owed =
    args.length <= 1 ? "<style> <field> <value>"
      : args.length === 2 ? "<field> <value>"
        : "<value>";
  return { kind: "owe", args, prompt: `DIMSTYLE SET${name ? ` ${name}` : ""}: ${owed}:` };
}

/**
 * One typed line against the prompt. `pending` is null when no prompt is open,
 * and the arguments already owed (possibly none) when it is.
 */
export function stepDimStyle(pending: string[] | null, line: string, facts: DimStyleFacts): DimStyleStep {
  const tokens = split(line);
  if (!tokens.length) return { kind: "idle" };
  const head = tokens[0].toUpperCase();
  const startsForm = head === "SET" || head === "?";
  const nothingOwed = pending === null || pending.length === 0;
  // A line that starts another command is never this prompt's: release it.
  if (!startsForm && facts.isCommand(head)) return { kind: "idle" };
  if (nothingOwed && !startsForm) {
    // With nothing owed, only an existing style name continues the prompt.
    return tokens.length === 1 && facts.hasStyle(tokens[0])
      ? { kind: "run", args: tokens }
      : { kind: "idle" };
  }
  const merged = [...(pending ?? []), ...tokens];
  if (merged.length > MAX_ARGS) return { kind: "idle" };
  return dimStyleArgsStep(merged);
}
