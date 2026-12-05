/**
 * Perf budget gate — makes scripts/budget.json enforceable.
 *
 * Budgets (scripts/budget.json):
 *   import.maxSeconds / import.maxPeakMB  — large-fixture load wall time & heap
 *   bundle.maxMainJsKB                    — main bundle size
 *   e2eSmoke.maxSeconds                   — smoke e2e budget (CI measure)
 *   node.*Ms                             — Node-suite medians (large tier):
 *     ifcParseLargeMs, authoredExportLargeMs, spatialIndexBuild8000Ms,
 *     spatialIndexQuery2000Ms, propsSnapshot5000Ms. Gross-regression
 *     tripwires (~10-25x the BENCHMARKS.md medians); see the _rationale
 *     in budget.json.
 *
 * Reads ONLY measured JSON produced by bench/bench-browser.mjs and
 * bench/bench-node.mjs (never fabricates). Exit 1 on any breach.
 *
 * Freshness (item 11, #103): a required check whose results file is
 * stale — `startedAt` older than --max-age-days (default 7) — FAILS,
 * so CI can never pass the gate on last week's numbers. Missing or
 * unparseable `startedAt` is treated as stale.
 *
 * Usage:
 *   node bench/check-budgets.mjs [--require bundle,import,node,node-suites] [--results browser-after] [--node-results node-after] [--max-age-days 7]
 *
 * FAIL-CLOSED: a check named by --require (default: bundle) that cannot be evaluated — missing dist/, missing or
 * malformed results JSON, missing large-fixture entry, non-finite metric — is a FAILURE, never a skip.
 * Checks not required are reported as SKIPPED (visibly) when their input is absent, but still fail on a breach.
 * OBS_BENCH_ROOT overrides the repository root (used by tests).
 *
 * xlarge scale target (bench/BENCHMARKS.md §9, P0-09): `--require xlarge`
 * gates the 20,398-element fixture — load ≤ 60 s, heap ≤ 1,500 MB, and
 * the reported element count must equal exactly 20,398 (fewer means the
 * import dropped elements and the run is invalid). The check is NOT in
 * the default `--require` set: it needs a GPU runner / local run with
 * the generated fixture (bench/fixtures/xlarge.ifc, not checked in), so
 * requiring it on every CI run would fail-closed on missing input
 * forever. When it IS required, a missing xlarge entry is a failure,
 * exactly like the other checks.
 */
import { readFileSync, existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.OBS_BENCH_ROOT ? path.resolve(process.env.OBS_BENCH_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const required = new Set(arg("--require", "bundle").split(",").map((x) => x.trim()).filter(Boolean));
const brName = arg("--results", "browser-after");
const ndName = arg("--node-results", "node-after");
const maxAgeDays = (() => { const v = Number(arg("--max-age-days", "7")); return Number.isFinite(v) && v > 0 ? v : 7; })();

let failed = 0;
const fail = (msg) => { console.error("  BUDGET FAIL:", msg); failed++; };
const ok = (msg) => console.log("  budget ok:", msg);
/** Missing input: failure when the check is required, otherwise a visible skip. */
const missing = (check, msg) => { if (required.has(check)) fail(`${check}: ${msg} (required)`); else console.warn(`  SKIPPED ${check}: ${msg}`); };
const finite = (v) => typeof v === "number" && Number.isFinite(v);
/** Stale results: failure when the check is required, otherwise a visible warning. */
const freshness = (check, value) => {
  const started = value?.startedAt ? Date.parse(value.startedAt) : NaN;
  if (!Number.isFinite(started)) {
    if (required.has(check)) fail(`${check}: results have no usable startedAt — treated as stale (required)`);
    else console.warn(`  SKIPPED ${check}: results have no usable startedAt`);
    return false;
  }
  const ageDays = (Date.now() - started) / 86400000;
  if (ageDays > maxAgeDays) {
    if (required.has(check)) fail(`${check}: results are ${ageDays.toFixed(1)} days old (max ${maxAgeDays}) — re-run the benchmarks`);
    else console.warn(`  SKIPPED ${check}: results are ${ageDays.toFixed(1)} days old (max ${maxAgeDays})`);
    return false;
  }
  return true;
};

let budget;
try { budget = JSON.parse(readFileSync(path.join(root, "scripts", "budget.json"), "utf8")); }
catch (e) { console.error("  BUDGET FAIL: scripts/budget.json unreadable or malformed:", e.message); process.exit(1); }
const resultsDir = path.join(root, "bench", "results");

function readJson(file) {
  try { return { value: JSON.parse(readFileSync(file, "utf8")) }; }
  catch (e) { return { error: e.code === "ENOENT" ? "file missing" : "malformed JSON: " + e.message }; }
}

// ── bundle ───────────────────────────────────────────────────────────────
{
  const assetsDir = path.join(root, "dist", "assets");
  if (!existsSync(assetsDir)) missing("bundle", "dist/assets missing — run the production build first");
  else {
    const budgetKB = budget.bundle?.maxMainJsKB ?? 2500;
    const files = readdirSync(assetsDir).filter((f) => /^index-.*\.js$/.test(f));
    if (!files.length) missing("bundle", "no index-*.js main chunk found in dist/assets");
    else {
      let worst = 0;
      for (const f of files) worst = Math.max(worst, readFileSync(path.join(assetsDir, f)).length / 1024);
      if (worst <= budgetKB) ok(`main bundle ${Math.round(worst)} KB ≤ ${budgetKB} KB`);
      else fail(`main bundle ${Math.round(worst)} KB > ${budgetKB} KB`);
    }
  }
}

// ── import (large fixture, browser measurement) ──────────────────────────
{
  const r = readJson(path.join(resultsDir, `${brName}.json`));
  if (r.error) missing("import", `${brName}.json ${r.error}`);
  else if (!freshness("import", r.value)) { /* stale: already reported */ }
  else {
    const large = r.value.suites?.["ifc-load"]?.large;
    if (!large) missing("import", "no large entry in suites.ifc-load");
    else if (!finite(large.loadTotalMs) || large.loadTotalMs <= 0) fail(`import: loadTotalMs invalid (${large.loadTotalMs})`);
    else {
      const maxS = budget.import?.maxSeconds ?? 60;
      if (large.loadTotalMs / 1000 <= maxS) ok(`large load ${(large.loadTotalMs / 1000).toFixed(1)} s ≤ ${maxS} s`);
      else fail(`large load ${(large.loadTotalMs / 1000).toFixed(1)} s > ${maxS} s`);
      const maxMB = budget.import?.maxPeakMB ?? 1500;
      if (!finite(large.heapAfterMB)) missing("import", "heapAfterMB missing or non-finite");
      else if (large.heapAfterMB <= maxMB) ok(`large heap ${large.heapAfterMB} MB ≤ ${maxMB} MB`);
      else fail(`large heap ${large.heapAfterMB} MB > ${maxMB} MB`);
    }
  }
}

// ── node: parse the large fixture under the import budget (CPU upper bound) ──
{
  const r = readJson(path.join(resultsDir, `${ndName}.json`));
  if (r.error) missing("node", `${ndName}.json ${r.error}`);
  else if (!freshness("node", r.value)) { /* stale: already reported */ }
  else {
    const med = r.value.suites?.["ifc-parse"]?.large?.parseMs?.median;
    if (med === undefined) missing("node", "no suites.ifc-parse.large.parseMs.median");
    else if (!finite(med) || med <= 0) fail(`node: parse median invalid (${med})`);
    else {
      const maxS = budget.import?.maxSeconds ?? 60;
      if (med / 1000 <= maxS) ok(`node parse large ${(med / 1000).toFixed(2)} s ≤ ${maxS} s`);
      else fail(`node parse large ${(med / 1000).toFixed(2)} s > ${maxS} s`);
    }
  }
}

// ── xlarge scale target (bench/BENCHMARKS.md §9, P0-09) ────────────────
{
  const r = readJson(path.join(resultsDir, `${brName}.json`));
  if (r.error) missing("xlarge", `${brName}.json ${r.error}`);
  else {
    const x = r.value.suites?.["ifc-load"]?.xlarge;
    if (!x) missing("xlarge", "no xlarge entry in suites.ifc-load — generate bench/fixtures/xlarge.ifc and run bench-browser --sizes xlarge");
    else if (!finite(x.loadTotalMs) || x.loadTotalMs <= 0) fail(`xlarge: loadTotalMs invalid (${x.loadTotalMs})`);
    else {
      const maxS = budget.import?.maxSeconds ?? 60;
      if (x.loadTotalMs / 1000 <= maxS) ok(`xlarge load ${(x.loadTotalMs / 1000).toFixed(1)} s ≤ ${maxS} s`);
      else fail(`xlarge load ${(x.loadTotalMs / 1000).toFixed(1)} s > ${maxS} s`);
      const maxMB = budget.import?.maxPeakMB ?? 1500;
      if (!finite(x.heapAfterMB)) missing("xlarge", "heapAfterMB missing or non-finite");
      else if (x.heapAfterMB <= maxMB) ok(`xlarge heap ${x.heapAfterMB} MB ≤ ${maxMB} MB`);
      else fail(`xlarge heap ${x.heapAfterMB} MB > ${maxMB} MB`);
      // The binding number is the element count: fewer than 20,398 means
      // the import dropped elements and the run is invalid, not fast.
      if (x.elements !== 20398) fail(`xlarge: elements must equal 20398, got ${x.elements}`);
      else ok(`xlarge elements 20398`);
    }
  }
}

// ── node-suites: per-workflow Node budgets (budget.json `node.*Ms`) ───────
// Named benchmarks per critical workflow (#103): IFC parsing, geometry
// generation (authored export), CAD selection/snapping (live grid index
// build + queries), properties snapshot. Medians of 3 runs; see the
// _rationale in budget.json for why these are gross-regression tripwires.
{
  const r = readJson(path.join(resultsDir, `${ndName}.json`));
  if (r.error) missing("node-suites", `${ndName}.json ${r.error}`);
  else if (!freshness("node-suites", r.value)) { /* stale: already reported */ }
  else {
    const suites = r.value.suites ?? {};
    const checks = [
      ["ifc-parse large parseMs", suites["ifc-parse"]?.large?.parseMs?.median, budget.node?.ifcParseLargeMs],
      ["authored-export large exportMs", suites["authored-export"]?.large?.exportMs?.median, budget.node?.authoredExportLargeMs],
      ["spatial-index 8000 buildMs", suites["spatial-index"]?.["8000-items"]?.buildMs?.median, budget.node?.spatialIndexBuild8000Ms],
      ["spatial-index 8000 query2000Ms", suites["spatial-index"]?.["8000-items"]?.query2000Ms?.median, budget.node?.spatialIndexQuery2000Ms],
      ["snap-query dense-20000 snap2000Ms", suites["snap-query"]?.["dense-20000"]?.snap2000Ms?.median, budget.node?.snapDenseQuery2000Ms],
      ["props-snapshot 5000 snapshotMs", suites["props-snapshot"]?.["5000-els"]?.snapshotMs?.median, budget.node?.propsSnapshot5000Ms],
      ["authored-boxes 20000 coldMs", suites["authored-boxes"]?.["20000-elements"]?.coldMs, budget.node?.authoredBoxesCold20000Ms],
      ["authored-boxes 20000 warmMs", suites["authored-boxes"]?.["20000-elements"]?.warmMs?.median, budget.node?.authoredBoxesWarm20000Ms],
    ];
    for (const [label, median, maxMs] of checks) {
      if (median === undefined) missing("node-suites", `no ${label} median in ${ndName}.json`);
      else if (!finite(median) || median <= 0) fail(`node-suites: ${label} invalid (${median})`);
      else if (maxMs === undefined) missing("node-suites", `no budget.node entry for ${label}`);
      else if (median <= maxMs) ok(`node ${label} ${median} ms ≤ ${maxMs} ms`);
      else fail(`node ${label} ${median} ms > ${maxMs} ms`);
    }
  }
}

if (failed) {
  console.error(`=== Perf budget: ${failed} failure(s) ===`);
  process.exit(1);
}
console.log("=== Perf budget: all evaluated checks passed ===");
