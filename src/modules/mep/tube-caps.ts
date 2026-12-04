/**
 * Closes the two open ends of a swept tube (three.js TubeGeometry layout,
 * `closed = false`) so a round MEP elbow is a watertight solid.
 *
 * TubeGeometry stores (tubularSegments + 1) rings of (radialSegments + 1)
 * vertices (the last vertex of each ring duplicates the first, the seam).
 * Without caps every end-ring edge is used once, which the solid validator
 * reports as `non-manifold-edge` (a boundary edge). The caps sit exactly on
 * the end faces of the adjoining runs, so they are not visible.
 *
 * Pure module (no three.js) so it can be unit-tested in Node.
 */
export interface CappedTube {
  positions: number[];
  /** Same layout as the input normals, extended with one flat normal per cap vertex. */
  normals: number[];
  uvs: number[];
  index: number[];
}

export function addTubeEndCaps(
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
  uvs: ArrayLike<number>,
  index: ArrayLike<number>,
  tubularSegments: number,
  radialSegments: number,
): CappedTube {
  const ring = radialSegments + 1;
  const pos = Array.from(positions);
  const nor = Array.from(normals);
  const uv = Array.from(uvs);
  const idx = Array.from(index);
  const addCap = (ringIndex: number, startOfTube: boolean): void => {
    const base = ringIndex * ring;
    let cx = 0, cy = 0, cz = 0;
    for (let j = 0; j < radialSegments; j++) {
      cx += pos[(base + j) * 3]; cy += pos[(base + j) * 3 + 1]; cz += pos[(base + j) * 3 + 2];
    }
    cx /= radialSegments; cy /= radialSegments; cz /= radialSegments;
    // Outward normal: from the neighbouring ring's centre towards this one.
    const nb = (startOfTube ? ringIndex + 1 : ringIndex - 1) * ring;
    let nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < radialSegments; j++) {
      nx += pos[(nb + j) * 3]; ny += pos[(nb + j) * 3 + 1]; nz += pos[(nb + j) * 3 + 2];
    }
    nx = cx - nx / radialSegments; ny = cy - ny / radialSegments; nz = cz - nz / radialSegments;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    const centre = pos.length / 3;
    pos.push(cx, cy, cz);
    nor.push(nx, ny, nz);
    uv.push(0, 0);
    // Duplicate the ring so the cap has its own flat normals (no shading bleed onto the tube).
    const capRing = pos.length / 3;
    for (let j = 0; j < radialSegments; j++) {
      pos.push(pos[(base + j) * 3], pos[(base + j) * 3 + 1], pos[(base + j) * 3 + 2]);
      nor.push(nx, ny, nz);
      uv.push(0, 0);
    }
    for (let j = 0; j < radialSegments; j++) {
      const a = capRing + j;
      const b = capRing + ((j + 1) % radialSegments);
      // Side faces use edge ring[j] -> ring[j-1] at the start and ring[j-1] -> ring[j] at the end;
      // the cap must use the opposite direction at each end.
      if (startOfTube) idx.push(centre, a, b);
      else idx.push(centre, b, a);
    }
  };
  addCap(0, true);
  addCap(tubularSegments, false);
  return { positions: pos, normals: nor, uvs: uv, index: idx };
}
