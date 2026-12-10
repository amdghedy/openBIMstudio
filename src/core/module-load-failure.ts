/**
 * Module-load failures — the class of boot-step error that means "a lazy chunk
 * did not arrive", not "the app is broken".
 *
 * A boot step is usually `async () => (await import("./some/module")).setupX()`.
 * When that chunk is fetched from a stale cache, or a deploy replaces it under
 * an open tab, the import resolves to something without the export and the step
 * throws "TypeError: Cannot read properties of undefined (reading 'setupX')".
 * Seen live on the deployed site twice, under different step names
 * (open-audit, critical-workflow-pack-5), both times next to net::ERR_FAILED
 * chunk loads.
 *
 * The raw TypeError and its stack must not reach the user: the app already has
 * a designed message for this, and a one-time reload usually fixes it.
 */
const MODULE_LOAD_PATTERNS: readonly RegExp[] = [
  // `(await import(...)).setupX()` where the namespace came back empty.
  /Cannot read propert(?:y|ies) of (?:undefined|null) \(reading '(?:setup|init|register|install|open|mount)[A-Za-z0-9_]*'\)/,
  // The same failure one bundler shape over: the namespace came back as an
  // empty object instead of undefined, so the call site says the export "is
  // not a function". Measured: a chunk answered with an empty body produces
  // this exact message, and it reached the Startup health panel as an
  // unclassified failure (no retry, no reload) before this line existed.
  /\(intermediate value\)\.(?:setup|init|register|install|open|mount)[A-Za-z0-9_]* is not a function/,
  /^\w*\.?(?:setup|init|register|install|open|mount)[A-Za-z0-9_]* is not a function$/, 
  /Failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /Importing a module script failed/i,
];

/** Plain sentence for the user when a lazy chunk did not load. */
export const MODULE_LOAD_USER_MESSAGE =
  "A part of the app could not be loaded. Reload the page; if it keeps failing, the app was updated while this page was open.";

/**
 * True when `err` is a failed lazy-module load rather than a real step fault.
 * Deliberately narrow: a TypeError about any other property is a real bug and
 * keeps its stack.
 */
export function isModuleLoadFailure(err: unknown): boolean {
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (!message) return false;
  return MODULE_LOAD_PATTERNS.some((re) => re.test(message));
}
