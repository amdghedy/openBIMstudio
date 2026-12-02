/**
 * tests/ifc-splitter-reads.test.cjs
 *
 * Read amplification of the browser IFC splitter over a Blob source.
 *
 * Why this is gated: a Blob read of a local file is cheap in isolation and
 * expensive on a deployed origin. Measured on the live site (a bare page on
 * the deployed origin, file from a file input, nothing else running):
 *
 *   256 KB read  ~215 ms      32 MB read  ~1.3 s
 *   the same reads on a localhost page: ~1 ms and ~35 ms
 *
 * The splitter's random line reads go through an aligned block cache, so the
 * block size sets how many of those reads a split performs. At 256 KB a
 * 150 MB / 80,000-product IFC needed 1,155 block reads and spent 441 s
 * inside Blob.arrayBuffer() — 90% of the split's wall time. At 4 MB the same
 * file needs ~79. This test pins the read count so a future change cannot
 * quietly walk it back up.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "ifcreads-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/ifc-splitter.ts src/modules/ifc-semantics/step-reader.ts ` +
    `--outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = (name) => {
  const hit = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === name);
  return require(path.join(hit[0].parentPath || out, name));
};
const splitter = found("ifc-splitter.js");

let pass = 0, fail = 0;
const jobs = [];
const t = (n, f) => {
  jobs.push((async () => {
    try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
  })());
};

/** Split a fixture through a counting Blob source; report reads and bytes. */
async function measure(fixture, partMB) {
  const buf = fs.readFileSync(path.join(root, fixture));
  const blob = new Blob([buf]);
  let reads = 0, bytes = 0, maxRead = 0;
  const source = {
    size: blob.size,
    async read(offset, length) {
      const end = Math.min(blob.size, offset + length);
      const u = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
      reads++;
      bytes += u.length;
      if (u.length > maxRead) maxRead = u.length;
      return u;
    },
  };
  let parts = 0, products = 0;
  for await (const p of splitter.splitIfcParts(source, { partMB, baseName: "fx" })) {
    parts++;
    products += p.products;
    p.bytes = new Uint8Array(0);
  }
  return { size: blob.size, reads, bytes, maxRead, parts, products };
}

t("a 17 MB model splits with a bounded number of block reads", async () => {
  const m = await measure("tests/fixtures/ifc-corpus/third-party/duplex-mep.ifc", 4);
  assert.ok(m.parts >= 2, `expected several parts, got ${m.parts}`);
  assert.ok(m.products > 0, "expected products in the parts");
  // 4 MB blocks: the file is 17 MB, so ~5 blocks cover it; the walk may revisit
  // a bounded set of them. 120 leaves room for a scattered pattern but fails
  // the 256 KB behaviour (which needed ~400 reads for this file).
  assert.ok(m.reads <= 120, `too many block reads: ${m.reads} (was 1155 for a 150 MB file at 256 KB blocks)`);
  // The indexing pass reads 32 MB chunks (one read for this file); the block
  // cache reads at most one block per call.
  assert.ok(m.maxRead <= 32 * 1024 * 1024, `a single read exceeded the 32 MB chunk: ${m.maxRead}`);
  assert.ok(m.bytes <= m.size * 8, `read amplification too high: ${(m.bytes / m.size).toFixed(1)}x the file`);
});

t("the block cache does not re-read the whole file per part", async () => {
  const m = await measure("tests/fixtures/ifc-corpus/third-party/duplex-mep.ifc", 2);
  assert.ok(m.parts >= 3, `expected more parts at a smaller budget, got ${m.parts}`);
  assert.ok(m.reads <= 200, `too many block reads at a small part budget: ${m.reads}`);
});

(async () => {
  await Promise.all(jobs);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
