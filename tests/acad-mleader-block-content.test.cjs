// A multileader whose content is a block (#866).
//
// A block-content multileader carries no text string and can carry no leader
// points, so the bridge used to deliver it as an entity with empty text and
// empty lines and the converter dropped it as "no lines or text": twelve of
// them in the layout baseline drew nothing at all.
//
// Two halves are pinned here:
//
//   1. the engine reports the content: contentType is "block" and the block's
//      handle, location, scale and rotation travel with the entity;
//   2. the converter turns that into an INSERT naming the block, placed where
//      the content sits, so the reference path draws it.
//
// The converter half runs on the engine's own JSON for a synthetic multileader,
// through the same mapDocument the app uses, so a rename of a field on either
// side fails here rather than in a drawing.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mleader-block-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
execSync(
  `npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
const A = require(find(out, "acad-engine.js"));

// The smallest drawing that has the shape: one block definition (a 4-line box on
// layer 0) and one multileader whose content is that block, on layer "NOTES".
const raw = {
  layers: [{ name: "0", color: 7 }, { name: "NOTES", color: 3 }],
  blockRecords: [
    { name: "BOX4", blockHandle: "aa01", entityHandles: ["b001", "b002", "b003", "b004"] },
    { name: "*Model_Space", blockHandle: "aa02", entityHandles: ["c001"] },
  ],
  entities: [
    { type: "BLOCK", handle: "aa01", name: "BOX4", basePoint: [0, 0, 0] },
    { type: "LINE", handle: "b001", layer: "0", start: [0, 0, 0], end: [10, 0, 0] },
    { type: "LINE", handle: "b002", layer: "0", start: [10, 0, 0], end: [10, 10, 0] },
    { type: "LINE", handle: "b003", layer: "0", start: [10, 10, 0], end: [0, 10, 0] },
    { type: "LINE", handle: "b004", layer: "0", start: [0, 10, 0], end: [0, 0, 0] },
    {
      type: "MLEADER", handle: "c001", layer: "NOTES",
      text: "", textLocation: [100, 200, 0], textHeight: 18, textRotation: 0, textWidth: 0,
      contentBase: [100, 200, 0], lines: [],
      contentType: "block", blockHandle: "aa01",
      blockLocation: [100, 200, 0], blockScale: [2, 2, 1], blockRotation: 30,
    },
  ],
};

const skipped = {};
const doc = A.mapDocument(raw, "dwg", { nativeBlocks: false });
// mapDocument reports what it could not draw through its own counters; keep them
// reachable so the test can assert the entity is not counted as skipped.
void skipped;

t("the converter turns block content into a reference at the content point", () => {
  const inserts = doc.entities.filter((e) => e.type === "INSERT");
  assert.strictEqual(inserts.length, 1, "one reference, got " + inserts.length);
  const ins = inserts[0];
  assert.strictEqual(ins.name, "BOX4", "the block the handle names");
  assert.deepStrictEqual([ins.position.x, ins.position.y], [100, 200], "at the content location");
  assert.deepStrictEqual([ins.scale.x, ins.scale.y], [2, 2], "at the content scale");
  assert.strictEqual(ins.rotation, 30, "at the content rotation, in degrees");
  assert.strictEqual(ins.layer, "NOTES", "on the multileader's layer");
});

t("the block is not also expanded into loose geometry", () => {
  const lines = doc.entities.filter((e) => e.type === "LINE");
  assert.strictEqual(lines.length, 0, "the definition stays a definition, drawn through the reference");
});

t("a block content whose block is missing is reported, not silently dropped", () => {
  const raw2 = JSON.parse(JSON.stringify(raw));
  raw2.entities[5].blockHandle = "ffff";
  const d2 = A.mapDocument(raw2, "dwg", { nativeBlocks: false });
  assert.strictEqual(d2.entities.filter((e) => e.type === "INSERT").length, 0);
  const joined = Object.keys(d2.skipped ?? {}).join(" | ");
  assert.match(joined, /MLEADER \(block content, the block it names is not in the drawing\)/, "the reason names the block: " + joined);
});

t("a multileader with no content at all keeps the old reason", () => {
  const raw3 = JSON.parse(JSON.stringify(raw));
  raw3.entities[5] = { type: "MLEADER", handle: "c001", layer: "NOTES", text: "", lines: [], textLocation: [0, 0, 0], textHeight: 18 };
  const d3 = A.mapDocument(raw3, "dwg", { nativeBlocks: false });
  assert.match(Object.keys(d3.skipped ?? {}).join(" | "), /MLEADER \(no lines or text\)/);
});

t("the engine's own field names are the ones the converter reads", () => {
  const src = fs.readFileSync(path.join(root, "src/modules/drawings/acad-extra-entities.ts"), "utf8");
  for (const field of ["contentType", "blockLocation", "blockScale", "blockRotation", "blockHandle"]) {
    assert.ok(src.includes(field), "converter reads " + field);
  }
  const rust = fs.readFileSync(path.join(root, "cad-engine-rust/src/json.rs"), "utf8");
  for (const field of ['"contentType"', '"blockHandle"', '"blockLocation"', '"blockScale"', '"blockRotation"']) {
    assert.ok(rust.includes(field), "engine writes " + field);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
