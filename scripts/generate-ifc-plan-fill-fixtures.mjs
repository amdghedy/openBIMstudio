#!/usr/bin/env node
/**
 * Generate the two plan-fill fixtures (drawing side, #686 follow-up).
 *
 *   bare-wall-no-representation.ifc
 *     One IFCWALL with no representation, no style and no property set — the
 *     case #683 exists for. Every wall in the rest of the corpus carries an
 *     extrusion (so a declared height) and a style, which is why #683 could not
 *     be measured there: it was unmeasured, not passed. This fixture is the
 *     element with a footprint and no height at all.
 *
 *   generated-plan-fill-4800-triangles.ifc
 *     A synthetic import with a denominator at scale: 400 walls, each an
 *     extruded 0.2 x 4 x 3 m rectangle, which tessellates to 12 triangles per
 *     element and 4800 triangles in total. Generated here rather than
 *     hand-written so the count is reproducible; the file header says the same.
 *
 * Deterministic: GUIDs derive from the fixture name and the element index, so
 * re-running this script produces byte-identical files and the manifest's
 * sha256 stays valid.
 *
 * Run: node scripts/generate-ifc-plan-fill-fixtures.mjs
 */
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CORPUS = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "tests",
  "fixtures",
  "ifc-corpus",
);

const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/** Deterministic IFC GlobalId (22 chars) from a seed string. */
function guid(seed) {
  const h = createHash("sha256").update(seed).digest();
  // An IFC GlobalId is 22 base64 characters carrying 128 bits: the first
  // character holds only the top 2 bits, so it must stay inside the first four
  // letters of the alphabet. The rest use all 64.
  let out = ALPHABET[h[0] % 4];
  for (let i = 1; i < 22; i++) out += ALPHABET[h[i] % 64];
  return out;
}

const stamp = "2026-12-12T00:00:00";

function header(name, description) {
  return [
    "ISO-10303-21;",
    "HEADER;",
    `FILE_DESCRIPTION(('${description}'),'2;1');`,
    `FILE_NAME('${name}','${stamp}',('OpenBIMStudio'),('OpenBIMStudio'),'OpenBIMStudio fixture generator','OpenBIMStudio','');`,
    "FILE_SCHEMA(('IFC4'));",
    "ENDSEC;",
    "DATA;",
  ];
}

/** Shared project → site → building → storey skeleton. Lines are numbered from 1. */
function skeleton() {
  return [
    "#1=IFCPERSON($,'OpenBIMStudio',$,$,$,$,$,$);",
    "#2=IFCORGANIZATION($,'OpenBIMStudio',$,$,$);",
    "#3=IFCPERSONANDORGANIZATION(#1,#2,$);",
    "#4=IFCAPPLICATION(#2,'1.0','OpenBIMStudio fixture generator','OpenBIMStudio');",
    "#5=IFCOWNERHISTORY(#3,#4,$,.ADDED.,$,$,$,1797033600);",
    "#6=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);",
    "#7=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);",
    "#8=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);",
    "#9=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);",
    "#10=IFCUNITASSIGNMENT((#6,#7,#8,#9));",
    "#11=IFCCARTESIANPOINT((0.,0.,0.));",
    "#12=IFCAXIS2PLACEMENT3D(#11,$,$);",
    "#13=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#12,$);",
    "#14=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#13,$,.MODEL_VIEW.,$);",
    `#15=IFCPROJECT('${guid("project")}',#5,'Plan fill fixtures',$,$,$,$,(#13),#10);`,
    "#16=IFCAXIS2PLACEMENT3D(#11,$,$);",
    "#17=IFCLOCALPLACEMENT($,#16);",
    `#18=IFCSITE('${guid("site")}',#5,'Site',$,$,#17,$,$,.ELEMENT.,$,$,$,$,$);`,
    "#19=IFCAXIS2PLACEMENT3D(#11,$,$);",
    "#20=IFCLOCALPLACEMENT(#17,#19);",
    `#21=IFCBUILDING('${guid("building")}',#5,'Building',$,$,#20,$,$,.ELEMENT.,$,$,$);`,
    `#22=IFCRELAGGREGATES('${guid("agg-p-s")}',#5,$,$,#15,(#18));`,
    `#23=IFCRELAGGREGATES('${guid("agg-s-b")}',#5,$,$,#18,(#21));`,
    "#24=IFCAXIS2PLACEMENT3D(#11,$,$);",
    "#25=IFCLOCALPLACEMENT(#20,#24);",
    `#26=IFCBUILDINGSTOREY('${guid("storey")}',#5,'Ground',$,$,#25,$,'Ground',.ELEMENT.,0.);`,
    `#27=IFCRELAGGREGATES('${guid("agg-b-s")}',#5,$,$,#21,(#26));`,
  ];
}

function write(name, lines, description) {
  const body = [...header(name, description), ...lines, "ENDSEC;", "END-ISO-10303-21;", ""];
  writeFileSync(path.join(CORPUS, name), body.join("\n"), "utf8");
  return body.join("\n").length;
}

// ── 1. A bare wall: footprint, no representation, no style, no properties ──
{
  const lines = skeleton();
  const placement = "#28=IFCLOCALPLACEMENT(#25,#12);";
  lines.push(placement);
  lines.push(
    `#29=IFCWALL('${guid("bare-wall")}',#5,'Bare wall with no representation',$,$,#28,$,$,.STANDARD.);`,
  );
  lines.push(`#30=IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid("rel-bare")}',#5,$,$,(#29),#26);`);
  const bytes = write(
    "bare-wall-no-representation.ifc",
    lines,
    "ViewDefinition [ReferenceView_V1.2] - one IfcWall with no representation and no style",
  );
  console.log("bare-wall-no-representation.ifc", bytes, "bytes");
}

// ── 2. Generated block: 400 walls x 12 triangles = 4800 triangles ─────────
{
  const WALLS = 400;
  const BAY = 1.0; // grid pitch, metres
  const lines = skeleton();
  const wallIds = [];
  let n = 28;
  const push = (line) => lines.push(line.replace(/^#(\d+)/, () => `#${n++}`));

  // One shared direction pair and profile type per bay width; per-wall profile
  // and solid so each element has its own geometry, exactly like a real import.
  for (let i = 0; i < WALLS; i++) {
    const col = i % 20;
    const row = Math.floor(i / 20);
    const x = col * BAY;
    const z = row * BAY;
    push(`#${n}=IFCCARTESIANPOINT((${x.toFixed(3)},${z.toFixed(3)}));`); // profile position
    const ptId = n - 1;
    push(`#${n}=IFCAXIS2PLACEMENT2D(#${ptId},$);`);
    const profPlacement = n - 1;
    push(`#${n}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#${profPlacement},4.,0.2);`);
    const profile = n - 1;
    push(`#${n}=IFCAXIS2PLACEMENT3D(#11,$,$);`);
    const solidPlacement = n - 1;
    push(`#${n}=IFCDIRECTION((0.,0.,1.));`);
    const up = n - 1;
    push(`#${n}=IFCEXTRUDEDAREASOLID(#${profile},#${solidPlacement},#${up},3.);`);
    const solid = n - 1;
    push(`#${n}=IFCSHAPEREPRESENTATION(#14,'Body','SweptSolid',(#${solid}));`);
    const shapeRep = n - 1;
    push(`#${n}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRep}));`);
    const productShape = n - 1;
    push(`#${n}=IFCLOCALPLACEMENT(#25,#12);`);
    const placement = n - 1;
    push(
      `#${n}=IFCWALL('${guid("block-wall-" + i)}',#5,'Wall ${i + 1}',$,$,#${placement},#${productShape},.STANDARD.);`,
    );
    wallIds.push(n - 1);
  }
  push(
    `#${n}=IFCRELCONTAINEDINSPATIALSTRUCTURE('${guid("rel-block")}',#5,$,$,(${wallIds
      .map((id) => `#${id}`)
      .join(",")}),#26);`,
  );

  const bytes = write(
    "generated-plan-fill-4800-triangles.ifc",
    lines,
    `ViewDefinition [ReferenceView_V1.2] - generated: ${WALLS} IfcWall, 12 triangles each, 4800 triangles total`,
  );
  console.log("generated-plan-fill-4800-triangles.ifc", bytes, "bytes,", WALLS, "walls");
}
