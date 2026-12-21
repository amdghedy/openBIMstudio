/*
 * The STEP preflight must not hold the page.
 *
 * `preflightStep` walks every byte of an IFC. On a 49.7 MB model that was about
 * 42 s of dead main thread before the conversion worker had started, which is
 * the largest single import cost a user feels. The walk still has to happen and
 * both Zod gates still decide; only the thread it runs on changed.
 *
 * These checks are on source shape, deliberately: the alternative is loading a
 * 50 MB model in a unit test.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const importer = fs.readFileSync(path.join(root, "src/features/importer.ts"), "utf8");
const client = fs.readFileSync(path.join(root, "src/features/step-preflight-client.ts"), "utf8");
const worker = fs.readFileSync(path.join(root, "src/workers/step-preflight.worker.ts"), "utf8");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

t("the byte walk runs in a worker, not in the page", () => {
  assert.ok(/new Worker\(new URL\("\.\.\/workers\/step-preflight\.worker\.ts"/.test(client), "the client must start the preflight worker");
  assert.ok(/preflightStep\(/.test(worker), "the worker must run the walk");
  assert.ok(/await d\.file\.arrayBuffer\(\)/.test(worker), "the worker reads the File itself: a 50 MB clone is a main-thread stall and a transfer would detach the buffer the conversion still needs");
});

t("both import paths go through the off-thread read", () => {
  const calls = importer.match(/await readStepFacts\(/g) || [];
  assert.strictEqual(calls.length, 2, "expected the queued path and the direct path, found " + calls.length);
  // The synchronous walk must not be reachable from either path any more.
  assert.ok(!/const pre = preflightStep\(/.test(importer), "a path still walks the bytes on the main thread");
});

t("a missing worker still opens files", () => {
  const at = importer.indexOf("async function readStepFacts(");
  assert.ok(at > 0, "readStepFacts not found");
  const body = importer.slice(at, at + 1200);
  assert.ok(/stepPreflightWorkerSupported\(\)/.test(body), "the helper must check for worker support");
  assert.ok(/preflightStep\(bytes, \{ maxDataRecords \}\)/.test(body), "the in-page fallback must still walk the bytes");
  assert.ok(/parseStepHeader\(bytes\)/.test(body) && /detectSchema\(bytes\)/.test(body), "the fallback must return the same three facts");
});

t("every gate still decides on the page", () => {
  const pre = importer.match(/assertValidStepPreflightResult\(/g) || [];
  const hdr = importer.match(/assertValidStepFileHeader\(/g) || [];
  assert.ok(pre.length >= 2, "the preflight-result gate must still run on both paths, found " + pre.length);
  assert.ok(hdr.length >= 2, "the header gate must still run on both paths, found " + hdr.length);
  assert.ok(/if \(!pre\.ok\) throw new Error\(`This file is not a valid IFC \(STEP\) file: \$\{pre\.reason\}/.test(importer), "the refusal message must be unchanged");
});

t("the row says what is happening while it happens", () => {
  assert.ok(/reading the source in the background/.test(importer), "the task row must say the source is being read in the background");
});

console.log(`\nimport-preflight-offthread: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
