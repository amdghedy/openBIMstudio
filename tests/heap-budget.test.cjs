/* Pre-conversion heap budget (P0-09).
 *
 * Compiles the real src/modules/ifc-semantics/heap-budget.ts and checks
 * the fail-closed rule: a conversion is refused when the heap it needs
 * does not fit in the tab's budget, and allowed when it does. The
 * estimate is a documented heuristic (300 MB fixed WASM/scene overhead
 * + 2× the source size); the test pins the rule, not a measured rate.
 *
 * Run: npm run test:heap-budget
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-heap-budget-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/heap-budget.ts --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const {
  estimateConversionHeapMB,
  estimateConversionAdmissionMB,
  conversionPressure,
  checkHeapBeforeConversion,
  readHeapMB,
} = require(find(out, "heap-budget.js"));

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

t("estimate is 300 MB fixed overhead + 2x source size", () => {
  assert.equal(estimateConversionHeapMB(0), 300);
  assert.equal(estimateConversionHeapMB(100), 500);
  assert.equal(estimateConversionHeapMB(700), 1700);
});

t("small file with plenty of headroom is allowed", () => {
  const r = checkHeapBeforeConversion(100, 200, 2048);
  assert.equal(r.ok, true);
  assert.equal(r.estimatedMB, 500);
});

t("conversion is refused when used + needed exceeds the known heap limit", () => {
  const r = checkHeapBeforeConversion(100, 1800, 2048);
  assert.equal(r.ok, false);
  assert.match(r.reason, /Not enough heap/);
  assert.match(r.reason, /FRAG cache|offline/);
});

t("a 700 MB file is refused on a 2 GB budget when the tab is already busy", () => {
  const r = checkHeapBeforeConversion(700, 500, 2048);
  assert.equal(r.ok, false, "500 used + 1700 needed > 2048 budget");
});

t("unknown heap limit falls back to the conservative 2,048 MB budget", () => {
  assert.equal(checkHeapBeforeConversion(100, 100, null).ok, true);
  assert.equal(checkHeapBeforeConversion(700, 500, null).ok, false);
});

t("unmeasurable heap (no performance.memory) warns instead of refusing — there is nothing to measure against", () => {
  const r = checkHeapBeforeConversion(700, null, null);
  assert.equal(r.ok, true);
  assert.match(r.reason, /not measurable/);
});

t("readHeapMB returns nulls in Node (no performance.memory)", () => {
  const r = readHeapMB();
  assert.equal(r.usedMB, null);
  assert.equal(r.limitMB, null);
});

/* ── density-aware admission estimate (bench/scale-baseline.md) ───────────
 * Three measured points, production parser in Node, median peak RSS. The
 * estimate is conservative (advisory), so each point must land at or above
 * the measurement and within a sane band above it.
 */
const MEASURED = [
  { tag: "big", sizeMB: 17.6, records: 291566, maxMB: 357 },
  { tag: "pad (same records, 2.8x bytes)", sizeMB: 49.2, records: 291566, maxMB: 494 },
  { tag: "xxl", sizeMB: 124.8, records: 2003223, maxMB: 1110 },
];

t("admission estimate covers every measured point, without runaway overshoot", () => {
  for (const m of MEASURED) {
    const est = estimateConversionAdmissionMB(m.sizeMB, m.records);
    assert.ok(est >= m.maxMB, `${m.tag}: estimate ${est.toFixed(0)} MB is below the measured ${m.maxMB} MB`);
    assert.ok(est <= m.maxMB * 1.5, `${m.tag}: estimate ${est.toFixed(0)} MB is more than 50% above the measured ${m.maxMB} MB`);
  }
});

t("the record term is real: same bytes, more records costs more", () => {
  const sparse = estimateConversionAdmissionMB(50, 300000);
  const dense = estimateConversionAdmissionMB(50, 3000000);
  assert.ok(dense > sparse + 100, `dense ${dense.toFixed(0)} vs sparse ${sparse.toFixed(0)}`);
});

t("the byte term is real: same records, more bytes costs more", () => {
  const small = estimateConversionAdmissionMB(20, 291566);
  const padded = estimateConversionAdmissionMB(50, 291566);
  assert.ok(padded > small + 100, `padded ${padded.toFixed(0)} vs small ${small.toFixed(0)}`);
});

t("admission estimate without a record count falls back to the byte term only", () => {
  assert.equal(estimateConversionAdmissionMB(100, null), estimateConversionAdmissionMB(100));
  assert.ok(estimateConversionAdmissionMB(100) > estimateConversionHeapMB(100), "the admission estimate is the conservative one");
});

t("the legacy estimate and the fail-closed rule are untouched", () => {
  assert.equal(estimateConversionHeapMB(100), 500);
  assert.equal(checkHeapBeforeConversion(100, 200, 2048).ok, true);
  assert.equal(checkHeapBeforeConversion(100, 1800, 2048).ok, false);
});

t("pressure without a trustworthy signal is a warning, never a refusal", () => {
  const p = conversionPressure(900, null, null);
  assert.equal(p.level, "watch");
  assert.equal(p.reportedHeadroomMB, null);
  assert.match(p.reason, /no heap figures/);
});

t("pressure compares the estimate to reported JS-heap headroom and says what that means", () => {
  const high = conversionPressure(963, 500, 1024);
  assert.equal(high.level, "high");
  assert.equal(high.reportedHeadroomMB, 524);
  assert.match(high.reason, /JS heap/);
  assert.match(high.reason, /may crash/);
  const ok = conversionPressure(120, 50, 4096);
  assert.equal(ok.level, "ok");
  const watch = conversionPressure(700, 50, 1024);
  assert.equal(watch.level, "watch");
});

console.log(`heap-budget: ${n} passed`);
