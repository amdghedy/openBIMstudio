/* The conversion admission estimate must be readable in production.
 *
 * Reported on the live build after the estimate shipped: no estimate line
 * appeared on any import, because the only output was a console.warn guarded
 * by `pressure.level !== "ok"` — and an ordinary small import is "ok". This
 * pins the fix: every import records an entry and prints one line, the record
 * is readable through the importer API and __obsPerf, and the guard is gone.
 *
 * Run: node tests/import-estimate-observability.test.cjs
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-estimate-log-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/ifc-semantics/import-estimate-log.ts src/modules/ifc-semantics/heap-budget.ts --outDir "${out}" ` +
  `--module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const mod = require(find(out, "import-estimate-log.js"));
const src = (p) => fs.readFileSync(path.join(root, p), "utf8");

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

const captured = [];
const origInfo = console.info;
console.info = (...a) => { captured.push(a.join(" ")); };

t("an ordinary small import is recorded and printed, not silent", () => {
  mod.resetImportEstimates();
  captured.length = 0;
  const rec = mod.recordImportEstimate({ file: "small.ifc", sizeMB: 0.05, records: 120, usedMB: 100, limitMB: 4096, now: 1 });
  assert.equal(rec.level, "ok");
  assert.equal(captured.length, 1, "one line per import");
  assert.match(captured[0], /estimate · small\.ifc/);
  assert.match(captured[0], /pressure ok/);
  assert.equal(mod.lastImportEstimate().file, "small.ifc");
});

t("the printed line carries the numbers a reader needs", () => {
  mod.resetImportEstimates();
  captured.length = 0;
  const rec = mod.recordImportEstimate({ file: "tower.ifc", sizeMB: 124.8, records: 2003223, usedMB: 50, limitMB: 1024, now: 2 });
  const line = captured[0];
  assert.match(line, /124\.8 MB/);
  assert.match(line, /2003223 STEP records/);
  assert.match(line, new RegExp(`conversion estimate ${Math.round(rec.estimateMB)} MB`));
  assert.match(line, /pressure high/);
});

t("a high-pressure import is classified high and says the tab may crash", () => {
  const rec = mod.recordImportEstimate({ file: "tower.ifc", sizeMB: 124.8, records: 2003223, usedMB: 50, limitMB: 1024, now: 3 });
  assert.equal(rec.level, "high");
  assert.match(rec.reason, /may crash/);
});

t("no heap figures still records the import, as a watch", () => {
  const rec = mod.recordImportEstimate({ file: "x.ifc", sizeMB: 10, records: 1000, usedMB: null, limitMB: null, now: 4 });
  assert.equal(rec.level, "watch");
  assert.equal(rec.headroomMB, null);
});

t("an unknown record count is recorded as null, not zero", () => {
  const rec = mod.recordImportEstimate({ file: "x.ifc", sizeMB: 10, records: undefined, usedMB: 10, limitMB: 4096, now: 5 });
  assert.equal(rec.records, null);
});

t("the log is bounded and keeps the newest entries", () => {
  mod.resetImportEstimates();
  for (let i = 0; i < 60; i++) mod.recordImportEstimate({ file: `f${i}.ifc`, sizeMB: 1, records: 10, usedMB: 10, limitMB: 4096, now: i });
  const all = mod.listImportEstimates();
  assert.equal(all.length, 50);
  assert.equal(all[all.length - 1].file, "f59.ifc");
  assert.equal(mod.lastImportEstimate().file, "f59.ifc");
});

console.info = origInfo;

/* ── wiring ─────────────────────────────────────────────────────────────── */
t("the importer no longer guards the estimate behind a pressure check", () => {
  const importer = src("src/features/importer.ts");
  assert.ok(!/pressure\.level !== "ok"/.test(importer), "the old conditional log must be gone");
  assert.equal((importer.match(/recordImportEstimate\(/g) || []).length >= 2, true, "both conversion paths record it");
});

t("the importer exposes the estimate to the app and to diagnostics", () => {
  const importer = src("src/features/importer.ts");
  assert.match(importer, /lastImportEstimate: \(\): ImportEstimateRecord \| null => lastImportEstimate\(\)/);
  assert.match(importer, /importEstimates: \(\): ImportEstimateRecord\[\] => listImportEstimates\(\)/);
  const perf = src("src/core/performance-engine.ts");
  assert.match(perf, /importEstimate: \(\) => \{/);
  assert.match(perf, /importEstimates: \(\) => \{/);
});

console.log(`import-estimate-observability: ${n} passed`);
