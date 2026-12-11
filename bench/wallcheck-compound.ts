// Are the compound wall's layer solids closed? The deployed app logs
// "geometry committed with a recorded validity warning (non-manifold-edge)"
// for a wall drawn with the Wall tool, and every hosted opening then fails to
// cut ("the wall is shown uncut").
import { buildCompoundWall, parseWallLayers } from "../src/modules/bim-gaps/m2-geometry";
import { gateSolid, threeGeometryToIndexedMesh } from "../src/modules/solid-kernel/validation-gate";

const layerStr = "Exterior Finish 0.025|#c4b59a; Structure Core 0.20|#a8a29e; Interior Finish 0.03|#e7e5e4";
const layers = parseWallLayers(layerStr, 0.255);
const geo = buildCompoundWall({ start: [0, 0], end: [6, 0], height: 3, thickness: 0.255, elevation: 0 }, layers, "#d9d4c7");
if (!geo) {
  console.log("no geometry");
  process.exit(1);
}
for (const part of geo.parts) {
  const im = threeGeometryToIndexedMesh(part.positions as ArrayLike<number>, null, null);
  const v = gateSolid(im, `layer:${part.name}`);
  console.log(`${part.name}: verdict=${v.verdict} faces=${im.faces.length} verts=${im.vertices.length}`);
  for (const d of v.errors.slice(0, 3)) console.log("   ", d.code, "-", d.message);
  if (!v.errors.length) for (const d of v.diagnostics.slice(0, 3)) console.log("   (warn)", d.code, "-", d.message);
}
