/**
 * Boot runner — the single authority for executing named startup steps.
 *
 * `main.ts` previously ran ~90 `step(name, fn)` calls through a local
 * try/catch that only wrote to the console and an error overlay. Those steps
 * were invisible to the Startup-health layer: not tracked, not timed, not
 * retryable, and `bootHealth.finalize()` was claimed by whichever side
 * module happened to finish first — "boot complete" was reported while most
 * of the real chain was still running.
 *
 * This stepper keeps the exact call-site shape (`await step("name", fn)`)
 * but routes every step through the real boot-health implementation:
 *
 *   • tracked + timed in `bootHealth` (visible in the Startup health panel)
 *   • the original runner is registered so failed steps can be retried
 *   • failures reach the UI surface once, with the original error object
 *     (stack preserved via `rawError`, not just the message)
 *   • `finalize()` is owned by the end of the boot chain — one authoritative
 *     "boot finished" event, idempotent, after every step has reported
 */

import { bootHealth, trackedBootStep } from "./boot-health";

export interface BootStepperOptions {
  /**
   * UI surface for a failed step (overlay / toast). Receives a human title
   * and the ORIGINAL thrown value — not a re-wrapped copy.
   */
  onStepError?: (title: string, err: unknown) => void;
  /** Line logger; defaults to console.log (keeps the legacy prefix). */
  log?: (line: string) => void;
}

export interface BootFinalizeInfo {
  /** True when no boot step's latest outcome is a failure. */
  ok: boolean;
  /** Names of steps whose latest outcome failed. */
  failed: string[];
  /** Sum of the latest duration per step, in ms. */
  totalMs: number;
  /** Number of distinct steps recorded. */
  steps: number;
}

export interface BootStepper {
  /**
   * Run one named boot step. Never throws — a failure is recorded in
   * bootHealth, reported to `onStepError`, and resolves to `false`.
   */
  step(name: string, fn: () => unknown | Promise<unknown>): Promise<boolean>;
  /**
   * Mark boot complete. Idempotent: repeated calls while no new step results
   * arrived do not re-emit. Returns the final summary.
   */
  finalize(): BootFinalizeInfo;
}

/** A failed lazy chunk (network blip, deploy swap) as browsers word it. */
export function isChunkLoadError(message: string): boolean {
  return /dynamically imported module|Importing a module script failed|error loading dynamically|Failed to fetch|Load failed|NetworkError/i.test(message);
}

/** Pauses between in-step chunk retries, then between background recovery passes. */
const CHUNK_RETRY_DELAYS_MS = [400, 1500];
const RECOVERY_DELAYS_MS = [3000, 9000];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createBootStepper(options: BootStepperOptions = {}): BootStepper {
  const log = options.log ?? ((line: string) => console.log(line));

  function step(name: string, fn: () => unknown | Promise<unknown>): Promise<boolean> {
    // Register the ORIGINAL runner first so the Startup health panel's
    // retry button re-executes the same work.
    trackedBootStep(name, fn);
    const t0 = Date.now();
    // A chunk that fails to load is retried before the step is written off:
    // a transient network hiccup must not disable the step (or its dependents).
    const withChunkRetry = async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await fn();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (attempt >= CHUNK_RETRY_DELAYS_MS.length || !isChunkLoadError(msg)) throw err;
          await sleep(CHUNK_RETRY_DELAYS_MS[attempt]);
        }
      }
    };
    return bootHealth
      .runStep(name, withChunkRetry)
      .then((result) => {
        if (result.ok) {
          log(`[TOC boot] ✓ ${name} (${result.ms}ms${result.retried ? ", retried" : ""})`);
          return true;
        }
        log(`[TOC boot] ✗ ${name} (${Date.now() - t0}ms)`);
        options.onStepError?.(
          `Step failed: ${name} (viewer continues without it)`,
          result.rawError ?? new Error(result.error ?? "boot step failed"),
        );
        return false;
      });
  }

  let recovering = false;
  /** Failed steps get background retries; the red chip goes away by itself
   *  once they pass (the chip hides when no step's latest outcome failed). */
  async function recover(): Promise<void> {
    if (recovering) return;
    recovering = true;
    try {
      for (const delay of RECOVERY_DELAYS_MS) {
        await sleep(delay);
        await bootHealth.retryFailed();
        if (bootHealth.status().ok) break;
      }
    } finally {
      recovering = false;
    }
  }

  function finalize(): BootFinalizeInfo {
    const status = bootHealth.finalize();
    if (!status.ok) void recover();
    return {
      ok: status.ok,
      failed: status.failed,
      totalMs: status.totalMs,
      steps: status.steps.length,
    };
  }

  return { step, finalize };
}
