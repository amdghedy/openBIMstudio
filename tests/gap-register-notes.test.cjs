/**
 * The register's notes live with their row.
 *
 * docs/gap-register-additions.json used to carry one running diary in its top
 * `note` string: every merge appended a dated sentence to the same line, so any
 * two register pull requests conflicted by construction and each collision cost
 * a full CI cycle. The notes now live in the evidence of the row they describe.
 *
 * These cases pin that, and pin that the generator still reads the file into the
 * register unchanged.
 *
 * Run: node tests/gap-register-notes.test.cjs
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const ADD = path.join(root, "docs/gap-register-additions.json");
const OUT = path.join(root, "docs/gap-register.json");
const tests = [];
const t = (name, fn) => tests.push({ name, fn });

const additions = () => JSON.parse(fs.readFileSync(ADD, "utf8"));

t("the note describes the file and carries no dated running diary", () => {
  const note = additions().note;
  // "30 Dec: ..." / "2026-12-26 ..." appended as diary entries are what collided.
  const dated = note.match(/\b\d{1,2}\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*:/gi) ?? [];
  assert.deepEqual(dated, [], `the note must not carry dated diary entries, found: ${dated.join(", ")}`);
  assert.ok(note.length > 200, "the note must still describe the file");
  assert.ok(/evidence of the row/i.test(note), "the note must say where a dated note goes");
});

t("every dated proof note sits in a row's evidence", () => {
  const rows = additions().features;
  const datedEvidence = rows.flatMap((r) => (r.evidence ?? []).filter((e) => /^\d{1,2}\s+\w{3}\b/.test(e)));
  assert.ok(datedEvidence.length >= 10, `expected the dated notes to have moved into evidence, found ${datedEvidence.length}`);
});

t("row ids are unique", () => {
  const ids = additions().features.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length, "two rows with one id make the register impossible to track");
});

t("the generator still reads the file into the register unchanged", () => {
  const before = JSON.parse(fs.readFileSync(OUT, "utf8"));
  execFileSync(process.execPath, [path.join(root, "scripts/gap-register.mjs")], { cwd: root, stdio: "pipe" });
  const after = JSON.parse(fs.readFileSync(OUT, "utf8"));
  assert.deepEqual(after.counts, before.counts, "regenerating the register must not change the counts");
  assert.deepEqual(after.features, before.features, "docs/gap-register.json is stale - rerun scripts/gap-register.mjs");
});

let pass = 0, fail = 0;
for (const { name, fn } of tests) {
  try { fn(); pass++; console.log(`  ok ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name} :: ${e.message}`); process.exitCode = 1; }
}
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
