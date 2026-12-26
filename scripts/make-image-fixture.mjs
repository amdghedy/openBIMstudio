#!/usr/bin/env node
/**
 * Builds tests/fixtures/image-reference.dxf — a drawing that references a raster
 * image, which is the only way a CAD file ever carries one.
 *
 * The point of the fixture: a DXF or DWG never contains pixels. It carries a
 * path (IMAGEDEF group 1) and the placement (insertion point, the u/v pixel
 * axes, the size in pixels, and the clip boundary). A viewer can only draw the
 * image once the raster file itself is supplied, which is what IMAGEATTACH is
 * for; until then it draws the frame so the placement is visible.
 *
 * Everything here is invented; no client drawing is involved.
 *
 *   node scripts/make-image-fixture.mjs [out.dxf]
 */
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] ?? path.join(process.cwd(), "tests", "fixtures", "image-reference.dxf");
const mode = process.argv[3] ?? "plain"; // plain | clipped | invert-noname
const g = (...pairs) => pairs.map(([code, value]) => `${code}\n${value}\n`).join("");

// "invert-noname" writes the case that used to draw nothing at all: an inverted
// clip (group 290 = 0, keep what is outside) and no file name in the drawing.
// The frame must still say what it is.
const FILE = mode === "invert-noname" ? "" : "ceiling-tile-photo.jpg";
const PX_W = 1000, PX_H = 750;

// One pixel is 2 mm in X and 2 mm in Y: a 2000 x 1500 mm image on the plan.
const U = [2.0, 0.0, 0.0];
const V = [0.0, 2.0, 0.0];

const dxf = [
  g([0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$INSUNITS"], [70, 4],
    [9, "$EXTMIN"], [10, -500.0], [20, -500.0], [30, 0.0],
    [9, "$EXTMAX"], [10, 2500.0], [20, 2000.0], [30, 0.0],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LTYPE"], [70, 1],
    [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0.0],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "LAYER"], [70, 2],
    [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"], [370, -3],
    [0, "LAYER"], [2, "A-IMG"], [70, 0], [62, 7], [6, "CONTINUOUS"], [370, -3],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "STYLE"], [70, 1],
    [0, "STYLE"], [2, "STANDARD"], [70, 0], [40, 0.0], [41, 1.0], [50, 0.0], [71, 0], [42, 2.5], [3, "txt"], [4, ""],
    [0, "ENDTAB"],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "BLOCKS"], [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "ENTITIES"],
    // A boundary the image sits inside, so its placement is readable on screen.
    [0, "LINE"], [5, "F1"], [8, "A-IMG"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, -500.0], [20, -500.0], [30, 0.0], [11, 2500.0], [21, -500.0], [31, 0.0],
    [0, "LINE"], [5, "F2"], [8, "A-IMG"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, 2500.0], [20, -500.0], [30, 0.0], [11, 2500.0], [21, 2000.0], [31, 0.0],
    [0, "LINE"], [5, "F3"], [8, "A-IMG"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, 2500.0], [20, 2000.0], [30, 0.0], [11, -500.0], [21, 2000.0], [31, 0.0],
    [0, "LINE"], [5, "F4"], [8, "A-IMG"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, -500.0], [20, 2000.0], [30, 0.0], [11, -500.0], [21, -500.0], [31, 0.0],

    // The image itself: insertion point, pixel axes, pixel size, definition handle.
    [0, "IMAGE"], [5, "IMG1"], [8, "A-IMG"], [100, "AcDbEntity"], [100, "AcDbRasterImage"],
    [10, 0.0], [20, 0.0], [30, 0.0],
    [11, U[0]], [21, U[1]], [31, U[2]],
    [12, V[0]], [22, V[1]], [32, V[2]],
    [13, PX_W], [23, PX_H],
    [340, "DEF1"],
    [70, 7], [280, mode === "invert-noname" ? 1 : 0], [281, 50], [282, 50], [283, 0],
    ...(mode === "invert-noname" ? [[290, 0]] : []),
    // Clip boundary: group 71 1 = two opposite corners, 2 = polygon. The
    // clipped variant shows the left half of the raster only.
    ...(mode === "clipped"
      ? [[71, 1], [91, 2], [14, -0.5], [24, -0.5], [14, PX_W / 2], [24, PX_H + 0.5]]
      : [[71, 1], [91, 2], [14, -0.5], [24, -0.5], [14, PX_W + 0.5], [24, PX_H + 0.5]]),
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "OBJECTS"],
    [0, "IMAGEDEF"], [5, "DEF1"], [100, "AcDbRasterImageDef"],
    [90, 0], [1, FILE], [10, PX_W], [20, PX_H], [11, 2.0], [21, 2.0], [280, 1], [281, 1],
    [0, "ENDSEC"]),

  g([0, "EOF"]),
].join("");

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, dxf);
console.log(`${out}: ${dxf.length} bytes, image ${FILE} ${PX_W}x${PX_H} px at ${U[0]} x ${V[1]} mm per pixel`);
