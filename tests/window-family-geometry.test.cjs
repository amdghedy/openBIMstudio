// tests/window-family-geometry.test.cjs
//
// The built-in "Basic Window" had the same shape of fault as the door: a
// 0.03 m box. A window that draws as a slab is the second thing a BIM manager
// checks after the door.
//
// It is now a composed recipe: head, two jambs and a sill sized from
// width / height / frameThickness, plus thin glazing filling the opening they
// leave, with the whole assembly placed at the instance sill height (which
// relies on the composed-transform fix that ships with the door patch).
//
// Run: node tests/window-family-geometry.test.cjs
// CI:  test:window-family-geometry (package.json - auto-discovered)

const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const near = (a, b, m, eps = 1e-6) => { assert.ok(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`); n++; };

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".window-geom-test-"));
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
const win = families.find((f) => f.category === "window");
ok(!!win, "the built-in set still has a window family");

// The recipe is a frame with glazing, not a slab
{
  ok(win.geometry.kind === "composed", "the window geometry is composed, not a single box");
  ok(Array.isArray(win.geometry.parts) && win.geometry.parts.length === 5,
    "five parts: head, two jambs, sill, glazing");
  ok(win.geometry.parts.every((p) => p.kind === "box"),
    "every part is a box the parametric builder supports");
  ok(!!win.geometry.transform, "the assembly carries a placement transform (sill height)");
}

const params = { width: 1.2, height: 1.4, frameThickness: 0.05, sillHeight: 0.9 };
// It builds at its sill height, and the overall size is the window's size
{
  const obj = buildParametricGeometry(win.geometry, params);
  ok(!!obj, "the window geometry builds");
  let meshes = 0;
  obj.traverse((o) => { if (o.isMesh) meshes++; });
  ok(meshes === 5, `the built window has 5 meshes (got ${meshes})`);
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.x, -0.6, "left edge at -width/2");
  near(box.max.x, 0.6, "right edge at +width/2");
  near(box.min.y, 0.9, "the 900 mm sill height places the window head");
  near(box.max.y, 2.3, "the top is sill + height");
  near(box.min.z, -0.035, "frame depth is 70 mm, half behind");
  near(box.max.z, 0.035, "frame depth is 70 mm, half in front");
}

// The glazing fills the opening the frame leaves
{
  const obj = buildParametricGeometry(win.geometry, params);
  const meshes = [];
  obj.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const glass = meshes.find((m) => {
    const b = new THREE.Box3().setFromObject(m);
    return Math.abs((b.max.z - b.min.z) - 0.012) < 1e-6;
  });
  ok(!!glass, "one part is the 12 mm glazing");
  const b = new THREE.Box3().setFromObject(glass);
  near(b.max.x - b.min.x, 1.1, "glazing width is width - 2 x frameThickness");
  near(b.max.y - b.min.y, 1.3, "glazing height is height - 2 x frameThickness");
}

// A zero sill height drops the assembly to the floor
{
  const obj = buildParametricGeometry(win.geometry, { ...params, sillHeight: 0 });
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.y, 0, "a 0 m sill height sits on the level");
}

// A wider type widens the window and the glazing with it
{
  const obj = buildParametricGeometry(win.geometry, { ...params, width: 1.5, height: 1.5 });
  const box = new THREE.Box3().setFromObject(obj);
  near(box.min.x, -0.75, "a 1500 mm type is 1500 mm wide");
  near(box.max.x, 0.75, "on both sides of the origin");
  near(box.max.y - box.min.y, 1.5, "and 1500 mm tall");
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

console.log(`window family geometry: ${n} assertions passed`);
