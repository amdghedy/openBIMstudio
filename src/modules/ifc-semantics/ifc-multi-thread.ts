/**
 * Multi-threaded web-ifc: when it may run, and how its pthread workers find
 * the right script.
 *
 * web-ifc only takes its multi-thread path when `self.crossOriginIsolated` is
 * true (COOP: same-origin plus COEP: require-corp or credentialless) and the
 * caller does not force single thread. Even then it spawns its pthread
 * workers with `new Worker(_scriptName, { name: "em-pthread" })`, where
 * `_scriptName` is `document.currentScript?.src` in a page and
 * `self.location.href` in a worker. Under Vite/ESM both resolve to the wrong
 * script — the app's own bundle, or `undefined` — so the pool never comes up.
 * That is why the importer forced single thread everywhere.
 *
 * The classic-script build committed at `public/web-ifc/web-ifc-api-iife.js`
 * boots the multi-thread module by itself when it is loaded in a worker named
 * "em-pthread", so pointing those workers at it is enough.
 */

/** Option id the settings UI exposes; the conversion worker gets the value per job. */
export const MT_OPTION_ID = "ifc.multiThread";

/** Classic-script web-ifc build, committed under public/web-ifc/. */
const PTHREAD_SCRIPT = "/web-ifc/web-ifc-api-iife.js";

/** How long a multi-thread init may take before the import gives up on it. */
export const MT_INIT_TIMEOUT_MS = 20000;

/**
 * Smallest file worth the multi-thread start-up.
 *
 * Measured on a preview deployment (2 cores, cold cache): bringing the thread
 * pool up costs about 11 s — two pthread workers each parse the 6 MB
 * classic-script build before the pool answers. A conversion has to be long
 * enough for that to disappear into the noise, so the thread pool is only
 * asked for on models this size and up. Below it the single-thread path is
 * the faster one, which is why the switch alone is not enough.
 */
export const MT_MIN_BYTES = 20 * 1024 * 1024;

/** Absolute URL of the script web-ifc's pthread workers have to load. */
export function pthreadScriptUrl(): string {
  try {
    return new URL(PTHREAD_SCRIPT, (self as any).location.href).href;
  } catch {
    return PTHREAD_SCRIPT;
  }
}

/**
 * Can this browser run web-ifc's multi-thread build at all?
 *
 * Isolation is what makes SharedArrayBuffer available; a one-core machine
 * gains nothing from a thread pool, so it stays on the single-thread path.
 */
export function multiThreadCapable(): boolean {
  const g: any = typeof self !== "undefined" ? self : null;
  if (!g || !g.crossOriginIsolated) return false;
  const cores = typeof navigator !== "undefined" ? Number(navigator.hardwareConcurrency) || 1 : 1;
  return cores > 1;
}

/**
 * Redirect web-ifc's pthread workers to the classic-script build. Returns a
 * function that puts the original `Worker` back.
 */
export function installPthreadScript(): () => void {
  const g: any = typeof self !== "undefined" ? self : null;
  if (!g || typeof g.Worker !== "function") return () => {};
  const Original = g.Worker;
  const url = pthreadScriptUrl();
  const Redirected = class extends Original {
    constructor(target: any, options?: any) {
      const name = options && typeof options.name === "string" ? options.name : "";
      super(name.startsWith("em-pthread") ? url : target, options);
    }
  };
  g.Worker = Redirected;
  return () => {
    try {
      g.Worker = Original;
    } catch {
      /* */
    }
  };
}
