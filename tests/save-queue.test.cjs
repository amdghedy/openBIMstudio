/**
 * Save-queue tests — the join that used to drop a save.
 *
 * saveProject() answered a save that arrived while a write was in flight with
 * the in-flight promise, so the newer state was never written: no projectOps
 * journal row for it, and the stored document one edit behind. The recovery
 * checkpoint specs caught it as "Expected > 2, Received 2" on the journal row
 * count (tests/e2e/recovery-checkpoints.spec.ts:125).
 *
 * These tests run the real src/modules/projects/save-queue.ts (compiled with
 * tsc) against a fake writer that appends a journal row per write and stores
 * the document it sees, which is exactly the shape of the bug: a second save
 * issued while the first is still in flight must produce its own row and leave
 * the newest document stored.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-save-queue-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/projects/save-queue.ts --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const { createSaveQueue } = require(path.join(out, "save-queue.js"));

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

/** A writer that journals every write and stores the doc it saw. */
function fakeWriter() {
  const journal = [];
  const state = { doc: { elements: [] }, stored: null, writes: 0, concurrent: 0, maxConcurrent: 0 };
  const gates = [];
  const write = async () => {
    state.writes += 1;
    state.concurrent += 1;
    state.maxConcurrent = Math.max(state.maxConcurrent, state.concurrent);
    // Snapshot first, like writeProject does (cloneProjectDoc before the
    // await): what this write carries is the document as it stood when the
    // write started, which is why a save that joins it loses its edits.
    const snapshot = JSON.parse(JSON.stringify(state.doc));
    const gate = gates.shift();
    if (gate) await gate.promise;
    state.concurrent -= 1;
    state.stored = snapshot;
    journal.push(snapshot.elements.length);
  };
  const gate = () => {
    let release;
    const promise = new Promise((r) => { release = r; });
    gates.push({ promise, release });
    return release;
  };
  return { write, state, journal, gate };
}

(async () => {
  console.log("save-queue: a save during a write is not dropped");

  await (async () => {
    const w = fakeWriter();
    const q = createSaveQueue();
    const release = w.gate();
    const first = q.run(w.write);
    await new Promise((r) => setTimeout(r, 0));
    // The save that used to be swallowed: the wall was placed while the
    // creation write was still running.
    w.state.doc.elements.push("wall-1");
    const second = q.run(w.write);
    assert.equal(w.state.writes, 1, "the second save must not start a concurrent write");
    assert.equal(q.inFlight, true);
    assert.equal(q.pending, true, "the second save must be queued, not dropped");
    release();
    await Promise.all([first, second]);
    assert.equal(w.state.writes, 2, "both saves must write");
    assert.equal(w.state.maxConcurrent, 1, "writes must never overlap");
    assert.deepEqual(w.journal, [0, 1], "the second write journals the wall the first one never saw");
    assert.deepEqual(w.state.stored.elements, ["wall-1"], "the newest document wins");
  })();
  t("a second save issued while the first is in flight writes again and lands the newest document", () => {});

  await (async () => {
    const w = fakeWriter();
    const q = createSaveQueue();
    const release = w.gate();
    const first = q.run(w.write);
    await new Promise((r) => setTimeout(r, 0));
    w.state.doc.elements.push("a");
    const second = q.run(w.write);
    w.state.doc.elements.push("b");
    const third = q.run(w.write);
    w.state.doc.elements.push("c");
    const fourth = q.run(w.write);
    assert.equal(w.state.writes, 1);
    release();
    await Promise.all([first, second, third, fourth]);
    assert.equal(w.state.writes, 2, "three saves during one write coalesce into one follow-up write");
    assert.deepEqual(w.state.stored.elements, ["a", "b", "c"], "the coalesced write carries the latest state");
  })();
  t("saves that arrive during one write coalesce into exactly one follow-up write", () => {});

  await (async () => {
    const w = fakeWriter();
    const q = createSaveQueue();
    const release1 = w.gate();
    const release2 = w.gate();
    const first = q.run(w.write);
    await new Promise((r) => setTimeout(r, 0));
    const second = q.run(w.write);
    assert.equal(q.pending, true);
    release1();
    // The follow-up is now the running write (it takes the second gate); a save
    // during it queues another.
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(q.inFlight, true, "the follow-up is the write in flight");
    w.state.doc.elements.push("late");
    const third = q.run(w.write);
    release2();
    await Promise.all([first, second, third]);
    assert.equal(w.state.writes, 3, "a save during the follow-up gets its own write");
    assert.deepEqual(w.state.stored.elements, ["late"]);
    assert.equal(q.inFlight, false);
    assert.equal(q.pending, false);
  })();
  t("a save during the follow-up write queues another write, and the queue drains", () => {});

  await (async () => {
    const w = fakeWriter();
    const q = createSaveQueue();
    const failing = () => { w.state.writes += 1; return Promise.reject(new Error("quota")); };
    const first = q.run(failing);
    const second = q.run(w.write);
    await assert.rejects(first, /quota/);
    await second;
    assert.equal(w.state.writes, 2, "a failed write must not cancel the follow-up that carries the newer state");
    assert.deepEqual(w.state.stored, { elements: [] });
  })();
  t("a failed write still runs the queued follow-up write", () => {});

  await (async () => {
    const w = fakeWriter();
    const q = createSaveQueue();
    const order = [];
    await q.run(async () => { order.push("one"); });
    await q.run(async () => { order.push("two"); });
    assert.deepEqual(order, ["one", "two"], "sequential saves run in order");
    assert.equal(w.state.writes, 0);
  })();
  t("sequential saves run one after the other", () => {});

  console.log("save-queue: projects.ts uses the queue");
  const projectsSrc = fs.readFileSync(path.join(root, "src/modules/projects/projects.ts"), "utf8");
  assert.match(projectsSrc, /import \{ createSaveQueue \} from "\.\/save-queue";/);
  assert.match(projectsSrc, /const saveQueue = createSaveQueue\(\);/);
  assert.match(projectsSrc, /saveQueue\.run\(\(\) => writeProject\(silent\)\)/);
  assert.ok(!/if \(saveInFlight\) return saveInFlight;/.test(projectsSrc),
    "the join that dropped a save must be gone");
  t("saveProject() routes through the coalescing queue instead of returning the in-flight promise", () => {});

  console.log(`=== save-queue: ${n} passed ===`);
})();
