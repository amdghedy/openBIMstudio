/**
 * When to write a changed project document.
 *
 * Measured on the deployed build (bench harness, save path only): one save of
 * an authored document takes ~4.0 s at 2,000 walls and ~8.1 s at 10,000 walls,
 * with a single main-thread block of 191 ms and 305 ms respectively. A fixed
 * 2 s autosave on a document that takes 8 s to write is not an autosave, it is
 * a continuous one, so the delay scales with the document and the save waits
 * for the user to finish what they are doing.
 *
 * Pure policy, no imports: the numbers and the rule are testable on their own.
 */

/** Delay for a small document: the exposure a reload inside it creates is
 *  covered by the crash marker. */
export const AUTOSAVE_ON_CHANGE_MS = 2_000;

/** Ceiling for a large document. 10 s keeps a 10k-element project from
 *  spending most of its time serializing, while the crash marker still covers
 *  the window. */
export const AUTOSAVE_ON_CHANGE_MAX_MS = 10_000;

/** At or below this many authored elements the floor applies. */
export const AUTOSAVE_SMALL_ELEMENTS = 2_000;

/** At or above this many authored elements the ceiling applies. */
export const AUTOSAVE_LARGE_ELEMENTS = 5_000;

/** How long to wait before looking again when the user is mid-edit. */
export const AUTOSAVE_RETRY_MS = 1_500;

/** Delay before writing a changed document, scaled by authored element count. */
export function autosaveOnChangeDelayMs(authoredElements: number): number {
  if (!Number.isFinite(authoredElements) || authoredElements <= AUTOSAVE_SMALL_ELEMENTS) {
    return AUTOSAVE_ON_CHANGE_MS;
  }
  if (authoredElements >= AUTOSAVE_LARGE_ELEMENTS) return AUTOSAVE_ON_CHANGE_MAX_MS;
  const t = (authoredElements - AUTOSAVE_SMALL_ELEMENTS) / (AUTOSAVE_LARGE_ELEMENTS - AUTOSAVE_SMALL_ELEMENTS);
  return Math.round(AUTOSAVE_ON_CHANGE_MS + t * (AUTOSAVE_ON_CHANGE_MAX_MS - AUTOSAVE_ON_CHANGE_MS));
}

/**
 * True when an autosave must wait: a draw or drag is in progress, so the
 * freeze would land in the middle of the user's work. `select` and an absent
 * tool are idle states.
 */
export function shouldDeferAutosave(activeTool: string | null | undefined): boolean {
  if (!activeTool) return false;
  return activeTool !== "select";
}
