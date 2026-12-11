// The actual cut, in Node: extrude wall (proven manifold) minus a door box,
// exactly as buildWallWithOpenings does it, through subtractThreeMesh.
import * as THREE from "three";
import { subtractThreeMesh } from "../src/modules/solid-kernel/three-boolean";

const L = 6, T = 0.255, H = 3;
const shape = new THREE.Shape();
shape.moveTo(0, T / 2);
shape.lineTo(L, T / 2);
shape.lineTo(L, -T / 2);
shape.lineTo(0, -T / 2);
shape.closePath();
const wallMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: H, bevelEnabled: false }), new THREE.MeshLambertMaterial());
wallMesh.updateMatrixWorld(true);

const hole = new THREE.Mesh(new THREE.BoxGeometry(0.9, T + 0.2, 2.1), new THREE.MeshLambertMaterial({ visible: false }));
hole.position.set(3, 0, 0 + 2.1 / 2); // local frame: z is up for the extruded wall
hole.updateMatrixWorld(true);

const out = subtractThreeMesh(wallMesh, hole, wallMesh.material as THREE.Material, "wall:test door test");
console.log("cut:", out.cut, "engine:", out.engine, "fallback:", out.fallbackUsed);
if (!out.cut) {
  console.log("reason:", out.failure?.reason);
  for (const d of (out.failure?.diagnostics ?? []).slice(0, 5)) console.log("  ", d.code, "-", d.message);
} else {
  const pos = (out.mesh.geometry as THREE.BufferGeometry).getAttribute("position");
  console.log("result triangles:", pos.count / 3);
}
