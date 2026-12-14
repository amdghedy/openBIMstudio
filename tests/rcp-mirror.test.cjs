/**
 * tests/rcp-mirror.test.cjs
 *
 * A reflected ceiling plan looks up, so the same model reads as the mirror image
 * of the floor plan. mirror-scene.ts is the one mapping every surface uses; this
 * pins the mapping per entity kind, and that text stays readable.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-rcpmirror-"));
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node ` +
  `--lib es2022,dom --skipLibCheck --noCheck src/modules/views/mirror-scene.ts src/modules/views/scene.ts`,
  { cwd: root, stdio: "inherit" },
);
const { mirrorScene } = require(path.join(out, "mirror-scene.js"));

let passed = 0;
let failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err && err.message}`); }
}
const stroke = { color: "#111827", widthPt: 0.35, dash: null };
const scene = (layers) => ({
  bounds: { minX: 0, minZ: -2, maxX: 10, maxZ: 4 },
  layers: {
    cut: [], project: [], overhead: [], below: [], grid: [], annotation: [], symbols: [],
    ...layers,
  },
  generatedAt: 1234,
});

console.log("mirror-scene (reflected ceiling plan)");

check("a line swaps to the other side, z untouched", () => {
  const m = mirrorScene(scene({ cut: [{ kind: "line", x1: 1, z1: 0, x2: 4, z2: 2, stroke }] }));
  const e = m.layers.cut[0];
  assert.deepStrictEqual([e.x1, e.z1, e.x2, e.z2], [-1, 0, -4, 2]);
});

check("bounds swap and stay ordered", () => {
  const m = mirrorScene(scene({}));
  assert.deepStrictEqual(m.bounds, { minX: -10, minZ: -2, maxX: 0, maxZ: 4 });
});

check("a polyline mirrors and reverses, so a fill keeps filling", () => {
  const m = mirrorScene(scene({ cut: [{ kind: "polyline", points: [[0, 0], [2, 0], [2, 1]], closed: true, stroke }] }));
  assert.deepStrictEqual(m.layers.cut[0].points, [[-2, 1], [-2, 0], [0, 0]]);
});

check("an arc keeps its geometry: centre mirrors, the sweep is reflected", () => {
  const m = mirrorScene(scene({ project: [{ kind: "arc", cx: 3, cz: 1, r: 2, a0: 0, a1: Math.PI / 2, stroke }] }));
  const e = m.layers.project[0];
  assert.strictEqual(e.cx, -3);
  assert.ok(Math.abs(e.a0 - Math.PI / 2) < 1e-9, String(e.a0));
  assert.ok(Math.abs(e.a1 - Math.PI) < 1e-9, String(e.a1));
});

check("text moves but stays readable: anchor flips, rotation negates", () => {
  const m = mirrorScene(scene({ annotation: [{
    kind: "text", x: 5, z: 1, text: "مبنى", anchor: "start", sizePt: 2.5, rotation: 0.3, color: "#111827",
    leader: true, leaderTarget: [6, 2],
  }] }));
  const e = m.layers.annotation[0];
  assert.strictEqual(e.x, -5);
  assert.strictEqual(e.anchor, "end", "a start-anchored label starts from the other side");
  assert.strictEqual(e.text, "مبنى", "glyph order is never reversed");
  assert.ok(Math.abs(e.rotation + 0.3) < 1e-9);
  assert.deepStrictEqual(e.leaderTarget, [-6, 2]);
});

check("a centred label stays centred", () => {
  const m = mirrorScene(scene({ annotation: [{ kind: "text", x: 0, z: 0, text: "A", anchor: "middle", sizePt: 2, rotation: 0, color: "#000" }] }));
  assert.strictEqual(m.layers.annotation[0].anchor, "middle");
});

check("symbols, circles and hatches mirror too", () => {
  const m = mirrorScene(scene({
    symbols: [{ kind: "symbol", x: 2, z: 0, name: "door", size: 1, rotation: 1.2 }],
    cut: [
      { kind: "circle", cx: 7, cz: 3, r: 0.5, stroke },
      { kind: "hatch", polygon: [[0, 0], [1, 0], [1, 1]], pattern: "poche", color: "#888", scale: 100 },
    ],
  }));
  assert.strictEqual(m.layers.symbols[0].x, -2);
  assert.ok(Math.abs(m.layers.symbols[0].rotation + 1.2) < 1e-9);
  assert.strictEqual(m.layers.cut[0].cx, -7);
  assert.deepStrictEqual(m.layers.cut[1].polygon, [[-1, 1], [-1, 0], [0, 0]]);
});

check("mirroring twice is the original view", () => {
  const src = scene({
    cut: [{ kind: "line", x1: 1, z1: 2, x2: 3, z2: 4, stroke }],
    annotation: [{ kind: "text", x: 2, z: 1, text: "Note", anchor: "end", sizePt: 2, rotation: 0.2, color: "#000" }],
  });
  const back = mirrorScene(mirrorScene(src));
  assert.deepStrictEqual(back.bounds, src.bounds);
  assert.deepStrictEqual(back.layers.cut[0], src.layers.cut[0]);
  const t = back.layers.annotation[0];
  assert.strictEqual(t.x, 2);
  assert.strictEqual(t.anchor, "end");
  assert.ok(Math.abs(t.rotation - 0.2) < 1e-9);
});

check("every layer is mirrored, not just the cut", () => {
  const line = (x) => ({ kind: "line", x1: x, z1: 0, x2: x, z2: 1, stroke });
  const m = mirrorScene(scene({
    cut: [line(1)], project: [line(2)], overhead: [line(3)], below: [line(4)],
    grid: [line(5)], annotation: [], symbols: [],
  }));
  for (const [name, x] of [["cut", -1], ["project", -2], ["overhead", -3], ["below", -4], ["grid", -5]]) {
    assert.strictEqual(m.layers[name][0].x1, x, name);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
