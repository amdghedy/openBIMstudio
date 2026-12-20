#!/usr/bin/env node
// A raster reference placed through a block must survive the insert transform.
// transformEntity had no IMAGE case, so it fell through to `return []`: every
// image inside a title-block or legends block disappeared when the block was
// placed. On the 16 MB RCP sheet that is why IMAGELIST answered "this drawing
// references no raster images" while the block table still held four logos,
// and why the sheet drew without them.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const loaded = {};
function loadTsc(rel) {
  if (!loaded[rel]) {
    const { execSync } = require("child_process");
    const out = fs.mkdtempSync(path.join(require("os").tmpdir(), "img-"));
    execSync(`npx tsc ${rel} --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
    const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
    loaded[rel] = require(find(out, path.basename(rel).replace(/\.ts$/, ".js")));
  }
  return loaded[rel];
}

const G = loadTsc("src/modules/drawings/dxf-geometry.ts");
let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); pass++; console.log("  PASS " + name); }
  catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); }
};

const image = {
  type: "IMAGE", layer: "0", color: { t: "byLayer" },
  position: { x: 10, y: 20, z: 0 },
  u: { x: 2, y: 0, z: 0 },
  v: { x: 0, y: 2, z: 0 },
  pixelSize: { w: 100, h: 50 },
  worldW: 200, worldH: 100,
  file: "C:\\Users\\designer\\Desktop\\legend\\1.png",
  clip: [{ x: 10, y: 20, z: 0 }, { x: 210, y: 20, z: 0 }, { x: 210, y: 120, z: 0 }, { x: 10, y: 120, z: 0 }],
  clipOn: true, clipInside: true,
};
const xf = { sx: 0.5, sy: 0.5, sz: 1, rot: 90, base: { x: 0, y: 0, z: 0 }, ins: { x: 100, y: 50, z: 0 } };

t("an image inside a block survives the insert transform", () => {
  const out = G.transformEntity(image, xf);
  assert.equal(out.length, 1, `expected one entity, got ${out.length}`);
  assert.equal(out[0].type, "IMAGE");
});

t("the corner takes the point transform", () => {
  const out = G.transformEntity(image, xf)[0];
  assert.ok(Math.abs(out.position.x - 90) < 1e-9, `x=${out.position.x}`);
  assert.ok(Math.abs(out.position.y - 55) < 1e-9, `y=${out.position.y}`);
});

t("the pixel vectors take the direction transform", () => {
  const out = G.transformEntity(image, xf)[0];
  assert.ok(Math.abs(out.u.x - 0) < 1e-9 && Math.abs(out.u.y - 1) < 1e-9, `u=${JSON.stringify(out.u)}`);
  assert.ok(Math.abs(out.v.x + 1) < 1e-9 && Math.abs(out.v.y - 0) < 1e-9, `v=${JSON.stringify(out.v)}`);
  assert.equal(out.worldW, 100);
  assert.equal(out.worldH, 50);
});

t("the raster reference and its clip travel with it", () => {
  const out = G.transformEntity(image, xf)[0];
  assert.equal(out.file, image.file);
  assert.equal(out.clipOn, true);
  assert.equal(out.clip.length, 4);
  assert.ok(Math.abs(out.clip[1].x - 90) < 1e-9, `clip[1].x=${out.clip[1].x}`);
});

t("a plain line still transforms as before", () => {
  const out = G.transformEntity({ type: "LINE", layer: "0", start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, xf);
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0].start.x - 100) < 1e-9 && Math.abs(out[0].start.y - 50) < 1e-9);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
