// Compound wall layers: the shipped wall-type strings must parse into real
// layers that add up to the wall thickness, and every layer must be a closed
// solid — a zero-thickness layer is a degenerate solid the boolean cutter
// refuses, which is why doors, windows and openings reported "the wall is
// shown uncut" on every compound wall.
import assert from "node:assert";
import * as THREE from "three";
import { buildCompoundWall, parseWallLayers } from "../src/modules/bim-gaps/m2-geometry";
import { gateSolid, threeGeometryToIndexedMesh } from "../src/modules/solid-kernel/validation-gate";
import { subtractThreeMesh } from "../src/modules/solid-kernel/three-boolean";
import { WALL_TYPE_PRESETS } from "../src/modules/architecture-depth/wall-types";

let pass = 0, fail = 0;
const t = (name: string, fn: () => void) => {
  try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + (e as Error).message); }
};
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// The default wall type the Wall tool stamps on every wall it draws.
const DEFAULT_LAYERS = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";

t("the default wall type parses into three layers summing to the wall thickness", () => {
  const layers = parseWallLayers(DEFAULT_LAYERS, 0.255);
  assert.equal(layers.length, 3, "three layers");
  assert.deepEqual(layers.map((l) => l.name), ["Exterior Finish", "Structure Core", "Interior Finish"]);
  near(layers.reduce((s, l) => s + l.thickness, 0), 0.255);
  assert.equal(layers[0].color, "#c4b59a", "the colour after the pipe is the layer colour");
});

t("every shipped wall type parses into layers that fill its thickness", () => {
  for (const preset of WALL_TYPE_PRESETS) {
    if (!preset.layers) continue;
    const layers = parseWallLayers(preset.layers, preset.thickness);
    assert.ok(layers.length >= 1, `${preset.id}: at least one layer`);
    for (const l of layers) assert.ok(l.thickness > 1e-6, `${preset.id}: ${l.name} has a real thickness`);
    near(layers.reduce((s, l) => s + l.thickness, 0), preset.thickness, 1e-3);
  }
});

t("the legacy name:thickness, comma form still parses", () => {
  const layers = parseWallLayers("Brick:0.1, Insulation:0.05, Gypsum:0.015", 0.165);
  assert.equal(layers.length, 3);
  near(layers.reduce((s, l) => s + l.thickness, 0), 0.165, 1e-3);
});

t("a layer string with no usable thickness falls back to one solid core", () => {
  const layers = parseWallLayers("Exterior Finish|#c4b59a; Structure Core|#a8a29e", 0.25);
  assert.equal(layers.length, 1);
  near(layers[0].thickness, 0.25);
});

t("every layer of the default compound wall is a closed solid", () => {
  const layers = parseWallLayers(DEFAULT_LAYERS, 0.255);
  const geo = buildCompoundWall(
    { start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 },
    layers,
    "#d9d4c7",
  );
  assert.ok(geo, "compound geometry");
  assert.equal(geo!.parts.length, 3);
  for (const part of geo!.parts) {
    const im = threeGeometryToIndexedMesh(part.positions, null, null);
    const verdict = gateSolid(im, `layer:${part.name}`);
    assert.equal(verdict.verdict, "ok", `${part.name}: ${verdict.errors.map((e) => e.message).join("; ")}`);
  }
});

t("a zero-thickness layer never reaches the mesh builder", () => {
  const geo = buildCompoundWall(
    { start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 },
    [{ name: "Degenerate", thickness: 0, color: "#ffffff" }],
    "#d9d4c7",
  );
  assert.ok(geo, "geometry");
  assert.equal(geo!.parts.length, 1, "one fallback core layer");
  const im = threeGeometryToIndexedMesh(geo!.parts[0].positions, null, null);
  assert.equal(gateSolid(im, "fallback").verdict, "ok", "the fallback core is a closed solid");
});

t("the layer solids tile the wall thickness side by side", () => {
  const layers = parseWallLayers(DEFAULT_LAYERS, 0.255);
  const geo = buildCompoundWall(
    { start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 },
    layers,
    "#d9d4c7",
  )!;
  let minZ = Infinity, maxZ = -Infinity;
  for (const part of geo.parts) {
    for (let i = 2; i < part.positions.length; i += 3) {
      minZ = Math.min(minZ, part.positions[i]);
      maxZ = Math.max(maxZ, part.positions[i]);
    }
  }
  near(maxZ - minZ, 0.255, 1e-6);
  // and the mesh a viewer builds from them is a mesh, not an empty group
  const g = new THREE.Group();
  for (const part of geo.parts) {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
    g.add(new THREE.Mesh(bg, new THREE.MeshLambertMaterial()));
  }
  assert.equal(g.children.length, 3);
});

t("a door cuts through a real layer solid (the path every hosted opening takes)", () => {
  const layers = parseWallLayers(DEFAULT_LAYERS, 0.255);
  const geo = buildCompoundWall(
    { start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 },
    layers,
    "#d9d4c7",
  )!;
  for (const part of geo.parts) {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.Float32BufferAttribute(part.positions, 3));
    const layerMesh = new THREE.Mesh(bg, new THREE.MeshLambertMaterial());
    layerMesh.updateMatrixWorld(true);
    const cutter = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.1, 0.3), new THREE.MeshLambertMaterial({ visible: false }));
    // the layer runs along +x at z=0 (y up); cut at mid-length, floor to 2.1 m
    cutter.position.set(3, 1.05, 0);
    cutter.updateMatrixWorld(true);
    const out = subtractThreeMesh(layerMesh, cutter, layerMesh.material as THREE.Material, `wall:test ${part.name}`);
    assert.ok(out.cut, `${part.name} was not cut: ${out.failure?.reason ?? "unknown"}`);
  }
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
