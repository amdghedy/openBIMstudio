/**
 * The plan must not go stale after an import.
 *
 * From the person's side the old behaviour was a lie, not a slow render: import
 * an IFC, open the plan, and it shows the model you had before or an empty
 * sheet. The cause is that the plan's live sync listens to the *authoring*
 * signal, and an imported model never fires it — it arrives through the
 * fragments list.
 *
 * These assertions are deliberately about the wiring rather than about a
 * function existing, because "regenerate() exists" was already true while the
 * bug was live:
 *   - the scene signals a model-level change when a fragments model is set;
 *   - the plan listens for that signal and asks the coalescer to regenerate,
 *     only while the plan is visible;
 *   - the import path really does go through the fragments list, so the signal
 *     cannot be dead code.
 *
 * Run: npm run test:plan-refresh-on-import
 */
const fs = require("fs"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const setup = read("src/core/setup.ts");
const plan = read("src/features/plan-view-panel.ts");
const importer = read("src/features/importer.ts");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

/** The onItemSet handler in setup.ts, as source text. */
const onItemSet = (() => {
  const i = setup.indexOf("fragments.list.onItemSet.add(");
  assert.ok(i >= 0, "setup.ts must register a fragments.list.onItemSet handler");
  return setup.slice(i, setup.indexOf("});", setup.indexOf("fragments.core.update", i)) + 3);
})();

t("the scene signals a model-level change when a fragments model is set", () => {
  assert.ok(/dispatchEvent\(new CustomEvent\("obs-models-changed"\)\)/.test(onItemSet),
    "onItemSet must dispatch obs-models-changed");
});

t("the signal comes after the model is added to the scene, not before", () => {
  const addAt = onItemSet.indexOf("world.scene.three.add(");
  const signalAt = onItemSet.indexOf("obs-models-changed");
  assert.ok(addAt >= 0 && signalAt > addAt, "signal must follow the scene add");
});

t("the plan listens for obs-models-changed", () => {
  assert.ok(/addEventListener\("obs-models-changed"/.test(plan),
    "plan-view-panel.ts must listen for obs-models-changed");
});

t("the listener asks the coalescer to regenerate", () => {
  const i = plan.indexOf('addEventListener("obs-models-changed"');
  const block = plan.slice(i, i + 400);
  assert.ok(/planLiveSync\.notify\(\)/.test(block),
    "the handler must call planLiveSync.notify(), not a one-off redraw");
});

t("the listener does nothing while the plan is not visible", () => {
  const i = plan.indexOf('addEventListener("obs-models-changed"');
  const block = plan.slice(i, i + 400);
  assert.ok(/isPlanViewVisible\(\)/.test(block), "the handler must be guarded by isPlanViewVisible()");
});

t("an import really goes through the fragments list", () => {
  // If the import path stopped using fragments.core.load / the fragments list,
  // the signal above would never fire and this test would be theatre.
  assert.ok(/ctx\.fragments\.core\.load\(/.test(importer),
    "importer.ts must load models through ctx.fragments.core.load");
});

t("the cut plane and the view range already regenerate on change", () => {
  // The other half of the same bug class: a stale plan after a cut-plane or
  // view-range change. These were already wired; the test keeps them wired.
  for (const field of ["Cut Plane", "Top"]) {
    const i = plan.indexOf(`row("${field}"`);
    assert.ok(i >= 0, `the ${field} row must exist`);
    const block = plan.slice(i, i + 400);
    assert.ok(/void regenerate\(\)/.test(block), `changing ${field} must call regenerate()`);
  }
});


t("the importer announces the model again once it is loaded", () => {
  const imp = require("fs").readFileSync(require("path").join(__dirname, "..", "src/features/importer.ts"), "utf8");
  // The fragments list signal fires before the meshes are in the scene graph, so
  // a plan listening only to that can read an empty scene and draw box
  // footprints. The importer must announce again after core.load resolves.
  const load = imp.indexOf("await ctx.fragments.core.load(fragBytes.slice(), { modelId });");
  assert.ok(load >= 0, "the load call is where we expect it");
  const after = imp.slice(load, load + 1400);
  assert.ok(/notifyModelsChanged\(\);/.test(after), "announced after the model is loaded");
  assert.ok(after.indexOf("clearTriangleCache();") < after.indexOf("notifyModelsChanged();"),
    "cache dropped before the announcement, so the listener cannot read a stale null");
  assert.ok(/function notifyModelsChanged\(\): void/.test(imp), "helper exists");
  assert.ok(/window\.dispatchEvent\(new CustomEvent\("obs-models-changed"\)\)/.test(imp), "same event the plan listens for");
});

console.log(`\nplan-refresh-on-import: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
