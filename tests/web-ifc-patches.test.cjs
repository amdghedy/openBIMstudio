/**
 * tests/web-ifc-patches.test.cjs
 *
 * The web-ifc corrections shared by the page importer and the conversion
 * worker (src/modules/ifc-semantics/web-ifc-patches.ts). Each one fixes a
 * crash or a wrong-coordinate bug that has bitten this app before, so they
 * are checked here rather than only by eye:
 *
 *   - Init is forced single-thread (the MT worker URL is "undefined" under
 *     Vite/ESM and the WASM loader throws SyntaxError '<')
 *   - wasmModule.Stream* arity is NOT clamped (0.0.81 JS and WASM agree;
 *     the old 0.0.78-JS/0.0.77-WASM clamp is gone)
 *   - COORDINATE_TO_ORIGIN is off, or two IFCs from one project stop lining up
 *   - crossOriginIsolated reads false while initializing
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "webifcpatch-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/web-ifc-patches.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = (name) => {
  const hit = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === name);
  return require(path.join(hit[0].parentPath || out, name));
};
const patches = found("web-ifc-patches.js");

let pass = 0, fail = 0;
const jobs = [];
const t = (n, f) => {
  jobs.push((async () => {
    try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
  })());
};

/** Minimal stand-in for web-ifc's IfcAPI + the wasm module it holds. */
function fakeWebIfc() {
  class IfcAPI {
    constructor() { this.wasmModule = null; }
    Init(handler, forceSingleThread) {
      this.initArgs = [handler, forceSingleThread];
      this.wasmModule = {
        calls: [],
        StreamMeshes(...a) { this.calls.push(["StreamMeshes", a.length]); return "sm"; },
        StreamAllMeshes(...a) { this.calls.push(["StreamAllMeshes", a.length]); return "sam"; },
        StreamAllMeshesWithTypes(...a) { this.calls.push(["StreamAllMeshesWithTypes", a.length]); return "samt"; },
      };
      return 1;
    }
  }
  return { IfcAPI };
}

t("Init is forced single-thread", () => {
  const WEBIFC = fakeWebIfc();
  const log = [];
  patches.patchWebIfc(WEBIFC, (m) => log.push(m));
  const api = new WEBIFC.IfcAPI();
  api.Init(undefined, false); // caller asks for multi-thread
  assert.deepStrictEqual(api.initArgs, [undefined, true], "Init must always be called with forceSingleThread = true");
  assert.ok(log.some((m) => /forceSingleThread/.test(m)), "the patch should say what it did");
});

t("multiThread: true leaves web-ifc's own thread choice alone", () => {
  const WEBIFC = fakeWebIfc();
  const log = [];
  patches.patchWebIfc(WEBIFC, (m) => log.push(m), { multiThread: true });
  const api = new WEBIFC.IfcAPI();
  api.Init(undefined, false);
  assert.deepStrictEqual(api.initArgs, [undefined, false], "Init must not be forced single-thread when multi-thread was asked for");
  assert.ok(log.some((m) => /multi-thread/.test(m)), "the patch should say which path it took");
});

t("Stream* arity is left alone (JS and WASM are the same version)", () => {
  const WEBIFC = fakeWebIfc();
  patches.patchWebIfc(WEBIFC, () => {});
  const api = new WEBIFC.IfcAPI();
  api.Init();
  const wm = api.wasmModule;
  // 0.0.81 passes applyLinearScalingFactor as a 4th argument; clamping it away
  // is what the 0.0.77-era patch had to do and what this version must not do.
  assert.strictEqual(wm.StreamMeshes(1, 2, 3, 4), "sm");
  assert.strictEqual(wm.StreamAllMeshes(1, 2, 3), "sam");
  assert.deepStrictEqual(wm.calls, [["StreamMeshes", 4], ["StreamAllMeshes", 3]]);
});

t("patching twice is harmless", () => {
  const WEBIFC = fakeWebIfc();
  patches.patchWebIfc(WEBIFC, () => {});
  patches.patchWebIfc(WEBIFC, () => {});
  const api = new WEBIFC.IfcAPI();
  api.Init(undefined, false);
  assert.deepStrictEqual(api.initArgs, [undefined, true]);
});

t("the multi-thread option id is the same in both places", () => {
  // options-registry spells the id out to stay free of IFC imports; the
  // importer reads it through MT_OPTION_ID. They have to agree.
  const registry = fs.readFileSync(path.join(root, "src/core/options-registry.ts"), "utf8");
  const mt = fs.readFileSync(path.join(root, "src/modules/ifc-semantics/ifc-multi-thread.ts"), "utf8");
  const declared = /MT_OPTION_ID = "([^"]+)"/.exec(mt)?.[1];
  assert.ok(declared, "MT_OPTION_ID should be declared in ifc-multi-thread.ts");
  assert.ok(registry.includes(`id: "${declared}"`), "options-registry must register " + declared);
});

t("importer defaults keep absolute coordinates and the wasm base", () => {
  const importer = {};
  patches.applyImporterDefaults(importer, "https://example.test/web-ifc/");
  assert.deepStrictEqual(importer.wasm, { absolute: true, path: "https://example.test/web-ifc/" });
  assert.strictEqual(importer.webIfcSettings.COORDINATE_TO_ORIGIN, false);
  // An importer that already has settings must not lose them.
  const other = { webIfcSettings: { USE_FAST_BOOLS: true } };
  patches.applyImporterDefaults(other);
  assert.strictEqual(other.webIfcSettings.USE_FAST_BOOLS, true);
  assert.strictEqual(other.webIfcSettings.COORDINATE_TO_ORIGIN, false);
  assert.strictEqual(other.wasm, undefined, "no base means no wasm override");
});

t("the environment is made non-cross-origin-isolated", () => {
  const g = globalThis;
  const had = Object.getOwnPropertyDescriptor(g, "crossOriginIsolated");
  const hadSelf = Object.getOwnPropertyDescriptor(g, "self");
  try {
    // The patch works on the global `self` scope (page or worker); Node has none.
    Object.defineProperty(g, "self", { value: g, configurable: true, writable: true });
    Object.defineProperty(g, "crossOriginIsolated", { get: () => true, configurable: true });
    assert.strictEqual(g.crossOriginIsolated, true);
    patches.forceSingleThreadEnvironment();
    assert.strictEqual(g.crossOriginIsolated, false, "web-ifc must not see an isolated environment");
  } finally {
    if (had) Object.defineProperty(g, "crossOriginIsolated", had);
    else delete g.crossOriginIsolated;
    if (hadSelf) Object.defineProperty(g, "self", hadSelf);
    else delete g.self;
  }
});

(async () => {
  await Promise.all(jobs);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
