/**
 * Single-writer save queue.
 *
 * A save that arrives while a write is in flight used to be answered with the
 * in-flight promise and then dropped. The running write had already
 * snapshotted the document, so whatever changed since never reached the store:
 * no projectOps journal row for it, and the stored document stays one edit
 * behind while saveProject() reports success. The recovery checkpoint specs
 * catch this as "Expected > 2, Received 2" on the journal row count.
 *
 * This queue keeps the single-writer guarantee — there is never more than one
 * write in flight — and coalesces any number of saves that arrive during a
 * write into exactly one follow-up write that starts when the current one
 * settles. The last state always wins.
 */
export interface SaveQueue {
  /**
   * Queue a write. Resolves when the write that carries this request has
   * finished: the in-flight one for the first caller, the coalesced follow-up
   * for everyone who arrives while it runs.
   */
  run(task: () => Promise<void>): Promise<void>;
  /** True while a write is running. */
  readonly inFlight: boolean;
  /** True while a coalesced follow-up is waiting for the running write. */
  readonly pending: boolean;
}

export function createSaveQueue(): SaveQueue {
  let inFlight: Promise<void> | undefined;
  let followUp: Promise<void> | undefined;

  const queue: SaveQueue = {
    run(task) {
      if (inFlight) {
        // Coalesce: the first save that arrives during a write owes one
        // follow-up write; every save after it shares that same follow-up.
        if (!followUp) {
          followUp = inFlight
            // A failed write must not cancel the follow-up: it is the one that
            // carries the newer state.
            .catch(() => undefined)
            .then(() => {
              followUp = undefined;
              return queue.run(task);
            });
        }
        return followUp;
      }
      // The task runs on a microtask, so a save-state listener that re-enters
      // saveProject synchronously still sees this write as in flight.
      const flight = Promise.resolve()
        .then(task)
        .finally(() => {
          inFlight = undefined;
        });
      inFlight = flight;
      return flight;
    },
    get inFlight() {
      return inFlight !== undefined;
    },
    get pending() {
      return followUp !== undefined;
    },
  };
  return queue;
}
