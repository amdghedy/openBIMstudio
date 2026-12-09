/* Streaming ZIP reader for IFC archives (zip-stream.ts).
 *
 * The defect this pins: jszip 3.10.2 reads ZIP sizes with a signed 32-bit
 * shift, so an entry of 2 GiB (2,147,483,648 bytes) or more gets a NEGATIVE
 * declared size and fails with "Bug : uncompressed data size mismatch". The
 * reader under test parses the central directory (ZIP32 and ZIP64) with
 * unsigned reads, so the same archive reports a positive size.
 *
 * Generated archives cover both sides of 2^31, over 2^32 (ZIP64), stored and
 * deflate entries, and the plain-language message for each damaged case.
 * Set OBS_ZIP_BIG=1 to also inflate a real 2.3 GB entry end to end (needs a
 * few GB of RAM; not part of the default run).
 *
 * Run: npm run test:zip-stream
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-zip-stream-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/zip-stream.ts --outDir "${out}" --rootDir src --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const Z = require(find(out, "zip-stream.js"));
const {
  readZipDirectory, auditZipEntries, inflateEntryToBlob, unpackIfcArchive,
  IFC_ENTRY_MAX_BYTES, ZipReadError,
} = Z;

let pass = 0, fail = 0;
const t = async (label, fn) => {
  try { await fn(); pass += 1; console.log(`  ok ${pass} — ${label}`); }
  catch (e) { fail += 1; console.log(`  FAIL — ${label}\n    ${e && e.message}`); }
};
const rejects = async (label, fn, re) => t(label, async () => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert.ok(err, "expected a rejection, got success");
  assert.ok(err instanceof ZipReadError, `expected ZipReadError, got ${err.name}: ${err.message}`);
  assert.match(err.message, re);
});

// ---- generated archives -------------------------------------------------
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}
const zip64Extra = (values) => {
  const b = Buffer.alloc(4 + 8 * values.length);
  b.writeUInt16LE(0x0001, 0);
  b.writeUInt16LE(8 * values.length, 2);
  values.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + 8 * i));
  return b;
};
const blob = (buf) => new Blob([buf]);

/**
 * entries: {name, data, method?, declaredCompressed?, declaredUncompressed?,
 *           crc?, flags?, body?, zip64?}
 */
function buildZip(entries, opts = {}) {
  const locals = [], records = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const method = e.method ?? 8;
    const data = e.data ?? Buffer.alloc(0);
    const body = e.body ?? (method === 8 ? zlib.deflateRawSync(data) : data);
    const comp = e.declaredCompressed ?? body.length;
    const uncomp = e.declaredUncompressed ?? data.length;
    const crc = e.crc ?? crc32(data);
    const flags = e.flags ?? 0;
    const use64 = Boolean(opts.forceZip64 || e.zip64 || comp > 0xfffffffe || uncomp > 0xfffffffe || offset > 0xfffffffe);
    const localExtra = use64 ? zip64Extra([uncomp, comp]) : Buffer.alloc(0);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(use64 ? 45 : 20, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(use64 ? 0xffffffff : comp, 18);
    lh.writeUInt32LE(use64 ? 0xffffffff : uncomp, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(localExtra.length, 28);
    const record = Buffer.concat([lh, nameBuf, localExtra, body]);
    locals.push(record);
    records.push({ nameBuf, method, flags, crc, comp, uncomp, offset, use64 });
    offset += record.length;
  }
  const cds = records.map((c) => {
    const extra = c.use64 ? zip64Extra([c.uncomp, c.comp, c.offset]) : Buffer.alloc(0);
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt16LE(c.use64 ? 45 : 20, 4);
    h.writeUInt16LE(c.use64 ? 45 : 20, 6);
    h.writeUInt16LE(c.flags, 8);
    h.writeUInt16LE(c.method, 10);
    h.writeUInt16LE(0, 12);
    h.writeUInt16LE(0x21, 14);
    h.writeUInt32LE(c.crc, 16);
    h.writeUInt32LE(c.use64 ? 0xffffffff : c.comp, 20);
    h.writeUInt32LE(c.use64 ? 0xffffffff : c.uncomp, 24);
    h.writeUInt16LE(c.nameBuf.length, 28);
    h.writeUInt16LE(extra.length, 30);
    h.writeUInt16LE(0, 32);
    h.writeUInt16LE(0, 34);
    h.writeUInt16LE(0, 36);
    h.writeUInt32LE(0, 38);
    h.writeUInt32LE(c.use64 ? 0xffffffff : c.offset, 42);
    return Buffer.concat([h, c.nameBuf, extra]);
  });
  const cdBuf = Buffer.concat(cds);
  const cdOffset = offset;
  const any64 = records.some((c) => c.use64) || Boolean(opts.forceZip64);
  const parts = [...locals, cdBuf];
  if (any64) {
    const z = Buffer.alloc(56);
    z.writeUInt32LE(0x06064b50, 0);
    z.writeBigUInt64LE(44n, 4);
    z.writeUInt16LE(45, 12);
    z.writeUInt16LE(45, 14);
    z.writeUInt32LE(0, 16);
    z.writeUInt32LE(0, 20);
    z.writeBigUInt64LE(BigInt(records.length), 24);
    z.writeBigUInt64LE(BigInt(records.length), 32);
    z.writeBigUInt64LE(BigInt(cdBuf.length), 40);
    z.writeBigUInt64LE(BigInt(cdOffset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeUInt32LE(0, 4);
    loc.writeBigUInt64LE(BigInt(cdOffset + cdBuf.length), 8);
    loc.writeUInt32LE(1, 16);
    parts.push(z, loc);
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(any64 ? 0xffff : records.length, 8);
  eocd.writeUInt16LE(any64 ? 0xffff : records.length, 10);
  eocd.writeUInt32LE(any64 ? 0xffffffff : cdBuf.length, 12);
  eocd.writeUInt32LE(any64 ? 0xffffffff : cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  parts.push(eocd);
  return Buffer.concat(parts);
}

const IFC_TEXT = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION((''),'2;1');\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";

(async () => {
  // ---- happy paths ------------------------------------------------------
  await t("stored entry round-trips to a File", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), method: 0 }]);
    const files = await unpackIfcArchive(blob(zip), "model.ifczip");
    assert.equal(files.length, 1);
    assert.equal(files[0].name, "model.ifc");
    assert.equal(await files[0].text(), IFC_TEXT);
  });

  await t("deflate entry round-trips to a File", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT.repeat(500)), method: 8 }]);
    const files = await unpackIfcArchive(blob(zip), "model.ifczip");
    assert.equal(files.length, 1);
    assert.equal(await files[0].text(), IFC_TEXT.repeat(500));
  });

  await t("ZIP64 archive (small sizes, real ZIP64 records) round-trips", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT) }], { forceZip64: true });
    const files = await unpackIfcArchive(blob(zip), "model.ifczip");
    assert.equal(await files[0].text(), IFC_TEXT);
  });

  await t("archive produced by jszip still reads", async () => {
    const JSZip = require(path.join(root, "node_modules", "jszip"));
    const z = new JSZip();
    z.file("model.ifc", IFC_TEXT);
    const bytes = await z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    const files = await unpackIfcArchive(blob(bytes), "model.ifczip");
    assert.equal(await files[0].text(), IFC_TEXT);
  });

  await t("progress reports bytes actually inflated", async () => {
    const seen = [];
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT) }]);
    await unpackIfcArchive(blob(zip), "model.ifczip", { onProgress: (m) => seen.push(m) });
    assert.ok(seen.some((m) => /Unpacking 1\/1: model\.ifc/.test(m)), seen.join(" | "));
  });

  // ---- the 2^31 defect --------------------------------------------------
  await t("declared size 2^31-1 reads positive", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 2 ** 31 - 1, declaredCompressed: 2 ** 31 - 1 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 2147483647);
  });

  await t("declared size 2^31 reads positive (jszip reported -2,147,483,648 here)", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 2 ** 31, declaredCompressed: 2 ** 31 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 2147483648);
    assert.ok(dir[0].uncompressedSize > 0);
  });

  await t("declared size 2^31 + 5,000,000 reads positive", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 2 ** 31 + 5e6, declaredCompressed: 2 ** 31 + 5e6 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 2147483648 + 5e6);
  });

  await t("ZIP64 declared size 2^32 reads positive", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 2 ** 32, declaredCompressed: 2 ** 32 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 4294967296);
  });

  await t("ZIP64 declared size 2^32 + 2^31 reads positive", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 2 ** 32 + 2 ** 31, declaredCompressed: 2 ** 32 + 2 ** 31 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 6442450944);
  });

  await t("3 GiB entry passes the audit", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 3 * 2 ** 30, declaredCompressed: 3 * 2 ** 30 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(auditZipEntries(dir), null);
    assert.ok(IFC_ENTRY_MAX_BYTES >= 3 * 2 ** 30);
  });

  await t("5 GiB entry passes the audit (the splitter no longer stops at 4 GiB)", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 5 * 2 ** 30, declaredCompressed: 5 * 2 ** 30 }]);
    const dir = await readZipDirectory(blob(zip));
    assert.equal(dir[0].uncompressedSize, 5 * 2 ** 30);
    assert.equal(auditZipEntries(dir), null);
  });

  await rejects("a 70 GiB entry is refused by the audit, with the reason and the bound", async () => {
    const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 70 * 2 ** 30, declaredCompressed: 70 * 2 ** 30 }]);
    const dir = await readZipDirectory(blob(zip));
    const why = auditZipEntries(dir);
    assert.ok(why && /70\.00 GiB when extracted/.test(why) && /sanity bound/.test(why), String(why));
    throw new ZipReadError(why);
  }, /70\.00 GiB when extracted/);

  await rejects("inflating an entry above the caller's byte limit stops with the limit message", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: 5 * 2 ** 30, declaredCompressed: 5 * 2 ** 30 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0], { maxBytes: 2 ** 30 });
    })(), /above the .*GiB limit/);

  // ---- damaged archives -------------------------------------------------
  await rejects("corrupt entry: checksum mismatch", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), crc: 0xdeadbeef }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /checksum does not match/);

  await rejects("corrupt entry: inflated size disagrees with the declared size", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredUncompressed: Buffer.byteLength(IFC_TEXT) - 10 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /it inflated to \d+ bytes but the archive declares \d+/);

  await rejects("corrupt entry: compressed data truncated", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), declaredCompressed: 5_000_000 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /truncated inside/);

  await rejects("corrupt entry: compressed bytes are not deflate data", () =>
    (async () => {
      const junk = Buffer.alloc(200, 0x41);
      const zip = buildZip([{ name: "model.ifc", data: junk, body: junk, method: 8 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /could not be decompressed|damaged/);

  await rejects("password-protected entry", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), flags: 1 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /password-protected/);

  await rejects("unsupported compression method", () =>
    (async () => {
      const zip = buildZip([{ name: "model.ifc", data: Buffer.from(IFC_TEXT), method: 12 }]);
      const dir = await readZipDirectory(blob(zip));
      return inflateEntryToBlob(blob(zip), dir[0]);
    })(), /compression method 12/);

  await rejects("unsafe path in the archive", () =>
    unpackIfcArchive(blob(buildZip([{ name: "../../evil.ifc", data: Buffer.from(IFC_TEXT) }])), "evil.ifczip"), /unsafe path/);

  await rejects("implausible compression ratio", () =>
    unpackIfcArchive(blob(buildZip([{ name: "model.ifc", data: Buffer.alloc(2_000_000), declaredCompressed: 100 }])), "bomb.ifczip"),
    /implausible compression ratio/);

  await rejects("not a ZIP at all", () =>
    unpackIfcArchive(blob(Buffer.from("this is not a zip archive, but it is long enough to scan for one")), "x.ifczip"),
    /no central directory/);

  await rejects("no .ifc model inside", () =>
    unpackIfcArchive(blob(buildZip([{ name: "readme.txt", data: Buffer.from("hello") }])), "x.ifczip"), /No \.ifc model found/);

  // ---- selection order --------------------------------------------------
  await t("shallowest .ifc first, non-IFC entries ignored, leaf names kept", async () => {
    const zip = buildZip([
      { name: "deep/nested/inner.ifc", data: Buffer.from(IFC_TEXT + "inner") },
      { name: "readme.txt", data: Buffer.from("ignore me") },
      { name: "main.ifc", data: Buffer.from(IFC_TEXT + "main") },
    ]);
    const files = await unpackIfcArchive(blob(zip), "bundle.ifczip");
    assert.deepEqual(files.map((f) => f.name), ["main.ifc", "inner.ifc"]);
  });

  await t("zip-stream.ts does not depend on jszip", async () => {
    const src = fs.readFileSync(path.join(root, "src/modules/ifc-semantics/zip-stream.ts"), "utf8");
    assert.ok(!/from\s+["']jszip["']|require\(\s*["']jszip["']\s*\)/.test(src), "zip-stream.ts must not import jszip");
  });

  // ---- the heap ceiling at ~2 GB ----------------------------------------
  await t("a multi-arena entry (48 MB) reassembles and its slices read back", async () => {
    const size = 48 * 1024 * 1024 + 12345; // spans four 16 MB arenas
    const data = Buffer.alloc(size);
    let seed = 12345;
    for (let i = 0; i < size; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; data[i] = seed >>> 16; }
    const zip = buildZip([{ name: "model.ifc", data, method: 8 }]);
    const files = await unpackIfcArchive(blob(zip), "model.ifczip");
    assert.equal(files[0].size, size);
    assert.deepEqual(Buffer.from(await files[0].slice(0, 32).arrayBuffer()), data.subarray(0, 32));
    assert.deepEqual(Buffer.from(await files[0].slice(size - 32).arrayBuffer()), data.subarray(size - 32));
  });

  await t("inflated bytes go to blob storage as Blob parts, never as retained Uint8Array parts", async () => {
    // A Uint8Array part keeps the whole inflated entry in the JS heap until the
    // final Blob is built. Measured on a 2,098 MB entry: 131 x 16 MB retained
    // chunks plus the blob put 2,145 MB in the heap and every read of the result
    // threw NotReadableError; the same bytes as Blob parts held 417 MB and read
    // fine. This pins the shape so it cannot come back.
    const src = fs.readFileSync(path.join(root, "src/modules/ifc-semantics/zip-stream.ts"), "utf8");
    const start = src.indexOf("export async function inflateEntryToBlob");
    assert.ok(start > 0, "inflateEntryToBlob found");
    const body = src.slice(start, src.indexOf("\n}\n", start));
    assert.ok(/const parts: Blob\[\] = \[\];/.test(body), "parts are Blobs");
    assert.ok(/parts\.push\(new Blob\(\[/.test(body), "each filled arena becomes a Blob part");
    assert.ok(!/parts\.push\(arena\.slice/.test(body), "no Uint8Array part is retained in the heap");
  });

  // ---- opt-in: a real entry over 2 GiB ----------------------------------
  if (process.env.OBS_ZIP_BIG === "1") {
    await t("real 2.3 GB deflate entry inflates end to end", async () => {
      const size = 2.3e9;
      const chunk = Buffer.alloc(8 * 1024 * 1024); // zeros compress to almost nothing
      const deflate = zlib.createDeflateRaw({ level: 1 });
      const pieces = [];
      deflate.on("data", (d) => pieces.push(d));
      const finished = new Promise((res, rej) => { deflate.on("end", res); deflate.on("error", rej); });
      let left = size;
      while (left > 0) { const n = Math.min(chunk.length, left); deflate.write(chunk.subarray(0, n)); left -= n; }
      deflate.end();
      await finished;
      const body = Buffer.concat(pieces);
      const table = new Uint32Array(256);
      for (let n = 0; n < 256; n++) { let v = n; for (let k = 0; k < 8; k++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1; table[n] = v >>> 0; }
      let c = 0xffffffff;
      for (let i = 0; i < size; i++) c = table[c & 0xff] ^ (c >>> 8);
      const crcOfZeros = (c ^ 0xffffffff) >>> 0;
      const zip = buildZip([{ name: "big.ifc", data: Buffer.alloc(0), body, method: 8, declaredUncompressed: size, declaredCompressed: body.length, crc: crcOfZeros }]);
      console.log(`    archive ${(zip.length / 1e6).toFixed(1)} MB on disk, entry declares ${size} bytes`);
      const before = process.memoryUsage().rss;
      const dir = await readZipDirectory(blob(zip));
      assert.equal(dir[0].uncompressedSize, size);
      const outBlob = await inflateEntryToBlob(blob(zip), dir[0]);
      const after = process.memoryUsage().rss;
      assert.equal(outBlob.size, size);
      console.log(`    inflated ${(outBlob.size / 1e9).toFixed(2)} GB, RSS ${(before / 1e9).toFixed(2)} -> ${(after / 1e9).toFixed(2)} GB`);
    });
  } else {
    console.log("  (skipped real 2.3 GB inflate: set OBS_ZIP_BIG=1 to run it)");
  }

  console.log(`zip-stream: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
