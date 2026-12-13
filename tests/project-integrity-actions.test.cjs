/**
 * What the refusal offers, and what it must never offer.
 *
 * A verified checkpoint is the primary way back when one exists. When there is
 * none, the dialog must not show a disabled version of it: an option that
 * cannot work reads as a broken feature. This is the rule, tested without a
 * browser because the dialog itself is DOM.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "integrity-actions-"));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* */ } });
execSync(
  `npx tsc src/features/project-integrity-actions.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0 --moduleResolution node`,
  { cwd: root, stdio: "ignore" },
);
const compiled = [
  path.join(out, "features/project-integrity-actions.js"),
  path.join(out, "project-integrity-actions.js"),
].find((p) => fs.existsSync(p));
if (!compiled) throw new Error("compiled module not found under " + out);
const m = require(compiled);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("a verified checkpoint is offered first, then export, then the read-only open, then dismiss", () => {
  assert.deepStrictEqual(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 12 }), ["restore", "export", "quarantine", "dismiss"]);
});

t("with no checkpoint the restore option is absent, not disabled", () => {
  const actions = m.offeredIntegrityRecoveryActions(null);
  assert.deepStrictEqual(actions, ["export", "quarantine", "dismiss"]);
  assert.ok(!actions.includes("restore"));
});

t("export is always offered: the damaged record is never trapped", () => {
  assert.ok(m.offeredIntegrityRecoveryActions(null).includes("export"));
  assert.ok(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 0 }).includes("export"));
});

t("a checkpoint with zero elements still counts as a checkpoint", () => {
  assert.deepStrictEqual(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 0 }), ["restore", "export", "quarantine", "dismiss"]);
});

t("the read-only open is offered on both branches, always after the two safe ways", () => {
  const withCp = m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 3 });
  const noCp = m.offeredIntegrityRecoveryActions(null);
  assert.ok(withCp.includes("quarantine") && noCp.includes("quarantine"));
  assert.ok(withCp.indexOf("quarantine") > withCp.indexOf("export"));
  assert.ok(noCp.indexOf("quarantine") > noCp.indexOf("export"));
  assert.strictEqual(withCp[withCp.length - 1], "dismiss");
  assert.strictEqual(noCp[noCp.length - 1], "dismiss");
});

t("a label keeps no raw placeholder when the catalogue did not substitute", () => {
  const key = "Open the newest verified checkpoint (saved {when}, {count} elements) - the damaged record stays untouched.";
  const filled = m.fillLabel(key, { when: "13/12/2026, 10:54:00", count: 169 });
  assert.ok(!filled.includes("{when}"), "when placeholder left raw");
  assert.ok(!filled.includes("{count}"), "count placeholder left raw");
  assert.ok(filled.includes("169"));
  assert.ok(filled.includes("13/12/2026"));
});

t("fillLabel leaves an already-substituted label alone", () => {
  const once = m.fillLabel("saved {when}", { when: "today" });
  assert.strictEqual(once, "saved today");
  assert.strictEqual(m.fillLabel(once, { when: "today" }), "saved today");
});

t("a label keeps no raw placeholder when the catalogue did not substitute", () => {
  const key = "Open the newest verified checkpoint (saved {when}, {count} elements) - the damaged record stays untouched.";
  const filled = m.fillLabel(key, { when: "13/12/2026, 10:54:00", count: 169 });
  assert.ok(!filled.includes("{when}"), "when placeholder left raw");
  assert.ok(!filled.includes("{count}"), "count placeholder left raw");
  assert.ok(filled.includes("169"));
  assert.ok(filled.includes("13/12/2026"));
});

t("fillLabel leaves an already-substituted label alone", () => {
  const once = m.fillLabel("saved {when}", { when: "today" });
  assert.strictEqual(once, "saved today");
  assert.strictEqual(m.fillLabel(once, { when: "today" }), "saved today");
});

console.log(`\n${n} tests passed`);
