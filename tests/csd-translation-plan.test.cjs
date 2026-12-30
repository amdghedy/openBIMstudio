/**
 * tests/csd-translation-plan.test.cjs
 *
 * A CSD move must land as one plain translation per run and per fitting that
 * rides on it.
 *
 * The apply used to hand each run's shift to transformElements with `follow`,
 * which re-aims elbows and carries neighbouring ends. On runs joined by
 * fittings - what the router creates - that moved the runs again after the
 * translation: a previewed 0.05 m rise landed as 0.10 m and a straight 12 m run
 * came out with its ends 0.45 m apart across the section. csdTranslationPlan
 * decides the whole set up front so nothing is left to re-derive.
 */
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-csd-translate-"));
try {
  execSync(
    'npx tsc src/modules/mep/csd-translate.ts --outDir "' + out +
      '" --rootDir src/modules/mep --module commonjs --target es2020 --strict --skipLibCheck',
    { cwd: root, stdio: "pipe" },
  );
  const { csdTranslationPlan } = require(path.join(out, "csd-translate.js"));

  const run = (id, start, end, type = "duct") => ({ id, type, params: { start, end, elevation: 2.75 } });
  const fitting = (id, point) => ({ id, type: "fitting", params: { point, elevation: 2.75 } });

  test("a lone run translates alone", () => {
    const plan = csdTranslationPlan([{ id: "a", dx: 0, dz: 0.03, dy: 0.05 }], [run("a", [0, 0], [12, 0])]);
    assert.deepEqual(plan, [{ id: "a", dx: 0, dz: 0.03, dy: 0.05 }]);
  });

  test("a fitting on the moved run travels with it, same delta", () => {
    const els = [run("a", [0, 0], [12, 0]), fitting("f1", [12, 0])];
    const plan = csdTranslationPlan([{ id: "a", dx: 0, dz: 0.45, dy: 0.05 }], els);
    assert.deepEqual(plan.find((m) => m.id === "f1"), { id: "f1", dx: 0, dz: 0.45, dy: 0.05 });
  });

  test("a fitting nowhere near the run stays put", () => {
    const els = [run("a", [0, 0], [12, 0]), fitting("far", [12, 4])];
    const plan = csdTranslationPlan([{ id: "a", dx: 0, dz: 0.45, dy: 0.05 }], els);
    assert.equal(plan.find((m) => m.id === "far"), undefined);
  });

  test("the other run in the section keeps its own move, not the neighbour's", () => {
    const els = [run("a", [0, 0], [12, 0]), run("b", [0, 0.5], [12, 0.5]), fitting("f1", [12, 0])];
    const plan = csdTranslationPlan(
      [{ id: "a", dx: 0, dz: 0.03, dy: 0.05 }, { id: "b", dx: 0, dz: 0.45, dy: 0.05 }],
      els,
    );
    assert.deepEqual(plan.filter((m) => m.id === "a" || m.id === "b"), [
      { id: "a", dx: 0, dz: 0.03, dy: 0.05 },
      { id: "b", dx: 0, dz: 0.45, dy: 0.05 },
    ]);
    assert.deepEqual(plan.find((m) => m.id === "f1"), { id: "f1", dx: 0, dz: 0.03, dy: 0.05 }, "the fitting takes the run it sits on");
  });

  test("a move naming an element that is not there is ignored", () => {
    const plan = csdTranslationPlan([{ id: "ghost", dx: 0, dz: 1, dy: 0 }], [run("a", [0, 0], [12, 0])]);
    assert.deepEqual(plan, []);
  });
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

const panel = fs.readFileSync(path.join(root, "src/features/mep-csd-panel.ts"), "utf8");

test("the panel applies the plan, not a follow pass", () => {
  const body = panel.slice(panel.indexOf("export async function applyCsdMoves("));
  const fn = body.slice(0, body.indexOf("export interface CsdRuleUse"));
  assert.ok(fn.includes("csdTranslationPlan("), "the apply builds the plan first");
  assert.ok(!fn.includes("}, { dx: mv.dx"), "and passes no follow delta for the machinery to re-derive");
  assert.ok(fn.includes("if (Array.isArray(p.point))"), "a fitting's own point is translated too");
});

console.log(`\ncsd-translation-plan: ${passed} passed`);
