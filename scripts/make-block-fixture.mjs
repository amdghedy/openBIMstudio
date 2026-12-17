#!/usr/bin/env node
/**
 * Builds tests/fixtures/block-reference.dxf — the block cases a real CAD file
 * carries, written the way a native writer writes them: a nested block, an
 * insert with a scale and a rotation, attributes on an insert, a MINSERT grid,
 * and block content that takes its colour from the insert (ByBlock) or from
 * layer 0 of the insert's layer.
 *
 * Everything here is invented; no client drawing is involved.
 *
 *   node scripts/make-block-fixture.mjs [out.dxf] [only]
 */
import fs from "node:fs";
import path from "node:path";

const out = process.argv[2] ?? path.join(process.cwd(), "tests", "fixtures", "block-reference.dxf");
const only = process.argv[3];
const g = (...pairs) => pairs.map(([code, value]) => `${code}\n${value}\n`).join("");

let handle = 0x300;
const h = () => (handle++).toString(16).toUpperCase();

const poly = (layer, pts, extra = []) => [
  [0, "LWPOLYLINE"], [5, h()], [100, "AcDbEntity"], [8, layer], ...extra, [100, "AcDbPolyline"],
  [90, pts.length], [70, 1],
  ...pts.flatMap(([x, y]) => [[10, x.toFixed(4)], [20, y.toFixed(4)]]),
];

const circle = (layer, cx, cy, r) => [
  [0, "CIRCLE"], [5, h()], [100, "AcDbEntity"], [8, layer], [100, "AcDbCircle"],
  [10, cx.toFixed(4)], [20, cy.toFixed(4)], [30, 0.0], [40, r.toFixed(4)],
];

const rect = (x, y, w, hh) => [[x, y], [x + w, y], [x + w, y + hh], [x, y + hh]];

const block = (name, entities, base = [0, 0]) => [
  [0, "BLOCK"], [5, h()], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockBegin"],
  [2, name], [70, 0], [10, base[0].toFixed(4)], [20, base[1].toFixed(4)], [30, 0.0], [3, name], [1, ""],
  ...entities,
  [0, "ENDBLK"], [5, h()], [100, "AcDbEntity"], [8, "0"], [100, "AcDbBlockEnd"],
];

const insert = ({ name, x, y, sx = 1, sy = 1, rot = 0, layer = "BLOCKS", color, cols, rows, colSp, rowSp, attribs = [] }) => [
  [0, cols ? "MINSERT" : "INSERT"], [5, h()], [100, "AcDbEntity"], [8, layer],
  ...(color ? [[62, color]] : []),
  [100, "AcDbBlockReference"], [2, name],
  [10, x.toFixed(4)], [20, y.toFixed(4)], [30, 0.0],
  [41, sx.toFixed(4)], [42, sy.toFixed(4)], [50, rot.toFixed(4)],
  ...(cols ? [[70, cols], [71, rows], [44, colSp.toFixed(4)], [45, rowSp.toFixed(4)]] : []),
  ...(attribs.length ? [[66, 1]] : []),
];

const attrib = ({ tag, x, y, value }) => [
  [0, "ATTRIB"], [5, h()], [100, "AcDbEntity"], [8, "BLOCKS"], [100, "AcDbText"],
  [10, x.toFixed(4)], [20, y.toFixed(4)], [30, 0.0], [40, 60.0], [1, value],
  [100, "AcDbAttribute"], [2, tag], [70, 0],
];

const seqEnd = () => [[0, "SEQEND"], [5, h()], [100, "AcDbEntity"], [8, "BLOCKS"]];

const BLOCKS = [
  // a plain block: a square with a circle inside, on layer 0 so its colour comes from the insert
  ...block("SQUARE", [...poly("0", rect(0, 0, 200, 200)), ...circle("0", 100, 100, 70)]),
  // a block that contains a reference to another block (nested)
  ...block("NESTED", [...poly("0", rect(0, 0, 400, 120)), ...insert({ name: "SQUARE", x: 100, y: 0, layer: "0" })]),
  // a block with an attribute definition
  ...block("TAGGED", [
    ...poly("0", rect(0, 0, 300, 120)),
    [0, "ATTDEF"], [5, h()], [100, "AcDbEntity"], [8, "0"], [100, "AcDbText"],
    [10, 20.0], [20, 40.0], [30, 0.0], [40, 50.0], [1, "DOOR-01"],
    [100, "AcDbAttributeDefinition"], [3, "Door number"], [2, "DOORNO"], [70, 0],
  ]),
];

const CASES = [
  { name: "plain insert", entity: insert({ name: "SQUARE", x: 0, y: 0 }) },
  { name: "scaled and rotated insert", entity: insert({ name: "SQUARE", x: 600, y: 0, sx: 1.5, sy: 0.75, rot: 30 }) },
  { name: "nested block", entity: insert({ name: "NESTED", x: 0, y: 600 }) },
  { name: "ByBlock colour", entity: insert({ name: "SQUARE", x: 1200, y: 600, color: 1 }) },
  { name: "MINSERT 2x2 grid", entity: insert({ name: "SQUARE", x: 0, y: 1200, cols: 2, rows: 2, colSp: 300, rowSp: 300 }) },
  { name: "attribute on the insert", entity: [...insert({ name: "TAGGED", x: 1200, y: 1200, attribs: [1] }), ...attrib({ tag: "DOORNO", x: 1220, y: 1240, value: "D-114" }), ...seqEnd()] },
];

const cases = only ? CASES.filter((c) => c.name.toLowerCase().includes(only.toLowerCase())) : CASES;
if (!cases.length) { console.error(`no case matches ${only}`); process.exit(1); }

const dxf = [
  g([0, "SECTION"], [2, "HEADER"],
    [9, "$ACADVER"], [1, "AC1027"],
    [9, "$INSUNITS"], [70, 4],
    [9, "$EXTMIN"], [10, -100.0], [20, -100.0], [30, 0.0],
    [9, "$EXTMAX"], [10, 2200.0], [20, 1800.0], [30, 0.0],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "TABLES"],
    [0, "TABLE"], [2, "LTYPE"], [70, 1],
    [0, "LTYPE"], [2, "CONTINUOUS"], [70, 0], [3, "Solid line"], [72, 65], [73, 0], [40, 0.0],
    [0, "ENDTAB"],
    [0, "TABLE"], [2, "LAYER"], [70, 1],
    [0, "LAYER"], [2, "0"], [70, 0], [62, 7], [6, "CONTINUOUS"],
    [0, "LAYER"], [2, "BLOCKS"], [70, 0], [62, 3], [6, "CONTINUOUS"],
    [0, "ENDTAB"],
    [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "BLOCKS"], ...BLOCKS, [0, "ENDSEC"]),

  g([0, "SECTION"], [2, "ENTITIES"],
    ...cases.flatMap((c) => c.entity),
    [0, "ENDSEC"]),

  g([0, "EOF"]),
].join("");

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, dxf);
console.log(`${out}: ${dxf.length} bytes, ${cases.length} cases (${cases.map((c) => c.name).join(", ")})`);
