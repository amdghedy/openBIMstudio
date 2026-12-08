/**
 * Autosave delay policy suite.
 *
 * A save of an authored document measured ~4.0 s at 2,000 walls and ~8.1 s at
 * 10,000 on the deployed build, so a fixed 2 s autosave on a large project is
 * effectively a continuous save. The policy scales the delay with the document
 * and holds the write while the user is mid-draw.
 *
 * Run: `node tests/autosave-policy.test.cjs`
 */
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "asp-"));
execSync(
  `npx tsc src/modules/projects/autosave-policy.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = find(p, name);
      if (hit) return hit;
    } else if (entry.name === name) return p;
  }
  return null;
};
const mod = require(find(out, "autosave-policy.js"));

let pass = 0;
const check = (label, fn) => {
  try {
    fn();
    pass++;
    console.log(`  ok  ${label}`);
  } catch (e) {
    console.error(`  FAIL ${label}\n       ${e.message}`);
    process.exitCode = 1;
  }
};

check("small document keeps the 2 s floor", () => {
  assert.strictEqual(mod.autosaveOnChangeDelayMs(0), 2_000);
  assert.strictEqual(mod.autosaveOnChangeDelayMs(2_000), 2_000);
});
check("large document uses the 10 s ceiling", () => {
  assert.strictEqual(mod.autosaveOnChangeDelayMs(5_000), 10_000);
  assert.strictEqual(mod.autosaveOnChangeDelayMs(10_000), 10_000);
  assert.strictEqual(mod.autosaveOnChangeDelayMs(250_000), 10_000);
});
check("between the bounds it ramps, monotonically", () => {
  const a = mod.autosaveOnChangeDelayMs(2_500);
  const b = mod.autosaveOnChangeDelayMs(3_500);
  const c = mod.autosaveOnChangeDelayMs(4_500);
  assert.ok(a > 2_000 && a < b, `expected ramp, got ${a} then ${b}`);
  assert.ok(b < c && c < 10_000, `expected ramp, got ${b} then ${c}`);
});
check("nonsense counts fall back to the floor", () => {
  assert.strictEqual(mod.autosaveOnChangeDelayMs(NaN), 2_000);
  assert.strictEqual(mod.autosaveOnChangeDelayMs(-5), 2_000);
});
check("a held draw tool defers the save, idle does not", () => {
  assert.strictEqual(mod.shouldDeferAutosave("wall"), true);
  assert.strictEqual(mod.shouldDeferAutosave("move"), true);
  assert.strictEqual(mod.shouldDeferAutosave("draw"), true);
  assert.strictEqual(mod.shouldDeferAutosave("select"), false);
  assert.strictEqual(mod.shouldDeferAutosave(null), false);
  assert.strictEqual(mod.shouldDeferAutosave(undefined), false);
});

console.log(`autosave-policy: ${pass} checks passed`);
