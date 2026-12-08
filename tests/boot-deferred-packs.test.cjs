/* The 14 critical workflow packs run after the landing screen is ready, same order, same tracked steps. */
const assert = require("assert"); const fs = require("fs"); const path = require("path");
const main = fs.readFileSync(path.join(__dirname, "..", "src", "main.ts"), "utf8");
const pal = fs.readFileSync(path.join(__dirname, "..", "src", "features", "command-palette.ts"), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("  PASS " + name); };
const order = [5, 8, 1, 2, 3, 4, 6, 7, 9, 10, 11, 12, 13, 14];
t("no pack step runs in the critical chain", () => {
  const head = main.slice(0, main.indexOf("async function runDeferredCommandPacks"));
  assert.ok(!/await step\("critical-workflow-pack-\d+"/.test(head), "a pack step is still awaited before ready");
});
t("all 14 packs are deferred, in the original order, as named tracked steps", () => {
  const tail = main.slice(main.indexOf("async function runDeferredCommandPacks"));
  const found = [...tail.matchAll(/\["critical-workflow-pack-(\d+)", async \(\) => \(await import\("[^"]+"\)\)\.setupCriticalWorkflowPack\d*\(\)\]/g)].map((m) => +m[1]);
  assert.deepStrictEqual(found, order);
  assert.ok(/await step\(name, run\)/.test(tail));
});
t("deferred run starts after markLandingReady and finalizes again", () => {
  const r = main.indexOf("markLandingReady()"); const d = main.indexOf("void runDeferredCommandPacks()");
  assert.ok(r > 0 && d > r);
  assert.ok(/boot\.finalize\(\)/.test(main.slice(main.indexOf("async function runDeferredCommandPacks"))));
});
t("the palette tells the person more commands are loading", () => {
  assert.ok(/export function setCommandsLoading/.test(pal) && /data-palette-loading/.test(pal));
  assert.ok(/palette\.setCommandsLoading\(0\)/.test(main));
});
console.log(`# pass ${n}`);
