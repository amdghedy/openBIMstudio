// The block-reference decision must survive the trip through the DWG reader
// worker. A caller that expressed no choice has to reach mapDocument as NO
// option, so the mapper's own cost estimate decides (#919); coercing it to
// false anywhere on the way turned "auto" into "expand everything", which on a
// 16 MB sheet drawing means 2.5 million entities built in the worker and then
// cloned onto the main thread - the shape that killed the tab.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { blockExpansionOption } from "../src/modules/cad-link/dwg-parse-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
};

test("no choice stays no choice", () => {
  const o = blockExpansionOption(undefined);
  assert.deepEqual(o, {});
  assert.ok(!("nativeBlocks" in o), "undefined must not become a value the mapper reads as a decision");
});

test("an explicit yes stays yes and an explicit no stays no", () => {
  assert.deepEqual(blockExpansionOption(true), { nativeBlocks: true });
  assert.deepEqual(blockExpansionOption(false), { nativeBlocks: false });
});

test("the reader no longer coerces the choice anywhere on the way", () => {
  for (const rel of [
    "src/modules/cad-link/dwg-parse-core.ts",
    "src/modules/cad-link/dwg-reader-worker.ts",
    "src/modules/cad-link/index.ts",
  ]) {
    const src = read(rel);
    assert.ok(!/nativeBlocks === true/.test(src), `${rel} must not coerce the choice with === true`);
    assert.ok(!/\?\s*\{\s*nativeBlocks:\s*true\s*\}\s*:\s*\{\}/.test(src), `${rel} must not drop an explicit false`);
  }
});

test("every hop hands the caller's answer to the next one", () => {
  const core = read("src/modules/cad-link/dwg-parse-core.ts");
  assert.ok(
    /parseWithAcadEngine\(bytes, fileName, blockExpansionOption\(opts\.nativeBlocks\)\)/.test(core),
    "the engine call must take the caller's answer through the helper",
  );
  const worker = read("src/modules/cad-link/dwg-reader-worker.ts");
  assert.ok(
    /blockExpansionOption\(valid\.kind === "parse" \? valid\.nativeBlocks : undefined\)/.test(worker),
    "the worker must pass the request's answer through, and nothing for a thumbnail request",
  );
  const link = read("src/modules/cad-link/index.ts");
  assert.ok(
    /\.\.\.blockExpansionOption\(opts\.nativeBlocks\)/.test(link),
    "the parse request must carry the answer, and no key when the caller said nothing",
  );
  assert.ok(
    /parseDxf\(await readDxfText\(file, opts\), blockExpansionOption\(opts\.nativeBlocks\)\)/.test(link),
    "the DXF path must take the same answer through the same helper",
  );
});

console.log(`\nworker-block-decision: ${passed} passed, 0 failed`);
