/* Bounded static WMF player.
 *
 * Compiles the real src/modules/drawings/wmf/wmf-decode.ts and drives it with
 * synthetic metafiles (built here byte by byte, never a real drawing): the
 * supported record subset, charset-aware text, the hard caps, and the failure
 * messages a caller needs when a frame cannot be drawn.
 *
 * Run: node tests/wmf-decode.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-wmf-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/drawings/wmf/wmf-decode.ts --outDir "${out}" --module commonjs --target ES2022 ` +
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
const { decodeWmf, decodeWmfText, WMF_LIMITS } = require(find(out, "wmf-decode.js"));

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

/* ── synthetic metafile builders ─────────────────────────────────────────── */
const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff, 0); return b; };
const i16 = (v) => u16(v < 0 ? v + 0x10000 : v);
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0, 0); return b; };

/** One record: size in words, function, then the parameter words. */
const rec = (fn, parts) => {
  const body = Buffer.concat(parts);
  const words = 3 + body.length / 2;
  assert.equal(body.length % 2, 0, "record bodies are word-aligned");
  return Buffer.concat([u32(words), u16(fn), body]);
};

const header = ({ type = 1, objects = 0 } = {}) =>
  Buffer.concat([u16(type), u16(9), u16(0x0300), u32(0), u16(objects), u32(0), u16(0)]);

const placeable = (bbox = { left: 0, top: 0, right: 1000, bottom: 500 }) => {
  const head = Buffer.concat([
    u32(0x9ac6cdd7), u16(0), i16(bbox.left), i16(bbox.top), i16(bbox.right), i16(bbox.bottom),
    u16(1440), u32(0),
  ]);
  let sum = 0;
  for (let i = 0; i < 10; i++) sum ^= head.readUInt16LE(i * 2);
  return Buffer.concat([head, u16(sum & 0xffff)]);
};

const wmf = (...records) => Buffer.concat([header(), ...records, rec(0x0000, [])]);

const penRecord = (style = 0, width = 1, color = 0x000000) =>
  rec(0x02fa, [u16(style), i16(width), i16(0), u32(color)]);
const brushRecord = (style = 0, color = 0xffffff, hatch = 0) =>
  rec(0x02fc, [u16(style), u32(color), u16(hatch)]);
const fontRecord = ({ height = 20, escapement = 0, weight = 400, charset = 0, face = "Arial" } = {}) => {
  const faceBuf = Buffer.alloc(32);
  faceBuf.write(face, 0, "latin1");
  return rec(0x02fb, [
    i16(height), i16(0), i16(escapement), i16(0), i16(weight),
    u16(0), u16(0), u16(0), u16(charset), u16(0), u16(0), u16(0), u16(0), faceBuf,
  ]);
};

/* ── header handling ─────────────────────────────────────────────────────── */
t("a bare metafile decodes and reports its window", () => {
  const bytes = wmf(rec(0x020b, [i16(0), i16(0)]), rec(0x020c, [i16(800), i16(600)]), rec(0x0214, [i16(0), i16(0)]), rec(0x0213, [i16(10), i16(20)]));
  const r = decodeWmf(new Uint8Array(bytes));
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.placeable, false);
  assert.deepEqual(r.window, { x: 0, y: 0, width: 800, height: 600 });
  assert.deepEqual(r.bounds, { left: 0, top: 0, right: 800, bottom: 600 });
});

t("a placeable metafile takes its bounds from the header box", () => {
  const bytes = Buffer.concat([placeable({ left: -5, top: 10, right: 200, bottom: 120 }), wmf(rec(0x020c, [i16(800), i16(600)]))]);
  const r = decodeWmf(new Uint8Array(bytes));
  assert.equal(r.placeable, true);
  assert.deepEqual(r.bounds, { left: -5, top: 10, right: 200, bottom: 120 });
});

t("a wrong placeable checksum is reported but does not stop the decode", () => {
  const head = placeable();
  head.writeUInt16LE(head.readUInt16LE(20) ^ 0xffff, 20);
  const r = decodeWmf(new Uint8Array(Buffer.concat([head, wmf(rec(0x0213, [i16(1), i16(1)]))])));
  assert.equal(r.ok, true);
  assert.ok(r.limitsHit.some((l) => /checksum mismatch/.test(l)), r.limitsHit.join(", "));
});

t("bytes that are not a metafile are refused with a reason", () => {
  const r = decodeWmf(new Uint8Array(Buffer.alloc(40, 0x41)));
  assert.equal(r.ok, false);
  assert.match(r.reason, /not a metafile/);
  const short = decodeWmf(new Uint8Array([1, 2, 3]));
  assert.equal(short.ok, false);
  assert.match(short.reason, /fewer than 18 bytes/);
});

/* ── geometry ────────────────────────────────────────────────────────────── */
t("move/line become a two-point open path carrying the current pen", () => {
  const bytes = wmf(penRecord(0, 3, 0x0000ff), rec(0x012d, [u16(1)]), rec(0x0214, [i16(5), i16(6)]), rec(0x0213, [i16(15), i16(16)]));
  const r = decodeWmf(new Uint8Array(bytes));
  const path = r.primitives.find((p) => p.kind === "path");
  assert.deepEqual(path.points, [{ x: 5, y: 6 }, { x: 15, y: 16 }]);
  assert.equal(path.closed, false);
  assert.equal(path.pen.width, 3);
  assert.deepEqual(path.pen.color, { r: 255, g: 0, b: 0 });
});

t("a polygon is closed and filled, a polyline is neither", () => {
  const bytes = wmf(
    brushRecord(0, 0x00ff00),
    rec(0x012d, [u16(1)]),
    rec(0x0324, [u16(3), i16(0), i16(0), i16(10), i16(0), i16(0), i16(10)]),
    rec(0x0325, [u16(2), i16(0), i16(0), i16(5), i16(5)]),
  );
  const r = decodeWmf(new Uint8Array(bytes));
  const [poly, line] = r.primitives.filter((p) => p.kind === "path");
  assert.equal(poly.closed, true);
  assert.equal(poly.points.length, 3);
  assert.deepEqual(poly.brush.color, { r: 0, g: 255, b: 0 });
  assert.equal(line.closed, false);
  assert.equal(line.brush, null);
});

t("a rectangle is four corners and an ellipse is a closed ring", () => {
  const bytes = wmf(
    rec(0x041b, [i16(0), i16(100), i16(50), i16(0)]),
    rec(0x0418, [i16(0), i16(100), i16(50), i16(0)]),
  );
  const r = decodeWmf(new Uint8Array(bytes));
  const [rect, ellipse] = r.primitives.filter((p) => p.kind === "path");
  // META_RECTANGLE carries bottom, right, top, left; the four corners are what matter.
  assert.equal(rect.points.length, 4);
  const corners = rect.points.map((p) => `${p.x},${p.y}`).sort();
  assert.deepEqual(corners, ["0,0", "0,50", "100,0", "100,50"]);
  assert.equal(ellipse.closed, true);
  assert.ok(ellipse.points.length >= 32);
});

/* ── text ────────────────────────────────────────────────────────────────── */
t("Arabic text decodes through the font's charset, not Latin-1", () => {
  // "الس" in cp1256 is C7 E1 D3
  const arabic = Buffer.from([0xc7, 0xe1, 0xd3]);
  const arabicPadded = Buffer.concat([arabic, Buffer.alloc(1)]); // word-aligned, as the format stores it
  const bytes = wmf(
    fontRecord({ charset: 178, face: "Arial" }),
    rec(0x012d, [u16(1)]),
    rec(0x0209, [u32(0x000000)]),
    rec(0x0521, [i16(3), arabicPadded, i16(20), i16(40)]),
  );
  const r = decodeWmf(new Uint8Array(bytes));
  const text = r.primitives.find((p) => p.kind === "text");
  assert.equal(text.text, "الس");
  assert.equal(text.x, 40);
  assert.equal(text.y, 20);
  assert.equal(text.font.charset, 178);
  assert.equal(text.font.face, "Arial");
});

t("text carries its rotation and colour", () => {
  const bytes = wmf(
    fontRecord({ escapement: 900 }),
    rec(0x012d, [u16(1)]),
    rec(0x0209, [u32(0x00ff00)]),
    rec(0x0521, [i16(2), Buffer.from("AB"), i16(2), i16(1)]),
  );
  const text = decodeWmf(new Uint8Array(bytes)).primitives.find((p) => p.kind === "text");
  assert.equal(text.escapement, 900);
  assert.deepEqual(text.color, { r: 0, g: 255, b: 0 });
});

t("extended text out reads its string and rectangle options", () => {
  const bytes = wmf(
    fontRecord({}),
    rec(0x012d, [u16(1)]),
    rec(0x0a32, [i16(0), i16(30), i16(3), u16(0x0006), i16(0), i16(0), i16(10), i16(10), Buffer.from("ECG\0")]),
  );
  const text = decodeWmf(new Uint8Array(bytes)).primitives.find((p) => p.kind === "text");
  assert.equal(text.text, "ECG");
  assert.equal(text.x, 30);
});

t("decodeWmfText falls back to Latin-1 for an unknown charset", () => {
  const bytes = Buffer.from([0xc7, 0xe1]);
  assert.equal(decodeWmfText(bytes, 178), "الس".slice(0, 2));
  assert.equal(decodeWmfText(bytes, 0), "Çá");
});

/* ── bitmaps and unsupported records ─────────────────────────────────────── */
t("a DIB blit keeps its header and passes the pixels through", () => {
  const headerDib = Buffer.concat([
    u32(40), u32(2), u32(2), u16(1), u16(24), u32(0), u32(16), u32(0), u32(0), u32(0), u32(0),
  ]);
  const pixels = Buffer.alloc(16, 0x7f);
  const bytes = wmf(rec(0x0940, [i16(10), i16(20), i16(2), i16(2), u32(0x00cc0020), i16(0), i16(0), headerDib, pixels]));
  const r = decodeWmf(new Uint8Array(bytes));
  const bmp = r.primitives.find((p) => p.kind === "bitmap");
  assert.equal(bmp.width, 2);
  assert.equal(bmp.height, 2);
  assert.equal(bmp.x, 20);
  assert.equal(bmp.y, 10);
  assert.equal(bmp.header.bitCount, 24);
  assert.equal(bmp.bits.length, 16);
});

t("an unsupported record is named and skipped, not guessed", () => {
  const bytes = wmf(rec(0x06ff, [u16(1), u16(2)]), rec(0x0213, [i16(1), i16(1)]));
  const r = decodeWmf(new Uint8Array(bytes));
  const un = r.primitives.find((p) => p.kind === "unsupported");
  assert.equal(un.record, 0x06ff);
  assert.match(un.name, /0x6ff/);
  assert.equal(r.stats.skipped, 1);
  assert.equal(r.ok, true, "an unsupported record alone does not fail the frame");
});

/* ── caps and damage ─────────────────────────────────────────────────────── */
t("a text longer than the cap stops the decode and names the cap", () => {
  const long = Buffer.alloc(WMF_LIMITS.maxTextChars + 2, 0x41);
  const bytes = wmf(rec(0x0521, [i16(long.length), long, i16(0), i16(0), i16(0)]));
  const r = decodeWmf(new Uint8Array(bytes));
  assert.equal(r.ok, false);
  assert.ok(r.limitsHit.some((l) => /text cap/.test(l)), r.limitsHit.join(", "));
});

t("an oversized bitmap stops the decode and names the cap", () => {
  const headerDib = Buffer.concat([
    // 1200 x 1200 at 24bpp = 4.32 MB of pixels: past the 4 MB bitmap cap and
    // still inside the record-size cap, so the bitmap cap is what trips.
    u32(40), u32(1200), u32(1200), u16(1), u16(24), u32(0), u32(4320000), u32(0), u32(0), u32(0), u32(0),
  ]);
  const pixels = Buffer.alloc(1200 * 1200 * 3, 0);
  const bytes = wmf(rec(0x0940, [i16(0), i16(0), i16(1200), i16(1200), u32(0), i16(0), i16(0), headerDib, pixels]));
  const r = decodeWmf(new Uint8Array(bytes));
  assert.equal(r.ok, false);
  assert.ok(r.limitsHit.some((l) => /bitmap cap/.test(l)), r.limitsHit.join(", "));
});

t("a polygon claiming more points than it carries is refused", () => {
  const bytes = wmf(rec(0x0324, [u16(50), i16(0), i16(0)]));
  const r = decodeWmf(new Uint8Array(bytes));
  assert.equal(r.ok, false);
  assert.match(r.reason, /claims 50 points/);
});

t("a record running past the end of the file is reported, not read", () => {
  const full = wmf(rec(0x0213, [i16(1), i16(1)]));
  const r = decodeWmf(new Uint8Array(full.subarray(0, full.length - 8)));
  assert.equal(r.ok, false);
  assert.match(r.reason, /runs past the end/);
});

t("a stream cut before its EOF record is reported as truncated", () => {
  const full = wmf(rec(0x0213, [i16(1), i16(1)]));
  const r = decodeWmf(new Uint8Array(full.subarray(0, full.length - 3)));
  assert.equal(r.ok, false);
  assert.match(r.reason, /without an EOF record/);
});

t("an impossible record size stops before allocating anything", () => {
  const bad = Buffer.concat([header(), u32(0x7fffffff), u16(0x0213)]);
  const r = decodeWmf(new Uint8Array(bad));
  assert.equal(r.ok, false);
  assert.match(r.reason, /impossible size/);
});

t("the record cap is enforced", () => {
  const many = [];
  for (let i = 0; i < WMF_LIMITS.maxRecords + 5; i++) many.push(rec(0x0102, [u16(1)]));
  const r = decodeWmf(new Uint8Array(Buffer.concat([header(), ...many, rec(0, [])])));
  assert.equal(r.ok, false);
  assert.ok(r.limitsHit.some((l) => /record cap/.test(l)), r.limitsHit.join(", "));
});

/* ── state that real metafiles rely on ──────────────────────────────────── */
t("stock objects are resolved, not looked up in the object table", () => {
  // 0x8007 = BLACK_PEN, 0x8000 = WHITE_BRUSH: real logos select these.
  const bytes = wmf(
    rec(0x012d, [u16(0x8007)]),
    rec(0x012d, [u16(0x8000)]),
    rec(0x0324, [u16(3), i16(0), i16(0), i16(10), i16(0), i16(0), i16(10)]),
  );
  const r = decodeWmf(new Uint8Array(bytes));
  const poly = r.primitives.find((p) => p.kind === "path");
  assert.deepEqual(poly.pen.color, { r: 0, g: 0, b: 0 });
  assert.equal(poly.pen.width, 1);
  assert.deepEqual(poly.brush.color, { r: 255, g: 255, b: 255 });
});

t("text alignment is carried on the run", () => {
  const bytes = wmf(
    rec(0x012e, [u16(6 | 24)]), // TA_CENTER | TA_BASELINE
    rec(0x0521, [i16(2), Buffer.from("AB"), i16(0), i16(0)]),
  );
  const text = decodeWmf(new Uint8Array(bytes)).primitives.find((p) => p.kind === "text");
  assert.equal(text.align.horizontal, "center");
  assert.equal(text.align.vertical, "baseline");
  assert.equal(text.align.updated, true);
});

t("text without SetTextAlign reports the default alignment", () => {
  const bytes = wmf(rec(0x0521, [i16(2), Buffer.from("AB"), i16(0), i16(0)]));
  const text = decodeWmf(new Uint8Array(bytes)).primitives.find((p) => p.kind === "text");
  assert.equal(text.align.horizontal, "left");
  assert.equal(text.align.vertical, "top");
  assert.equal(text.align.updated, false);
});

t("polygon fill mode is carried and defaults to alternate", () => {
  const plain = decodeWmf(new Uint8Array(wmf(rec(0x0324, [u16(3), i16(0), i16(0), i16(5), i16(0), i16(0), i16(5)]))));
  assert.equal(plain.primitives.find((p) => p.kind === "path").fillMode, "alternate");
  const winding = decodeWmf(new Uint8Array(wmf(
    rec(0x0106, [u16(2)]),
    rec(0x0324, [u16(3), i16(0), i16(0), i16(5), i16(0), i16(0), i16(5)]),
  )));
  assert.equal(winding.primitives.find((p) => p.kind === "path").fillMode, "winding");
});

console.log(`wmf-decode: ${n} passed`);
