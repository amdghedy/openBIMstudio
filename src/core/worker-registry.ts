/**
 * Dedicated-worker registry (Phase 3 item 4 + 5).
 *
 * Every dedicated worker the app spawns (clash detection, DWG reader, solid
 * reader) registers here so the app can answer three questions it could not
 * answer before:
 *
 *   - how many workers are alive right now, and which one is busy;
 *   - which ones have been idle long enough to be worth terminating;
 *   - release them on demand (the Performance panel's button).
 *
 * Terminating an idle worker is safe: every client in this app respawns its
 * worker on the next request, so the only cost is a cold start on the next
 * run, paid back by the geometry copies and wasm heaps the idle worker was
 * holding. This module owns bookkeeping only; it never spawns anything and
 * never imports a client, so it stays dependency-free and testable in Node.
 */

export type WorkerKind = "clash" | "dwg-reader" | "solid-reader" | "other";

export interface WorkerInfo {
  id: string;
  kind: WorkerKind;
  label: string;
  /** Epoch ms when the worker was spawned. */
  spawnedAt: number;
  /** Epoch ms of the last request or reply through this worker. */
  lastUsedAt: number;
  busy: boolean;
  idleMs: number;
}

interface Entry {
  id: string;
  kind: WorkerKind;
  label: string;
  terminate: () => void;
  spawnedAt: number;
  lastUsedAt: number;
  busy: boolean;
}

/** A worker idle for this long is a candidate for release. */
export const WORKER_IDLE_TIMEOUT_MS = 120_000;
/** How often the background sweeper looks for idle workers. */
export const WORKER_SWEEP_INTERVAL_MS = 30_000;

const entries = new Map<string, Entry>();
let nextId = 0;
let sweepTimer: ReturnType<typeof setInterval> | null = null;
let sweepIdleMs = WORKER_IDLE_TIMEOUT_MS;
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) {
    try { fn(); } catch { /* a listener must never break bookkeeping */ }
  }
}

/** Subscribe to registry changes (used by the Performance panel). */
export function onWorkersChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Register a worker. Returns the registry id; keep it so the client can
 * touch/unregister the entry it owns. `terminate` is the client's own
 * teardown, so a release goes through exactly the same path as a crash.
 */
export function registerWorker(
  kind: WorkerKind,
  label: string,
  terminate: () => void,
  now: number = Date.now(),
): string {
  const id = `${kind}-${++nextId}`;
  entries.set(id, { id, kind, label, terminate, spawnedAt: now, lastUsedAt: now, busy: false });
  notify();
  return id;
}

/** Drop an entry without terminating (the client already terminated it). */
export function unregisterWorker(id: string): void {
  if (entries.delete(id)) notify();
}

/** Mark a worker as recently used. */
export function touchWorker(id: string, now: number = Date.now()): void {
  const e = entries.get(id);
  if (!e) return;
  e.lastUsedAt = now;
}

/** Mark a worker busy (a request is in flight) or idle again. */
export function setWorkerBusy(id: string, busy: boolean, now: number = Date.now()): void {
  const e = entries.get(id);
  if (!e) return;
  e.busy = busy;
  e.lastUsedAt = now;
  notify();
}

export function listWorkers(now: number = Date.now()): WorkerInfo[] {
  return [...entries.values()].map((e) => ({
    id: e.id,
    kind: e.kind,
    label: e.label,
    spawnedAt: e.spawnedAt,
    lastUsedAt: e.lastUsedAt,
    busy: e.busy,
    idleMs: Math.max(0, now - e.lastUsedAt),
  }));
}

export function workerCount(): number {
  return entries.size;
}

/** Terminate one worker through its own teardown path. */
export function releaseWorker(id: string): boolean {
  const e = entries.get(id);
  if (!e) return false;
  entries.delete(id);
  try { e.terminate(); } catch { /* already gone */ }
  notify();
  return true;
}

/**
 * Release every worker that has been idle for at least `idleMs` and has no
 * request in flight. Returns the ids that were released.
 */
export function releaseIdleWorkers(
  idleMs: number = sweepIdleMs,
  now: number = Date.now(),
): string[] {
  const released: string[] = [];
  for (const e of [...entries.values()]) {
    if (e.busy) continue;
    if (now - e.lastUsedAt < idleMs) continue;
    if (releaseWorker(e.id)) released.push(e.id);
  }
  return released;
}

/** Release everything, busy or not (used on teardown and by the panel). */
export function releaseAllWorkers(): string[] {
  const released = [...entries.keys()];
  for (const id of released) releaseWorker(id);
  return released;
}

/**
 * Start the background sweeper that releases idle workers. Idempotent; safe
 * to call from app boot. Returns the sweep interval actually in use.
 */
export function startWorkerIdleSweeper(
  intervalMs: number = WORKER_SWEEP_INTERVAL_MS,
  idleMs: number = WORKER_IDLE_TIMEOUT_MS,
): number {
  sweepIdleMs = idleMs;
  if (sweepTimer) return intervalMs;
  if (typeof setInterval !== "function") return intervalMs;
  sweepTimer = setInterval(() => {
    const released = releaseIdleWorkers(sweepIdleMs);
    if (released.length) {
      console.log(`[workers] released ${released.length} idle worker(s): ${released.join(", ")}`);
    }
  }, intervalMs);
  // Never hold a Node process (tests, SSR) open because of the sweeper.
  const t = sweepTimer as unknown as { unref?: () => void };
  if (typeof t.unref === "function") t.unref();
  return intervalMs;
}

export function stopWorkerIdleSweeper(): void {
  if (sweepTimer) clearInterval(sweepTimer);
  sweepTimer = null;
}

export function isWorkerIdleSweeperRunning(): boolean {
  return sweepTimer !== null;
}

/** Test-only: clear every entry and the sweeper. */
export function __resetWorkerRegistry(): void {
  stopWorkerIdleSweeper();
  entries.clear();
  listeners.clear();
  nextId = 0;
  sweepIdleMs = WORKER_IDLE_TIMEOUT_MS;
}
