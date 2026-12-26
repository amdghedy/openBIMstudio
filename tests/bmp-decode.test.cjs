/* The bitmap decoder for raster OLE frames.
 *
 * A drawing stores those pictures as Windows bitmaps - header, optional colour
 * masks, pixels - and the viewer draws them through the same frame transform as
 * a metafile. This compiles the real src/modules/drawings/bmp/bmp-decode.ts and
 * drives it with bitmaps built here byte by byte (never a real drawing): the
 * depths and row orders that appear in the wild, and a null for everything this
 * cannot read, so the caller reports the frame instead of drawing a blank box.
 *
 * Run: node tests/bmp-decode.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-bmp-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* already there */ }
execSync(
  `npx tsc src/modules/drawings/bmp/bmp-decode.ts --outDir "${out}" --module commonjs --target ES2022 ` +
  `--moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const { decodeBmp, looksLikeBmp } = require(find(out, "bmp-decode.js"));

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

/* ── bitmap builders ─────────────────────────────────────────────────────── */
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };

/**
 * A bitmap with a BITMAPINFOHEADER, optional BI_BITFIELDS masks, and the given
 * rows in file order (bottom-up unless topDown).
 */
function bmp({ width, height, bitCount = 32, compression = 0, masks = null, rows, topDown = false, fileHeader = true, palette = null, clrUsed = null }) {
  const stride = (((width * bitCount + 31) >> 5) << 2);
  const maskBytes = compression === 3 ? 12 : 0;
  const paletteBytes = palette ? palette.length : 0;
  const dataOffset = (fileHeader ? 14 : 0) + 40 + maskBytes + paletteBytes;
  const dataSize = stride * rows.length;
  const buf = Buffer.alloc(dataOffset + dataSize);
  let o = 0;
  if (fileHeader) { buf[0] = 0x42; buf[1] = 0x4d; buf.set(u32(buf.length), 2); buf.set(u32(dataOffset), 10); o = 14; }
  buf.set(u32(40), o);
  buf.set(u32(width), o + 4);
  buf.set(u32(topDown ? -height : height), o + 8);
  buf.writeUInt16LE(1, o + 12);
  buf.writeUInt16LE(bitCount, o + 14);
  buf.set(u32(compression), o + 16);
  buf.set(u32(dataSize), o + 20);
  if (clrUsed !== null) buf.set(u32(clrUsed), o + 32);
  if (masks) { buf.set(u32(masks[0]), o + 40); buf.set(u32(masks[1]), o + 44); buf.set(u32(masks[2]), o + 48); }
  if (palette) buf.set(palette, o + 40 + maskBytes);
  rows.forEach((row, i) => buf.set(row, dataOffset + i * stride));
  return buf;
}
const px = (res, x, y) => { const o = (y * res.width + x) * 4; return [res.rgba[o], res.rgba[o + 1], res.rgba[o + 2], res.rgba[o + 3]]; };
const BITFIELDS = [0xff0000, 0xff00, 0xff];

/* ── what the drawing actually carries ───────────────────────────────────── */
t("32bpp BI_BITFIELDS, bottom-up: the file's last row is the picture's top row", () => {
  // B,G,R,X in memory; the masks say red is byte 2, green byte 1, blue byte 0.
  const row = (b, g, r) => Buffer.from([b, g, r, 0, b, g, r, 0]);
  const res = decodeBmp(bmp({ width: 2, height: 2, compression: 3, masks: BITFIELDS, rows: [row(0, 0, 255), row(255, 0, 0)] }));
  assert.ok(res, "a 32bpp BITFIELDS bitmap decodes");
  assert.equal(res.width, 2);
  assert.equal(res.height, 2);
  assert.deepEqual(px(res, 0, 0), [0, 0, 255, 255], "the file's last row is the picture's top row");
  assert.deepEqual(px(res, 0, 1), [255, 0, 0, 255], "the file's first row is the picture's bottom row");
});

t("24bpp BI_RGB with a negative height is top-down", () => {
  const row = (b, g, r) => Buffer.from([b, g, r, b, g, r]);
  const res = decodeBmp(bmp({ width: 2, height: 2, bitCount: 24, topDown: true, rows: [row(0, 128, 255), row(10, 20, 30)] }));
  assert.ok(res);
  assert.deepEqual(px(res, 0, 0), [255, 128, 0, 255], "a negative height means the first row is the top");
  assert.deepEqual(px(res, 1, 1), [30, 20, 10, 255]);
});

t("row padding is honoured: three 24bpp pixels occupy a 12-byte row", () => {
  const res = decodeBmp(bmp({ width: 3, height: 1, bitCount: 24, rows: [Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0])] }));
  assert.ok(res);
  assert.deepEqual(px(res, 2, 0), [9, 8, 7, 255]);
});

t("a bare DIB with no file header reads the same", () => {
  const res = decodeBmp(bmp({ width: 1, height: 1, compression: 3, masks: BITFIELDS, rows: [Buffer.from([10, 20, 30, 0])], fileHeader: false }));
  assert.ok(res, "a bitmap header with no BM header still decodes");
  assert.deepEqual(px(res, 0, 0), [30, 20, 10, 255]);
});

t("8bpp reads its palette", () => {
  const palette = Buffer.alloc(256 * 4);
  palette.set([0, 0, 255, 0], 0);   // index 0 = red (B,G,R,0)
  palette.set([0, 255, 0, 0], 4);   // index 1 = green
  const res = decodeBmp(bmp({ width: 2, height: 1, bitCount: 8, palette, clrUsed: 256, rows: [Buffer.from([0, 1, 0, 0])] }));
  assert.ok(res);
  assert.deepEqual(px(res, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(res, 1, 0), [0, 255, 0, 255]);
});

/* ── what it refuses ─────────────────────────────────────────────────────── */
t("a metafile is not a bitmap", () => {
  const wmf = Buffer.from([0xd7, 0xcd, 0xc6, 0x9a, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(decodeBmp(wmf), null);
  assert.equal(looksLikeBmp(wmf), false);
  const emf = Buffer.alloc(88); emf.writeUInt32LE(1, 0);
  assert.equal(decodeBmp(emf), null);
  assert.equal(looksLikeBmp(emf), false);
});

t("a compressed bitmap is refused, not guessed at", () => {
  assert.equal(decodeBmp(bmp({ width: 2, height: 1, compression: 1, rows: [Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])] })), null, "BI_RLE8 is a different format");
});

t("a truncated bitmap is refused", () => {
  const full = bmp({ width: 4, height: 4, compression: 3, masks: BITFIELDS, rows: [Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16), Buffer.alloc(16)] });
  assert.equal(decodeBmp(full.subarray(0, full.length - 8)), null, "missing pixel rows are not padded with black");
});

t("a zero-width bitmap is refused", () => {
  const bad = bmp({ width: 1, height: 1, compression: 3, masks: BITFIELDS, rows: [Buffer.alloc(4)] });
  bad.writeInt32LE(0, 18);
  assert.equal(decodeBmp(bad), null);
});

console.log(`\n${n} checks passed`);
