/**
 * One database, one schema.
 *
 * Regression guard for the split that broke project saving in the deployed app:
 * store.ts and indexeddb-journal.ts each opened `open-bim-studio` at version 4
 * and each created only its own stores. IndexedDB lets the first opener define
 * the schema for a version, so when the journal opened first the `projects`
 * store did not exist and every save failed with
 * `NotFoundError: One of the specified object stores was not found`.
 *
 * These are source-level assertions on purpose: the failure mode is a schema
 * that is decided by import order at runtime, and a Node test cannot open
 * IndexedDB. The live proof runs in the browser probe after deploy.
 */
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log("  PASS " + name); } catch (e) { fail++; console.log("  FAIL " + name + ": " + e.message); } };

const dbFile = read("src/modules/projects/project-db.ts");
const storeFile = read("src/modules/projects/store.ts");
const journalFile = read("src/modules/projects/indexeddb-journal.ts");

t("project-db.ts creates every store the project database needs", () => {
  for (const store of ["projects", "modelBlobs", "projectJournal", "projectJournalBlobs", "projectOps", "projectOperationSnapshots", "projectJournalQuarantine"]) {
    assert.ok(dbFile.includes(`"${store}"`), `project-db.ts must name the ${store} store`);
  }
});

t("the project store takes its connection from the shared opener", () => {
  assert.ok(/from "\.\/project-db"/.test(storeFile), "store.ts must import from project-db.ts");
  assert.ok(storeFile.includes("openProjectDb()"), "store.ts must call openProjectDb()");
  assert.ok(!/indexedDB\.open\(/.test(storeFile), "store.ts must not open the database itself");
});

t("the operation journal takes its connection from the shared opener", () => {
  assert.ok(/from "\.\/project-db"/.test(journalFile), "indexeddb-journal.ts must import from project-db.ts");
  assert.ok(journalFile.includes("openProjectDb"), "indexeddb-journal.ts must use openProjectDb");
  assert.ok(!/indexedDB\.open\(/.test(journalFile), "indexeddb-journal.ts must not open the database itself");
  assert.ok(!/db\.close\(\)/.test(journalFile), "the journal must not close the shared connection out from under the project store");
});

t("no other module opens the project database", () => {
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(entry.name)) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      if (rel === "src/modules/projects/project-db.ts") continue;
      // local-import.ts copies the unassigned scope's projects into an account.
      // It opens the database without a version, so it can never define or
      // upgrade the schema — it only reads what project-db.ts created.
      if (rel === "src/features/local-import.ts") continue;
      const src = fs.readFileSync(full, "utf8");
      const opensIndexedDb = /indexedDB\.open\(/.test(src);
      const namesProjectDb = /open-bim-studio/.test(src) || /PROJECT_DB_NAME/.test(src);
      if (opensIndexedDb && namesProjectDb) offenders.push(rel);
    }
  };
  walk(path.join(root, "src"));
  assert.deepStrictEqual(offenders, [], "only project-db.ts may name the project database: " + offenders.join(", "));
});

t("the version was bumped past the split schema, so a broken database upgrades", () => {
  const m = dbFile.match(/PROJECT_DB_VERSION\s*=\s*(\d+)/);
  assert.ok(m, "PROJECT_DB_VERSION must be a literal");
  assert.ok(Number(m[1]) >= 5, "a version-4 database with missing stores must be upgraded, not reused");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
