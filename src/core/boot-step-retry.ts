/**
 * One retry for a boot step whose lazy chunk did not arrive.
 *
 * A boot step is usually `async () => (await import("./some/module")).setupX()`.
 * When that chunk's fetch fails — a deploy replacing the build under an open
 * tab, a service-worker takeover, a dropped connection — the import REJECTS and
 * the step dies on a module-load failure that says nothing about the module's
 * own code. The browser does not remember a rejected dynamic import, so running
 * the step again re-fetches the chunk and usually succeeds.
 *
 * An empty chunk body is the one shape this cannot heal by itself: an empty
 * script parses as a module with no exports, so the import RESOLVES with an
 * empty namespace and the browser keeps it for that URL for the life of the
 * page. public/sw.js refuses to serve or cache a zero-byte script, so that case
 * reaches here as a rejection too.
 */
import { isModuleLoadFailure } from "./module-load-failure";

/** The part of a boot-step result this decision needs. */
export interface StepAttempt {
  ok: boolean;
  rawError?: unknown;
}

/** Wait before the single retry: long enough for a takeover or a blip to settle. */
export const MODULE_RETRY_DELAY_MS = 300;

/**
 * Run one boot step; if it failed because a lazy chunk did not arrive, wait and
 * run it once more. A real fault is never retried, so its stack and its one
 * error surface stay exactly as they were.
 */
export async function runStepWithModuleRetry<T extends StepAttempt>(
  run: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  delayMs: number = MODULE_RETRY_DELAY_MS,
): Promise<T> {
  const first = await run();
  if (first.ok || !isModuleLoadFailure(first.rawError)) return first;
  await wait(delayMs);
  return run();
}
