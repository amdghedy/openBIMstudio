// The section box and the cut caps change clipping planes and material shaders, and the
// 3D world draws on demand: without an explicit frame the viewport keeps the previous
// picture until a camera move, which reads as "the section box did nothing". This pins
// the fix: forceFrame draws a frame, and both features call it after they change the scene.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
if (!esbuild) { console.log("  FAIL esbuild is required to bundle force-frame"); console.log("section-box-repaint: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sbrp-"));

const build = () => esbuild.build({
  entryPoints: [path.join(root, "src/core/force-frame.ts")],
  bundle: true, platform: "node", format: "cjs", outfile: path.join(out, "force-frame.cjs"), logLevel: "silent",
  plugins: [{
    name: "stub-ctx",
    setup(b) {
      b.onResolve({ filter: /context(\.ts)?$/ }, (a) => ({ path: a.path, namespace: "stub" }));
      b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "module.exports = { get ctx() { return globalThis.__ctx; } };", loader: "js" }));
    },
  }],
});

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

build().then(() => {
  const { forceFrame } = require(path.join(out, "force-frame.cjs"));

  t("renders one frame from the world's renderer, scene and camera", () => {
    const calls = [];
    globalThis.__ctx = {
      world: {
        renderer: { three: { render: (s, c) => calls.push([s, c]) } },
        scene: { three: { kind: "scene" } },
        camera: { three: { kind: "camera" } },
      },
    };
    forceFrame();
    assert.strictEqual(calls.length, 1, "render called once");
    assert.strictEqual(calls[0][0].kind, "scene");
    assert.strictEqual(calls[0][1].kind, "camera");
  });

  t("a world without a renderer is a no-op, not a throw", () => {
    globalThis.__ctx = { world: {} };
    forceFrame();
    globalThis.__ctx = undefined;
    forceFrame();
  });

  t("a renderer that throws does not break the caller", () => {
    globalThis.__ctx = {
      world: {
        renderer: { three: { render: () => { throw new Error("context lost"); } } },
        scene: { three: {} }, camera: { three: {} },
      },
    };
    forceFrame();
  });

  const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

  t("the section box repaints after applying clipping planes", () => {
    const src = read("src/features/section-box.ts");
    const apply = src.slice(src.indexOf("function applyClipping("), src.indexOf("// ── Interactive face handle dragging"));
    assert.ok(/forceFrame\(\);\s*\n\}/.test(apply), "applyClipping ends with forceFrame()");
  });

  t("the section box repaints after it is switched off", () => {
    const src = read("src/features/section-box.ts");
    const off = src.slice(src.indexOf("export function disableSectionBox("), src.indexOf("export function resetSectionBox("));
    assert.ok(off.includes("forceFrame();"), "disableSectionBox calls forceFrame()");
  });

  t("the cut caps repaint when they are patched on or off", () => {
    const src = read("src/features/section-caps.ts");
    const sync = src.slice(src.indexOf("export function syncSectionCaps("), src.indexOf("export function setSectionCapsEnabled("));
    assert.ok(sync.includes("forceFrame();"), "syncSectionCaps calls forceFrame()");
  });

  t("the e2e section tests measure a freshly drawn frame", () => {
    const spec = read("tests/e2e/orbit-rtl.spec.ts");
    const box = spec.slice(spec.indexOf("async function repaint("), spec.indexOf("test('SECTION BOX: clips the model"));
    assert.ok(box.includes("r.render(s, c)"), "repaint helper renders a frame");
    const test = spec.slice(spec.indexOf("test('SECTION BOX: clips the model"), spec.indexOf("test('SECTION BOX: dragging a face arrow"));
    assert.ok(test.includes("await repaint(page)"), "the section-box test repaints before measuring");
    const caps = spec.slice(spec.indexOf("test('SECTION CAPS: a cut through a solid wall"), spec.indexOf("test('SECTION CAPS: authored (non-IFC) wall"));
    assert.ok(caps.includes("await repaint(page)"), "the caps test repaints before measuring");
  });

  console.log(`section-box-repaint: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}).catch((e) => { console.log("  FAIL build: " + e.message); console.log("section-box-repaint: 0 passed, 1 failed"); process.exit(1); });
