/**
 * tests/section-caps-repatch.test.cjs
 *
 * The section cut caps patch the model's own materials so a clipped solid shows
 * a solid hatched cut face. Two things have to hold, and both used to be false:
 *
 *   - geometry that arrives while the box is on (an element modelled later, a
 *     model that finishes loading) gets capped too, not only the meshes that
 *     existed when the box was switched on;
 *   - a material that lands a frame or two after the toggle still gets capped
 *     (scheduleCapsRepatch), which is also what made the authored-caps browser
 *     spec flaky.
 *
 * Bundles src/features/section-caps.ts with esbuild and stubs the context,
 * force-frame, command palette and authoring listeners.
 */
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required to bundle section-caps"); console.log("section-caps-repatch: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "screpatch-"));

const STUBS = {
  ctx: "module.exports = { get ctx() { return globalThis.__ctx; } };",
  "force-frame": "module.exports = { forceFrame: () => { globalThis.__frames = (globalThis.__frames || 0) + 1; } };",
  "command-palette": "module.exports = { registerCommand: () => {} };",
  authoring: "module.exports = { onAuthoringChange: (cb) => { globalThis.__authoringListeners.push(cb); return () => {}; } };",
  three: "export const DoubleSide = 2; export const FrontSide = 0;",
};

function buildOnce() {
  return esbuild.build({
    entryPoints: [path.join(root, "src/features/section-caps.ts")],
    bundle: true, platform: "node", format: "cjs", outfile: path.join(out, "section-caps.cjs"), logLevel: "silent",
    plugins: [{
      name: "stubs",
      setup(b) {
        b.onResolve({ filter: /core\/context(\.ts)?$/ }, () => ({ path: "ctx", namespace: "stub" }));
        b.onResolve({ filter: /core\/force-frame(\.ts)?$/ }, () => ({ path: "force-frame", namespace: "stub" }));
        b.onResolve({ filter: /command-palette(\.ts)?$/ }, () => ({ path: "command-palette", namespace: "stub" }));
        b.onResolve({ filter: /^\.\/authoring$/ }, () => ({ path: "authoring", namespace: "stub" }));
        b.onResolve({ filter: /^three$/ }, () => ({ path: "three", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => {
          const contents = STUBS[a.path];
          return contents ? { contents, loader: "js" } : null;
        });
      },
    }],
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeMaterial() {
  return { side: 0, onBeforeCompile: undefined, customProgramCacheKey: undefined, needsUpdate: false, visible: true, transparent: false, opacity: 1 };
}
function fakeMesh(material) {
  return { isMesh: true, material, visible: true };
}
function fakeGroup() {
  const children = [];
  return {
    children,
    add(m) { children.push(m); },
    traverse(cb) { for (const c of children) { cb(c); if (c.children) for (const cc of c.children) cb(cc); } },
  };
}

let pass = 0, fail = 0;
// Sequential: every case drives the same module-level patch map.
const jobs = [];
const t = (n, f) => jobs.push([n, f]);
async function runAll() {
  for (const [n, f] of jobs) {
    try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
  }
}

(async () => {
  await buildOnce();
  globalThis.__authoringListeners = [];
  globalThis.window = { dispatchEvent() {} };
  globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } };
  globalThis.__ctx = { features: {}, fragments: { list: [] } };
  const caps = require(path.join(out, "section-caps.cjs"));
  // Every case starts from "caps off": the patch map is module state.
  const reset = () => { caps.syncSectionCaps(false); globalThis.__authoringListeners = []; };

  t("caps every material in the authoring group when the box is on", () => {
    reset();
        const g = fakeGroup();
    globalThis.__ctx.features.authoring = { getGroup: () => g };
    const m = fakeMaterial();
    g.add(fakeMesh(m));
    caps.syncSectionCaps(true);
    assert.strictEqual(caps.sectionCapsPatchedCount(), 1, "the authored material must be patched");
    assert.strictEqual(m.side, 2, "patched materials render both faces (DoubleSide)");
  });

  t("turning the caps off restores the material", () => {
    reset();
        const m = fakeMaterial();
    const g = fakeGroup();
    globalThis.__ctx.features.authoring = { getGroup: () => g };
    g.add(fakeMesh(m));
    caps.syncSectionCaps(true);
    caps.syncSectionCaps(false);
    assert.strictEqual(caps.sectionCapsPatchedCount(), 0);
    assert.strictEqual(m.side, 0, "side must go back to what it was");
  });

  t("a material that arrives just after the toggle is capped by the repatch", async () => {
    reset();
        const g = fakeGroup();
    globalThis.__ctx.features.authoring = { getGroup: () => g };
    caps.syncSectionCaps(true);
    caps.scheduleCapsRepatch();
    const late = fakeMaterial();
    g.add(fakeMesh(late));
    await sleep(220);
    assert.strictEqual(caps.sectionCapsPatchedCount(), 1, "the late material must be capped");
    assert.strictEqual(late.side, 2);
  });

  t("an authoring change while the box is on caps the new geometry", async () => {
    reset();
    const g = fakeGroup();
    globalThis.__ctx.features.authoring = { getGroup: () => g };
    caps.setupSectionCaps();
    await sleep(30);
    assert.ok(globalThis.__authoringListeners.length > 0, "setup must subscribe to authoring changes");
    caps.syncSectionCaps(true);
    const m = fakeMaterial();
    g.add(fakeMesh(m));
    for (const cb of globalThis.__authoringListeners) cb();
    await sleep(260);
    assert.strictEqual(caps.sectionCapsPatchedCount(), 1, "geometry modelled while the box is on must be capped");
  });

  t("nothing is patched while the box is off", async () => {
    reset();
    const g = fakeGroup();
    globalThis.__ctx.features.authoring = { getGroup: () => g };
    caps.syncSectionCaps(false);
    g.add(fakeMesh(fakeMaterial()));
    for (const cb of globalThis.__authoringListeners) cb();
    await sleep(220);
    assert.strictEqual(caps.sectionCapsPatchedCount(), 0, "the caps must not touch materials when the box is off");
  });

  await runAll();
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
