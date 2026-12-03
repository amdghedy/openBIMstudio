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
 * Arity: upstream 0.0.78 JS always calls `wasmModule.StreamMeshes` with 4
 * args while the shipped 0.0.77 WASM expects 3 → embind BindingError.
 *
 * `multiThread: true` leaves the thread choice to web-ifc (the caller has
 * made the page cross-origin isolated and pointed its pthread workers at the
 * classic-script build — see `ifc-multi-thread.ts`); without it the
 * single-thread path is forced exactly as before.
 */
export function patchWebIfc(
  WEBIFC: WebIfcModule,
  log: (m: string) => void = () => {},
  opts: { multiThread?: boolean } = {},
): void {
  try {
    const proto = WEBIFC?.IfcAPI?.prototype;
    if (opts.multiThread) {
      log("web-ifc Init left on web-ifc's own thread choice (multi-thread)");
    } else if (proto && typeof proto.Init === "function" && !(proto.Init as any).__stForced) {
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

  try {
    const proto = WEBIFC?.IfcAPI?.prototype;
    if (proto && !(proto as any).__streamMeshesPatched) {
      const prevInit = proto.Init;
      if (typeof prevInit === "function") {
        proto.Init = function (this: any, ...args: any[]) {
          const ret = prevInit.apply(this, args);
          try {
            const wm = this.wasmModule;
            if (wm && !(wm as any).__streamMeshesPatched) {
              const clamp: Record<string, number> = {
                StreamMeshes: 3,
                StreamAllMeshes: 2,
                StreamAllMeshesWithTypes: 3,
              };
              for (const [n, arity] of Object.entries(clamp)) {
                if (typeof wm[n] !== "function") continue;
                const o = wm[n].bind(wm);
                wm[n] = (...a: any[]) => o(...a.slice(0, arity));
              }
              (wm as any).__streamMeshesPatched = true;
              log("web-ifc wasmModule Stream* arity clamped");
            }
          } catch { /* */ }
          return ret;
        };
      }
      (proto as any).__streamMeshesPatched = true;
    }
  } catch (e: any) {
    log("could not patch web-ifc Stream* arity: " + (e?.message ?? e));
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
