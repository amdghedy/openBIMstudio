/* Cancelling a running IFC import from the overlay the user is actually looking at.
 *
 * The app loader freezes the whole shell (it captures pointer events on the capture
 * phase), so while an import runs the import queue's own "cancel all" is unreachable.
 * The overlay itself only shows Cancel when it is begun with `cancellable`, and the IFC
 * linking overlay used to pass `cancellable: false` unconditionally — a slow or wedged
 * import could only be escaped by reloading the page, even though the conversion worker
 * is killable and the cancel path already existed.
 *
 * This pins the wiring end to end at the source level: overlay → cancelQueueAll →
 * cancelActiveConversion → worker kill → task marked cancelled (never "failed").
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const importer = read("src/features/importer.ts");
const loader = read("src/features/app-loader.ts");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

t("the linking overlay's Cancel button is live only when the conversion is killable", () => {
  const begin = /loader\?\.begin\?\.\(`Linking IFC · \$\{total\} file\(s\)…`, \{\s*cancellable: ([^,]+),/.exec(importer);
  assert.ok(begin, "the linking overlay begin() call changed shape");
  assert.strictEqual(begin[1].trim(), "killable", "cancellable must follow the killable flag, not a constant");
  assert.ok(/const killable = useConvertWorker\(\);/.test(importer), "killable must come from useConvertWorker()");
  assert.ok(/onCancel: killable \? \(\) => cancelQueueAll\(\) : undefined/.test(importer), "onCancel must run cancelQueueAll only when killable");
});

t("cancelQueueAll marks queued work cancelled and kills the active conversion", () => {
  const body = /function cancelQueueAll\(\) \{([\s\S]*?)\n\}/.exec(importer);
  assert.ok(body, "cancelQueueAll not found");
  assert.ok(/cancelAllRequested = true/.test(body[1]), "the queue loop must stop");
  assert.ok(/t\.status = "cancelled"/.test(body[1]), "queued tasks must be marked cancelled");
  assert.ok(/cancelActiveConversion\(\)/.test(body[1]), "the running conversion must be killed");
});

t("cancelActiveConversion terminates the worker and rejects the active import", () => {
  const body = /function cancelActiveConversion\(\) \{([\s\S]*?)\n\}/.exec(importer);
  assert.ok(body, "cancelActiveConversion not found");
  assert.ok(/cancelRequested = true/.test(body[1]));
  assert.ok(/killActiveWorker\?\.\("Cancelled by user"\)/.test(body[1]), "the worker must be terminated");
  assert.ok(/rejectActive\?\.\(new Error\("Cancelled by user"\)\)/.test(body[1]), "the awaited import must reject");
});

t("a cancelled import is recorded as cancelled, never as a failure", () => {
  assert.ok(/const cancelled = cancelRequested \|\| msg\.toLowerCase\(\)\.includes\("cancel"\)/.test(importer));
  assert.ok(/if \(cancelled\) \{ t\.status = "cancelled"; t\.phase = "cancelled by user"; \}/.test(importer));
});

t("the loader shows Cancel and binds Escape only when the caller allows it", () => {
  assert.ok(/this\.cancelBtn\.style\.display = opts\.cancellable \? "inline-block" : "none"/.test(loader));
  assert.ok(/this\.cancelCb = opts\.cancellable \? \(opts\.onCancel \?\? null\) : null/.test(loader));
  assert.ok(/e\.key === "Escape" && this\.cancelCb/.test(loader), "Escape must cancel a cancellable overlay");
});

console.log(`\nimport-cancel-overlay: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
