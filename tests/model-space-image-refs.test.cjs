#!/usr/bin/env node
// A raster inside a block must be listed as a reference wherever that block is
// placed. With block references kept, the image never becomes an entity of its
// own, so IMAGELIST scanning only the entity list answered "this drawing
// references no raster images" in model space on the RCP drawing - while its
// expanded paper layout named all four logos, because that layout had expanded
// the LEGENDS block. The same drawing, the same block, two answers.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const loaded = {};
function loadTsc(rel) {
  if (!loaded[rel]) {
    const { execSync } = require("child_process");
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "imgrefs-"));
    execSync(`npx tsc ${rel} --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
    const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
    loaded[rel] = require(find(out, path.basename(rel).replace(/\.ts$/, ".js")));
  }
  return loaded[rel];
}

const R = loadTsc("src/modules/drawings/image-refs.ts");
const src = fs.readFileSync(path.join(__dirname, "..", "src", "features", "cad-viewer.ts"), "utf8");

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); }
};

const image = (file) => ({ type: "IMAGE", layer: "0", position: { x: 0, y: 0, z: 0 }, u: { x: 1, y: 0, z: 0 }, v: { x: 0, y: 1, z: 0 }, pixelSize: { w: 1, h: 1 }, worldW: 1, worldH: 1, file });
const insert = (name) => ({ type: "INSERT", layer: "0", name, position: { x: 189938.7, y: -37705, z: 0 } });

const blocks = {
  LEGENDS: { name: "LEGENDS", base: { x: 0, y: 0, z: 0 }, entities: [image("C:\\Users\\a\\Desktop\\Lighting legend\\1.png"), image("2.png"), image("3.png"), image("4.png")], attdefs: [] },
  NESTED: { name: "NESTED", base: { x: 0, y: 0, z: 0 }, entities: [insert("LEGENDS")], attdefs: [] },
  LOOPY: { name: "LOOPY", base: { x: 0, y: 0, z: 0 }, entities: [insert("LOOPY"), image("loop.png")], attdefs: [] },
};

t("an image inside a placed block is a reference", () => {
  const refs = R.rasterReferences([insert("LEGENDS")], blocks);
  assert.equal(refs.length, 4, JSON.stringify(refs));
  assert.equal(refs[0].via, "LEGENDS");
  assert.ok(refs[0].file.endsWith("1.png"));
});

t("a top-level image is still a reference", () => {
  const refs = R.rasterReferences([image("C:\\x\\logo.png")], blocks);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].via, undefined);
});

t("a block placed twice does not double its images", () => {
  const refs = R.rasterReferences([insert("LEGENDS"), insert("LEGENDS")], blocks);
  assert.equal(refs.length, 4, JSON.stringify(refs.map((r) => r.file)));
});

t("a block nested inside a block is walked", () => {
  const refs = R.rasterReferences([insert("NESTED")], blocks);
  assert.equal(refs.length, 4);
});

t("a block that inserts itself does not loop", () => {
  const refs = R.rasterReferences([insert("LOOPY")], blocks);
  assert.deepEqual(refs.map((r) => r.file), ["loop.png"]);
});

t("an insert with no block definition adds nothing", () => {
  assert.equal(R.rasterReferences([insert("MISSING")], blocks).length, 0);
});

t("the drawing's reference list walks inserts, not only entities", () => {
  assert.ok(/ImageRefs\.rasterReferences\(ents, doc\?\.blocks\)/.test(src), "drawingImages must use the insert walk");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
