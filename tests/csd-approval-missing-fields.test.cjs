/* Approval reports everything it is missing, in one answer.
 *
 * Approving a CSD rule is the moment a clearance becomes load-bearing, so it
 * needs the approver, the date and the rule's provenance. The store already
 * collected all three problems at once; the panel's Add path, however, said only
 * "Rule added as a draft" when the approval fields were blank, so a first-time
 * user learned what was missing one field at a time by clicking Approve.
 *
 * Run: `node tests/csd-approval-missing-fields.test.cjs`
 */
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-csd-approval-"));
try {
  execSync(
    'npx tsc src/modules/mep/kb-csd-profile.ts --outDir "' + out +
      '" --rootDir src --module commonjs --target es2020 --strict --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const find = (d, n) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
    }
  };
  const m = require(find(out, "kb-csd-profile.js"));

  const profile = () => ({
    schemaVersion: 1,
    id: "p1", name: "Project CSD rules", jurisdiction: "project-defined", revision: "01",
    rules: [{
      id: "r1", title: "supply-air to return-air clearance", kind: "pair-clearance",
      systems: ["supply-air", "return-air"], value: 0.2, approval: "draft",
      source: { kind: "project-specification", documentId: "MEP-STD-001", clause: "5.2", revision: "A" },
    }],
  });

  test("both missing approval fields come back together", () => {
    const r = m.approveKbCsdRule(profile(), "r1", { approvedBy: "", approvedAt: "" });
    assert.equal(r.applied, false, "refused");
    const codes = r.diagnostics.filter((d) => d.severity === "error").map((d) => d.code).sort();
    assert.deepEqual(codes, ["APPROVAL_DATE_INVALID", "APPROVER_MISSING"], `got ${codes.join(", ")}`);
    const joined = r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message).join(" ");
    assert.ok(/approver's name/.test(joined) && /ISO approval date/.test(joined), "both are named in the message");
  });

  test("a missing provenance is reported in the same answer", () => {
    const p = profile();
    p.rules[0].source = { kind: "project-specification" };
    const r = m.approveKbCsdRule(p, "r1", { approvedBy: "", approvedAt: "" });
    const codes = r.diagnostics.filter((d) => d.severity === "error").map((d) => d.code).sort();
    assert.deepEqual(codes, ["APPROVAL_DATE_INVALID", "APPROVER_MISSING", "RULE_PROVENANCE_MISSING"], `got ${codes.join(", ")}`);
  });

  test("a complete approval goes through", () => {
    const r = m.approveKbCsdRule(profile(), "r1", { approvedBy: "Eng. Abdelrahem", approvedAt: "2026-12-30" });
    assert.equal(r.applied, true, "applied");
    const rule = r.profile.rules.find((x) => x.id === "r1");
    assert.equal(rule.approval, "approved");
    assert.equal(rule.approvedBy, "Eng. Abdelrahem");
    assert.equal(rule.approvedAt, "2026-12-30");
  });

  test("the Add path names the missing approval fields in one message", () => {
    const src = fs.readFileSync(path.join(root, "src/features/kb-csd-rules-panel.ts"), "utf8");
    assert.ok(/Approving it still needs/.test(src), "the panel says what approval still needs");
    assert.ok(/the approver's name/.test(src) && /an ISO approval date/.test(src), "and names both fields");
    assert.ok(/missing\.join\(" and "\)/.test(src), "in one message, not one at a time");
  });
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

console.log(`\n${passed} passed`);
