/* DIMBLK: the arrowhead form survives save and reopen.
 *
 * The form rides on the style as an arrowhead block: group 342 is the block
 * record's handle (what AutoCAD reads) and group 5 its name (what older
 * readers read). This suite writes a file, reads it back, and checks the form
 * came back — through the handle, through the legacy name alone, and for the
 * "no arrowheads" case that writes neither.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dimblk-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* zod is a runtime dep of compiled safeLoad */ }
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(`npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts src/modules/cad-viewer/modify-math.ts src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop${flag}`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { parseDxf } = require(find(out, "dxf-reader.js"));
const { writeDxf, arrowTypeOfBlockName } = require(find(out, "dxf-writer.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const dimDoc = (arrowType) => ({
  units: "mm",
  layers: [{ name: "0", color: 7 }, { name: "DIMS", color: 3 }],
  linetypes: {},
  entities: [{
    type: "DIMENSION", layer: "DIMS", dimType: 0,
    extOrigin1: { x: 0, y: 0 }, extOrigin2: { x: 100, y: 0 }, defPoint: { x: 50, y: 30 },
    text: "100.00 mm", styleName: "ISO-25",
  }],
  dimStyleTable: {
    "ISO-25": { textHeight: 2.5, arrowSize: 2.5, decimals: 2, ...(arrowType ? { arrowType } : {}) },
  },
});

const BLOCK_NAME = { tick: "_ArchTick", arrow: "_ClosedFilled", dot: "_Dot", open: "_Open", "closed-blank": "_ClosedBlank" };

for (const form of ["tick", "arrow", "dot", "open", "closed-blank"]) {
  t(`the ${form} form is written as a block and read back through group 342`, () => {
    const dxf = writeDxf(dimDoc(form));
    assert.ok(dxf.includes(`\n${BLOCK_NAME[form]}\n`), "the arrowhead block is defined in the file");
    assert.ok(/\n342\n/.test(dxf), "the DIMSTYLE points at it by handle (group 342)");
    const back = parseDxf(dxf);
    assert.strictEqual(back.dimStyleTable["ISO-25"].arrowType, form, `form survived the round trip: ${JSON.stringify(back.dimStyleTable["ISO-25"])}`);
  });
}

t("a drawing with no dimensions still saves its style, arrowhead and all", () => {
  // A style set up before any dimension was drawn used to vanish: the writer
  // only wrote the DIMSTYLE table when the drawing carried a DIMENSION.
  const noDims = { ...dimDoc("dot"), entities: [{ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }] };
  const dxf = writeDxf(noDims);
  assert.ok(/\nDIMSTYLE\n/.test(dxf), "the DIMSTYLE table is written for a dimension-free drawing");
  assert.ok(/\n342\n/.test(dxf), "the style still points at its arrowhead block");
  assert.ok(dxf.includes("\n_Dot\n"), "the dot block is defined so the handle resolves");
  const back = parseDxf(dxf);
  assert.strictEqual(back.dimStyleTable["ISO-25"].arrowType, "dot", "heads dot survives a dimension-free save");
});

t("a file with no arrowhead form keeps the historical tick and writes no block", () => {
  const dxf = writeDxf(dimDoc(undefined));
  assert.ok(!/\n342\n/.test(dxf), "no handle is written for a style without a form");
  assert.ok(!dxf.includes("_ArchTick"), "no arrowhead block is defined");
  const back = parseDxf(dxf);
  assert.strictEqual(back.dimStyleTable["ISO-25"].arrowType, undefined, "no form means no field");
});

t("arrowType none writes no block and comes back as no arrowheads", () => {
  const dxf = writeDxf(dimDoc("none"));
  assert.ok(!/\n342\n/.test(dxf), "no handle for the none form");
  const back = parseDxf(dxf);
  assert.strictEqual(back.dimStyleTable["ISO-25"].arrowType, "none", "the none form survives as none");
});

t("a pre-2000 file that names the block only in group 5 still recovers the form", () => {
  const legacy = [
    0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "DIMSTYLE", 70, 1,
    0, "DIMSTYLE", 2, "ISO-25", 70, 0, 140, 2.5, 41, 2.5, 5, "_ClosedFilled",
    0, "ENDTAB", 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES", 0, "ENDSEC", 0, "EOF",
  ].join("\n") + "\n";
  const back = parseDxf(legacy);
  assert.strictEqual(back.dimStyleTable["ISO-25"].arrowType, "arrow", "the legacy name resolves to the filled arrow");
});

t("block names map both ways for every supported form", () => {
  for (const [form, name] of Object.entries(BLOCK_NAME)) {
    assert.strictEqual(arrowTypeOfBlockName(name), form, `${name} maps to ${form}`);
    assert.strictEqual(arrowTypeOfBlockName(name.toUpperCase()), form, "case does not matter");
  }
  assert.strictEqual(arrowTypeOfBlockName("MYBLOCK"), undefined, "an ordinary block is not an arrowhead");
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\ndimblk round trip: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
