/* Unloading a linked model must free its GPU buffers and its budget slot.
 *
 * Manage Links -> Unload used to drop the model from ctx.fragments.list and
 * call model.dispose() if the object happened to have one. It never used the
 * fragments core's disposeModel (the call the importer already makes on its
 * failure paths), and it never unregistered the model, so the offset registry
 * and the streaming memory budget kept counting an unloaded model as resident
 * for the rest of the session.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/manage-links.ts"), "utf8");
let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log(`  PASS ${name}`); } catch (e) { fail++; console.log(`  FAIL ${name}: ${e.message}`); } };

t("Unload disposes through the fragments core", () => {
  assert.ok(/await core\.disposeModel\(modelId\)/.test(src), "Unload must call core.disposeModel(modelId)");
  assert.ok(/typeof core\?\.disposeModel === "function"/.test(src), "it must probe for the core API before using it");
  assert.ok(/ctx\.fragments\.list\.delete\(modelId\)/.test(src), "the model must still leave the list");
});

t("Unload unregisters the model from the offset registry and the budget", () => {
  assert.ok(/unregisterModel\(modelId\)/.test(src), "Unload must unregister the model");
  const del = src.indexOf("ctx.fragments.list.delete(modelId)");
  const unreg = src.indexOf("unregisterModel(modelId)");
  assert.ok(del >= 0 && unreg > del, "unregister must follow the list removal in the Unload handler");
});

console.log(`\nmodel-unload-disposal: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
