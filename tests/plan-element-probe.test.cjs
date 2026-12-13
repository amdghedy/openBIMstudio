/**
 * The outline diagnostic must never answer with another element's geometry.
 *
 * `getElementTriangles` falls back to "this element is the whole mesh" when a
 * fragments tile has no per-element id ranges, so every id gets the tile's whole
 * triangulation. The plan generator guards against that; the diagnostic did not,
 * and reported identical numbers for 56 different wall ids - which reads as "all
 * elements behave the same" and sent a root-cause hunt in the wrong direction
 * twice in one session.
 *
 * The load-bearing assertion is the first one: two different ids must produce
 * two different signatures. A probe that hands back whole-mesh data fails it.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "plan-probe-"));
const cleanup = () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ } };
process.on("exit", cleanup);
execSync(
  `npx tsc src/modules/drawings/plan-element-probe.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0 --moduleResolution node`,
  { cwd: root, stdio: "ignore" },
);
process.env.NODE_PATH = path.join(root, "node_modules");
require("module").Module._initPaths();
const THREE = require(path.join(root, "node_modules/three"));
const probe = require(path.join(out, "modules/drawings/plan-element-probe.js"));

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

/** One mesh, two elements, each element owning three vertices of its own. */
function modelWithTwoElements() {
  const geo = new THREE.BufferGeometry();
  // element 1: triangle in the x/z plane near the origin; element 2: far away.
  const pos = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 0, 1,
    5, 0, 5, 6, 0, 5, 5, 0, 6,
  ]);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex([0, 1, 2, 3, 4, 5]);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.userData.idRanges = new Map([
    [1, { start: 0, end: 3 }],
    [2, { start: 3, end: 6 }],
  ]);
  mesh.updateMatrixWorld(true);
  const model = new THREE.Group();
  model.add(mesh);
  return model;
}

/** The merged-tile case: geometry, but no per-element ranges anywhere. */
function modelWithoutRanges() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  const model = new THREE.Group();
  model.add(mesh);
  return model;
}

t("two different ids must give two different geometry signatures", () => {
  const model = modelWithTwoElements();
  const a = probe.probeElementTriangles(model, 1);
  const b = probe.probeElementTriangles(model, 2);
  assert.strictEqual(a.source, "ranges");
  assert.strictEqual(b.source, "ranges");
  assert.ok(a.signature, "element 1 has a signature");
  assert.ok(b.signature, "element 2 has a signature");
  assert.notStrictEqual(a.signature, b.signature, "one element's geometry answered for another");
  assert.strictEqual(a.tris.length, 1);
  assert.strictEqual(b.tris.length, 1);
});

t("the same id gives the same signature twice", () => {
  const model = modelWithTwoElements();
  assert.strictEqual(
    probe.probeElementTriangles(model, 1).signature,
    probe.probeElementTriangles(model, 1).signature,
  );
});

t("a model without per-element ranges answers none, never the whole mesh", () => {
  const model = modelWithoutRanges();
  const a = probe.probeElementTriangles(model, 1);
  assert.strictEqual(a.source, "none");
  assert.strictEqual(a.tris, null, "whole-mesh triangles must not be reported as one element's");
  assert.strictEqual(a.signature, null);
  // Two different ids both answer "none": the caller must ask the model API,
  // not treat the identical answer as a measurement.
  assert.strictEqual(probe.probeElementTriangles(model, 2).source, "none");
});

t("an empty or missing model answers none", () => {
  assert.strictEqual(probe.probeElementTriangles(null, 1).source, "none");
  assert.strictEqual(probe.probeElementTriangles(new THREE.Group(), 1).source, "none");
});

t("the signature ignores sub-millimetre noise and catches real movement", () => {
  const a = [new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1])];
  const b = [new Float32Array([0.0001, 0, 0, 1, 0, 0, 0, 0, 1])];
  const c = [new Float32Array([0, 0, 0, 1.5, 0, 0, 0, 0, 1])];
  assert.strictEqual(probe.triangleSignature(a), probe.triangleSignature(b));
  assert.notStrictEqual(probe.triangleSignature(a), probe.triangleSignature(c));
  assert.strictEqual(probe.triangleSignature([]), null);
});

console.log(`\n${n} tests passed`);
