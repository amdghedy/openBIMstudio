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

t("a verified checkpoint is offered first, then export, then dismiss", () => {
  assert.deepStrictEqual(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 12 }), ["restore", "export", "dismiss"]);
});

t("with no checkpoint the restore option is absent, not disabled", () => {
  const actions = m.offeredIntegrityRecoveryActions(null);
  assert.deepStrictEqual(actions, ["export", "dismiss"]);
  assert.ok(!actions.includes("restore"));
});

t("export is always offered: the damaged record is never trapped", () => {
  assert.ok(m.offeredIntegrityRecoveryActions(null).includes("export"));
  assert.ok(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 0 }).includes("export"));
});

t("a checkpoint with zero elements still counts as a checkpoint", () => {
  assert.deepStrictEqual(m.offeredIntegrityRecoveryActions({ at: 1, elementCount: 0 }), ["restore", "export", "dismiss"]);
});

console.log(`\n${n} tests passed`);
