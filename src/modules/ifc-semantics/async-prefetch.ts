/**
 * One-item lookahead for an async iterable.
 *
 * The split import path assembles a part on the main thread, converts it in a
 * worker, links the result, and only then starts assembling the next part. The
 * worker is busy for the whole conversion while the main thread sits idle, so
 * that split time is added to the import instead of overlapping with it.
 *
 * `prefetch()` asks the producer for the next item as soon as the consumer
 * receives the current one, so the consumer's own work (here: converting and
 * linking a part) runs while the producer works on what comes next. Order is
 * unchanged and nothing is dropped: the pending pull is awaited on the next
 * iteration.
 */
export async function* prefetch<T>(source: AsyncIterable<T>): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  let pending: Promise<IteratorResult<T>> | null = null;
  const pull = (): Promise<IteratorResult<T>> => {
    const p = it.next();
    // A rejection can land while the consumer is busy with the current item.
    // Handle it here so it is never an unhandled rejection; the next
    // iteration re-awaits the same promise and throws it to the consumer.
    p.catch(() => { /* re-thrown on the next next() */ });
    return p;
  };
  try {
    pending = pull();
    for (;;) {
      const r = await pending;
      pending = null;
      if (r.done) return;
      // Start the next item before handing this one over.
      pending = pull();
      yield r.value;
    }
  } finally {
    // The consumer stopped early (cancel, error, break): stop the producer too.
    const leftover = pending;
    pending = null;
    if (leftover) leftover.catch(() => { /* the consumer is gone */ });
    try { await it.return?.(undefined); } catch { /* producer already finished */ }
  }
}
