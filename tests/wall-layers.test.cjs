// parseWallLayers must understand the layer string every default wall carries. It used to understand only the
// legacy "Name:0.1, Name:0.05" form, so the factory string "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; ..."
// produced ONE layer of NaN->0 thickness: a zero-thickness sheet (volume 0, non-manifold-edge, inverted-volume).
const { execSync } = require("node:child_process");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os"), assert = require("node:assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "wall-layers-"));
execSync(`npx tsc src/modules/bim-gaps/m2-geometry.ts src/modules/solid-kernel/validation-gate.ts src/modules/solid-kernel/general-csg.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`, { stdio: "inherit", cwd: root });
const find = (n) => { const w = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? w(path.join(d, e.name)) : [path.join(d, e.name)]); return w(out).find((f) => f.endsWith(n)); };
const { parseWallLayers, buildCompoundWall } = require(find("m2-geometry.js"));
const { gateSolid, threeGeometryToIndexedMesh } = require(find("validation-gate.js"));
const { generalBoolean } = require(find("general-csg.js"));

const FACTORY = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("factory string gives three layers with the right thicknesses and colours", () => {
  const l = parseWallLayers(FACTORY, 0.255);
  assert.deepStrictEqual(l.map((x) => x.name), ["Exterior Finish", "Structure Core", "Interior Finish"]);
  assert.deepStrictEqual(l.map((x) => +x.thickness.toFixed(4)), [0.025, 0.2, 0.03]);
  assert.deepStrictEqual(l.map((x) => x.color), ["#c4b59a", "#a8a29e", "#e7e5e4"]);
});
t("legacy comma form still works", () => {
  const l = parseWallLayers("Brick:0.1, Insulation:0.05, Gypsum:0.015", 0.165);
  assert.deepStrictEqual(l.map((x) => x.name), ["Brick", "Insulation", "Gypsum"]);
  assert.ok(Math.abs(l.reduce((a, x) => a + x.thickness, 0) - 0.165) < 1e-9);
});
t("single layer preset and unit suffixes", () => {
  assert.equal(parseWallLayers("Concrete Core 0.30|#9ca3af", 0.3).length, 1);
  const mm = parseWallLayers("Gypsum 12.5 mm|#f5f5f4; Stud Core 100 mm|#d6d3d1; Gypsum 12.5 mm|#f5f5f4", 0.125);
  assert.deepStrictEqual(mm.map((x) => +x.thickness.toFixed(4)), [0.0125, 0.1, 0.0125]);
});
t("garbage or empty never yields a zero-thickness layer", () => {
  for (const bad of ["", "   ", "nonsense", "A:zero, B:-1", ";;;"]) {
    const l = parseWallLayers(bad, 0.2);
    assert.ok(l.length >= 1 && l.every((x) => x.thickness > 0), JSON.stringify(bad));
  }
});
t("default wall: three layers, each a clean solid, total volume = L x H x T", () => {
  const p = { start: [0, 0], end: [3, 0], height: 2.8, thickness: 0.255, elevation: 0 };
  const geo = buildCompoundWall(p, parseWallLayers(FACTORY, 0.255), "#ccc");
  assert.equal(geo.parts.length, 3);
  let vol = 0;
  for (const part of geo.parts) {
    const g = gateSolid(threeGeometryToIndexedMesh(part.positions, null), "wall", {});
    assert.deepStrictEqual(g.diagnostics.map((d) => d.code), [], part.name);
    vol += g.volume;
  }
  assert.ok(Math.abs(vol - 3 * 2.8 * 0.255) < 1e-6, "volume " + vol);
});
t("every layer of a 6 m wall takes a door AND a window in ONE general-kernel cut, volume exact, gate clean", () => {
  const fr = Math.fround;
  const box = (cx, cy, w, h, d) => {
    const x = w / 2, y = h / 2, z = d / 2;
    const vertices = [[-x,-y,-z],[x,-y,-z],[x,y,-z],[-x,y,-z],[-x,-y,z],[x,-y,z],[x,y,z],[-x,y,z]].map((a) => ({ x: fr(a[0] + cx), y: fr(a[1] + cy), z: fr(a[2]) }));
    const faces = [[0,3,2],[0,2,1],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[3,0,4],[3,4,7]];
    return { vertices, faces };
  };
  const door = box(1.5, 1.05, 0.9, 2.1, 0.605), win = box(4.2, 1.6, 1.2, 1.4, 0.605);
  const cutter = { vertices: [...door.vertices, ...win.vertices], faces: [...door.faces, ...win.faces.map((f) => f.map((i) => i + 8))] };
  const geo = buildCompoundWall({ start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 }, parseWallLayers(FACTORY, 0.255), "#ccc");
  const thick = [0.025, 0.2, 0.03];
  geo.parts.forEach((part, i) => {
    const wall = threeGeometryToIndexedMesh(new Float32Array(part.positions), null);
    const g = gateSolid(generalBoolean("subtract", wall, cutter), "wall", { recordQuarantine: false });
    assert.deepStrictEqual(g.diagnostics.map((d) => d.code), [], part.name);
    const expected = 6 * 3 * thick[i] - (0.9 * 2.1 + 1.2 * 1.4) * thick[i];
    assert.ok(Math.abs(Math.abs(g.volume) - expected) < 1e-4, part.name + " " + g.volume + " vs " + expected);
  });
});
fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
