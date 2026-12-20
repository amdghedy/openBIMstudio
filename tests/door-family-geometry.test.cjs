// tests/door-family-geometry.test.cjs
//
// The built-in "Basic Door" was a 0.04 m slab: geometry { kind: "box" }. A
// family browser that offers a door and then draws a slab is the first thing a
// BIM manager judges the platform by, and it is the P0 on the 3D gap list.
//
// The door is now a composed recipe: head, two jambs and a threshold sized
// from width / height / frameThickness, a leaf filling the opening the frame
// leaves, and the whole assembly placed at the instance sill height. That last
// part needed a builder fix too - a composed spec's transform was silently
// dropped, so a composed family could not be moved as a whole.
//
// Run: node tests/door-family-geometry.test.cjs
// CI:  test:door-family-geometry (package.json - auto-discovered)

const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const near = (a, b, m, eps = 1e-6) => { assert.ok(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`); n++; };

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".door-geom-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => {
  try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ }
});
execSync(
  "npx tsc src/modules/families/builtin-families.ts src/modules/families/parametric-geometry.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (name) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === name) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const THREE = require("three");
const { createBuiltInFamilies } = require(find("builtin-families.js"));
const { buildParametricGeometry } = require(find("parametric-geometry.js"));

const families = createBuiltInFamilies();
const door = families.find((f) => f.category === "door");
ok(!!door, "the built-in set still has a door family");

// The recipe is a frame with a leaf, not a slab
{
  ok(door.geometry.kind === "composed", "the door geometry is composed, not a single box");
  ok(Array.isArray(door.geometry.parts) && door.geometry.parts.length === 5,
    "five parts: head, two jambs, threshold, leaf");
  ok(door.geometry.parts.every((p) => p.kind === "box"),
    "every part is a box the parametric builder supports");
  ok(!!door.geometry.transform, "the assembly carries a placement transform (sill height)");
}

const params = { width: 0.9, height: 2.1, frameThickness: 0.06, sillHeight: 0 };
// It builds, and the overall size is the door's size
{
  const obj = buildParametricGeometry(door.geometry, params);
  ok(!!obj, "the door geometry builds");
  let meshes = 0;
  obj.traverse((o) => { if (o.isMesh) meshes++; });
  ok(meshes === 5, `the built door has 5 meshes (got ${meshes})`);
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.x, -0.45, "left edge at -width/2");
  near(box.max.x, 0.45, "right edge at +width/2");
  near(box.min.y, 0, "bottom sits on the sill");
  near(box.max.y, 2.1, "top reaches the door height");
  near(box.min.z, -0.045, "frame depth is 90 mm, half behind");
  near(box.max.z, 0.045, "frame depth is 90 mm, half in front");
}

// The leaf fills the opening the frame leaves
{
  const obj = buildParametricGeometry(door.geometry, params);
  const meshes = [];
  obj.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const leafMesh = meshes.find((m) => {
    const b = new THREE.Box3().setFromObject(m);
    return Math.abs((b.max.z - b.min.z) - 0.04) < 1e-6;
  });
  ok(!!leafMesh, "one part is the 40 mm leaf");
  const b = new THREE.Box3().setFromObject(leafMesh);
  near(b.max.x - b.min.x, 0.78, "leaf width is width - 2 x frameThickness");
  near(b.max.y - b.min.y, 1.98, "leaf height is height - 2 x frameThickness");
}

// The instance sill height moves the whole door
{
  const obj = buildParametricGeometry(door.geometry, { ...params, sillHeight: 1.0 });
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.y, 1.0, "a 1 m sill height lifts the whole assembly");
  near(box.max.y, 3.1, "and the top moves with it");
}

// A wider type widens the door and the leaf with it
{
  const obj = buildParametricGeometry(door.geometry, { ...params, width: 1.8 });
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.x, -0.9, "a 1800 mm type is 1800 mm wide");
  near(box.max.x, 0.9, "on both sides of the origin");
}

// The builder fix: a composed transform is honoured
{
  const synthetic = {
    kind: "composed",
    transform: { translate: [{ const: 1 }, { const: 2 }, { const: 3 }] },
    parts: [{ kind: "box", w: { const: 1 }, d: { const: 1 }, h: { const: 1 } }],
  };
  const obj = buildParametricGeometry(synthetic, {});
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.x, 0.5, "a composed transform moves the assembly in x");
  near(box.min.y, 1.5, "in y");
  near(box.min.z, 2.5, "and in z");
  const noTransform = buildParametricGeometry({ kind: "composed", parts: synthetic.parts }, {});
  const box2 = new THREE.Box3().setFromObject(noTransform);
  near(box2.min.x, -0.5, "a composed spec without a transform is unchanged");
}

// The rest of the library still builds
{
  let built = 0; const failed = [];
  for (const fam of families) {
    const values = {};
    for (const p of fam.parameters || []) {
      if (typeof p.default === "number") values[p.name] = p.default;
    }
    const obj = buildParametricGeometry(fam.geometry, values);
    if (obj) built++; else failed.push(fam.name);
  }
  ok(failed.length === 0, `every built-in family builds (failed: ${failed.join(", ") || "none"})`);
  ok(built === families.length, `${built} of ${families.length} built-in families build`);
}

console.log(`door family geometry: ${n} assertions passed`);
