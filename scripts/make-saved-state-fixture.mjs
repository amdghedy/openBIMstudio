#!/usr/bin/env node
/**
 * Builds tests/fixtures/saved-state.dxf — a synthetic drawing saved the way a
 * user leaves a real one: a non-default view, a rotated UCS, a layout tab, a
 * named view, and layers that are frozen, off and locked.
 *
 * Every coordinate is invented. The file exists so "opens in the state it was
 * saved in" can be proved rather than asserted:
 *
 *   saved view      $VIEWCTR 2500,1800  $VIEWSIZE 900  $VIEWTWIST 0
 *                   (the drawing's geometry sits at the origin, so a viewer that
 *                    ignores the saved view opens on the geometry, not here)
 *   UCS             $UCSORG 1000,500,0  $UCSXDIR 0.866,0.5,0 (30 degrees)
 *   layers          A-ON (draws), A-FROZEN (frozen, must not draw),
 *                   A-OFF (off, must not draw), A-LOCKED (draws, not editable)
 *   layout          "MEP PLAN" with one viewport at a known scale
 *   named view      "GRID A" over the grid block
 *
 *   node scripts/make-saved-state-fixture.mjs [out.dxf]
 */
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] ?? path.join(process.cwd(), "tests", "fixtures", "saved-state.dxf");
const g = (...pairs) => pairs.map(([code, value]) => `${code}\n${value}\n`).join("");

// One horizontal line per layer, so each layer state is visible in a render.
const lineOn = (h, layer, y) => g(
  [0, "LINE"], [5, h], [8, layer], [100, "AcDbEntity"], [100, "AcDbLine"],
  [10, 0.0], [20, y], [30, 0.0], [11, 800.0], [21, y], [31, 0.0],
);

// The paper-space viewport: id 2 (a real viewport, id 1 is the sheet itself),
// a 400x250 window on the sheet showing model space at 1:100 (viewHeight 250).
const paperViewport = g(
  [0, "VIEWPORT"], [5, "P2"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbViewport"],
  [67, 1], [10, 420.0], [20, 148.0], [30, 0.0],
  [40, 250.0], [41, 400.0],
  [68, 2], [69, 2],
  [12, 400.0], [22, 400.0], [13, 0.0], [23, 0.0],
  [14, 10.0], [24, 10.0], [15, 10.0], [25, 10.0],
  [16, 0.0], [26, 0.0], [36, 1.0],
  [17, 0.0], [27, 0.0], [37, 0.0],
  [42, 50.0], [43, 0.0], [44, 0.0], [45, 250.0], [50, 0.0], [51, 0.0],
  [72, 100], [90, 0],
);

const dxf = [
  g([0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$INSUNITS"], [70, 4],
    [9, "$EXTMIN"], [10, 0.0], [20, 0.0], [30, 0.0],
    [9, "$EXTMAX"], [10, 800.0], [20, 400.0], [30, 0.0],
    // The saved view: far from the geometry on purpose.
    [9, "$VIEWCTR"], [10, 2500.0], [20, 1800.0], [30, 0.0],
    [9, "$VIEWSIZE"], [40, 900.0],
    [9, "$VIEWTWIST"], [50, 0.0],
    // The drawing's UCS: rotated 30 degrees, offset from the WCS origin.
    [9, "$UCSORG"], [10, 1000.0], [20, 500.0], [30, 0.0],
    [9, "$UCSXDIR"], [10, 0.8660254037844387], [20, 0.5], [30, 0.0],
    [9, "$UCSYDIR"], [10, -0.5], [20, 0.8660254037844387], [30, 0.0],
    [9, "$UCSNAME"], [2, "SITE GRID"],
    [0, "ENDSEC"]),
  g([0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LTYPE"], [70, 1],
    [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0.0],
    [0, "ENDTAB"],
    // Layer flags: 70 bit 1 = frozen, bit 4 = locked; a negative colour index means off.
    [0, "TABLE"], [2, "LAYER"], [70, 5],
    [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "A-ON"], [70, 0], [62, 3], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "A-FROZEN"], [70, 1], [62, 1], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "A-OFF"], [70, 0], [62, -5], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "A-LOCKED"], [70, 4], [62, 4], [6, "CONTINUOUS"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "STYLE"], [70, 1],
    [0, "STYLE"], [2, "STANDARD"], [70, 0], [40, 0.0], [41, 1.0], [50, 0.0], [71, 0], [42, 2.5], [3, "txt"],
    [0, "ENDTAB"],
    // Named UCS, as AutoCAD stores it in the UCS table.
    [0, "TABLE"], [2, "UCS"], [70, 1],
    [0, "UCS"], [2, "SITE GRID"], [70, 0],
    [10, 1000.0], [20, 500.0], [30, 0.0],
    [11, 0.8660254037844387], [21, 0.5], [31, 0.0],
    [12, -0.5], [22, 0.8660254037844387], [32, 0.0],
    [79, 0], [146, 0.0],
    [0, "ENDTAB"],
    // Named view, as AutoCAD stores it in the VIEW table.
    [0, "TABLE"], [2, "VIEW"], [70, 1],
    [0, "VIEW"], [2, "GRID A"], [70, 0],
    [40, 400.0], [10, 400.0], [20, 200.0], [30, 0.0],
    [41, 800.0], [11, 0.0], [21, 0.0], [31, 0.0],
    [12, 1.0], [22, 0.0], [32, 0.0],
    [42, 50.0], [43, 0.0], [44, 0.0], [50, 0.0], [71, 0],
    [281, 0], [72, 0],
    [0, "ENDTAB"],
    // Active model viewport: the saved view the editor opens with.
    [0, "TABLE"], [2, "VPORT"], [70, 1],
    [0, "VPORT"], [2, "*Active"], [70, 0],
    [10, 0.0], [20, 0.0],
    [11, 1.0], [21, 1.0], [12, 2500.0], [22, 1800.0],
    [13, 0.0], [23, 0.0], [14, 10.0], [24, 10.0], [15, 10.0], [25, 10.0],
    [16, 0.0], [26, 0.0], [36, 1.0], [17, 0.0], [27, 0.0], [37, 0.0],
    [40, 900.0], [41, 1.6], [42, 50.0], [43, 0.0], [44, 0.0], [50, 0.0],
    [51, 0.0], [71, 0], [72, 100], [73, 1], [74, 3], [75, 0], [76, 0], [77, 0], [78, 0],
    [0, "ENDTAB"],
    [0, "ENDSEC"]),
  g([0, "SECTION"], [2, "BLOCKS"]) +
  g([0, "BLOCK"], [5, "PB"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockBegin"],
    [2, "*Paper_Space"], [70, 1], [10, 0.0], [20, 0.0], [30, 0.0], [3, "*Paper_Space"]) +
  paperViewport +
  g([0, "ENDBLK"], [5, "PE"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockEnd"]) +
  g([0, "ENDSEC"]),
  g([0, "SECTION"], [2, "ENTITIES"]) +
  lineOn("E1", "A-ON", 100) +
  lineOn("E2", "A-FROZEN", 200) +
  lineOn("E3", "A-OFF", 300) +
  lineOn("E4", "A-LOCKED", 400) +
  g([0, "ENDSEC"]),
  g([0, "SECTION"], [2, "OBJECTS"],
    [0, "DICTIONARY"], [5, "C"], [330, "0"], [100, "AcDbDictionary"], [281, 1],
    [3, "ACAD_LAYOUT"], [350, "L0"],
    [0, "DICTIONARY"], [5, "L0"], [330, "C"], [100, "AcDbDictionary"], [281, 1],
    [3, "MEP PLAN"], [350, "L1"],
    [0, "LAYOUT"], [5, "L1"], [330, "L0"], [100, "AcDbPlotSettings"],
    [1, ""], [2, "none_device"], [4, "ISO_A3_(420.00_x_297.00_MM)"],
    [6, ""], [40, 7.5], [41, 20.0], [42, 7.5], [43, 20.0],
    [44, 420.0], [45, 297.0], [46, 0.0], [47, 0.0], [48, 0.0], [49, 0.0],
    [140, 0.0], [141, 0.0], [142, 1.0], [143, 1.0],
    [70, 1024], [72, 1], [73, 1], [74, 0], [7, ""], [75, 0],
    [147, 1.0], [148, 0.0], [149, 0.0],
    [100, "AcDbLayout"], [1, "MEP PLAN"], [70, 1],
    [71, 0], [10, 0.0], [20, 0.0], [11, 420.0], [21, 297.0],
    [12, 0.0], [22, 0.0], [32, 0.0], [14, 1e20], [24, 1e20], [34, 1e20],
    [15, -1e20], [25, -1e20], [35, -1e20],
    [146, 0.0], [13, 0.0], [23, 0.0], [33, 0.0],
    [16, 1.0], [26, 0.0], [36, 0.0], [17, 0.0], [27, 1.0], [37, 0.0], [76, 0],
    [330, "PB"],
    [0, "ENDSEC"]),
  g([0, "EOF"]),
].join("");

fs.writeFileSync(out, dxf);
console.log(`wrote ${out} (${dxf.length} bytes)`);
