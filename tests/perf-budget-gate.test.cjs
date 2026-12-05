/* The budget gate must fail closed: missing/malformed/non-finite measurements → non-zero exit. */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert");
const script = path.join(__dirname, "..", "bench", "check-budgets.mjs");
function mk({ dist, browser, node, budget } = {}) {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), "obs-bud-"));
  fs.mkdirSync(path.join(r, "scripts"), { recursive: true }); fs.mkdirSync(path.join(r, "bench", "results"), { recursive: true });
  fs.writeFileSync(path.join(r, "scripts", "budget.json"), budget ?? JSON.stringify({ import: { maxSeconds: 60, maxPeakMB: 1500 }, bundle: { maxMainJsKB: 10 }, node: { ifcParseLargeMs: 5000, authoredExportLargeMs: 2000, spatialIndexBuild8000Ms: 1000, spatialIndexQuery2000Ms: 1000, snapDenseQuery2000Ms: 4000, propsSnapshot5000Ms: 500, authoredBoxesCold20000Ms: 3000, authoredBoxesWarm20000Ms: 200 } }));
  if (dist !== undefined) { fs.mkdirSync(path.join(r, "dist", "assets"), { recursive: true }); if (dist) fs.writeFileSync(path.join(r, "dist", "assets", "index-abc.js"), "x".repeat(dist)); }
  if (browser !== undefined) fs.writeFileSync(path.join(r, "bench", "results", "browser-after.json"), typeof browser === "string" ? browser : JSON.stringify(browser));
  if (node !== undefined) fs.writeFileSync(path.join(r, "bench", "results", "node-after.json"), typeof node === "string" ? node : JSON.stringify(node));
  return r;
}
const run = (root, ...args) => spawnSync(process.execPath, [script, ...args], { env: { ...process.env, OBS_BENCH_ROOT: root }, encoding: "utf8" });
const FRESH = () => new Date().toISOString();
const STALE = () => new Date(Date.now() - 8 * 86400000).toISOString();
const B = (ms, heap, startedAt = FRESH()) => ({ startedAt, suites: { "ifc-load": { large: { loadTotalMs: ms, heapAfterMB: heap } } } });
const X = (ms, heap, elements = 20398, startedAt = FRESH()) => ({ startedAt, suites: { "ifc-load": { large: { loadTotalMs: 1000, heapAfterMB: 100 }, xlarge: { loadTotalMs: ms, heapAfterMB: heap, elements } } } });
const N = (ms, startedAt = FRESH()) => ({ startedAt, suites: { "ifc-parse": { large: { parseMs: { median: ms } } } } });
/** Full node-suite results at the measured medians (loaded VM, 2026-11-27); `over` overrides one median. */
const NS = (over = {}, startedAt = FRESH()) => ({ startedAt, suites: {
  "ifc-parse": { large: { parseMs: { median: over.parse ?? 1400 } } },
  "authored-export": { large: { exportMs: { median: over.export ?? 475 } } },
  "spatial-index": { "8000-items": { buildMs: { median: over.build ?? 97 }, query2000Ms: { median: over.query ?? 108 } } },
  "snap-query": { "dense-20000": { snap2000Ms: { median: over.snap ?? 240 } } },
  "props-snapshot": { "5000-els": { snapshotMs: { median: over.props ?? 105 } } },
  "authored-boxes": { "20000-elements": { coldMs: over.boxCold ?? 191, warmMs: { median: over.boxWarm ?? 9 } } },
} });
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  PASS", name); };

t("missing dist fails when bundle is required (default)", () => assert.notStrictEqual(run(mk()).status, 0));
t("bundle within budget passes", () => assert.strictEqual(run(mk({ dist: 2048 })).status, 0));
t("bundle over budget fails", () => assert.notStrictEqual(run(mk({ dist: 20000 })).status, 0));
t("dist without a main chunk fails", () => assert.notStrictEqual(run(mk({ dist: 0 })).status, 0));
t("missing browser results fail when import required", () => assert.notStrictEqual(run(mk({ dist: 2048 }), "--require", "bundle,import").status, 0));
t("missing node results fail when node required", () => assert.notStrictEqual(run(mk({ dist: 2048 }), "--require", "bundle,node").status, 0));
t("not-required missing input is a visible skip, not a failure", () => { const r = run(mk({ dist: 2048 })); assert.strictEqual(r.status, 0); assert.match(r.stderr, /SKIPPED import/); });
t("malformed browser JSON fails safely", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: "{oops" }), "--require", "bundle,import").status, 0));
t("no large entry fails when required", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: { suites: {} } }), "--require", "bundle,import").status, 0));
t("non-finite / negative metrics fail", () => { for (const bad of [null, -5, 0, "12", NaN]) assert.notStrictEqual(run(mk({ dist: 2048, browser: B(bad, 100) }), "--require", "bundle,import").status, 0, String(bad)); });
t("missing heap measurement fails when required", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: B(1000, null) }), "--require", "bundle,import").status, 0));
t("import over time budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: B(90000, 100) }), "--require", "bundle,import").status, 0));
t("import over heap budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: B(1000, 5000) }), "--require", "bundle,import").status, 0));
t("good browser + node results pass when all required", () => assert.strictEqual(run(mk({ dist: 2048, browser: B(1000, 100), node: N(2000) }), "--require", "bundle,import,node").status, 0));
t("node parse over budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: N(120000) }), "--require", "bundle,node").status, 0));
t("malformed budget.json fails", () => assert.notStrictEqual(run(mk({ dist: 2048, budget: "{" })).status, 0));
t("snap-query over budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ snap: 40000 }) }), "--require", "bundle,node").status, 0));
t("snap-query missing from the results fails when the node suites are required", () => { const r = NS(); delete r.suites["snap-query"]; assert.notStrictEqual(run(mk({ dist: 2048, node: r }), "--require", "bundle,node-suites").status, 0); });
// ── xlarge (P0-09 scale target, BENCHMARKS.md §9) ────────────────────────
t("xlarge: missing entry fails when xlarge is required (P0-09 scale target, BENCHMARKS.md §9)", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: B(1000, 100) }), "--require", "bundle,xlarge").status, 0));
t("xlarge: missing entry is a visible skip when xlarge is not required", () => { const r = run(mk({ dist: 2048, browser: B(1000, 100) })); assert.strictEqual(r.status, 0); assert.match(r.stderr, /SKIPPED xlarge/); });
t("xlarge: good measurement passes when required", () => assert.strictEqual(run(mk({ dist: 2048, browser: X(45000, 1200) }), "--require", "bundle,xlarge").status, 0));
t("xlarge: load over 60 s fails", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: X(90000, 100) }), "--require", "bundle,xlarge").status, 0));
t("xlarge: heap over 1500 MB fails", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: X(1000, 5000) }), "--require", "bundle,xlarge").status, 0));
t("xlarge: element count must equal exactly 20398 — fewer means the import dropped elements", () => {
  for (const bad of [20397, 20000, 0, null]) {
    assert.notStrictEqual(run(mk({ dist: 2048, browser: X(1000, 100, bad) }), "--require", "bundle,xlarge").status, 0, String(bad));
  }
  const noElements = { suites: { "ifc-load": { large: { loadTotalMs: 1000, heapAfterMB: 100 }, xlarge: { loadTotalMs: 1000, heapAfterMB: 100 } } } };
  assert.notStrictEqual(run(mk({ dist: 2048, browser: noElements }), "--require", "bundle,xlarge").status, 0, "missing elements field");
});

// ── node-suites (#103: named per-workflow budgets) ────────────────────────
t("node-suites within budget passes when all required", () => assert.strictEqual(run(mk({ dist: 2048, browser: B(1000, 100), node: NS() }), "--require", "bundle,import,node,node-suites").status, 0));
// Controlled regression fixture (#103 acceptance): a fixed results file
// with one median 10x its budget MUST fail the gate — this is the proof
// the gate detects a regression instead of waving it through.
t("controlled regression fixture: node parse 10x budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ parse: 50000 }) }), "--require", "bundle,node-suites").status, 0));
t("controlled regression fixture: node export 10x budget fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ export: 20000 }) }), "--require", "bundle,node-suites").status, 0));
t("node-suites over-budget spatial-index build fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ build: 5000 }) }), "--require", "bundle,node-suites").status, 0));
t("node-suites over-budget spatial-index query fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ query: 5000 }) }), "--require", "bundle,node-suites").status, 0));
t("node-suites over-budget props snapshot fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ props: 5000 }) }), "--require", "bundle,node-suites").status, 0));
t("node-suites missing suite fails when required", () => assert.notStrictEqual(run(mk({ dist: 2048, node: { startedAt: FRESH(), suites: { "ifc-parse": { large: { parseMs: { median: 1400 } } } } } }), "--require", "bundle,node-suites").status, 0));
t("node-suites non-finite median fails", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({ query: "fast" }) }), "--require", "bundle,node-suites").status, 0));

// ── freshness (item 11: fail on stale results) ───────────────────────────
t("stale browser results fail when import required", () => assert.notStrictEqual(run(mk({ dist: 2048, browser: B(1000, 100, STALE()) }), "--require", "bundle,import").status, 0));
t("stale node results fail when node-suites required", () => assert.notStrictEqual(run(mk({ dist: 2048, node: NS({}, STALE()) }), "--require", "bundle,node-suites").status, 0));
t("missing startedAt fails when required", () => assert.notStrictEqual(run(mk({ dist: 2048, node: { suites: NS().suites } }), "--require", "bundle,node-suites").status, 0));
t("stale results are a visible skip, not a failure, when not required", () => { const r = run(mk({ dist: 2048, browser: B(1000, 100, STALE()) })); assert.strictEqual(r.status, 0); assert.match(r.stderr, /SKIPPED import/); });
console.log(`=== perf budget gate: ${n} passed ===`);
