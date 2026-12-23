/**
 * The QSELECT / SELECTSIMILAR summary line.
 *
 * A locked layer keeps its entities out of the selection (parity A3: locked
 * layers stay visible and rendered but are never selectable), so the number the
 * command applied is smaller than the number of entities it matched. Reporting
 * the matched count next to a selection panel that shows the applied count made
 * the app contradict itself: on the RCP's Layout1 it said 76,738 selected while
 * the panel and the selection held 76,678, and the 60 missing were one locked
 * layer's title-block lines. The summary reports what was selected and names
 * what a locked layer kept out.
 */
export function selectionSummary(prefix: string, selected: number, skipped: number): string {
  const head = `${prefix}: ${selected} object(s) selected.`;
  return skipped > 0 ? `${head} ${skipped} on locked layers are not selectable.` : head;
}
