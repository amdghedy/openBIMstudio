/**
 * Boot step retry — behavioural test.
 *
 * A boot step is usually `async () => (await import("./x")).setupX()`. When the
 * chunk fetch fails, the import rejects and the step dies on a module-load
 * failure that says nothing about the module's own code; the person is left
 * with a dead feature and a red "startup failures" pill. Chromium does not
 * remember a rejected dynamic import, so one more attempt re-fetches the chunk
 * and usually succeeds (measured: a second import of the same specifier issues
 * a second request and resolves with the real namespace).
 *
 * The other half of the same bug is an empty chunk body: that one RESOLVES as a
 * module with no exports, is remembered for the life of the page, and no retry
 * can heal it. public/sw.js refuses to serve or cache a zero-byte script so it
 * arrives as a rejection instead, which is why the retry below is enough.
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");

function transpile(source) {
  const ts = require("typescript");
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

const OUT = path.join(require("os").tmpdir(), "obs-boot-retry-test");
fs.mkdirSync(OUT, { recursive: true });

function loadModule(rel, name) {
  const out = path.join(OUT, name + ".js");
  fs.writeFileSync(out, transpile(read(rel)));
  return require(out);
}

// The retry imports module-load-failure, so it has to sit next to it in the
// same output directory for the transpiled require to resolve.
loadModule("src/core/module-load-failure.ts", "module-load-failure");
const { runStepWithModuleRetry, MODULE_RETRY_DELAY_MS } = loadModule(
  "src/core/boot-step-retry.ts",
  "boot-step-retry",
);

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const chunkMiss = () => new TypeError("Failed to fetch dynamically imported module: /assets/app-initial-x.js");
const emptyNamespace = () => new TypeError("Cannot read properties of undefined (reading 'setupBimGapsWiring')");
const realBug = () => new TypeError("Cannot read properties of undefined (reading 'canvasWidth')");

(async () => {
  await test("a chunk that did not arrive is retried once, and the retry can succeed", async () => {
    let attempts = 0;
    const waits = [];
    const result = await runStepWithModuleRetry(
      async () => {
        attempts++;
        if (attempts === 1) return { ok: false, rawError: chunkMiss() };
        return { ok: true };
      },
      async (ms) => { waits.push(ms); },
    );
    assert.strictEqual(result.ok, true, "the step must end healthy");
    assert.strictEqual(attempts, 2, "exactly one retry");
    assert.deepStrictEqual(waits, [MODULE_RETRY_DELAY_MS], "the retry waits before re-importing");
  });

  await test("an empty module namespace is retried too (it is the observed live shape)", async () => {
    let attempts = 0;
    const result = await runStepWithModuleRetry(async () => {
      attempts++;
      return attempts === 1 ? { ok: false, rawError: emptyNamespace() } : { ok: true };
    }, async () => {});
    assert.strictEqual(result.ok, true);
    assert.strictEqual(attempts, 2);
  });

  await test("a real bug is not retried and keeps its own error", async () => {
    let attempts = 0;
    const err = realBug();
    const result = await runStepWithModuleRetry(async () => {
      attempts++;
      return { ok: false, rawError: err };
    }, async () => {});
    assert.strictEqual(attempts, 1, "a real fault must fail once, not twice");
    assert.strictEqual(result.rawError, err, "the original error must survive untouched");
  });

  await test("a step that succeeds first time is never retried and never waits", async () => {
    let attempts = 0;
    let waited = 0;
    const result = await runStepWithModuleRetry(async () => {
      attempts++;
      return { ok: true };
    }, async () => { waited++; });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(attempts, 1);
    assert.strictEqual(waited, 0);
  });

  await test("when the retry fails too, the failure is reported once with its error", async () => {
    let attempts = 0;
    const second = chunkMiss();
    const result = await runStepWithModuleRetry(async () => {
      attempts++;
      return attempts === 1 ? { ok: false, rawError: chunkMiss() } : { ok: false, rawError: second };
    }, async () => {});
    assert.strictEqual(attempts, 2, "one retry, not a loop");
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.rawError, second);
  });

  await test("the service worker refuses a zero-byte script instead of serving it", async () => {
    const sw = read("public/sw.js");
    assert.ok(/isEmptyBody/.test(sw), "sw.js must classify an empty body");
    assert.ok(
      /if \(await badCode\(res\)\) return Response\.error\(\);/.test(sw),
      "a bad code response from the network must become Response.error(), never the file",
    );
    assert.ok(
      /if \(cached && !\(await badCode\(cached\)\)\) return cached;/.test(sw),
      "a bad cached code response must not be served",
    );
    assert.ok(
      /isCode && \(isHtml\(r\) \|\| \(await isEmptyBody\(r\)\)\)/.test(sw),
      "the empty-body check must apply to code responses, like the HTML check",
    );
  });

  console.log(`\n=== Result: ${passed} passed, 0 failed ===`);
})().catch((e) => {
  console.error("FAILED:", e && e.message ? e.message : e);
  process.exit(1);
});
