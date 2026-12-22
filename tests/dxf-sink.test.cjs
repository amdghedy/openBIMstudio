/* #1010: QSAVE on a 16 MB DWG killed the tab.
 *
 * The DXF for that drawing is 103,223,330 bytes. writeDxf built it as one
 * string, and the save then needed that string plus the Blob's copy of it plus
 * the download's - measured in Node: 1.46 GB peak RSS for parse+save, against
 * 0.91 GB when the text leaves in pieces. What is pinned here:
 *   1. the sink path writes exactly the bytes the string path writes;
 *   2. the text really does leave in more than one piece;
 *   3. writeDxfBlob returns a Blob whose bytes are the same DXF;
 *   4. a caller that passes no sink still gets the whole string back.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dxfsink-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* zod is a runtime dep of safeLoad (PE-20) */ }
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(
  `npx tsc src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop${flag}`,
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { parseDxf } = require(find(out, "dxf-reader.js"));
const { writeDxf, writeDxfToSink, writeDxfBlob } = require(find(out, "dxf-writer.js"));
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const D = (...a) => a.flat().join("\n") + "\n";
const LINE = (x1, y1, x2, y2, layer = "0") => D(0, "LINE", 8, layer, 10, x1, 20, y1, 11, x2, 21, y2);
const CIRC = (x, y, r, layer = "0") => D(0, "CIRCLE", 8, layer, 10, x, 20, y, 40, r);
const TEXT = (x, y, v) => D(0, "TEXT", 8, "0", 10, x, 20, y, 40, 2.5, 1, v);
const BLOCK = (name, bx, by, body) => D(0, "BLOCK", 8, "0", 2, name, 70, 0, 10, bx, 20, by, 3, name) + body + D(0, "ENDBLK", 8, "0");
const INS = (name, x, y) => D(0, "INSERT", 8, "L", 2, name, 10, x, 20, y);
const file = (blocks, ents) => D(0, "SECTION", 2, "BLOCKS") + blocks + D(0, "ENDSEC", 0, "SECTION", 2, "ENTITIES") + ents + D(0, "ENDSEC", 0, "EOF");

// A drawing with the shapes that make the writer emit more than plain entities:
// a block definition, an INSERT of it, a circle, text, and a hatch boundary.
const BLK = BLOCK("SQ", 0, 0, LINE(0, 0, 4, 0) + LINE(4, 0, 4, 4) + LINE(4, 4, 0, 4) + LINE(0, 4, 0, 0));
let ents = "";
for (let i = 0; i < 40; i++) ents += LINE(i, 0, i, 10) + CIRC(i, 5, 0.4) + TEXT(i, 12, `P${i}`) + INS("SQ", i, 20);
const doc = parseDxf(file(BLK, ents), { nativeBlocks: true });

const text = writeDxf(doc);
const sinkChars = [];
const total = writeDxfToSink(doc, { chunkChars: 512 }, (c) => sinkChars.push(c));

t("the drawing really writes more than one piece at a 512-character chunk", () => {
  assert.ok(text.length > 512 * 4, `fixture too small: ${text.length} chars`);
  assert.ok(sinkChars.length > 4, `expected several pieces, got ${sinkChars.length}`);
});

t("the pieces join to exactly the string writeDxf returns", () => {
  assert.strictEqual(sinkChars.join(""), text);
});

t("writeDxfToSink reports the character count it wrote", () => {
  assert.strictEqual(total, text.length);
});

t("no piece is empty", () => {
  assert.ok(sinkChars.every((c) => c.length > 0));
});

t("a caller with no sink still gets the whole string", () => {
  assert.strictEqual(writeDxf(doc), text);
});

t("writeDxf returns nothing when a sink takes the text", () => {
  const got = [];
  assert.strictEqual(writeDxf(doc, { sink: (c) => got.push(c) }), "");
  assert.strictEqual(got.join(""), text);
});

// #1013: a drawing whose only IMAGE lives inside a block wrote its image
// dictionary with an EMPTY handle, and a DXF with an empty handle is not a
// valid file - ezdxf refuses the whole drawing ("Invalid handle") and the
// native reader gives up on it. The handle used to be reserved from
// doc.entities alone, so an image that only exists in a block body never got
// one.
t("an image inside a block still gets a real image-dictionary handle", () => {
  const withImage = {
    units: "mm",
    layers: [{ name: "0", color: 7 }],
    blocks: {
      LEGEND: {
        name: "LEGEND",
        base: { x: 0, y: 0 },
        attdefs: [],
        entities: [
          { type: "IMAGE", layer: "0", file: "legend.png", position: { x: 0, y: 0 }, pixelSize: { w: 64, h: 64 }, u: { x: 1, y: 0 }, v: { x: 0, y: 1 } },
        ],
      },
    },
    entities: [{ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }],
  };
  const out = writeDxf(withImage);
  const lines = out.split("\n");
  const emptyHandles = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (lines[i].trim() === "5" && lines[i + 1].trim() === "") emptyHandles.push(lines[i - 2] + "/" + lines[i - 1]);
  }
  assert.deepStrictEqual(emptyHandles, [], "no group 5 may be empty");
  assert.ok(out.includes("ACAD_IMAGE_DICT"), "the image dictionary is written");
  assert.ok(/0\nIMAGEDEF\n5\n[0-9A-F]+\n/.test(out), "the IMAGEDEF carries a handle");
});

// #1013: the extra paper-space sheets used to be written in the legacy entity
// form, with no handle and no AcDbEntity marker. A DXF handle is required on
// every entity, so the whole file became invalid: ezdxf refuses it and the
// native reader returns nothing, which is how a QSAVE of a 16 MB drawing could
// not be reopened. The sheets are now written like every other entity.
t("a paper sheet's entities carry a handle like every other entity", () => {
  const sheet = [];
  for (let i = 0; i < 12; i++) sheet.push({ type: "LINE", layer: "0", start: { x: i, y: 0 }, end: { x: i, y: 5 } });
  const withSheet = {
    units: "mm",
    layers: [{ name: "0", color: 7 }],
    entities: [{ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }],
    layouts: [
      { name: "Layout1", entities: [], viewports: [] },
      { name: "Layout2", entities: sheet, viewports: [] },
    ],
  };
  const out = writeDxf(withSheet);
  assert.ok(out.includes("*Paper_Space1"), "the extra sheet block is written");
  const recs = out.split("\n0\n");
  const lines = recs.filter((r) => r.startsWith("LINE\n"));
  assert.strictEqual((out.match(/\n0\nLINE\n/g) || []).length, sheet.length + 1, "the sheet's lines and the model line are all written");
  for (const r of lines) {
    assert.ok(/\n5\n[0-9A-F]+\n/.test("\n" + r), `entity without a handle: ${r.slice(0, 60).replace(/\n/g, " ")}`);
    assert.ok(/\n100\nAcDbEntity\n/.test("\n" + r), "entity without the AcDbEntity marker");
  }
});

(async () => {
  const blob = writeDxfBlob(doc, {});
  const bytes = Buffer.from(await blob.arrayBuffer());
  t("writeDxfBlob returns the same bytes as the string path", () => {
    assert.strictEqual(bytes.length, Buffer.byteLength(text, "utf8"));
    assert.ok(bytes.equals(Buffer.from(text, "utf8")), "blob bytes differ from the written DXF");
  });
  t("writeDxfBlob is a DXF: it ends with EOF", () => {
    assert.ok(bytes.toString("utf8").trimEnd().endsWith("EOF"));
  });
  console.log(`\n  ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
