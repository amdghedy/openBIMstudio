// A big DWG must not be failed while it is still reading, and a slow read must
// never look like a dead tab. Measured on the deployed build: a 16 MB drawing
// takes about 70 s to read on a cold browser, against a flat 60 s "the reader
// did not start" backstop. Both timers now scale with the file, the import
// reports the stage it is in, and a failure names the stage it reached.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dwgStartBackstopMs, dwgParseTimeoutMs, describeDwgStage } from "../src/modules/cad-link/index";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed += 1;
  console.log(`  ok ${name}`);
};

test("a small file keeps the old 60 s start backstop", () => {
  assert.equal(dwgStartBackstopMs(0), 60_000);
});

test("a 16 MB drawing gets room to start", () => {
  // 60 s + 16.5 MB * 15 s/MB = 307.5 s, capped at 300 s.
  assert.equal(dwgStartBackstopMs(16_455_572), 300_000);
});

test("the start backstop scales between the floor and the ceiling", () => {
  const four = dwgStartBackstopMs(4_000_000);
  assert.ok(four > 60_000 && four < 300_000, String(four));
  assert.equal(four, 120_000);
});

test("the parse timeout scales too, and stays bounded", () => {
  assert.equal(dwgParseTimeoutMs(0), 120_000);
  assert.equal(dwgParseTimeoutMs(4_000_000), 160_000);
  assert.equal(dwgParseTimeoutMs(200_000_000), 300_000);
});

test("every stage has plain wording", () => {
  for (const s of ["reading-file", "starting-reader", "reader-ready", "parsing", "handing-over", "done"] as const) {
    const w = describeDwgStage(s);
    assert.ok(w.length > 3, `${s} -> ${w}`);
  }
});

test("the import reports progress instead of going quiet", () => {
  const src = read("src/modules/cad-link/index.ts");
  assert.ok(/onProgress\?\.\("reading-file"/.test(src), "reading the file is reported");
  assert.ok(/onProgress\?\.\("starting-reader"\)/.test(src), "starting the reader is reported");
  assert.ok(/p\.onProgress\?\.\("parsing"\)/.test(src), "the parse is reported");
  assert.ok(/opts\.onProgress\?\.\("done"\)/.test(src), "the end is reported");
});

test("a failure says which stage it reached", () => {
  const src = read("src/modules/cad-link/index.ts");
  assert.ok(/did not start within \$\{Math\.round\(startMs \/ 1000\)\}s \(still \$\{describeDwgStage\("starting-reader"\)\}\)/.test(src), "start failure names the stage");
  assert.ok(/was cancelled while \$\{describeDwgStage\(p\.stage\)\}/.test(src), "parse failure names the stage");
});

test("the worker says when it is handing the document back", () => {
  const w = read("src/modules/cad-link/dwg-reader-worker.ts");
  assert.ok(/kind: "stage", stage: "handing-over"/.test(w), "the handover is announced");
  const proto = read("src/modules/cad-link/dwg-reader-protocol.ts");
  assert.ok(/kind: "stage"; stage: "handing-over"/.test(proto), "the stage is part of the protocol");
});

test("the worker's own conversion budget is scaled, not flat", () => {
  const core = read("src/modules/cad-link/dwg-parse-core.ts");
  assert.ok(/CONVERT_DEADLINE_MS = Math\.min\(280_000, 100_000 \+ \(buffer\.byteLength/.test(core), "the conversion deadline scales with the file");
});

console.log(`\n${passed} passed`);
