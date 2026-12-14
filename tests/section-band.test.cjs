/**
 * tests/section-band.test.cjs
 *
 * A section shows the vertical slice between its Top and Bottom. Both were
 * stored on the view and never read by the canonical generator (audit gap 5),
 * so a section drew the whole height of whatever it cut through.
 *
 * clipSceneToBand is the mapping; this pins it per entity kind, and pins that
 * the section generator actually passes the view's own Top/Bottom.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-band-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node ` +
  `--lib es2022,dom --skipLibCheck --noCheck src/modules/views/scene-band.ts src/modules/views/scene.ts`,
  { cwd: root, stdio: "inherit" },
);
const band = require(path.join(out, "scene-band.js"));

let passed = 0;
let failed = 0;
const t = (name, fn) => {
  try { fn(); passed++; console.log("  ok  " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e.message).split("\n")[0]); process.exitCode = 1; }
};

const stroke = { color: "#111827", widthPt: 0.35, dash: null };
const scene = (layers) => ({
  bounds: { minX: 0, minZ: -10, maxX: 10, maxZ: 10 },
  layers: { cut: [], project: [], overhead: [], below: [], grid: [], annotation: [], symbols: [], ...layers },
  generatedAt: 7,
});

console.log("section band (Top/Bottom)");

t("a wall line taller than the band is cut at Top and Bottom, not dropped", () => {
  const s = band.clipSceneToBand(scene({ cut: [{ kind: "line", x1: 0, z1: -2, x2: 0, z2: 8, stroke }] }), 0, 4);
  const e = s.layers.cut[0];
  assert.ok(e, "the wall disappeared");
  assert.deepStrictEqual([e.z1, e.z2], [0, 4]);
});

t("a line wholly above the band is gone", () => {
  const s = band.clipSceneToBand(scene({ project: [{ kind: "line", x1: 0, z1: 5, x2: 3, z2: 6, stroke }] }), 0, 4);
  assert.strictEqual(s.layers.project.length, 0);
});

t("a line wholly inside the band is untouched", () => {
  const s = band.clipSceneToBand(scene({ cut: [{ kind: "line", x1: 0, z1: 1, x2: 3, z2: 2, stroke }] }), 0, 4);
  assert.deepStrictEqual([s.layers.cut[0].z1, s.layers.cut[0].z2], [1, 2]);
});

t("a fill that crosses Top keeps its visible part", () => {
  const s = band.clipSceneToBand(scene({ cut: [{ kind: "polyline", points: [[0, 0], [2, 0], [2, 6], [0, 6]], closed: true, stroke }] }), 0, 4);
  assert.deepStrictEqual(s.layers.cut[0].points.map((p) => p[1]), [0, 0, 4, 4]);
});

t("text and symbols follow their anchor", () => {
  const s = band.clipSceneToBand(scene({
    annotation: [
      { kind: "text", x: 1, z: 2, text: "inside", anchor: "start", sizePt: 2, rotation: 0, color: "#000" },
      { kind: "text", x: 1, z: 9, text: "above", anchor: "start", sizePt: 2, rotation: 0, color: "#000" },
    ],
  }), 0, 4);
  assert.deepStrictEqual(s.layers.annotation.map((e) => e.text), ["inside"]);
});

t("an arc straddling a band edge is dropped rather than truncated", () => {
  const s = band.clipSceneToBand(scene({
    cut: [
      { kind: "arc", cx: 1, cz: 3, r: 2, a0: 0, a1: Math.PI, stroke },  // 1..5 straddles top 4
      { kind: "arc", cx: 5, cz: 2, r: 1, a0: 0, a1: Math.PI, stroke },  // 1..3 inside
    ],
  }), 0, 4);
  assert.strictEqual(s.layers.cut.length, 1, "only the arc that fits the band should survive");
  assert.strictEqual(s.layers.cut[0].cx, 5);
});

t("bounds are recomputed from what survived", () => {
  const s = band.clipSceneToBand(scene({ cut: [{ kind: "line", x1: 0, z1: -2, x2: 0, z2: 8, stroke }] }), 0, 4);
  assert.deepStrictEqual([s.bounds.minZ, s.bounds.maxZ], [0, 4]);
});

t("an inverted band clips nothing (never a blank section by accident)", () => {
  const src = scene({ cut: [{ kind: "line", x1: 0, z1: 1, x2: 3, z2: 2, stroke }] });
  const s = band.clipSceneToBand(src, 4, 0);
  assert.strictEqual(s.layers.cut.length, 1);
});

t("the section generator reads the view's own Top and Bottom", () => {
  const src = fs.readFileSync(path.join(root, "src/modules/views/generators/section.ts"), "utf8");
  assert.match(src, /clipSceneToBand\(scene, def\.section\.bottom, def\.section\.top\)/,
    "section.ts no longer clips to the view's Top/Bottom");
});

console.log(`\n${passed} passed, ${failed} failed`);
