/**
 * web-ifc runtime patches, shared by the main-thread importer and the
 * conversion worker.
 *
 * Both places build a `@thatopen/fragments` `IfcImporter`, and both need the
 * same three corrections. Keeping them here means the worker cannot drift
 * from the main-thread path — the coordinate and ABI fixes below are load
 * bearing, not tuning.
 */

/** web-ifc's own IfcAPI, as returned by `import("web-ifc")`. */
export type WebIfcModule = any;

/**
 * Force single-thread WASM and clamp the `Stream*` arity.
 *
 * Single-thread: under Vite/ESM `document.currentScript` is undefined and the
 * multi-thread worker URL becomes "undefined" → SyntaxError '<'.
 *
 * Arity: the 0.0.78 JS called `wasmModule.StreamMeshes` with 4 args while the
 * 0.0.77 WASM expected 3 → embind BindingError. JS and WASM are pinned to the
 * same version again (0.0.81), so that clamp is gone: clamping now would drop
 * `applyLinearScalingFactor` and break the calls it used to fix. The
 * byte-for-byte asset sync (`scripts/sync-web-ifc-assets.mjs`) and
 * `tests/dependency-safety.test.cjs` keep the two halves from drifting again.
 */
export function patchWebIfc(WEBIFC: WebIfcModule, log: (m: string) => void = () => {}): void {
  try {
    const proto = WEBIFC?.IfcAPI?.prototype;
    if (proto && typeof proto.Init === "function" && !(proto.Init as any).__stForced) {
      const origInit = proto.Init;
      proto.Init = function (handler?: any, _forceST?: boolean) {
        return origInit.call(this, handler, true);
      };
      (proto.Init as any).__stForced = true;
      log("web-ifc Init patched → forceSingleThread=true");
    }
  } catch (e: any) {
    log("could not patch web-ifc Init: " + (e?.message ?? e));
  }

}

/**
 * Point the importer at a known-good WASM base and keep absolute IFC world
 * coordinates.
 *
 * `@thatopen/fragments` defaults to `COORDINATE_TO_ORIGIN: true`, which makes
 * web-ifc recenter every file on its own first element — that breaks
 * "Origin to Origin" linking between two IFCs from the same project. With it
 * off, shared BIM coordinates survive; center-to-center and manual
 * positioning still work because they measure the loaded mesh bounds.
 */
export function applyImporterDefaults(importer: any, wasmBase?: string): void {
  if (wasmBase) {
    try { importer.wasm = { absolute: true, path: wasmBase }; } catch { /* */ }
  }
  try {
    importer.webIfcSettings = importer.webIfcSettings ?? {};
    importer.webIfcSettings.COORDINATE_TO_ORIGIN = false;
  } catch { /* */ }
  // Parse the file once, not twice. The fragments importer runs two passes —
  // geometry, then attributes/properties — and by default each one opens the
  // model, so the same STEP file is parsed twice. `parseOnce` keeps the model
  // open between them (the property processor disposes it when it finishes):
  // measured 5.34 s -> 5.05 s on the 18 MB / 40k-wall benchmark, and the
  // conversion output is byte-identical in length and content.
  try { importer.parseOnce = true; } catch { /* */ }
}

/**
 * Make the current global scope look non-cross-origin-isolated while web-ifc
 * initializes, so it never chooses its multi-thread path (the MT worker URL
 * resolves to "undefined" under Vite/ESM and the WASM loader throws
 * SyntaxError '<'). Applied in the page and in the conversion worker.
 */
export function forceSingleThreadEnvironment(): void {
  try {
    const g: any = typeof self !== "undefined" ? self : null;
    if (g && g.crossOriginIsolated) {
      Object.defineProperty(g, "crossOriginIsolated", { get: () => false, configurable: true });
    }
  } catch { /* ignore */ }
}
