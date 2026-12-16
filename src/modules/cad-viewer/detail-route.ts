/**
 * The one route that places the built-in detail components.
 *
 * The catalogue is a drawing-editor command (`DETAILCATALOG`), reachable
 * through `features.cadRun`. That hook only exists while a drawing is open, so
 * the ribbon button used to dead-end on a warning and the only route was the
 * palette row with an editor already open. This module is the route: seed the
 * open drawing, or open one and seed that.
 *
 * Everything it touches is injected, so the branch choice is testable without
 * a browser: the caller passes cadRun, the editor opener, the toast and a
 * scheduler.
 */

export type DetailPlacementOutcome = "placed" | "opened" | "failed";

export interface DetailPlacementDeps {
  /** Runs a drawing command through the live `features.cadRun` hook. It must
   *  look the hook up on every call: at the moment the button is clicked the
   *  hook does not exist yet, and it appears only once the editor is open. */
  cadRun: (line: string) => boolean;
  /** Opens a drawing so cadRun can exist. */
  openEditor: () => void;
  notify: (kind: "success" | "warn", message: string) => void;
  /** setTimeout-shaped; injected so a test can run it synchronously. */
  schedule: (fn: () => void, ms: number) => void;
  /** How many times to re-check after opening the editor (default 60). */
  maxTries?: number;
  /** Gap between re-checks, ms (default 150). */
  retryMs?: number;
}

export const DETAIL_COMMAND = "DETAILCATALOG";

/** Seed the catalogue in the open drawing, opening one first when needed. */
export function placeDetailCatalog(deps: DetailPlacementDeps): DetailPlacementOutcome {
  const { cadRun, openEditor, notify, schedule } = deps;
  const maxTries = deps.maxTries ?? 60;
  const retryMs = deps.retryMs ?? 150;

  if (cadRun(DETAIL_COMMAND)) {
    notify("success", "Detail components placed in the drawing");
    return "placed";
  }

  openEditor();
  let tries = 0;
  const seed = (): DetailPlacementOutcome => {
    if (deps.cadRun(DETAIL_COMMAND)) {
      notify("success", "Detail components placed in a new drawing");
      return "opened";
    }
    tries += 1;
    if (tries < maxTries) { schedule(seed, retryMs); return "opened"; }
    notify("warn", "Detail components: the drawing editor did not take the command");
    return "failed";
  };
  // The editor builds its shell and installs the cadRun hook asynchronously
  // (dynamic import + first paint), so the first re-check is deferred and the
  // budget is ~9 s at 150 ms - a slow first open on a cold build took longer
  // than the 3 s this started with.
  schedule(seed, deps.retryMs ?? 100);
  return "opened";
}
