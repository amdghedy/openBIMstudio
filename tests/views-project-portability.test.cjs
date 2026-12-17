/**
 * Views must travel inside the project, not in the browser.
 *
 * The view store persisted to localStorage only, so a project that referenced a
 * view id could be reopened in the same browser and look right while the same
 * .obsproj in a clean profile had sheets pointing at views that did not exist.
 * These tests pin the portable form: a serialized collection that is a copy,
 * and a restore that never wipes what is there when the file has nothing usable.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "views-portability-"));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ } });

// The store touches localStorage; give it one before it loads.
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
};

// --rootDir src: the store imports the view-templates store (Batch 1
// duplicateView copies the VG binding), which pulls in core/context, so
// the program's common root is src/ and the emit lands at
// modules/views/store.js. Pin it instead of depending on the graph.
execSync(
  `npx tsc src/modules/views/store.ts --outDir ${out} --rootDir src --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0 --moduleResolution node`,
  { cwd: root, stdio: "ignore" },
);
const compiled = [
  path.join(out, "modules/views/store.js"),
  path.join(out, "views/store.js"),
  path.join(out, "store.js"),
].find((p) => fs.existsSync(p));
if (!compiled) throw new Error("compiled store not found under " + out);
const store = require(compiled);

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("a fresh store seeds views and serializes them as plain data", () => {
  store.bootViewsStore();
  const snap = store.serializeViews();
  assert.ok(Array.isArray(snap) && snap.length > 0, "seeded views serialize");
  assert.ok(snap.every((v) => typeof v.id === "string" && typeof v.kind === "string"));
});

t("the serialized collection is a copy, not the live objects", () => {
  const snap = store.serializeViews();
  snap[0].name = "mutated in the snapshot";
  assert.notStrictEqual(store.listViews()[0].name, "mutated in the snapshot");
});

t("restoring a project's views replaces the collection", () => {
  const incoming = [{ id: "view-from-project", kind: "plan", name: "Level 0", scale: 100 }];
  const res = store.restoreViews(incoming);
  assert.strictEqual(res.applied, true);
  assert.strictEqual(res.count, 1);
  assert.deepStrictEqual(store.listViews().map((v) => v.id), ["view-from-project"]);
  // and it survives a round trip through the persisted form
  assert.deepStrictEqual(store.serializeViews().map((v) => v.id), ["view-from-project"]);
});

t("an unusable list never wipes the views the browser already has", () => {
  const before = store.listViews().map((v) => v.id);
  for (const bad of [undefined, null, "nope", [null, 42, { name: "no id" }]]) {
    const res = store.restoreViews(bad);
    assert.strictEqual(res.applied, false, `should not apply: ${JSON.stringify(bad)}`);
    assert.deepStrictEqual(store.listViews().map((v) => v.id), before);
  }
});

t("an explicitly empty list is the project's answer and clears the views", () => {
  const res = store.restoreViews([]);
  assert.strictEqual(res.applied, true);
  assert.strictEqual(res.count, 0);
  assert.deepStrictEqual(res.issues, []);
  assert.deepStrictEqual(store.listViews(), []);
});

t("a malformed entry is skipped and reported, the rest still loads", () => {
  const res = store.restoreViews([
    { id: "good-1", kind: "plan", name: "A" },
    { name: "no id at all" },
    { id: "good-2", kind: "section", name: "B" },
  ]);
  assert.strictEqual(res.applied, true);
  assert.strictEqual(res.count, 2);
  assert.ok(res.issues.length >= 1, "the skipped entry is reported");
  assert.deepStrictEqual(store.listViews().map((v) => v.id), ["good-1", "good-2"]);
});

t("the documentation snapshot carries and restores the views", () => {
  const src = fs.readFileSync(path.join(root, "src/modules/documentation/documentation-persistence.ts"), "utf8");
  assert.match(src, /views: \{ views: viewsStore\.serializeViews\(\) \}/, "serialize writes the collection");
  assert.match(src, /viewsStore\.restoreViews\(/, "restore reads it back");
  assert.match(src, /views: number/, "the restore result counts views");
});

console.log(`\n${n} tests passed`);
