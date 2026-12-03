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
 *   - the file is parsed once, not twice (parseOnce)
 *   - a raw FRAG is deflated with the platform's own zlib, not pako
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
  `npx tsc src/modules/ifc-semantics/web-ifc-patches.ts src/modules/ifc-semantics/frag-deflate.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = (name) => {
  const hit = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === name);
  return require(path.join(hit[0].parentPath || out, name));
};
const patches = found("web-ifc-patches.js");
const deflate = found("frag-deflate.js");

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

t("importer defaults parse the file once, not once per pass", () => {
  const importer = {};
  patches.applyImporterDefaults(importer, "https://example.test/web-ifc/");
  // Geometry and attributes are two passes over the same model; without this
  // each one opens the file, so the STEP is parsed twice.
  assert.strictEqual(importer.parseOnce, true);
});

t("a raw FRAG deflates to a zlib stream that inflates back to the same bytes", async () => {
  const zlib = require("node:zlib");
  assert.strictEqual(deflate.canDeflateNatively(), true, "node has CompressionStream; the browser check is the same one");
  // Flatbuffer-ish payload with repetition, so compression has something to do.
  const raw = Buffer.alloc(200_000);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) & 0xff;
  const out = await deflate.deflateRawFrag(new Uint8Array(raw));
  assert.ok(out.byteLength > 0, "deflate returned nothing");
  assert.ok(out.byteLength < raw.length, "deflate must actually compress");
  assert.deepStrictEqual(Buffer.from(zlib.inflateSync(Buffer.from(out))), raw, "zlib inflate must give the original bytes back");
  // The fragments loader decides raw-vs-compressed from the header
  // (isRawBuffer: method 8 and a multiple-of-31 zlib header). A compressed FRAG
  // must look compressed there, or it would be read as a flatbuffer and fail.
  assert.strictEqual((out[0] & 15) === 8 && (((out[0] << 8) | out[1]) % 31) === 0, true, "output must carry a zlib header");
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
