/**
 * The triangle cache must not remember "not yet".
 *
 * getElementTriangles caches per (model, item). It used to cache a null result
 * too, and clearTriangleCache was a comment claiming the WeakMaps would clear
 * with GC - which they do not while the model object is alive. A plan that asked
 * for triangles in the window between a model reaching the fragments list and
 * its meshes reaching the scene graph therefore cached "no geometry" for every
 * item for the rest of the session: box footprints instead of a filled plan,
 * unchanged by Regenerate. That is the live symptom these tests pin.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "clash-geom-"));
execSync(
  `npx tsc src/modules/clash/geometry.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0 --moduleResolution node`,
  { cwd: root, stdio: "ignore" },
);
// The compiled module resolves "three" from its own temp directory; point the
// resolver at the repo's node_modules before requiring it.
process.env.NODE_PATH = path.join(root, "node_modules");
require("module").Module._initPaths();
const THREE = require(path.join(root, "node_modules/three"));
const m = require(path.join(out, "modules/clash/geometry.js"));
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

function boxMesh() {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1, 5, 0, 5, 6, 0, 5, 5, 0, 6]);
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
  mesh.updateMatrixWorld(true);
  return mesh;
}

t("a miss is not cached: geometry that arrives later is found", () => {
  const model = new THREE.Group();
  assert.strictEqual(m.getElementTriangles(model, 1), null, "empty model has no triangles");
  model.add(boxMesh());
  const later = m.getElementTriangles(model, 1);
  assert.ok(later && later.length === 2, "the second call sees the geometry that has now arrived");
});

t("clearTriangleCache actually clears", () => {
  const model = new THREE.Group();
  model.add(boxMesh());
  assert.ok(m.getElementTriangles(model, 1).length === 2, "populated first");
  m.clearTriangleCache();
  model.clear(); // the geometry goes away
  assert.strictEqual(m.getElementTriangles(model, 1), null, "a cleared cache re-reads the scene graph");
});

t("a hit is still cached, so a plan pass does not re-walk the mesh per query", () => {
  const model = new THREE.Group();
  const mesh = boxMesh();
  model.add(mesh);
  const first = m.getElementTriangles(model, 1);
  assert.ok(first && first.length === 2);
  assert.strictEqual(m.getElementTriangles(model, 1), first, "same array instance from the cache");
});

console.log(`\nclash-triangle-cache: ${n} passed, 0 failed`);
