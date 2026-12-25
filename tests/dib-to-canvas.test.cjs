/* Bare DIB decoder (the picture inside an OLE raster presentation).
 *
 * Compiles the real src/modules/drawings/dib-to-canvas.ts and drives it with
 * synthetic headers built here byte by byte - never a real drawing: 24-bit
 * bottom-up and top-down rows, an 8-bit palette, a 1-bit bitmap, and the
 * headers it must refuse.
 *
 * Run: node tests/dib-to-canvas.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-dib-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/drawings/dib-to-canvas.ts --outDir "${out}" --module commonjs --target ES2022 ` +
  `--moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
  return null;
};
const { dibToRgba, DIB_MAX_PIXELS } = require(find(out, "dib-to-canvas.js"));

/** BITMAPINFOHEADER + palette + rows. */
function infoHeader({ width, height, bitCount, compression = 0, clrUsed = 0 }) {
  const b = Buffer.alloc(40);
  b.writeUInt32LE(40, 0);
  b.writeInt32LE(width, 4);
  b.writeInt32LE(height, 8);
  b.writeUInt16LE(1, 12);
  b.writeUInt16LE(bitCount, 14);
  b.writeUInt32LE(compression, 16);
  b.writeUInt32LE(0, 20);
  b.writeInt32LE(0, 24);
  b.writeInt32LE(0, 28);
  b.writeUInt32LE(clrUsed, 32);
  return b;
}

// 2x2 24bpp, bottom-up: the FIRST row in the file is the BOTTOM row on screen.
{
  const px = Buffer.from([
    0, 0, 255, /* red    */ 0, 255, 0, /* green  */ 0, 0, /* row padding */
    255, 0, 0, /* blue   */ 255, 255, 255, /* white */ 0, 0,
  ]);
  const dib = Buffer.concat([infoHeader({ width: 2, height: 2, bitCount: 24 }), px]);
  const img = dibToRgba(new Uint8Array(dib));
  assert.ok(img, "24bpp DIB decodes");
  assert.equal(img.width, 2);
  assert.equal(img.height, 2);
  const at = (x, y) => [...img.rgba.slice((y * 2 + x) * 4, (y * 2 + x) * 4 + 4)];
  // The file's first row (red, green) is the BOTTOM row; the second row
  // (blue, white) is the top one.
  assert.deepEqual(at(0, 0), [0, 0, 255, 255], "top-left comes from the last row of a bottom-up DIB");
  assert.deepEqual(at(1, 0), [255, 255, 255, 255]);
  assert.deepEqual(at(0, 1), [255, 0, 0, 255]);
  assert.deepEqual(at(1, 1), [0, 255, 0, 255]);
}

// Same pixels, negative height: the first row in the file is the TOP row.
{
  const px = Buffer.from([
    0, 0, 255, 0, 255, 0, 0, 0,
    255, 0, 0, 255, 255, 255, 0, 0,
  ]);
  const dib = Buffer.concat([infoHeader({ width: 2, height: -2, bitCount: 24 }), px]);
  const img = dibToRgba(new Uint8Array(dib));
  assert.ok(img);
  assert.deepEqual([...img.rgba.slice(0, 4)], [255, 0, 0, 255], "top-down keeps the first row on top");
}

// 8bpp with a two-entry palette: index 0 black, index 1 white.
{
  const palette = Buffer.from([0, 0, 0, 0, 255, 255, 255, 0]);
  const rows = Buffer.from([0, 1, 0, 0]); // one row of two pixels + padding
  const dib = Buffer.concat([infoHeader({ width: 2, height: 1, bitCount: 8, clrUsed: 2 }), palette, rows]);
  const img = dibToRgba(new Uint8Array(dib));
  assert.ok(img, "8bpp palette DIB decodes");
  assert.deepEqual([...img.rgba.slice(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...img.rgba.slice(4, 8)], [255, 255, 255, 255]);
}

// 1bpp: high bit is the left pixel.
{
  const palette = Buffer.from([0, 0, 0, 0, 255, 255, 255, 0]);
  const rows = Buffer.from([0b10000000, 0, 0, 0]);
  const dib = Buffer.concat([infoHeader({ width: 2, height: 1, bitCount: 1, clrUsed: 2 }), palette, rows]);
  const img = dibToRgba(new Uint8Array(dib));
  assert.ok(img, "1bpp DIB decodes");
  assert.deepEqual([...img.rgba.slice(0, 4)], [255, 255, 255, 255], "the left pixel takes the high bit");
  assert.deepEqual([...img.rgba.slice(4, 8)], [0, 0, 0, 255]);
}

// Refusals: a truncated header, an impossible size, an unsupported compression.
assert.equal(dibToRgba(new Uint8Array([1, 2, 3])), null, "short buffer is refused");
{
  const dib = Buffer.concat([infoHeader({ width: 10, height: 10, bitCount: 24 }), Buffer.alloc(4)]);
  assert.equal(dibToRgba(new Uint8Array(dib)), null, "rows past the end are refused");
}
{
  const dib = Buffer.concat([infoHeader({ width: 10, height: 10, bitCount: 24, compression: 4 }), Buffer.alloc(400)]);
  assert.equal(dibToRgba(new Uint8Array(dib)), null, "JPEG-compressed DIB is refused");
}
{
  const dib = Buffer.concat([infoHeader({ width: 100000, height: 100000, bitCount: 24 }), Buffer.alloc(16)]);
  assert.equal(dibToRgba(new Uint8Array(dib)), null, "an absurd pixel count is refused");
  assert.ok(DIB_MAX_PIXELS > 0);
}

// A CORE header (12 bytes) reads the same way.
{
  const b = Buffer.alloc(12);
  b.writeUInt32LE(12, 0);
  b.writeUInt16LE(1, 4);
  b.writeInt16LE(1, 6);
  b.writeUInt16LE(1, 8);
  b.writeUInt16LE(24, 10);
  const px = Buffer.from([0, 0, 255, 0]);
  const img = dibToRgba(new Uint8Array(Buffer.concat([b, px])));
  assert.ok(img, "CORE header DIB decodes");
  assert.deepEqual([...img.rgba.slice(0, 4)], [255, 0, 0, 255]);
}

console.log("dib-to-canvas: all assertions passed");
