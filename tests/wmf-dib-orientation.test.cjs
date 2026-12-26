/* Row order of a metafile's DIB.
 *
 * A picture pasted into a drawing is one 24bpp DIB blit, and the rows inside it
 * are stored bottom-up when the header's height is positive. The metafile
 * record also carries a source height, and real writers set that negative while
 * still storing the rows bottom-up; trusting it drew every picture on a real
 * sheet upside down. dibToRgba decides from the DIB header alone and always
 * returns row 0 as the picture's top row, which is the convention the painter
 * draws.
 *
 * Run: node tests/wmf-dib-orientation.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-dib-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* already there */ }
execSync(
  `npx tsc src/modules/drawings/wmf/wmf-to-canvas.ts --outDir "${out}" --module commonjs --target ES2022 ` +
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
const { dibToRgba, dibRowStride } = require(find(out, "wmf-to-canvas.js"));

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

/** A 24bpp DIB's pixel bytes: one row per entry, BGR, padded to four bytes. */
const rows = (width, colours) => {
  const stride = dibRowStride(width, 24);
  const bits = new Uint8Array(stride * colours.length);
  colours.forEach(([r, g, b], y) => {
    for (let x = 0; x < width; x++) {
      const o = y * stride + x * 3;
      bits[o] = b; bits[o + 1] = g; bits[o + 2] = r;
    }
  });
  return bits;
};
const px = (res, x, y) => { const o = (y * res.width + x) * 4; return [res.rgba[o], res.rgba[o + 1], res.rgba[o + 2], res.rgba[o + 3]]; };
const RED = [255, 0, 0];
const BLUE = [0, 0, 255];

t("a positive height stores the rows bottom-up, so the last stored row is the top", () => {
  // Stored first = the picture's bottom row. This is the shape of the frames on
  // a real sheet, and reading it the other way up is what flipped them.
  const res = dibToRgba({ width: 2, height: 2, bitCount: 24 }, rows(2, [RED, BLUE]));
  assert.ok(res);
  assert.deepEqual(px(res, 0, 0), [0, 0, 255, 255], "the top row of the picture is the last row stored");
  assert.deepEqual(px(res, 0, 1), [255, 0, 0, 255], "the bottom row of the picture is the first row stored");
});

t("a negative height stores the rows top-down", () => {
  const res = dibToRgba({ width: 2, height: -2, bitCount: 24 }, rows(2, [RED, BLUE]));
  assert.ok(res);
  assert.deepEqual(px(res, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(res, 0, 1), [0, 0, 255, 255]);
});

t("row padding is honoured: three pixels of a 24bpp row occupy twelve bytes", () => {
  const bits = rows(3, [[1, 2, 3]]);
  assert.equal(bits.length, 12);
  const res = dibToRgba({ width: 3, height: 1, bitCount: 24 }, bits);
  assert.ok(res);
  assert.deepEqual(px(res, 2, 0), [1, 2, 3, 255], "BGR on disk reads back as RGB");
});

t("a depth this cannot read is refused rather than guessed at", () => {
  assert.equal(dibToRgba({ width: 2, height: 1, bitCount: 16 }, rows(2, [RED])), null);
});

t("pixel bytes that stop short of the last row are refused", () => {
  const bits = rows(2, [RED, BLUE]);
  assert.equal(dibToRgba({ width: 2, height: 3, bitCount: 24 }, bits), null);
});

console.log(`\n${n} checks passed`);
