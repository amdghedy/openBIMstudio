/**
 * Which ways out of a checksum-mismatch refusal are offered.
 *
 * Pure and separate from the dialog so the rule can be tested without a DOM:
 * a verified checkpoint is offered only when one exists. It is absent, never a
 * greyed-out button, because a dead option teaches the user the feature is
 * broken; when there is no checkpoint the export leads instead. The read-only
 * quarantine open is always offered last, after the two ways that do not put
 * unverified data in front of the user as if it were his project.
 */
export type IntegrityRecoveryAction = "restore" | "export" | "quarantine" | "dismiss";

export function offeredIntegrityRecoveryActions(
  checkpoint: { at: number; elementCount: number } | null | undefined,
): IntegrityRecoveryAction[] {
  return checkpoint
    ? ["restore", "export", "quarantine", "dismiss"]
    : ["export", "quarantine", "dismiss"];
}

/**
 * Fill {name} placeholders in a translated label.
 *
 * `t()` returns the source key verbatim when the current locale has no entry,
 * and for the source language that key IS the English sentence with its
 * placeholders still in it. Trusting the catalogue to substitute left the
 * checkpoint button reading "saved {when}, {count} elements" on the deployed
 * build, so the values are filled here whatever the catalogue did.
 */
export function fillLabel(label: string, vars: Record<string, string | number>): string {
  let out = label;
  for (const [key, value] of Object.entries(vars)) out = out.split(`{${key}}`).join(String(value));
  return out;
}

/**
 * Fill {name} placeholders in a translated label.
 *
 * `t()` returns the source key verbatim when the current locale has no entry,
 * and for the source language that key IS the English sentence with its
 * placeholders still in it. Trusting the catalogue to substitute left the
 * checkpoint button reading "saved {when}, {count} elements" on the deployed
 * build, so the values are filled here whatever the catalogue did.
 */
export function fillLabel(label: string, vars: Record<string, string | number>): string {
  let out = label;
  for (const [key, value] of Object.entries(vars)) out = out.split(`{${key}}`).join(String(value));
  return out;
}
