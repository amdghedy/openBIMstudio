/**
 * tests/mep-csd-run-system.test.cjs
 *
 * A CSD rule that names systems can only reach a run that knows its system.
 *
 * The packer compiled rules against items whose system fell back to the
 * element type (`run.system || run.type`): "duct" where the rule said
 * "supply-air", so every approved system-scoped clearance matched nothing and
 * the panel quietly packed at the typed default. Auto-routed runs carried no
 * system at all - the router placed them with an empty properties bag.
 *
 * Two halves, both pinned here:
 *  - compileKbCsdRules matches a pair-clearance rule only when the item names
 *    the system the rule names (behavioural, compiled from source);
 *  - the route records the system on the run it places, and the panel no
 *    longer substitutes the element type for a missing system, saying so
 *    instead (source-level, the house pattern for panel code).
 */
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-csd-run-system-"));
try {
  const files = ["csd-packing.ts", "kb-csd-rules.ts", "kb-csd-profile.ts"].map((n) => path.join(root, "src/modules/mep", n));
  execSync(
    "npx tsc " + files.map((f) => '"' + f + '"').join(" ") +
      ' --outDir "' + out + '" --rootDir "' + path.join(root, "src/modules/mep") +
      '" --module commonjs --target es2020 --strict --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const { compileKbCsdRules } = require(path.join(out, "kb-csd-rules.js"));

  const profile = {
    schemaVersion: 1,
    id: "project-csd",
    name: "Project CSD rules",
    revision: "A",
    jurisdiction: "project-defined",
    rules: [{
      id: "r1",
      title: "supply to return clearance",
      kind: "pair-clearance",
      systems: ["supply-air", "return-air"],
      value: 0.2,
      approval: "approved",
      approvedBy: "Eng. Abdelrahem",
      approvedAt: "2026-12-30",
      source: { kind: "project-specification", documentId: "SPEC-M-001", clause: "3.4.1", revision: "A" },
    }],
  };
  const compile = (systems) => compileKbCsdRules({
    profile,
    context: { discipline: "MEP", effectiveDate: "2026-12-30" },
    boundary: { width: 2, height: 2 },
    items: systems.map((system, i) => ({ id: `run-${i}`, system, width: 0.35, height: 0.35 })),
  });

  test("an anonymous run matches no system-scoped rule", () => {
    const c = compile(["", ""]);
    assert.equal(c.appliedRuleIds.length, 0, "no rule is applied to runs without a system");
    const values = c.items.flatMap((it) => Object.values(it.pairClearances ?? {}));
    assert.equal(values.length, 0, "no pair clearance reaches an anonymous run");
  });

  test("the same rule applies once the runs carry their systems", () => {
    const c = compile(["supply-air", "return-air"]);
    assert.deepEqual(c.appliedRuleIds, ["r1"], "the approved rule applies");
    const values = c.items.flatMap((it) => Object.values(it.pairClearances ?? {}));
    assert.ok(values.includes(0.2), "the rule's 0.200 m clearance reaches the runs");
  });

  test("an element type is not a system", () => {
    const c = compile(["duct", "duct"]);
    assert.equal(c.appliedRuleIds.length, 0, "naming the element type does not satisfy a system rule");
  });
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

const fab = read("src/features/mep-fabrication.ts");
const panel = read("src/features/mep-csd-panel.ts");

test("the router records the system on the run it places", () => {
  const body = fab.slice(fab.indexOf("export async function placeRouteResult("));
  assert.ok(/\{ system: result\.system \}/.test(body), "placeRouteResult passes the system to addLinearElement");
});

test("the panel no longer substitutes the element type for a missing system", () => {
  assert.ok(!panel.includes("system: run.system || run.type"), "the type fallback is gone");
  assert.ok(panel.includes('system: String(run.system ?? "").trim()'), "the run's own system is used, empty when absent");
  assert.ok(panel.includes("run(s) carry no system"), "and the panel says so instead of packing silently");
});

console.log(`\nmep-csd-run-system: ${passed} passed`);
