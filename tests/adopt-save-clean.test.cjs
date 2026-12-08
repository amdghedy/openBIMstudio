/**
 * tests/adopt-save-clean.test.cjs
 *
 * "Save as project" adopts the live session and saves it. The document must
 * stay clean once that save completes: the ribbon pill has to read SAVED with
 * the project name, not UNSAVED a moment after the toast said it saved.
 *
 * Measured before the fix (production build, empty profile): at the moment the
 * save completed isDirty() === false and the save state was "saved", then
 * within ~2 s isDirty() was true again and the pill read UNSAVED. The bump
 * came from the project-scope adoption that runs after the save: the record
 * had been written without bimStores (project-scope refuses a document it has
 * not seen), so onProject() re-booted every store from an empty cache and
 * marked the document dirty.
 *
 * The fix binds the live stores to the new document before the save, so the
 * first write carries them and the post-save adoption is a no-op. The clean
 * decision inside saveProject() is deliberately NOT touched — autosave and
 * crash recovery depend on the generation check, so it must keep deciding
 * cleanliness from the generation and the written bytes.
 *
 * projects.ts / project-scope.ts pull in the whole store graph, so this is
 * pinned at source level (house pattern from tests/save-as-project.test.cjs).
 */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

/** The body of the first function whose signature contains `signature`. */
function fnBody(src, signature) {
  const at = src.indexOf(signature);
  assert.ok(at >= 0, `missing ${signature}`);
  const open = src.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(open, i + 1); }
  }
  throw new Error(`unbalanced braces after ${signature}`);
}

const projects = read("src/modules/projects/projects.ts");
const scope = read("src/modules/bim-gaps/project-scope.ts");
const adopt = fnBody(projects, "export async function adoptSceneAsProject");
const binder = fnBody(scope, "export function bindLiveStoresToDoc");

test("the adopt path binds the live stores before it saves", () => {
  const bindAt = adopt.indexOf("bindLiveStoresToDoc");
  const saveAt = adopt.indexOf("await saveProject(true)");
  assert.ok(bindAt >= 0, "adoptSceneAsProject binds the live stores");
  assert.ok(saveAt >= 0, "adoptSceneAsProject still saves the adopted scene");
  assert.ok(bindAt < saveAt, "the binding happens before the save, so the first write carries bimStores");
});

test("the adopted document stays clean without forcing the flag", () => {
  assert.ok(!/dirty\s*=\s*false/.test(adopt), "no dirty = false: an edit made during the adopt must still show as unsaved");
  assert.ok(!adopt.includes("markDirty"), "the adopt path must not mark the document dirty by hand");
});

test("binding makes the post-save adoption a no-op instead of a re-dirty", () => {
  assert.ok(binder.includes("lastProjectId = doc.id"), "the document becomes the one this module is bound to, so onProject() returns early");
  assert.ok(binder.includes("snapshotStores()"), "the live store payload is written into the document");
  assert.ok(binder.includes("doc.bimStores = { v: 1, data:"), "the document carries the payload the save writes");
  assert.ok(!binder.includes("hydrateStores"), "binding never replaces the live scene from a cache");
  assert.ok(!binder.includes("resetStore"), "binding never resets a store");
});

test("a document that already carries its payload is left alone", () => {
  assert.ok(/if \(payload\?\.data\) return;/.test(binder), "an existing payload is not overwritten");
});

test("saveProject's clean decision is untouched", () => {
  // The snapshot's canonical form is computed once and reused for the checksum
  // and for this comparison, so the guard names that one string rather than
  // calling projectDocComparableJson twice on the same bytes.
  assert.ok(
    projects.includes("if (dirtyGeneration === genAtWrite || snapshotCanonical === projectDocComparableJson(current)) {"),
    "cleanliness is still decided from the dirty generation and the written bytes",
  );
  assert.ok(
    projects.includes("const snapshotCanonical = projectDocComparableJson(snapshot);"),
    "the written bytes are canonicalized once and reused",
  );
  assert.ok(projects.includes("await verifySavedProject(snapshot);"), "the save still verifies the stored record before reporting success");
});

console.log(`\n${passed} passed`);
