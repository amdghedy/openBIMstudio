/**
 * tests/part-frag-key.test.cjs
 *
 * The split path caches each part's FRAG under a key derived from the part's
 * own bytes (part-frag-key.ts). That key is the only thing standing between a
 * repeat import and a stale model, so pin its properties:
 *
 *   - deterministic: same bytes, same key
 *   - sensitive to content and to length
 *   - samples large buffers instead of walking every byte
 *   - namespaced, so it cannot collide with the whole-file FRAG cache keys
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "partkey-"));
execSync(
  `npx tsc src/modules/ifc-semantics/part-frag-key.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const { partFragKey } = require(path.join(out, "part-frag-key.js"));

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

const bytesOf = (n, fill = 7) => { const b = new Uint8Array(n); b.fill(fill); return b; };

t("same bytes give the same key", () => {
  const a = bytesOf(4096);
  const b = bytesOf(4096);
  assert.strictEqual(partFragKey(a), partFragKey(b));
});

t("one changed byte gives a different key", () => {
  const a = bytesOf(4096);
  const b = bytesOf(4096);
  b[2048] = 8;
  assert.notStrictEqual(partFragKey(a), partFragKey(b));
});

t("length is part of the key", () => {
  assert.notStrictEqual(partFragKey(bytesOf(4096)), partFragKey(bytesOf(4097)));
});

t("a 40 MB part is keyed without walking every byte", () => {
  const big = new Uint8Array(40 * 1024 * 1024);
  for (let i = 0; i < big.length; i += 4096) big[i] = i & 0xff;
  const t0 = Date.now();
  const key = partFragKey(big);
  const ms = Date.now() - t0;
  assert.ok(key.startsWith("split-part|"), "namespaced key");
  assert.ok(ms < 500, `hashing a 40 MB part stays cheap (took ${ms} ms)`);
});

t("keys are namespaced away from the whole-file cache", () => {
  assert.ok(partFragKey(bytesOf(16)).startsWith("split-part|"));
});

Promise.all(jobs).then(() => {
  console.log(`part-frag-key: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
