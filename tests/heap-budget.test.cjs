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
const { estimateConversionHeapMB, checkHeapBeforeConversion, readHeapMB } = require(find(out, "heap-budget.js"));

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

console.log(`heap-budget: ${n} passed`);
