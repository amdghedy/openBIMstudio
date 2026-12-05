/* Cancelling a running DWG read.
 *
 * A DWG parse runs in the reader worker and is bounded only by a 120 s timeout;
 * until then the user had no way out of a wedged LibreDWG parse. The reading
 * overlay now offers Cancel, which bumps a generation, terminates the worker
 * and drops every queued parse. A parse that started before the click must not
 * sneak through on the fresh worker, so readDwg remembers its generation.
 *
 * Source-level pinning, like the IFC import-cancel suite: the behaviour it
 * guards lives in module state plus worker plumbing that needs a real browser.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const cadLink = fs.readFileSync(path.join(root, "src/modules/cad-link/index.ts"), "utf8");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log(`  PASS ${name}`); } catch (e) { fail++; console.log(`  FAIL ${name}: ${e.message}`); } };

t("Cancel bumps the generation, drops pending parses and terminates the reader", () => {
  assert.ok(
    /export function cancelDwgParses\(\): void \{\s*dwgGeneration\+\+;\s*failAllPending\("cancelled by user"\);\s*resetReaderWorker\(\);/.test(cadLink),
    "cancelDwgParses must bump the generation, reject pending parses and terminate the worker",
  );
  assert.ok(/let dwgGeneration = 0;/.test(cadLink), "the generation counter must start at zero");
});

t("the reading overlay offers Cancel wired to cancelDwgParses", () => {
  assert.ok(
    /loader\?\.begin\?\.\(`Reading \$\{file\.name\}…`, \{ cancellable: true, onCancel: \(\) => cancelDwgParses\(\) \}\)/.test(cadLink),
    "readCadFile must begin a cancellable overlay whose Cancel calls cancelDwgParses",
  );
  assert.ok(
    /const generation = dwgGeneration;/.test(cadLink),
    "readCadFile must capture the generation it starts the parse under",
  );
});

t("a parse started before the click cannot run on the fresh worker", () => {
  // The stale check lives inside run(), which is what posts to the worker: the
  // guard -> arrayBuffer -> post adjacency itself must stay untouched
  // (tests/file-guard.test.cjs pins that sequence).
  assert.ok(
    /generation !== dwgGeneration\s*\?\s*Promise\.reject\(dwgCancelledError\(file\.name\)\)/.test(cadLink),
    "a parse whose generation is stale must fail before it posts to the worker",
  );
});

t("the overlay always closes, including when the parse is cancelled", () => {
  assert.ok(
    /\} finally \{\s*try \{ loader\?\.finish\?\.\(\); \} catch \{ \/\* \*\/ \}\s*\}/.test(cadLink),
    "readCadFile must finish the overlay in a finally",
  );
});

t("the editor reports a cancelled read as cancelled, not as a failure", () => {
  const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(
    /if \(\/cancel\/i\.test\(msg\)\) \{\s*logCmd\(`IMPORT cancelled: \$\{f\.name\}/.test(viewer),
    "a cancelled DWG read must be logged as cancelled, not as IMPORT failed",
  );
});

console.log(`\ndwg-parse-cancel: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
