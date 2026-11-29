/* Streaming memory-budget wiring (P0-09).
 *
 * Compiles the real src/modules/streaming/memory-budget-manager.ts and
 * proves the wiring the importer now relies on: one chunk per loaded
 * FRAG model (registerModelChunk), automatic budget enforcement on
 * real chunks (enforceBudget evicts when resident memory exceeds the
 * 512 MB default), and removal on unload (unregisterChunk). Before
 * P0-09 no chunk was ever registered from the import/render path, so
 * none of this could fire on a real model.
 *
 * Run: npm run test:streaming-budget-wiring
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-streaming-budget-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/streaming/memory-budget-manager.ts src/modules/streaming/spatial-octree.ts --outDir "${out}" --rootDir src --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const r = find(file, name); if (r) return r; }
    else if (entry.name === name) return file;
  }
};
const { MemoryBudgetManager, getMemoryBudgetManager } = require(find(out, "memory-budget-manager.js"));
const MB = 1024 * 1024;

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };
const box = { min: [0, 0, 0], max: [10, 10, 10] };

t("registerModelChunk registers one resident chunk per model", () => {
  const m = new MemoryBudgetManager();
  m.registerModelChunk("model-a", 1000, 100 * MB, box);
  const metrics = m.getMetrics();
  assert.equal(metrics.totalChunks, 1);
  assert.equal(metrics.residentChunks, 1);
  assert.equal(metrics.currentMemoryMb, 100);
  assert.equal(metrics.lodDistribution[0], 1);
});

t("registerModelChunk tolerates a missing bbox (unit box fallback)", () => {
  const m = new MemoryBudgetManager();
  m.registerModelChunk("model-a", 10, 10 * MB, null);
  assert.equal(m.getMetrics().totalChunks, 1);
});

t("enforceBudget evicts when resident memory exceeds the 512 MB default", () => {
  const m = new MemoryBudgetManager();
  m.registerModelChunk("near", 1000, 400 * MB, box);
  m.registerModelChunk("far", 1000, 400 * MB, { min: [1000, 0, 0], max: [1010, 10, 10] });
  // Both visible at the camera origin: the far chunk is evicted first
  // (invisible-first, then highest camera distance).
  const res = m.enforceBudget();
  assert.equal(res.evictedCount, 1);
  assert.ok(res.memoryFreedMb >= 399);
  assert.equal(m.getMetrics().residentChunks, 1);
});

t("evaluateStreaming marks off-screen chunks for eviction and enforces the budget", () => {
  const m = new MemoryBudgetManager();
  m.registerModelChunk("a", 1000, 400 * MB, box);
  m.registerModelChunk("b", 1000, 400 * MB, box);
  const r = m.evaluateStreaming(new Set(["a"]));
  assert.ok(r.toEvict.includes("b") || m.getMetrics().residentChunks <= 1);
});

t("unregisterChunk removes the chunk on unload and returns whether one existed", () => {
  const m = new MemoryBudgetManager();
  m.registerModelChunk("model-a", 1000, 100 * MB, box);
  assert.equal(m.unregisterChunk("model-a"), true);
  assert.equal(m.unregisterChunk("model-a"), false);
  assert.equal(m.getMetrics().totalChunks, 0);
  assert.equal(m.getMetrics().residentChunks, 0);
});

t("getMemoryBudgetManager is a singleton (the importer and the panel share one budget)", () => {
  assert.strictEqual(getMemoryBudgetManager(), getMemoryBudgetManager());
});

console.log(`streaming-budget-wiring: ${n} passed`);
