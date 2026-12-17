/**
 * tests/file-hash.test.cjs
 *
 * hashFileKey keys the whole-file FRAG cache, so it must produce exactly the
 * bytes-for-bytes same value it always did — a change here silently orphans
 * every cached model. It also must not materialise the file: a 150 MB import
 * used to allocate 150 MB just to hash it, on the path where running out of
 * memory is the failure mode.
 *
 * Checks: identical output to the original whole-buffer algorithm across sizes
 * (including ones that straddle the 1 MB block boundary), sensitivity to name,
 * size and content, and that a large file is hashed without one big read.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "filehash-"));
execSync(
  `npx tsc src/modules/ifc-semantics/file-hash.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const { hashFileKey } = require(path.join(out, "file-hash.js"));
const { isWired } = require("../scripts/ci-battery-rules.cjs");

/** The original implementation, kept here as the reference the new one must match. */
function referenceKey(name, bytes) {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 250_000));
  for (let i = 0; i < bytes.length; i += step) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return `${name}|${bytes.length}|${(h >>> 0).toString(16)}`;
}

function pattern(n) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 0xff;
  return b;
}

const jobs = [];
let pass = 0;
let fail = 0;
function t(name, fn) {
  jobs.push(
    Promise.resolve()
      .then(fn)
      .then(() => { pass++; console.log(`  PASS ${name}`); })
      .catch((e) => { fail++; console.log(`  FAIL ${name}: ${e.message}`); }),
  );
}

t("matches the original algorithm across sizes and block boundaries", async () => {
  for (const n of [0, 1, 17, 4096, 1024 * 1024 - 1, 1024 * 1024, 1024 * 1024 + 1, 3 * 1024 * 1024 + 12345]) {
    const bytes = pattern(n);
    const file = new File([bytes], "model.ifc");
    assert.strictEqual(await hashFileKey(file), referenceKey("model.ifc", bytes), `size ${n}`);
  }
});

t("a 20 MB file hashes to the reference value", async () => {
  const bytes = pattern(20 * 1024 * 1024);
  const file = new File([bytes], "big.ifc");
  assert.strictEqual(await hashFileKey(file), referenceKey("big.ifc", bytes));
});

t("name, size and content all change the key", async () => {
  const a = pattern(5000);
  const k1 = await hashFileKey(new File([a], "a.ifc"));
  const k2 = await hashFileKey(new File([a], "b.ifc"));
  const k3 = await hashFileKey(new File([pattern(5001)], "a.ifc"));
  const b = pattern(5000);
  b[1234] = (b[1234] + 1) & 0xff;
  const k4 = await hashFileKey(new File([b], "a.ifc"));
  assert.notStrictEqual(k1, k2, "name is part of the key");
  assert.notStrictEqual(k1, k3, "size is part of the key");
  assert.notStrictEqual(k1, k4, "content is part of the key");
});

t("a large file is read in blocks, not in one allocation", async () => {
  const bytes = pattern(12 * 1024 * 1024);
  let biggestRead = 0;
  let reads = 0;
  const file = new File([bytes], "blocked.ifc");
  const realSlice = file.slice.bind(file);
  file.slice = (start, end) => {
    const n = Math.max(0, (end ?? file.size) - (start ?? 0));
    biggestRead = Math.max(biggestRead, n);
    reads++;
    return realSlice(start, end);
  };
  await hashFileKey(file);
  assert.ok(reads > 1, `reads the file in more than one piece (${reads})`);
  assert.ok(biggestRead <= 1024 * 1024, `no read larger than 1 MB (largest ${biggestRead})`);
});

t("registered in package.json and the CI battery", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.scripts["test:file-hash"], "node tests/file-hash.test.cjs");
  const manifest = fs.readFileSync(path.join(root, "scripts/ci-unit-tests.mjs"), "utf8");
  assert.ok(isWired("test:file-hash"), "CI manifest must run this suite");
});

Promise.all(jobs).then(() => {
  console.log(`file-hash: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
