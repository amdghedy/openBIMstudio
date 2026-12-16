#!/usr/bin/env node
/**
 * Builds tests/fixtures/render-parity.dxf — a synthetic plan carrying the
 * things a real reflected-ceiling DWG showed and the reader used to lose:
 *
 *   1. a LEADER with its arrowhead (sized from the DIMSTYLE's DIMASZ),
 *   2. a linear DIMENSION whose geometry block draws its arrowheads as SOLIDs,
 *   3. a patterned HATCH with its real pattern definition (not a solid fill),
 *   4. an IMAGE referencing a raster file,
 *   5. MTEXT carrying inline format codes, including a paragraph code written
 *      without its closing semicolon (as AutoCAD wrote it on that drawing),
 *   6. a block reference, so block expansion is in the same frame.
 *
 * Nothing here comes from a client drawing: every coordinate is invented.
 *
 *   node scripts/make-render-parity-fixture.mjs [out.dxf]
 */
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] ?? path.join(process.cwd(), "tests", "fixtures", "render-parity.dxf");

const g = (...pairs) => pairs.map(([code, value]) => `${code}\n${value}\n`).join("");

// ---------------------------------------------------------------- entities
const leader = g(
  [0, "LEADER"], [5, "E1"], [8, "NOTES"], [100, "AcDbEntity"], [100, "AcDbLeader"],
  [3, "NOTES"], [71, 1], [72, 0], [73, 3], [74, 1], [75, 0], [40, 2.5], [41, 60],
  [76, 3],
  [10, 0.0], [20, 0.0], [30, 0.0],
  [10, 400.0], [20, 400.0], [30, 0.0],
  [10, 900.0], [20, 400.0], [30, 0.0],
);

const leaderNote = g(
  [0, "MTEXT"], [5, "E2"], [8, "NOTES"], [100, "AcDbEntity"], [100, "AcDbMText"],
  [10, 900.0], [20, 460.0], [30, 0.0], [40, 25.0], [41, 700.0], [71, 1], [72, 1],
  [1, "\\pxqa0.75,qc\\P\\f|b0|i0|c0|p34;Hold as PK3 will restudy the architectural change impact\\P{\\fArial|b1|i1;PK1} will raise an RFI to create the bulk head"],
  [7, "STANDARD"],
);

// A plain, correctly terminated paragraph code, so both spellings are covered.
const mtextTerminated = g(
  [0, "MTEXT"], [5, "E3"], [8, "NOTES"], [100, "AcDbEntity"], [100, "AcDbMText"],
  [10, 0.0], [20, -400.0], [30, 0.0], [40, 25.0], [41, 700.0], [71, 1], [72, 1],
  [1, "\\pxqc;Centred note\\P\\H1.5x;taller second line"],
  [7, "STANDARD"],
);

// Linear dimension: arrowheads as SOLIDs inside its anonymous geometry block.
const dimBlockEntities = [
  g([0, "LINE"], [5, "D2"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, 0.0], [20, 0.0], [30, 0.0], [11, 0.0], [21, 120.0], [31, 0.0]),
  g([0, "LINE"], [5, "D3"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, 1000.0], [20, 0.0], [30, 0.0], [11, 1000.0], [21, 120.0], [31, 0.0]),
  g([0, "LINE"], [5, "D4"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, 0.0], [20, 100.0], [30, 0.0], [11, 1000.0], [21, 100.0], [31, 0.0]),
  g([0, "SOLID"], [5, "D5"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbSolid"],
    [10, 0.0], [20, 100.0], [30, 0.0],
    [11, 25.0], [21, 104.1667], [31, 0.0],
    [12, 25.0], [22, 95.8333], [32, 0.0],
    [13, 25.0], [23, 95.8333], [33, 0.0]),
  g([0, "SOLID"], [5, "D6"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbSolid"],
    [10, 1000.0], [20, 100.0], [30, 0.0],
    [11, 975.0], [21, 95.8333], [31, 0.0],
    [12, 975.0], [22, 104.1667], [32, 0.0],
    [13, 975.0], [23, 104.1667], [33, 0.0]),
  g([0, "MTEXT"], [5, "D7"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbMText"],
    [10, 500.0], [20, 130.0], [30, 0.0], [40, 25.0], [41, 200.0], [71, 5], [72, 1],
    [1, "1000"], [7, "STANDARD"]),
].join("");

const dimension = g(
  [0, "DIMENSION"], [5, "E4"], [8, "DIMS"], [100, "AcDbEntity"], [100, "AcDbDimension"],
  [2, "*D1"], [10, 0.0], [20, 100.0], [30, 0.0],
  [11, 500.0], [21, 130.0], [31, 0.0],
  [70, 32], [71, 5], [42, 1000.0],
  [1, "<>"], [3, "STANDARD"],
  [13, 0.0], [23, 0.0], [33, 0.0],
  [14, 1000.0], [24, 0.0], [34, 0.0],
  [50, 0.0], [100, "AcDbAlignedDimension"], [100, "AcDbRotatedDimension"],
);

// Patterned hatch: ANSI31-style 45 degree family with a real pattern definition.
const hatch = g(
  [0, "HATCH"], [5, "E5"], [8, "HATCH"], [100, "AcDbEntity"], [100, "AcDbHatch"],
  [10, 0.0], [20, 0.0], [30, 0.0], [210, 0.0], [220, 0.0], [230, 1.0],
  [2, "ANSI31"], [70, 0], [71, 0],
  [91, 1],
  [92, 2], [72, 0], [73, 1], [93, 4],
  [10, -400.0], [20, -200.0], [10, -100.0], [20, -200.0],
  [10, -100.0], [20, 200.0], [10, -400.0], [20, 200.0],
  [97, 0],
  [75, 0], [76, 1],
  [52, 0.0], [41, 1.0],
  [77, 0], [78, 1],
  [53, 45.0], [43, 0.0], [44, 0.0], [45, -1.7678], [46, 1.7678], [79, 0],
  [98, 0],
);

// A raster image attached to the drawing (frame + reference, as DWG stores it).
const image = g(
  [0, "IMAGE"], [5, "E6"], [8, "IMAGES"], [100, "AcDbEntity"], [100, "AcDbRasterImage"],
  [90, 0],
  [10, -1400.0], [20, -600.0], [30, 0.0],
  [11, 2.5], [21, 0.0], [31, 0.0],
  [12, 0.0], [22, 2.5], [32, 0.0],
  [13, 400.0], [23, 300.0], [33, 0.0],
  [340, "F1"],
  [70, 3], [280, 0], [281, 50], [282, 50], [283, 0],
  [360, "F2"],
  [71, 0],
  [91, 2],
  [14, -0.5], [24, -0.5],
  [14, 399.5], [24, -0.5],
  [14, 399.5], [24, 299.5],
  [14, -0.5], [24, 299.5],
);

// Block reference: a tag that must expand to its definition.
const blockInsert = g(
  [0, "INSERT"], [5, "E7"], [8, "TAGS"], [100, "AcDbEntity"], [100, "AcDbBlockReference"],
  [2, "NOTE_TAG"], [10, 1200.0], [20, -400.0], [30, 0.0],
  [41, 1.0], [42, 1.0], [43, 1.0], [50, 0.0],
);

const blockEntities = [
  g([0, "CIRCLE"], [5, "B2"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbCircle"],
    [10, 0.0], [20, 0.0], [30, 0.0], [40, 120.0]),
  g([0, "LINE"], [5, "B3"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbLine"],
    [10, -120.0], [20, 0.0], [30, 0.0], [11, 120.0], [21, 0.0], [31, 0.0]),
  g([0, "TEXT"], [5, "B4"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbText"],
    [10, -110.0], [20, -60.0], [30, 0.0], [40, 40.0], [1, "TAG"], [7, "STANDARD"]),
].join("");

// ---------------------------------------------------------------- document
const dxf = [
  g([0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$INSUNITS"], [70, 4],
    [9, "$EXTMIN"], [10, -1600.0], [20, -700.0], [30, 0.0],
    [9, "$EXTMAX"], [10, 1700.0], [20, 800.0], [30, 0.0],
    [0, "ENDSEC"]),
  g([0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LTYPE"], [70, 1],
    [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0.0],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "LAYER"], [70, 5],
    [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "NOTES"], [70, 0], [62, 3], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "DIMS"], [70, 0], [62, 1], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "HATCH"], [70, 0], [62, 2], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "IMAGES"], [70, 0], [62, 4], [6, "CONTINUOUS"],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "STYLE"], [70, 1],
    [0, "STYLE"], [2, "STANDARD"], [70, 0], [40, 0.0], [41, 1.0], [50, 0.0], [71, 0], [42, 2.5],
    [3, "txt"],
    [0, "ENDTAB"],
    // DIMASZ 25 mm on the notes style is what sizes the leader arrowhead.
    [0, "TABLE"], [2, "DIMSTYLE"], [70, 2],
    [0, "DIMSTYLE"], [2, "STANDARD"], [70, 0], [40, 1.0], [41, 25.0], [42, 5.0], [44, 5.0],
    [140, 25.0], [147, 5.0], [271, 0], [100, "AcDbDimStyleTableRecord"],
    [0, "DIMSTYLE"], [2, "NOTES"], [70, 0], [40, 1.0], [41, 25.0], [42, 5.0], [44, 5.0],
    [140, 25.0], [147, 5.0], [271, 0], [100, "AcDbDimStyleTableRecord"],
    [0, "ENDTAB"],
    [0, "ENDSEC"]),
  g([0, "SECTION"], [2, "BLOCKS"]) +
  g([0, "BLOCK"], [5, "B1"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockBegin"],
    [2, "*D1"], [70, 1], [10, 0.0], [20, 0.0], [30, 0.0], [3, "*D1"]) +
  dimBlockEntities +
  g([0, "ENDBLK"], [5, "B9"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockEnd"]) +
  g([0, "BLOCK"], [5, "C1"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockBegin"],
    [2, "NOTE_TAG"], [70, 0], [10, 0.0], [20, 0.0], [30, 0.0], [3, "NOTE_TAG"]) +
  blockEntities +
  g([0, "ENDBLK"], [5, "C2"], [8, "0"], [100, "AcDbEntity"], [100, "AcDbBlockEnd"]) +
  g([0, "ENDSEC"]),
  g([0, "SECTION"], [2, "ENTITIES"]) +
  leader + leaderNote + mtextTerminated + dimension + hatch + image + blockInsert +
  g([0, "ENDSEC"]),
  g([0, "SECTION"], [2, "OBJECTS"],
    [0, "DICTIONARY"], [5, "C"], [330, "0"], [100, "AcDbDictionary"], [281, 1],
    [3, "ACAD_IMAGE_DICT"], [350, "F0"],
    [0, "DICTIONARY"], [5, "F0"], [330, "C"], [100, "AcDbDictionary"], [281, 1],
    [3, "SCAN"], [350, "F1"],
    [0, "IMAGEDEF"], [5, "F1"], [102, "{ACAD_REACTORS"], [330, "F0"], [102, "}"],
    [330, "F0"], [100, "AcDbRasterImageDef"], [90, 0],
    [1, "C:\\Projects\\mezzanine-ceiling-scan.jpg"],
    [10, 400.0], [20, 300.0], [11, 2.5], [21, 2.5], [280, 1], [281, 0], [282, 1], [283, 0],
    [0, "IMAGEDEF_REACTOR"], [5, "F2"], [102, "{ACAD_REACTORS"], [330, "E6"], [102, "}"],
    [330, "E6"], [100, "AcDbRasterImageDefReactor"], [90, 2], [330, "E6"],
    [0, "ENDSEC"]),
  g([0, "EOF"]),
].join("");

fs.writeFileSync(out, dxf);
console.log(`wrote ${out} (${dxf.length} bytes)`);
