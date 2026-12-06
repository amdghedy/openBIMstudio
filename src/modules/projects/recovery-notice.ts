/**
 * Should the recovery banner appear?
 *
 * The banner exists to tell someone their unsaved work came back. A replay that
 * changed nothing is not news, and it happens after a perfectly clean save: a
 * save appends its own journal entry, and the next boot replays that entry only
 * to discover the primary record already holds the same state. Showing
 * "Previous session ended without a clean save" then is a false alarm, and a
 * banner that cries wolf is how people learn to dismiss the one that matters.
 *
 * Kept in its own dependency-free module so the decision is unit-testable
 * without a browser (journal-recovery.ts pulls in the whole project store).
 */

/** The parts of a recovery summary the banner decision reads. */
export interface RecoveryNoticeInput {
  status: string;
  /** Recovery itself failed (the restore write did not land). */
  error?: string;
  /** The document was actually rewritten from the journal. */
  restored: boolean;
  snapshotCorrupt: boolean;
  seqGaps: unknown[];
  quarantined: unknown[];
  unreplayed: unknown[];
}

/**
 * Announced when the replay restored the document, when anything was
 * quarantined, could not be replayed or is missing from the sequence, when the
 * checkpoint snapshot was corrupt, when the project was deleted before the
 * crash, or when recovery failed. Not announced when the primary record was
 * already current and the replay had nothing to do.
 */
export function isRecoveryWorthAnnouncing(summary: RecoveryNoticeInput): boolean {
  if (summary.status === "deleted") return true;
  if (summary.error) return true;
  if (summary.restored) return true;
  if (summary.snapshotCorrupt) return true;
  if (summary.seqGaps.length || summary.quarantined.length || summary.unreplayed.length) return true;
  return false;
}
