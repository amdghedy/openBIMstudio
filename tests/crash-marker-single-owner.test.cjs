/**
 * tests/crash-marker-single-owner.test.cjs
 *
 * The crash marker has one source of truth: localStorage. projects.ts clears
 * it on a clean save, so persistence.ts must not keep a session-side
 * "already marked" guard that the clear cannot reset (save -> dirty -> save
 * again used to skip the write, or re-write after a clean boot).
 * Pinned at source level (house pattern), plus a behavioural model of
 * save -> dirty -> save -> dirty.
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "src/modules/projects/persistence.ts"), "utf8");

assert.ok(!/markerProjectId/.test(src), "no closure guard may shadow the stored marker");
assert.ok(/readCrashMarker\(\)\?\.projectId === cur\.id/.test(src), "ensureCrashMarker must decide from the stored marker");

// Behavioural model of the decision rule.
let store = null, dirty = false;
const write = () => { if (dirty) store = { projectId: "p1" }; };
const ensure = () => { if (!dirty) return; if (store && store.projectId === "p1") return; write(); };
const save = () => { dirty = false; store = null; };
const edit = () => { dirty = true; ensure(); };
edit(); assert.ok(store, "first dirty writes marker");
save(); assert.strictEqual(store, null, "save clears");
edit(); assert.ok(store, "dirty after save writes marker again");
save(); assert.strictEqual(store, null, "second save clears; nothing re-writes it");
console.log("crash-marker-single-owner: ok");
