/**
 * IFC link size limits suite.
 *
 * Pins the reconciled link contract (P0-09, as rebased onto upstream
 * 76269fe on 2026-11-28): the settings-level ceiling
 * (browserSafeMaxMB) defaults to 2500 MB and allowUnsafeLargeIfc defaults
 * to true, with a hard acceptance bound (maxSizeMB) of 8192 MB — upstream's
 * deliberate multi-GB work, NOT the P0-09 700 MB default, which is not
 * restored over it. The honest direct-conversion ceiling is stricter and
 * lives in the runtime guard: maxSafeDirectIfcMB() refuses in-tab
 * StreamMeshes above ~120 MB (heap/8, capped at 120 MB) with a FRAG
 * handoff, so the 2500 MB figure is a settings gate, not a
 * direct-conversion promise. The file-guard ceilings (4096 MiB) sit below
 * the 8192 MB acceptance bound by design for IFC (guard 4096 MiB), the
 * ZIP audit accepts a ~2.3 GB entry expanded from a 700 MB IFCZIP, the
 * conversion total-timeout cap is 120 min, and existing installs migrate
 * off every previous default (120 / 350 / 550 / 900 / 2300 MB safe) to 2500.
 * Upstream updated this same suite to the 2500/8192 contract in 78fa975 /
 * 76269fe; the only difference is the migration fingerprints (2500 here vs
 * 2300 there — both end at 2500 through the <2500 floor).
 * importer.ts pulls THREE/ctx into its import graph, so it cannot be
 * compiled standalone — wiring is pinned at source level (house pattern
 * from clash-scenarios / schedule-classification suites).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { isWired } = require("../scripts/ci-battery-rules.cjs");

const ROOT = path.resolve(__dirname, "..");
let passed = 0;
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const importer = read("src/features/importer.ts");
const guard = read("src/core/file-guard.ts");
const pkg = JSON.parse(read("package.json"));

console.log("\nA. default limits — 2500 MB settings gate, 8192 MB acceptance bound (reconciled on rebase)");
test("A1 browserSafeMaxMB default is 2500 and unsafe large IFC is on by default (acceptance bound stays 8192)", () => {
  assert.ok(
    /maxSizeMB: 8192, browserSafeMaxMB: 2500, allowUnsafeLargeIfc: true/.test(importer),
    "defaultIfcSettings carries browserSafeMaxMB: 2500 / maxSizeMB: 8192 / allowUnsafeLargeIfc: true",
  );
});
test("A2 hard acceptance bound stays above the browser-safe ceiling, which is exactly 2500", () => {
  const m = importer.match(/maxSizeMB: (\d+), browserSafeMaxMB: (\d+)/);
  assert.ok(m, "defaults line found");
  assert.ok(Number(m[1]) >= Number(m[2]), `hard limit ${m[1]} MB >= safe ceiling ${m[2]} MB`);
  assert.strictEqual(Number(m[2]), 2500, "safe ceiling is the upstream 2500 MB settings gate");
});
test("A3 docstring states the contract, the FRAG-cache path and the runtime StreamMeshes cap", () => {
  assert.ok(/link IFC up to ~2\.5 GB/.test(importer), "2.5 GB contract documented");
  assert.ok(/Multi-hundred-MB IFCs may still OOM some devices/.test(importer), "OOM caveat documented");
  assert.ok(/FRAG cache/.test(importer), "FRAG-cache path documented");
  assert.ok(/maxSafeDirectIfcMB\(\), which marks the size above which/.test(importer), "runtime cap documented in the docstring");
});
test("A4 direct in-tab StreamMeshes is capped at ~120 MB regardless of the 2500 MB settings gate", () => {
  assert.ok(importer.includes("const WASM_STREAM_SAFE_MB = 120;"), "WASM ceiling is 120 MB");
  assert.ok(importer.includes("export function maxSafeDirectIfcMB(): number {"), "maxSafeDirectIfcMB is exported");
  assert.ok(importer.includes("if (t.sizeMB > safeMb) {"), "runTask refuses above the runtime ceiling");
  assert.ok(importer.includes("const safeMb = maxSafeDirectIfcMB();"), "ceiling is computed from the heap, not the settings gate");
});

console.log("\nB. migrations — existing installs inherit the raised ceiling");
test("B1 non-finite stored value → 2500", () => {
  assert.ok(
    importer.includes("if (!Number.isFinite(ifcSettings.browserSafeMaxMB)) ifcSettings.browserSafeMaxMB = 2500;"),
  );
});
test("B2 legacy ≤ 120 MB default migrates to 2500", () => {
  const m = importer.match(
    /if \(ifcSettings\.browserSafeMaxMB > 0 && ifcSettings\.browserSafeMaxMB <= 120\) \{\s*\n\s*ifcSettings\.browserSafeMaxMB = 2500;/,
  );
  assert.ok(m, "old-old default migrates straight to 2500");
});
test("B3 old 350/550 MB defaults migrate to 2500 (never-personalized fingerprints)", () => {
  const m = importer.match(
    /if \(ifcSettings\.browserSafeMaxMB === 350 \|\| ifcSettings\.browserSafeMaxMB === 550\) \{\s*\n\s*ifcSettings\.browserSafeMaxMB = 2500;/,
  );
  assert.ok(m, "350/550 fingerprint migration present");
});
test("B4 previous 900 MB default migrates to 2500 (never-personalized fingerprint)", () => {
  const m = importer.match(
    /if \(ifcSettings\.browserSafeMaxMB === 900\) \{\s*\n\s*ifcSettings\.browserSafeMaxMB = 2500;/,
  );
  assert.ok(m, "900 fingerprint migration present");
});
test("B6 previous 2300 MB default is raised to 2500 by the <2500 floor", () => {
  assert.ok(
    importer.includes("if (ifcSettings.browserSafeMaxMB > 0 && ifcSettings.browserSafeMaxMB < 2500) {"),
    "<2500 floor present",
  );
  assert.ok(
    importer.includes("ifcSettings.browserSafeMaxMB = 2500;"),
    "2300 rises to 2500",
  );
});
test("B5 conservative hard bounds migrate up to the 8192 MB acceptance bound", () => {
  assert.ok(
    importer.includes("if (!Number.isFinite(ifcSettings.maxSizeMB) || ifcSettings.maxSizeMB < 1500) {") &&
      importer.includes("ifcSettings.maxSizeMB = 8192;"),
    "old hard bounds follow the raised acceptance bound",
  );
});

console.log("\nC. user-facing copy and settings fallbacks state the real numbers");
test("C1 settings hint names the 2500 MB limit and the measured ceiling", () => {
  assert.ok(importer.includes("Default 2500 MB — IFC up to ~2.5 GB is accepted"), "hint text");
  assert.ok(importer.includes("is split into parts and linked as each part lands"), "parts split in copy");
  // The copy must carry the measured numbers, not a guess: 130 MB opened,
  // 188 MB killed the tab twice on the deployed site.
  assert.ok(importer.includes("130 MB opened in 2 parts"), "measured working size in copy");
  assert.ok(importer.includes("188 MB killed the tab during the second part, twice in a row"), "measured crash size in copy");
  assert.ok(!importer.includes("conversion above ~700 MB risks running out of memory"), "the old unmeasured claim is gone");
  assert.ok(importer.includes("a tab crash cannot be caught"), "says why a retry cannot save it");
});
test("C2 settings render and input fallbacks use the new defaults", () => {
  assert.ok(importer.includes('String(ifcSettings.browserSafeMaxMB ?? 2500)'), "render fallback");
  assert.ok(importer.includes("Number(el.value) || 2500"), "safe input fallback");
  assert.ok(importer.includes("Number(el.value) || 8192"), "hard input fallback");
});

console.log("\nD. gates, guards and timeout all carry the raised numbers");
test("D1 size gates warn and attempt instead of blocking (limits open; only the 4 GiB splitter bound is hard)", () => {
  assert.ok(importer.includes("if (sizeMB > ifcSettings.maxSizeMB) {"), "settings bound still read");
  assert.ok(importer.includes("if (sizeMB > ifcSettings.browserSafeMaxMB && !ifcSettings.allowUnsafeLargeIfc) {"), "safe bound still read");
  assert.ok(!importer.includes("skipped — too large for browser"), "no blocking skip remains");
  assert.ok(!importer.includes("(hard limit ${ifcSettings.maxSizeMB} MB)"), "no hard-limit refusal remains");
  assert.ok(importer.includes("attempting anyway"), "the gates warn and proceed");
});
test("D2 >200 MB high-risk warning fires on the default path (no allowUnsafe dependency)", () => {
  assert.ok(
    importer.includes("if (!fragBytes && t.sizeMB > 200) {"),
    "large conversions are honestly flagged without requiring the unsafe flag",
  );
  assert.ok(
    !/t\.sizeMB > 200 && ifcSettings\.allowUnsafeLargeIfc/.test(importer),
    "old flag-gated warning removed",
  );
});
test("D3 conversion total-timeout cap is 120 min", () => {
  const timeout = read("src/modules/ifc-semantics/import-timeout.ts");
  assert.ok(timeout.includes("export const IFC_IMPORT_TOTAL_CAP_MS_DEFAULT = 7_200_000;"), "120 min cap");
  assert.ok(/120 min ceiling/.test(importer), "auto-scale ceiling documented in the importer");
  assert.ok(fs.existsSync(path.join(ROOT, "tests/import-timeout.test.cjs")), "timeout suite guards the bounds");
});
test("D4 file-guard ceilings raised so the guard never blocks the link contract", () => {
  for (const kind of ["ifc", "frag", "obsproj"]) {
    const m = guard.match(new RegExp(`${kind}: (\\d+) \\* MiB`));
    assert.ok(m, `${kind} limit found`);
    assert.ok(Number(m[1]) >= 2300, `${kind} guard ${m[1]} MiB >= 2300 MiB`);
  }
  assert.ok(/maxEntryBytes: 4095 \* MiB/.test(guard), "ZIP audit accepts a ~2.3 GB expanded IFCZIP entry (bound stays enforceable under the ZIP32 field ceiling)");
  assert.ok(/maxTotalBytes: 4096 \* MiB/.test(guard), "ZIP total bound matches the per-entry bound");
});
test("D5 IFCZIP expanded-payload gate reads browserSafeMaxMB", () => {
  assert.ok(importer.includes("if (totalMb > ifcSettings.browserSafeMaxMB) {"), "zip payload gate");
});

console.log("\nF. P0-08 / P0-09 wiring — inflate limit, heap pre-check, single FRAG copy, streaming budget");
// 2026-12-09: the IFCZIP unpack moved off jszip to the streaming reader
// (src/modules/ifc-semantics/zip-stream.ts), because jszip reads ZIP sizes with a
// signed 32-bit shift and fails any entry of 2 GiB or more. The contract this pins
// is unchanged: real inflated bytes are counted against the limit, the declared
// size is verified, and nothing calls entry.async() on the whole archive.
test("F1 IFCZIP expansion inflates with a byte-counted limit, not entry.async()", () => {
  const reader = read("src/modules/ifc-semantics/zip-stream.ts");
  assert.ok(reader.includes("if (total > maxBytes) throw new ZipReadError("), "inflate counts real bytes against the limit");
  assert.ok(reader.includes("if (total !== entry.uncompressedSize) {"), "declared entry size is verified against real bytes");
  assert.ok(reader.includes("if (((crc ^ 0xffffffff) >>> 0) !== entry.crc32)"), "CRC-32 is verified");
  assert.ok(importer.includes("const unpacked = await unpackIfcArchive(file, name, {"), "expandIfcSources uses the streaming reader");
  assert.ok(!importer.includes('const bytes = await entry.async("uint8array");'), "unbounded entry.async() is gone from expandIfcSources");
});
test("F2 pre-conversion heap check runs on both conversion paths", () => {
  assert.ok(importer.includes("checkHeapBeforeConversion(t.sizeMB, heapBefore.usedMB, heapBefore.limitMB)"), "queued-path heap check");
  assert.ok(importer.includes("checkHeapBeforeConversion(sizeMB, heapBeforeDirect.usedMB, heapBeforeDirect.limitMB)"), "direct-path heap check");
  assert.ok(importer.includes("if (!heapCheck.ok) throw new Error(heapCheck.reason);"), "heap check is fail-closed");
});
test("F3 FRAG buffer is held once, not copied three times", () => {
  assert.ok(importer.includes("const projectBytes: Uint8Array = fragBytes;"), "project bytes share the owning buffer");
  assert.ok(importer.includes("if (ifcSettings.keepFragInMemory) t.fragBytes = fragBytes;"), "in-memory cache shares the owning buffer");
  assert.ok(!importer.includes("const projectBytes: Uint8Array = snapshotBytes(fragBytes);"), "second snapshot copy is gone");
  assert.ok(!importer.includes("t.fragBytes = snapshotBytes(fragBytes);"), "third snapshot copy is gone");
});
test("F4 loaded models are registered with the streaming memory budget", () => {
  // The drawable count, the budget registration and persistence now run behind
  // the row (verifyImportedGeometry): the IFC path sizes the chunk from the
  // owned persist bytes, which are the same buffer as projectBytes/fragBytes.
  assert.ok(importer.includes("const persistBytes: Uint8Array = projectBytes;"), "IFC path keeps the owned bytes for persistence and the budget");
  assert.ok(importer.includes("syncStreamingBudgetForModel(modelId, geomCount, persist.bytes.byteLength)"), "IFC load registers a budget chunk");
  assert.ok(importer.includes("void verifyImportedGeometry(modelId, t, { name: persistName, bytes: persistBytes }, phaseEntry);"), "the count, the budget and persistence all run behind the row");
  // FRAG link path: core.load(buffer) transfers the ArrayBuffer to the worker,
  // which detaches it (buffer.byteLength === 0 afterwards). The old assertion
  // pinned the literal "buffer.byteLength", i.e. it required the budget chunk
  // to be sized from the already-detached buffer (0 bytes). Prove the premise
  // with a real transfer, then require the size to come from the owned copy
  // that was taken before load.
  const premise = new ArrayBuffer(64);
  const owned = new Uint8Array(premise.slice(0));
  structuredClone(premise, { transfer: [premise] });
  assert.strictEqual(premise.byteLength, 0, "transfer detaches the original buffer");
  assert.strictEqual(owned.byteLength, 64, "a copy taken before transfer keeps its size");
  const fragPath = importer.slice(importer.indexOf("const buffer = await file.arrayBuffer();"), importer.indexOf("[frag-load] project persistence hook failed"));
  assert.ok(fragPath.length > 200, "FRAG link path located");
  const copyAt = fragPath.indexOf("const projectBytes = new Uint8Array(buffer.slice(0))");
  const loadAt2 = fragPath.indexOf("core.load(buffer,");
  const syncAt = fragPath.indexOf("syncStreamingBudgetForModel(id,");
  assert.ok(copyAt >= 0 && loadAt2 > copyAt, "owned copy is taken before the buffer is transferred by load");
  assert.ok(syncAt > loadAt2, "budget chunk is registered after load");
  assert.ok(/syncStreamingBudgetForModel\(id, [^;]*projectBytes\.byteLength\)/.test(fragPath), "FRAG budget chunk is sized from the owned copy");
  assert.ok(!/syncStreamingBudgetForModel\([^;]*\bbuffer\.byteLength/.test(fragPath), "FRAG budget chunk is never sized from the transferred buffer");
  assert.ok(importer.includes("getMemoryBudgetManager().unregisterChunk(modelId)"), "unload removes the budget chunk");
});

console.log("\nE. CI registration");
test("E1 suite registered in package.json and battery", () => {
  assert.ok(pkg.scripts["test:ifc-link-limits"] === "node tests/ifc-link-limits.test.cjs", "package.json script");
  assert.ok(isWired("test:ifc-link-limits"), "battery entry");
});

console.log("\nG. a part that fails is retried smaller instead of failing the import");
test("G1 the split path halves a failed part down to a floor, then reports", () => {
  const importer = fs.readFileSync(path.join(ROOT, "src/features/importer.ts"), "utf8");
  assert.ok(importer.includes("const MIN_PART_MB = 10;"), "a floor exists, so the retry cannot loop forever");
  assert.ok(importer.includes("function isRetryablePartFailure(message: string): boolean"), "only recoverable failures are retried");
  assert.ok(/if \(!isRetryablePartFailure\(why\) \|\| partSizeMB <= MIN_PART_MB\) \{/.test(importer), "non-retryable or floor-sized failures take the report-and-continue branch");
  assert.ok(importer.includes("failedParts.push"), "a real failure is recorded and reported, not hidden");
  assert.ok(importer.includes("/Cancelled by user/i.test(why)) throw e"), "cancellation still aborts the import");
  assert.ok(importer.includes("retrying as ${half} MB parts"), "the retry says what it is doing");
  assert.ok(importer.includes("currentPartMB = Math.min(currentPartMB, half);"), "the queued parts shrink with it");
  assert.ok(importer.includes("partMB: () => currentPartMB,"), "the splitter is given the live size");
  assert.ok(importer.includes("bytesSource(keep)"), "the failed part is re-split from a kept copy (the conversion detaches the buffer)");
});
test("G2 the splitter re-reads the part size at each boundary", () => {
  const splitter = fs.readFileSync(path.join(ROOT, "src/modules/ifc-semantics/ifc-splitter.ts"), "utf8");
  assert.ok(splitter.includes("partMB?: number | (() => number);"), "SplitOptions accepts a function");
  assert.ok(splitter.includes("const partBytesNow = (): number =>"), "the size is computed per part");
  assert.ok(splitter.includes("if (part.bytes + pendingBytes > partBytesNow()) {"), "the boundary uses the live size");
});

console.log("\nH. parts resilience + clear errors");
test("H1 a part that cannot convert does not kill the split; failures are reported per part", () => {
  assert.ok(importer.includes("failedParts.push({ fileName: `${label}.frag`, message: msg })"), "failed part recorded");
  assert.ok(importer.includes("continuing with the rest"), "conversion continues after a failed part");
  assert.ok(importer.includes("No part of the model could be converted"), "all-failed still errors clearly");
  assert.ok(importer.includes("failedParts: failedParts.length ? failedParts : undefined"), "failed parts returned to the caller");
});
test("H2 the web-ifc unsigned-int abort is translated into a clear STEP-read error", () => {
  assert.ok(importer.includes("export function explainStepReadFailure"), "translator exported");
  assert.ok(importer.includes("Invalid or unterminated STEP"), "binary-value cause named");
  assert.ok(/Passing a number/.test(importer), "raw embind error pattern matched");
});
test("H3 a read-back failure names the tab's memory ceiling instead of pasting the DOMException", () => {
  assert.ok(importer.includes("The browser could not read the unpacked model back into memory."), "plain sentence present");
  assert.ok(/could not be read|NotReadableError/.test(importer), "raw read error recognised");
  assert.ok(importer.includes("Any parts that finished are linked already"), "true even when no part finished");
});

console.log(`\n all ${passed} assertions passed`);
