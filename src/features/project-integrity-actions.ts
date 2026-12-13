/**
 * Which ways out of a checksum-mismatch refusal are offered.
 *
 * Pure and separate from the dialog so the rule can be tested without a DOM:
 * a verified checkpoint is offered only when one exists. It is absent, never a
 * greyed-out button, because a dead option teaches the user the feature is
 * broken; when there is no checkpoint the export leads instead.
 */
export type IntegrityRecoveryAction = "restore" | "export" | "dismiss";

export function offeredIntegrityRecoveryActions(
  checkpoint: { at: number; elementCount: number } | null | undefined,
): IntegrityRecoveryAction[] {
  return checkpoint ? ["restore", "export", "dismiss"] : ["export", "dismiss"];
}
