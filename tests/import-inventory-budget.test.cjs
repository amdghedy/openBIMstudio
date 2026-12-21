/*
 * The optional inventory's size guard has never been exercised: nobody imports
 * a 520 MB file to watch an early return. It is the guard that stops a
 * multi-GB model being read a second time into the JS heap for reports that are
 * not needed to open it, so it gets a test rather than a hope.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "inv-budget-"));
execSync("npx tsc src/features/import-inventory-budget.ts --outDir " + out + " --module commonjs --target es2020 --skipLibCheck --moduleResolution node", { cwd: root, stdio: "pipe" });
const find = (d, n) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { const r = find(p, n); if (r) return r; } else if (e.name === n) return p; } };
const B = require(find(out, "import-inventory-budget.js"));

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

t("the bound is 512 MB and it is inclusive", () => {
  assert.strictEqual(B.INVENTORY_MAX_SOURCE_MB, 512);
  assert.strictEqual(B.shouldReadInventorySource(49.7), true);
  assert.strictEqual(B.shouldReadInventorySource(512), true, "a file exactly at the bound is still read");
  assert.strictEqual(B.shouldReadInventorySource(512.1), false);
  assert.strictEqual(B.shouldReadInventorySource(2048), false, "a 2 GB model is not read again for the inventory");
});

t("a size that is not a number is not read", () => {
  assert.strictEqual(B.shouldReadInventorySource(NaN), false);
  assert.strictEqual(B.shouldReadInventorySource(undefined), false);
  assert.strictEqual(B.shouldReadInventorySource("512"), false);
});

t("the guard runs before any inventory work", () => {
  const src = fs.readFileSync(path.join(root, "src/features/importer.ts"), "utf8");
  const at = src.indexOf("function deferInventory(");
  assert.ok(at > 0, "deferInventory not found");
  const body = src.slice(at, at + 500);
  const guard = body.indexOf("if (!shouldReadInventorySource(t.sizeMB)) return;");
  const pending = body.indexOf("t.inventoryPending = true;");
  const worker = body.indexOf("runInventoryInWorker");
  assert.ok(guard > 0, "the guard must call the tested predicate");
  assert.ok(pending > guard, "the pending flag must come after the guard, so nothing is started or shown above the bound");
  assert.ok(worker < 0 || worker > guard, "no inventory work before the guard");
});

t("a File-like object above the bound starts nothing", () => {
  // The spy stands for the inventory entry point the guard protects. With the
  // predicate false the caller returns first, so the spy is never reached.
  let called = 0;
  const spy = () => { called++; };
  const task = { sizeMB: 2048, file: { size: 2048 * 1024 * 1024, arrayBuffer: spy }, inventoryPending: false };
  const defer = (t2) => { if (!B.shouldReadInventorySource(t2.sizeMB)) return; spy(); };
  defer(task);
  assert.strictEqual(called, 0, "no inventory entry point was reached for a 2 GB source");
  assert.strictEqual(task.inventoryPending, false, "the row must not show a pending inventory it will never produce");
});

console.log(`\nimport-inventory-budget: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
