/**
 * tests/elevation-farclip.test.cjs
 *
 * An elevation stores its own origin and far clip; the canonical generator read
 * neither (audit gap 5), so it drew every element in the model from every
 * direction. This drives generateElevationScene with a fixture and checks what
 * is in front of the viewer, what is behind it, and what is past the clip.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const Module = require("module");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-elev-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node ` +
  `--lib es2022,dom --skipLibCheck --noCheck --esModuleInterop src/modules/views/generators/elevation.ts`,
  { cwd: root, stdio: "inherit" },
);

const store = new Map();
global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
global.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o && o.detail; } };
global.window = { dispatchEvent() {}, addEventListener() {}, localStorage: global.localStorage };
global.document = {};

const wall = (id, z) => ({ id, type: "wall", params: { start: [-2, z], end: [2, z], height: 3, thickness: 0.2, elevation: 0 } });
// Viewer stands at z = +15 looking north (-z). near at z=10 (depth 5), far at
// z=-50 (depth 65, past a 60 m clip), behind at z=20 (depth -5).
const elements = [wall("near", 10), wall("far", -50), wall("behind", 20)];
const levels = [{ id: "L0", name: "Ground", elevation: 0 }];
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (typeof request === "string" && request.replace(/\\/g, "/").endsWith("features/authoring")) {
    return { getElements: () => elements, getGrids: () => [], getLevels: () => levels };
  }
  return origLoad.call(this, request, ...rest);
};

const { ctx } = require(path.join(out, "core", "context.js"));
ctx.features = { authoring: { getElements: () => elements, getLevels: () => levels } };
ctx.fragments = { list: new Map() };
const gen = require(path.join(out, "modules", "views", "generators", "elevation.js"));

let passed = 0;
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); passed++; console.log("  ok  " + name); }
  catch (e) { failed++; console.log("  FAIL  " + name + "\n        " + String(e.message).split("\n")[0]); process.exitCode = 1; }
};

const elev = (patch = {}) => ({
  id: "elev-test", kind: "elevation", name: "South Elevation", scale: 100,
  elevation: { direction: "south", origin: [0, 3, 15], farClip: 60, ...patch },
});

console.log("elevation origin and far clip");

(async () => {
  await t("an element in front of the viewer inside the clip is drawn", async () => {
    const scene = await gen.generateElevationScene(elev());
    assert.ok(scene.layers.project.length > 0, "nothing drawn at all");
  });

  await t("an element behind the viewer is not in the elevation", async () => {
    const onlyBehind = [wall("behind", 20)];
    const restore = elements.splice(0, elements.length, ...onlyBehind);
    const scene = await gen.generateElevationScene(elev());
    assert.strictEqual(scene.layers.project.length, 0, "the wall behind the viewer was drawn");
    elements.splice(0, elements.length, ...restore);
  });

  await t("an element past the far clip is not drawn", async () => {
    const restore = elements.splice(0, elements.length, wall("far", -50));
    const scene = await gen.generateElevationScene(elev());
    assert.strictEqual(scene.layers.project.length, 0, "the wall past the far clip was drawn");
    // ...and it comes back when the clip is long enough.
    const wide = await gen.generateElevationScene(elev({ farClip: 100 }));
    assert.ok(wide.layers.project.length > 0, "raising the far clip did not bring the wall back");
    elements.splice(0, elements.length, ...restore);
  });

  await t("the origin decides which side is front: move the viewer and the wall changes sides", async () => {
    const restore = elements.splice(0, elements.length, wall("near", 10));
    const behindViewer = await gen.generateElevationScene(elev({ origin: [0, 3, 5] })); // viewer at z=5, wall at z=10 is behind
    assert.strictEqual(behindViewer.layers.project.length, 0, "a wall behind the moved viewer was drawn");
    elements.splice(0, elements.length, ...restore);
  });

  await t("a north elevation looks the other way", async () => {
    const restore = elements.splice(0, elements.length, wall("near", 10));
    const north = await gen.generateElevationScene(elev({ direction: "north", origin: [0, 3, 5] }));
    assert.ok(north.layers.project.length > 0, "a north elevation from z=5 should see the wall at z=10");
    elements.splice(0, elements.length, ...restore);
  });

  console.log(`\n${passed} passed, ${failed} failed`);
})();
