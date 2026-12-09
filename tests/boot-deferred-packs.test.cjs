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
t("ready waits for the entry-critical packs; the rest register behind the workspace", () => {
  const head = main.slice(0, main.indexOf("async function runDeferredCommandPacks"));
  assert.ok(head.indexOf("boot.finalize()") < head.indexOf("void runDeferredCommandPacks()"), "the packs must start after boot finalize");
  assert.ok(/const ENTRY_CRITICAL_PACKS = \["critical-workflow-pack-9"\]/.test(main), "the entry-critical set must be named");
  const tail = main.slice(main.indexOf("async function runDeferredCommandPacks"));
  const entryLoop = tail.indexOf("for (const pack of entry) await runPack(pack);");
  const ready = tail.indexOf("m.markLandingReady()");
  const restLoop = tail.indexOf("for (const pack of behind) await runPack(pack);");
  assert.ok(entryLoop > 0 && ready > entryLoop, "ready must fire after the entry-critical packs settle");
  assert.ok(restLoop > ready, "the remaining packs must register after ready, behind the open workspace");
  assert.ok(/boot\.finalize\(\)/.test(tail));
});
t("the palette tells the person more commands are loading", () => {
  assert.ok(/export function setCommandsLoading/.test(pal) && /data-palette-loading/.test(pal));
  assert.ok(/palette\.setCommandsLoading\(0\)/.test(main));
});
/* The landing screen opens before the boot chain finishes, so a person can click
   a card or a 3D call to action while the editor is still starting. Those clicks
   used to land on pointer-events:none and vanish. The guard stays, but it now
   answers: the click is taken, the screen says so, and the entry runs at ready. */
const home = fs.readFileSync(path.join(__dirname, "..", "src", "shell", "home-screen.ts"), "utf8");
const css = fs.readFileSync(path.join(__dirname, "..", "src", "style.css"), "utf8");
t("a booting click is queued and runs the moment boot is ready", () => {
  assert.ok(/function queueEntry\(/.test(home), "expected queueEntry in home-screen.ts");
  assert.ok(/if \(!overlay\.dataset\.booting\) \{ run\(\); return; \}/.test(home), "a ready screen must run the entry at once");
  assert.ok(/pendingEntry = run;/.test(home), "a booting click must be remembered");
  const start = home.indexOf("export function markLandingReady");
  const ready = home.slice(start, start + 1200);
  assert.ok(/const run = pendingEntry;/.test(ready) && /if \(run\) setTimeout\(run, 0\);/.test(ready), "markLandingReady must run the queued entry");
});
t("every 3D entry point queues; 2D stays direct so it works during boot", () => {
  assert.ok(/queueEntry\(\s*\(\) => emitWorkspace/.test(home), "workspace cards must queue");
  assert.ok(/hero3d\?\.addEventListener\("click", \(\) => queueEntry\(open3dPlatform/.test(home), "the hero 3D button must queue");
  assert.ok(/\[data-open3d\]"\)\.forEach\(\(b\) => \{ b\.onclick = \(\) => queueEntry\(open3dPlatform/.test(home), "showcase 3D CTAs must queue");
  assert.ok(/\[data-open2d\]"\)\.forEach\(\(b\) => \{ b\.onclick = open2dEngine; \}\)/.test(home), "2D drafting must not wait for boot");
});
t("booting cards stay clickable; a failed boot still blocks entry", () => {
  const from = css.indexOf(".obs-home[data-boot-failed] .obs-workspace-card");
  const block = css.slice(from, css.indexOf(".obs-home[data-booting] .obs-workspace-card[data-entry-queued]"));
  assert.ok(from > -1 && block.length > 0, "expected the boot entry-point rules in style.css");
  const failedRule = block.slice(0, block.indexOf("}") + 1);
  const bootingRule = block.slice(block.indexOf(".obs-home[data-booting] .obs-workspace-card"));
  assert.ok(/pointer-events: none/.test(failedRule), "a failed boot must not accept entry");
  assert.ok(!/pointer-events: none/.test(bootingRule.split("}")[0]), "a booting card must still take the click");
  assert.ok(/\.obs-home\[data-booting\] \.obs-workspace-card\[data-entry-queued\][\s\S]{0,220}?\{ opacity: 1;/.test(css), "the taken control must look taken");
});
t("a cancelled queue is said out loud instead of dropped", () => {
  const failed = home.slice(home.indexOf("export function markLandingFailed"));
  assert.ok(/pendingEntry = null;/.test(failed), "a failed boot must not keep a queue that can never run");
  assert.ok(/was cancelled/.test(failed), "the failure note must name the cancelled click");
});
console.log(`# pass ${n}`);
