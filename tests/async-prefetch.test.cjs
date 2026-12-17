/**
 * tests/async-prefetch.test.cjs
 *
 * One-item lookahead for the split import path (async-prefetch.ts): the next
 * part is assembled on the main thread while the current part converts in the
 * worker. These checks pin the properties that make that safe:
 *
 *   - the producer starts the next item while the consumer is busy
 *   - order is preserved and nothing is dropped
 *   - a producer error reaches the consumer as a throw, not an unhandled
 *     rejection
 *   - leaving the loop early stops the producer (its finally runs)
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "prefetch-"));
execSync(
  `npx tsc src/modules/ifc-semantics/async-prefetch.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const { prefetch } = require(path.join(out, "async-prefetch.js"));
const { isWired } = require("../scripts/ci-battery-rules.cjs");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

t("the producer works on the next item while the consumer is busy", async () => {
  const events = [];
  async function* producer() {
    for (const item of [1, 2, 3]) {
      events.push(`produce ${item}`);
      yield item;
    }
  }
  for await (const item of prefetch(producer())) {
    events.push(`consume ${item} start`);
    await sleep(20);
    events.push(`consume ${item} end`);
  }
  // Item 2 must have been produced before item 1 finished being consumed.
  const produced2 = events.indexOf("produce 2");
  const consumed1End = events.indexOf("consume 1 end");
  assert.ok(produced2 >= 0 && consumed1End >= 0);
  assert.ok(produced2 < consumed1End, `producer ran ahead (events: ${events.join(", ")})`);
  assert.deepStrictEqual(
    events.filter((e) => e.startsWith("consume") && e.endsWith("start")).map((e) => Number(e.split(" ")[1])),
    [1, 2, 3],
    "order is preserved",
  );
});

t("every item is delivered exactly once", async () => {
  async function* producer() {
    for (let i = 0; i < 25; i++) { await sleep(0); yield i; }
  }
  const seen = [];
  for await (const item of prefetch(producer())) seen.push(item);
  assert.deepStrictEqual(seen, Array.from({ length: 25 }, (_, i) => i));
});

t("a producer error reaches the consumer as a throw", async () => {
  async function* producer() {
    yield 1;
    await sleep(1);
    throw new Error("assembly failed");
  }
  const seen = [];
  let err = null;
  try {
    for await (const item of prefetch(producer())) {
      seen.push(item);
      await sleep(20); // long enough for the failing pull to settle first
    }
  } catch (e) {
    err = e;
  }
  assert.deepStrictEqual(seen, [1]);
  assert.ok(err && /assembly failed/.test(err.message), "the consumer sees the producer's error");
});

t("leaving the loop early stops the producer", async () => {
  let cleanedUp = false;
  async function* producer() {
    try {
      for (let i = 0; i < 100; i++) { await sleep(0); yield i; }
    } finally {
      cleanedUp = true;
    }
  }
  for await (const item of prefetch(producer())) {
    if (item === 2) break;
  }
  await sleep(10);
  assert.strictEqual(cleanedUp, true, "producer cleanup ran after an early break");
});

t("registered in package.json and the CI battery", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.scripts["test:async-prefetch"], "node tests/async-prefetch.test.cjs");
  const manifest = fs.readFileSync(path.join(root, "scripts/ci-unit-tests.mjs"), "utf8");
  assert.ok(isWired("test:async-prefetch"), "CI manifest must run this suite");
});

Promise.all(jobs).then(() => {
  console.log(`async-prefetch: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
