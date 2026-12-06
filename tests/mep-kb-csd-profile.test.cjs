const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-kb-csd-profile-"));
try {
  const files = ["csd-packing.ts", "kb-csd-rules.ts", "kb-csd-profile.ts"].map((name) => path.join(root, "src/modules/mep", name));
  execSync(
    "npx tsc " + files.map((f) => '"' + f + '"').join(" ") +
      ' --outDir "' + out + '" --rootDir "' + path.join(root, "src/modules/mep") +
      '" --module commonjs --target es2020 --strict --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const store = require(path.join(out, "kb-csd-profile.js"));
  const { compileKbCsdRules } = require(path.join(out, "kb-csd-rules.js"));

  let pass = 0;
  const test = (name, fn) => { fn(); pass++; console.log("PASS " + name); };

  const blank = () => store.createKbCsdProfile({ id: "project-csd", name: "Project CSD rules", jurisdiction: "project-defined" });
  const draft = (id, extra = {}) => ({
    id,
    title: "Duct to pipe clearance",
    kind: "pair-clearance",
    systems: ["supply-air", "chilled-water"],
    value: 0.05,
    approval: "draft",
    source: { kind: "project-specification", documentId: "MEP-STD-001", clause: "5.2", revision: "A" },
    ...extra,
  });

  test("a new profile is valid, empty and ships no clearance", () => {
    const profile = blank();
    assert.equal(profile.rules.length, 0);
    assert.equal(profile.jurisdiction, "project-defined");
    const stats = store.kbCsdProfileStats(profile);
    assert.deepEqual([stats.total, stats.approved, stats.draft], [0, 0, 0]);
  });

  test("a rule with no provenance is refused and the profile is untouched", () => {
    const before = blank();
    const r = store.addKbCsdRule(before, draft("r1", { source: { kind: "standard", documentId: "", clause: "" } }));
    assert.equal(r.applied, false);
    assert.equal(r.profile, before);
    assert.ok(r.diagnostics.some((d) => d.code === "RULE_PROVENANCE_MISSING"));
  });

  test("a valid draft rule is stored but contributes nothing until approved", () => {
    const r = store.addKbCsdRule(blank(), draft("r1"));
    assert.equal(r.applied, true);
    const stats = store.kbCsdProfileStats(r.profile);
    assert.deepEqual([stats.total, stats.approved, stats.draft], [1, 0, 1]);
  });

  test("duplicate rule ids are refused", () => {
    const first = store.addKbCsdRule(blank(), draft("r1"));
    const second = store.addKbCsdRule(first.profile, draft("r1", { value: 0.2 }));
    assert.equal(second.applied, false);
    assert.ok(second.diagnostics.some((d) => d.code === "RULE_ID_DUPLICATE"));
  });

  test("approval without an approver or a date is refused", () => {
    const added = store.addKbCsdRule(blank(), draft("r1")).profile;
    const noName = store.approveKbCsdRule(added, "r1", { approvedBy: "  ", approvedAt: "2026-06-01" });
    assert.equal(noName.applied, false);
    assert.ok(noName.diagnostics.some((d) => d.code === "APPROVER_MISSING"));
    const noDate = store.approveKbCsdRule(added, "r1", { approvedBy: "BIM Lead", approvedAt: "June" });
    assert.equal(noDate.applied, false);
    assert.ok(noDate.diagnostics.some((d) => d.code === "APPROVAL_DATE_INVALID"));
  });

  test("approval records the approver and the date, and the rule then counts as approved", () => {
    const added = store.addKbCsdRule(blank(), draft("r1")).profile;
    const approved = store.approveKbCsdRule(added, "r1", { approvedBy: " BIM Lead ", approvedAt: "2026-06-01" });
    assert.equal(approved.applied, true);
    const rule = approved.profile.rules[0];
    assert.equal(rule.approval, "approved");
    assert.equal(rule.approvedBy, "BIM Lead");
    assert.equal(rule.approvedAt, "2026-06-01");
    assert.equal(store.kbCsdProfileStats(approved.profile).approved, 1);
  });

  test("a rule with no document/clause cannot be approved even with an approver", () => {
    const bare = store.addKbCsdRule(blank(), draft("r1", { source: { kind: "engineering-decision", documentId: "DEC-7", clause: "" } }));
    assert.equal(bare.applied, false);
  });

  test("revoking an approved rule returns it to draft", () => {
    const added = store.addKbCsdRule(blank(), draft("r1")).profile;
    const approved = store.approveKbCsdRule(added, "r1", { approvedBy: "BIM Lead", approvedAt: "2026-06-01" }).profile;
    const revoked = store.revokeKbCsdRule(approved, "r1");
    assert.equal(revoked.applied, true);
    assert.equal(revoked.profile.rules[0].approval, "draft");
    assert.equal(store.kbCsdProfileStats(revoked.profile).approved, 0);
  });

  test("removing a rule drops it, and an unknown id is refused", () => {
    const added = store.addKbCsdRule(blank(), draft("r1")).profile;
    const removed = store.removeKbCsdRule(added, "r1");
    assert.equal(removed.profile.rules.length, 0);
    assert.equal(store.removeKbCsdRule(added, "nope").profile.rules.length, 1);
    assert.equal(store.updateKbCsdRule(added, "nope", { value: 0.1 }).applied, false);
  });

  test("the revision can be bumped but not blanked", () => {
    const bumped = store.bumpKbCsdProfileRevision(blank(), "02");
    assert.equal(bumped.profile.revision, "02");
    assert.equal(store.bumpKbCsdProfileRevision(blank(), " ").applied, false);
  });

  test("import refuses broken JSON and never repairs a bad rule", () => {
    const garbage = store.parseKbCsdProfile("{not json");
    assert.equal(garbage.profile, null);
    assert.ok(garbage.diagnostics.some((d) => d.code === "PROFILE_JSON_INVALID"));

    const badRule = blank();
    badRule.rules = [draft("r1", { value: -1 })];
    const parsedBad = store.parseKbCsdProfile(JSON.stringify(badRule));
    assert.equal(parsedBad.profile, null);
    assert.ok(parsedBad.diagnostics.some((d) => d.code === "RULE_CLEARANCE_INVALID"));

    const good = store.addKbCsdRule(blank(), draft("r1")).profile;
    const roundTrip = store.parseKbCsdProfile(store.serializeKbCsdProfile(good));
    assert.ok(roundTrip.profile);
    assert.equal(roundTrip.profile.rules[0].value, 0.05);
  });

  test("an approved pair clearance from the store reaches the solver", () => {
    const added = store.addKbCsdRule(blank(), draft("r1")).profile;
    const approved = store.approveKbCsdRule(added, "r1", { approvedBy: "BIM Lead", approvedAt: "2026-06-01" }).profile;
    const items = [
      { id: "duct-1", system: "supply-air", width: 0.8, height: 0.4 },
      { id: "pipe-1", system: "chilled-water", width: 0.15, height: 0.15 },
    ];
    const compiled = compileKbCsdRules({
      profile: approved,
      context: { discipline: "MEP", effectiveDate: "2026-06-01" },
      boundary: { width: 4, height: 3 },
      items,
    });
    assert.equal(compiled.valid, true);
    assert.deepEqual(compiled.appliedRuleIds, ["r1"]);
    assert.equal(compiled.items[0].pairClearances["pipe-1"], 0.05);

    const asDraft = compileKbCsdRules({
      profile: added,
      context: { discipline: "MEP", effectiveDate: "2026-06-01" },
      boundary: { width: 4, height: 3 },
      items,
    });
    assert.deepEqual(asDraft.appliedRuleIds, []);
    assert.equal(asDraft.items[0].pairClearances["pipe-1"], undefined);
  });

  console.log("\n" + pass + " passed, 0 failed");
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
