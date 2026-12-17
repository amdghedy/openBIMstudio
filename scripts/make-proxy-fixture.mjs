#!/usr/bin/env node
/**
 * Builds tests/fixtures/proxy-aec.dxf — a drawing that carries AEC objects the
 * way an AEC-based CAD writes them: as proxy entities.
 *
 * A wall, door or window in AutoCAD Architecture is a custom object. When a file
 * is written without that application, the object becomes an ACAD_PROXY_ENTITY:
 * the file keeps the object's class name and its extents, but not geometry a
 * plain CAD program can draw. Dropping it silently leaves a wall-shaped hole, so
 * the editor draws the extents as a stand-in frame and reports the class.
 *
 * Everything here is invented; no client drawing is involved.
 *
 *   node scripts/make-proxy-fixture.mjs [out.dxf]
 */
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] ?? path.join(process.cwd(), "tests", "fixtures", "proxy-aec.dxf");
const g = (...pairs) => pairs.map(([code, value]) => `${code}\n${value}\n`).join("");

const poly = (pts) => [
  [0, "LWPOLYLINE"], [5, "A1"], [100, "AcDbEntity"], [8, "0"], [100, "AcDbPolyline"],
  [90, pts.length], [70, 1],
  ...pts.flatMap(([x, y]) => [[10, x], [20, y]]),
];

/** A proxy entity: class name in group 3, extents between 10/20 and 11/21. */
const proxy = (handle, cls, x0, y0, x1, y1) => [
  [0, "ACAD_PROXY_ENTITY"], [5, handle], [100, "AcDbEntity"], [8, "AEC"], [100, "AcDbProxyEntity"],
  [90, 100], [91, 1], [92, 160], [93, 0], [330, "0"],
  [3, cls],
  [10, x0], [20, y0], [30, 0], [11, x1], [21, y1], [31, 0],
];

const dxf = [
  g([0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$INSUNITS"], [70, 4],
    [9, "$EXTMIN"], [10, 0.0], [20, 0.0], [30, 0.0],
    [9, "$EXTMAX"], [10, 1100.0], [20, 720.0], [30, 0.0],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LAYER"], [70, 1],
    [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "AEC"], [70, 0], [62, 5], [6, "CONTINUOUS"],
    [0, "ENDTAB"],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "ENTITIES"],
    // one ordinary closed polyline, so the fixture also shows what drawn
    // geometry looks like next to a placeholder
    ...poly([[0, 0], [600, 0], [600, 400], [0, 400]]),
    ...proxy("P1", "AecDbWall", 0, 600, 900, 720),
    ...proxy("P2", "AecDbDoor", 1000, 600, 1100, 700),
    [0, "ENDSEC"]),

  g([0, "EOF"]),
].join("");

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, dxf);
console.log(`${out}: ${dxf.length} bytes, 2 proxy objects (AecDbWall 900×120, AecDbDoor 100×100) and one drawn polyline`);
