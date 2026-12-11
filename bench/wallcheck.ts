// Does an extruded wall solid pass the commit gate in isolation?
import * as THREE from "three";
import { gateSolid, threeGeometryToIndexedMesh } from "../src/modules/solid-kernel/validation-gate";

function check(label: string, build: () => THREE.Mesh) {
  const mesh = build();
  mesh.updateMatrixWorld(true);
  const geo = mesh.geometry as THREE.BufferGeometry;
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const idx = geo.getIndex();
  const im = threeGeometryToIndexedMesh(
    pos.array as ArrayLike<number>,
    (idx?.array ?? null) as ArrayLike<number> | null,
    mesh.matrixWorld.elements as unknown as ArrayLike<number>,
  );
  const v = gateSolid(im, label);
  console.log(`\n${label}: verdict=${v.verdict} errors=${v.errors.length} faces=${im.faces.length} verts=${im.vertices.length}`);
  for (const d of v.errors.slice(0, 4)) console.log("   ", d.code, "-", d.message);
}

// a straight wall exactly as authoring.buildWallWithOpenings builds it
function wall(ax: number, az: number, bx: number, bz: number, T = 0.255, H = 3, elev = 0): THREE.Mesh {
  const L = Math.hypot(bx - ax, bz - az);
  const dirX = (bx - ax) / L, dirZ = (bz - az) / L;
  const normalX = dirZ, normalZ = -dirX;
  const posX = ax + normalX * (-T / 2);
  const posZ = az + normalZ * (-T / 2);
  const toLocal = (wx: number, wz: number): [number, number] => {
    const dx = wx - posX, dz = wz - posZ;
    return [dx * dirX + dz * dirZ, dx * normalX + dz * normalZ];
  };
  const sL = toLocal(ax + normalX * T / 2, az + normalZ * T / 2);
  const sR = toLocal(ax - normalX * T / 2, az - normalZ * T / 2);
  const eL = toLocal(bx + normalX * T / 2, bz + normalZ * T / 2);
  const eR = toLocal(bx - normalX * T / 2, bz - normalZ * T / 2);
  const shape = new THREE.Shape();
  shape.moveTo(sL[0], sL[1]);
  shape.lineTo(eL[0], eL[1]);
  shape.lineTo(eR[0], eR[1]);
  shape.lineTo(sR[0], sR[1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: H, bevelEnabled: false });
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial());
  const basis = new THREE.Matrix4().makeBasis(
    new THREE.Vector3(dirX, 0, dirZ),
    new THREE.Vector3(normalX, 0, normalZ),
    new THREE.Vector3(0, 1, 0),
  );
  mesh.quaternion.setFromRotationMatrix(basis);
  mesh.position.set(posX, elev, posZ);
  return mesh;
}

check("wall axis-aligned 0,0->6,0", () => wall(0, 0, 6, 0));
check("wall diagonal", () => wall(-0.64, 10, 11.78, -2.41));
check("plain box 1x1x1", () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
