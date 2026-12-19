// The decision to keep a drawing's block references is made from what expansion
// would cost in display entities, not from the file's size on disk.
//
// A 15.7 MB ceiling plan with 13,586 inserts expands to 2,568,859 entities
// (1.25 GB of heap, a dead tab); a small drawing with the same habit does the
// same thing at 3 MB, and a large drawing of loose lines costs nothing to
// expand. So the mapper estimates the cost before it maps: model-space entities
// plus, for each reference, its block's entity count times its instances.
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "acad-est-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const acad = require(find(out, "acad-engine.js"));

// A drawing with `inserts` references to a block of `blockSize` lines, plus `loose` model-space lines.
function rawDoc({ inserts, blockSize, loose = 0 }) {
  const entities = [];
  const handles = [];
  for (let i = 0; i < blockSize; i++) {
    const h = `b${i}`;
    handles.push(h);
    entities.push({ type: "LINE", handle: h, layer: "0", start: [i, 0], end: [i, 1] });
  }
  for (let i = 0; i < inserts; i++) {
    entities.push({ type: "INSERT", handle: `i${i}`, layer: "0", block: "BLK", position: [i * 10, 0], xScale: 1, yScale: 1, rotation: 0 });
  }
  for (let i = 0; i < loose; i++) {
    entities.push({ type: "LINE", handle: `l${i}`, layer: "0", start: [0, i], end: [1, i] });
  }
  return { layers: [{ name: "0" }], entities, blockRecords: [{ name: "BLK", entityHandles: handles, blockHandle: "" }] };
}

console.log("== block expansion estimate ==");

t("the estimate counts instances times block size, and loose entities once", () => {
  const blocks = new Map([["BLK", { entities: new Array(12).fill({ type: "LINE" }) }]]);
  const model = [{ type: "INSERT", block: "BLK" }, { type: "INSERT", block: "BLK" }, { type: "LINE" }, { type: "LINE" }];
  assert.strictEqual(acad.estimateExpandedEntities(model, blocks), 2 * 12 + 2);
  assert.strictEqual(acad.BLOCK_EXPANSION_LIMIT, 250_000, "the limit is 250,000 display entities (about 125 MB of heap)");
});

t("a small drawing expands exactly as before", () => {
  const doc = acad.mapDocument(rawDoc({ inserts: 2, blockSize: 5 }), "dwg", {});
  assert.strictEqual(doc.blockExpansion.kept, false, "a cheap drawing must not change behaviour");
  assert.strictEqual(doc.blockExpansion.estimate, 2 * 5);
  assert.strictEqual(doc.blockExpansion.limit, 250_000);
  assert.ok(doc.entities.every((e) => e.type !== "INSERT"), "the references were expanded");
  assert.strictEqual(doc.entities.length, 10, "2 references x 5 lines");
});

t("a drawing whose expansion passes the limit keeps its references", () => {
  const doc = acad.mapDocument(rawDoc({ inserts: 1000, blockSize: 300 }), "dwg", {});
  assert.strictEqual(doc.blockExpansion.kept, true);
  assert.strictEqual(doc.blockExpansion.estimate, 300_000);
  assert.ok(doc.blockExpansion.estimate > doc.blockExpansion.limit);
  assert.strictEqual(doc.entities.length, 1000, "one entity per reference, not its geometry");
  assert.ok(doc.entities.every((e) => e.type === "INSERT"));
  assert.ok(doc.blocks && doc.blocks.BLK, "the definition travels in the block table");
});

t("size on disk is not the measure: a small heavy drawing keeps, a large light one expands", () => {
  // Same numbers as the ceiling plan in miniature: few bytes, huge expansion.
  const heavy = acad.mapDocument(rawDoc({ inserts: 500, blockSize: 600 }), "dwg", {});
  assert.strictEqual(heavy.blockExpansion.kept, true);
  // A drawing of 50,000 loose lines costs 50,000 display entities: expand it.
  const light = acad.mapDocument(rawDoc({ inserts: 0, blockSize: 0, loose: 5000 }), "dwg", {});
  assert.strictEqual(light.blockExpansion.kept, false);
  assert.strictEqual(light.entities.length, 5000);
});

t("an explicit choice wins and is not second-guessed", () => {
  const on = acad.mapDocument(rawDoc({ inserts: 2, blockSize: 5 }), "dwg", { nativeBlocks: true });
  assert.strictEqual(on.blockExpansion, undefined, "the caller chose; there is no decision to report");
  assert.ok(on.entities.every((e) => e.type === "INSERT"));
  const off = acad.mapDocument(rawDoc({ inserts: 20, blockSize: 30 }), "dwg", { nativeBlocks: false });
  assert.strictEqual(off.blockExpansion, undefined);
  assert.ok(off.entities.every((e) => e.type === "LINE"), "an explicit OFF expands, whatever the estimate says");
});

console.log(`\nnative-blocks-estimate: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
