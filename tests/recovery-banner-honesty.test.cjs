/**
 * The recovery banner must not cry wolf.
 *
 * A clean save appends its own journal entry, so the next boot replays it and
 * finds the primary record already current. That used to show "Previous session
 * ended without a clean save" — a false alarm right after a save, which teaches
 * people to dismiss the banner that matters when work really is at risk.
 *
 * `isRecoveryWorthAnnouncing` is the decision, kept pure so it is testable
 * without a browser.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert");
const root = path.resolve(__dirname, "..");
// Compiled inside the repo so the emitted modules resolve this project's
// node_modules (journal-recovery reaches store.ts -> project-file.ts -> zod).
const out = fs.mkdtempSync(path.join(root, ".tmp-recovery-banner-"));
execSync(`npx tsc src/modules/projects/recovery-notice.ts --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`, { cwd: root, stdio: "inherit" });
// The repo is "type": "module"; the emitted CommonJS needs its own scope marker.
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
const find = (dir, name) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { const n = find(f, name); if (n) return n; } else if (e.name === name) return f; } };
const mod = require(find(out, "recovery-notice.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const base = {
  projectId: "p1", at: 1, status: "full",
  appliedSeqs: [1], lastAppliedSeq: 1,
  stoppedAtSeq: null, stoppedReason: null,
  snapshotCorrupt: false, seqGaps: [],
  quarantined: [], unreplayed: [],
  primaryState: "current", primaryUpdatedAt: 1,
  journalAbsent: false, restored: false, restoredFrom: "primary",
  suppressReopen: false,
};

t("a replay that changed nothing is not announced (the false alarm after a clean save)", () => {
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base }), false);
});

t("a replay that restored the document is announced", () => {
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, restored: true, restoredFrom: "journal", primaryState: "behind" }), true);
});

t("quarantined, unreplayed or gapped entries are announced, because work was set aside", () => {
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, quarantined: [{ seq: 2, kind: "edit", reason: "bad" }] }), true);
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, unreplayed: [{ seq: 3, kind: "edit", reason: "unknown" }] }), true);
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, seqGaps: [2] }), true);
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, snapshotCorrupt: true }), true);
});

t("a deleted project and a failed recovery are announced", () => {
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, status: "deleted", suppressReopen: true }), true);
  assert.strictEqual(mod.isRecoveryWorthAnnouncing({ ...base, error: "restore write failed" }), true);
});

fs.rmSync(out, { recursive: true, force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
