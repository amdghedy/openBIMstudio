/**
 * Dedicated-worker lifecycle suite (Phase 3 items 4 + 5).
 *
 * Pins the registry that makes worker lifecycle observable and bounded:
 * every dedicated worker the app spawns registers, reports busy/idle, and is
 * released when it has been idle long enough (or on demand from the
 * Performance panel). The registry compiles standalone (no imports), so this
 * suite runs the real TypeScript output in Node, not a copy of the logic.
 */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const tAsync = async (name, fn) => { try { await fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OUT = fs.mkdtempSync(path.join(ROOT, ".worker-lifecycle-"));
fs.writeFileSync(path.join(OUT, "package.json"), JSON.stringify({ type: "module" }));
execSync(
  `npx tsc src/core/worker-registry.ts --outDir "${OUT}" --module es2020 --target es2020 --moduleResolution node --skipLibCheck`,
  { cwd: ROOT, stdio: "inherit" },
);
const registryJs = path.join(OUT, "worker-registry.js");
assert.ok(fs.existsSync(registryJs), "compiled worker-registry.js not found");

(async () => {
  const R = await import(pathToFileURL(registryJs).href);

  await tAsync("register lists the worker with kind, label and no idle time", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const id = R.registerWorker("clash", "Clash detection", () => term.push("clash"), 1_000);
    assert.strictEqual(typeof id, "string");
    const list = R.listWorkers(1_000);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].kind, "clash");
    assert.strictEqual(list[0].label, "Clash detection");
    assert.strictEqual(list[0].busy, false);
    assert.strictEqual(list[0].idleMs, 0);
    assert.strictEqual(R.workerCount(), 1);
  });

  await tAsync("touchWorker resets the idle clock", async () => {
    R.__resetWorkerRegistry();
    const id = R.registerWorker("dwg-reader", "DWG reader", () => {}, 1_000);
    R.touchWorker(id, 50_000);
    assert.strictEqual(R.listWorkers(50_000)[0].idleMs, 0);
    assert.strictEqual(R.listWorkers(60_000)[0].idleMs, 10_000);
  });

  await tAsync("a busy worker is never released by the idle sweep", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const id = R.registerWorker("clash", "Clash detection", () => term.push("clash"), 0);
    R.setWorkerBusy(id, true, 0);
    assert.deepStrictEqual(R.releaseIdleWorkers(10, 10_000), []);
    assert.strictEqual(term.length, 0, "busy worker must not be terminated");
    assert.strictEqual(R.workerCount(), 1);
    R.setWorkerBusy(id, false, 0);
    assert.deepStrictEqual(R.releaseIdleWorkers(10, 10_000), [id]);
    assert.deepStrictEqual(term, ["clash"]);
    assert.strictEqual(R.workerCount(), 0);
  });

  await tAsync("a recently used worker survives the sweep, an old one does not", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const fresh = R.registerWorker("clash", "Clash detection", () => term.push("fresh"), 0);
    const stale = R.registerWorker("solid-reader", "Solid reader", () => term.push("stale"), 0);
    R.touchWorker(fresh, 95_000);
    const released = R.releaseIdleWorkers(60_000, 100_000);
    assert.deepStrictEqual(released, [stale]);
    assert.deepStrictEqual(term, ["stale"]);
    assert.deepStrictEqual(R.listWorkers(100_000).map((w) => w.id), [fresh]);
  });

  await tAsync("releaseWorker terminates once and is idempotent", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const id = R.registerWorker("dwg-reader", "DWG reader", () => term.push("dwg"));
    assert.strictEqual(R.releaseWorker(id), true);
    assert.strictEqual(R.releaseWorker(id), false);
    assert.deepStrictEqual(term, ["dwg"]);
  });

  await tAsync("a throwing terminate still drops the entry", async () => {
    R.__resetWorkerRegistry();
    const id = R.registerWorker("clash", "Clash detection", () => { throw new Error("already gone"); });
    assert.strictEqual(R.releaseWorker(id), true);
    assert.strictEqual(R.workerCount(), 0);
  });

  await tAsync("releaseAllWorkers releases busy workers too", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const a = R.registerWorker("clash", "Clash detection", () => term.push("a"));
    R.setWorkerBusy(a, true);
    R.registerWorker("solid-reader", "Solid reader", () => term.push("b"));
    const released = R.releaseAllWorkers();
    assert.strictEqual(released.length, 2);
    assert.strictEqual(term.length, 2);
    assert.strictEqual(R.workerCount(), 0);
  });

  await tAsync("unregisterWorker drops bookkeeping without terminating", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const id = R.registerWorker("clash", "Clash detection", () => term.push("x"));
    R.unregisterWorker(id);
    assert.strictEqual(R.workerCount(), 0);
    assert.strictEqual(term.length, 0, "unregister must not call terminate");
  });

  await tAsync("change listeners fire on register, busy and release", async () => {
    R.__resetWorkerRegistry();
    let calls = 0;
    const off = R.onWorkersChanged(() => { calls++; });
    const id = R.registerWorker("clash", "Clash detection", () => {});
    const afterRegister = calls;
    R.setWorkerBusy(id, true);
    const afterBusy = calls;
    R.releaseWorker(id);
    off();
    R.registerWorker("clash", "Clash detection", () => {});
    assert.ok(afterRegister >= 1, "register notifies");
    assert.ok(afterBusy > afterRegister, "busy change notifies");
    assert.strictEqual(calls, afterBusy + 1, "unsubscribe stops notifications");
  });

  await tAsync("the idle sweeper releases an idle worker and stops on request", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    R.registerWorker("clash", "Clash detection", () => term.push("swept"), 0);
    R.startWorkerIdleSweeper(20, 5);
    assert.strictEqual(R.isWorkerIdleSweeperRunning(), true);
    await sleep(150);
    assert.deepStrictEqual(term, ["swept"]);
    assert.strictEqual(R.workerCount(), 0);
    R.stopWorkerIdleSweeper();
    assert.strictEqual(R.isWorkerIdleSweeperRunning(), false);
  });

  await tAsync("the sweeper leaves a busy worker alone and releases it once idle", async () => {
    R.__resetWorkerRegistry();
    const term = [];
    const id = R.registerWorker("clash", "Clash detection", () => term.push("late"), 0);
    R.setWorkerBusy(id, true, 0);
    R.startWorkerIdleSweeper(20, 5);
    await sleep(120);
    assert.strictEqual(term.length, 0, "busy worker must survive sweeps");
    R.setWorkerBusy(id, false, 0);
    await sleep(120);
    assert.deepStrictEqual(term, ["late"]);
    R.stopWorkerIdleSweeper();
  });

  t("clash worker client registers, marks busy and tears down through one path", () => {
    const src = read("src/features/clash-worker-client.ts");
    assert.ok(/registerWorker\("clash"/.test(src), "clash worker must register");
    assert.ok(/setWorkerBusy\(workerRegId, true\)/.test(src), "clash run must mark the worker busy");
    assert.ok(/unregisterWorker\(workerRegId\)/.test(src), "teardown must unregister");
    const dispose = src.slice(src.indexOf("export function disposeClashWorker"));
    assert.ok(/terminateClashWorker\(\)/.test(dispose), "dispose must use the single teardown path");
    assert.ok(!/worker\.terminate\(\)/.test(dispose), "dispose must not terminate around the registry");
  });

  t("DWG reader registers on spawn and unregisters on reset", () => {
    const src = read("src/modules/cad-link/index.ts");
    assert.ok(/registerWorker\("dwg-reader"/.test(src));
    const at = src.indexOf("function resetReaderWorker");
    const reset = src.slice(at, at + 600);
    assert.ok(/unregisterWorker\(readerWorkerRegId\)/.test(reset), "reset must unregister the reader worker");
    assert.ok(/markReaderBusy\(\)/.test(src) && /markReaderIdle\(\)/.test(src), "parses must toggle busy state");
  });

  t("solid reader registers on spawn and unregisters on reset", () => {
    const src = read("src/features/solid-import.ts");
    assert.ok(/registerWorker\("solid-reader"/.test(src));
    const at = src.indexOf("function resetReaderWorker");
    const reset = src.slice(at, at + 600);
    assert.ok(/unregisterWorker\(readerWorkerRegId\)/.test(reset));
  });

  t("the Performance panel stacks above the CAD editor shell", () => {
    // The CAD editor is a fullscreen shell at z-index 10050. The panel used to
    // open at 9999, i.e. behind it, so a user who opened it from the CAD editor
    // saw nothing. Sibling modals (Manage Links, section) sit at 99999.
    const src = read("src/features/streaming-panel.ts");
    const m = /inset: 0; z-index: (\d+);/.exec(src);
    assert.ok(m, "panel overlay must declare a z-index");
    assert.ok(Number(m[1]) > 10050, `panel z-index ${m[1]} must clear the CAD shell (10050)`);
  });

  t("boot starts the idle sweeper once", () => {
    const src = read("src/main.ts");
    assert.ok(/startWorkerIdleSweeper\(\)/.test(src), "main.ts must start the sweeper");
  });

  t("Performance panel lists workers and offers an on-demand release", () => {
    const src = read("src/features/streaming-panel.ts");
    assert.ok(/listWorkers\(\)/.test(src), "panel must read the registry");
    assert.ok(/Release idle workers/.test(src), "panel needs a visible release button");
    assert.ok(/releaseIdleWorkers\(0\)/.test(src), "the button must release idle workers");
    assert.ok(/onWorkersChanged/.test(src), "panel must refresh on registry changes");
    assert.ok(/clearInterval\(workerTicker\)/.test(src), "panel must stop its ticker when closed");
  });

  console.log(`\nworker-lifecycle: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
