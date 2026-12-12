/**
 * tests/plan-fragment-gpu-attribute.test.ts
 *
 * Fragments 3.x uploads each tile and then leaves a GPU-only position
 * attribute behind: the attribute object is still there, with a count and an
 * itemSize, but its CPU `array` is undefined. `getElementTriangles` read it
 * with `Vector3.fromBufferAttribute`, which ends in
 * `BufferAttribute.getX` → `this.array[index * itemSize]`, so every element of
 * a perfectly intact model threw
 *   TypeError: Cannot read properties of undefined (reading '0')
 * and the plan drew a bounding-box footprint for all of them. The reason
 * recorder never saw it, so the coverage report said "unknown" as well.
 *
 * These assertions pin the two halves of the fix: a mesh with no readable CPU
 * positions returns empty instead of throwing (clash, quantities, schedules and
 * the plan all call this function), and a mesh that does carry its array still
 * produces triangles, so the guard cannot quietly switch the normal path off.
 *
 * Run: npx tsx tests/plan-fragment-gpu-attribute.test.ts
 */
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  getElementTriangles,
  getElementTrianglesExact,
  getNoTriangleReason,
} from "../src/modules/clash/geometry";

/** A position attribute shaped like the one Fragments leaves after upload. */
function gpuOnlyPositionAttribute(count: number): any {
  return {
    isBufferAttribute: true,
    name: "",
    itemSize: 3,
    count,
    normalized: false,
    usage: 35044,
    updateRanges: [],
    gpuType: 1013,
    version: 0,
    // No `array`, no `data`: there is nothing on the CPU to read. This is the
    // whole shape of the bug, and getX throws exactly as it does in the browser.
    getX(index: number): number {
      return (this as any).array[index * (this as any).itemSize];
    },
  };
}

function fakeModel(mesh: any): any {
  const root: any = {
    traverse(cb: (o: any) => void) {
      cb(root);
      cb(mesh);
    },
    updateMatrixWorld() {},
    matrixWorld: new THREE.Matrix4(),
    children: [mesh],
  };
  return root;
}

function gpuOnlyMesh(): any {
  return {
    isMesh: true,
    type: "Mesh",
    userData: {},
    matrixWorld: new THREE.Matrix4(),
    updateMatrixWorld() {},
    geometry: {
      attributes: { position: gpuOnlyPositionAttribute(9) },
      index: null,
      userData: {},
    },
  };
}

function readableMesh(): any {
  const geo = new THREE.BufferGeometry();
  // One triangle in the XZ plane at y = 0.
  geo.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1]),
      3,
    ),
  );
  return {
    isMesh: true,
    type: "Mesh",
    userData: {},
    matrixWorld: new THREE.Matrix4(),
    updateMatrixWorld() {},
    geometry: geo,
  };
}

// 1. The GPU-only attribute must not throw, and must not pretend to have triangles.
{
  const mesh = gpuOnlyMesh();
  const model = fakeModel(mesh);
  let tris: any = "unset";
  assert.doesNotThrow(() => {
    tris = getElementTriangles(model, 564);
  }, "a GPU-only position attribute must not throw out of the triangle walk");
  assert.equal(tris, null, "no readable CPU positions means no triangles");
  assert.equal(
    getNoTriangleReason(model, 564),
    "no-geometry",
    "the reason is recorded, so the coverage report does not say unknown",
  );

  let exact: any = "unset";
  assert.doesNotThrow(() => {
    exact = getElementTrianglesExact(model, 564);
  }, "the exact extractor shares the same guard");
  assert.equal(exact, null);
}

// 2. An interleaved attribute keeps its data on the buffer and stays readable.
{
  const geo = new THREE.BufferGeometry();
  const interleaved = new THREE.InterleavedBuffer(
    new Float32Array([0, 0, 0, 1, 0, 0, 1, 0, 1]),
    3,
  );
  geo.setAttribute(
    "position",
    new THREE.InterleavedBufferAttribute(interleaved, 3, 0),
  );
  const mesh: any = {
    isMesh: true,
    type: "Mesh",
    userData: {},
    matrixWorld: new THREE.Matrix4(),
    updateMatrixWorld() {},
    geometry: geo,
  };
  const tris = getElementTriangles(fakeModel(mesh), 1);
  assert.ok(
    tris && tris.length === 1,
    "an interleaved position attribute still yields its triangles",
  );
}

// 3. The normal path still works, so the guard did not disable the walk.
{
  const tris = getElementTriangles(fakeModel(readableMesh()), 7);
  assert.ok(tris && tris.length === 1, "a readable mesh still returns triangles");
  const t = tris[0];
  assert.equal(t.length, 9, "a triangle is nine floats");
  assert.ok(t.every(Number.isFinite), "every coordinate is finite");
}

console.log("plan-fragment-gpu-attribute: ok");
