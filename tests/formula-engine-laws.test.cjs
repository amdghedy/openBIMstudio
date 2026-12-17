/**
 * Formula engine laws (roadmap Phase 2, unified family/parameter engine).
 * Complements formula-engine.test.cjs (goldens and cases). Seeded random
 * parameter graphs (DAGs of + - * over earlier parameters and constants):
 *   oracle       values equal an independent JS evaluation of the same graph
 *   order        shuffling the declaration order changes nothing
 *   idempotent   feeding the computed values back in as seeds gives the same values
 *   dependents   dependentsOf(p) equals the transitive closure computed by the oracle
 *   cycle        a cycle is reported as an error, and parameters outside it still evaluate
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "fel-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/modules/families/formula-engine.ts src/modules/families/safe-expr.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === "formula-engine.js");
const eng = require(path.join(found[0].parentPath || found[0].path || out, "formula-engine.js"));
const { isWired } = require("../scripts/ci-battery-rules.cjs");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
let seed = 1357911;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = int(0, i); [r[i], r[j]] = [r[j], r[i]]; } return r; };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

// Graph: first k params are plain numbers; the rest are formulas over earlier ones.
function graph() {
  const n = int(4, 14), plain = int(1, 3);
  const params = [];
  for (let i = 0; i < n; i++) {
    const name = `P${i}`;
    if (i < plain) { params.push({ name, value: int(1, 9), deps: [], expr: null }); continue; }
    const a = int(0, i - 1), b = int(0, i - 1), c = int(1, 5);
    const op1 = ["+", "-", "*"][int(0, 2)], op2 = ["+", "-", "*"][int(0, 2)];
    params.push({ name, value: null, deps: [...new Set([`P${a}`, `P${b}`])], expr: `P${a} ${op1} P${b} ${op2} ${c}`, a, b, c, op1, op2 });
  }
  const val = [];
  for (const p of params) {
    if (p.expr == null) { val.push(p.value); continue; }
    const ap = (x, op, y) => (op === "+" ? x + y : op === "-" ? x - y : x * y);
    // Left to right with * binding tighter, as in normal arithmetic.
    let r;
    if (p.op2 === "*" && p.op1 !== "*") r = ap(val[p.a], p.op1, val[p.b] * p.c);
    else r = ap(ap(val[p.a], p.op1, val[p.b]), p.op2, p.c);
    val.push(r);
  }
  const decls = params.map((p) => ({ name: p.name, type: "number", scope: "type", default: p.value ?? 0, ...(p.expr ? { formula: p.expr } : {}) }));
  const seeds = {};
  for (const p of params) if (p.expr == null) seeds[p.name] = p.value;
  return { params, val, decls, seeds };
}

t("values match an independent oracle", () => {
  for (let k = 0; k < 60; k++) {
    const g = graph();
    const r = eng.evaluateParameters(g.decls, { ...g.seeds });
    assert.strictEqual(r.errors.length, 0, JSON.stringify(r.errors));
    g.params.forEach((p, i) => assert.ok(near(r.values[p.name], g.val[i]), `${p.name}: ${r.values[p.name]} vs ${g.val[i]} (${p.expr})`));
  }
});

t("declaration order does not change the result", () => {
  for (let k = 0; k < 60; k++) {
    const g = graph();
    const a = eng.evaluateParameters(g.decls, { ...g.seeds });
    const b = eng.evaluateParameters(shuffle(g.decls), { ...g.seeds });
    for (const p of g.params) assert.ok(near(a.values[p.name], b.values[p.name]), p.name);
    assert.strictEqual(b.errors.length, 0);
  }
});

t("re-evaluating with computed values as seeds is idempotent", () => {
  for (let k = 0; k < 40; k++) {
    const g = graph();
    const a = eng.evaluateParameters(g.decls, { ...g.seeds });
    const b = eng.evaluateParameters(g.decls, { ...a.values });
    for (const p of g.params) assert.ok(near(a.values[p.name], b.values[p.name]), p.name);
  }
});

t("dependentsOf equals the transitive closure", () => {
  for (let k = 0; k < 60; k++) {
    const g = graph();
    for (const p of g.params) {
      const expect = new Set();
      const walk = (n) => { for (const q of g.params) if (q.deps.includes(n) && !expect.has(q.name)) { expect.add(q.name); walk(q.name); } };
      walk(p.name);
      assert.deepStrictEqual(eng.dependentsOf(g.decls, p.name).sort(), [...expect].sort(), p.name);
    }
  }
});

t("a cycle is an error and unrelated parameters still evaluate", () => {
  for (let k = 0; k < 30; k++) {
    const g = graph();
    const decls = g.decls.concat([
      { name: "CycA", type: "number", scope: "type", default: 0, formula: "CycB + 1" },
      { name: "CycB", type: "number", scope: "type", default: 0, formula: "CycA + 1" },
    ]);
    const r = eng.evaluateParameters(shuffle(decls), { ...g.seeds });
    assert.ok(r.errors.some((e) => e.parameter === "CycA" || e.parameter === "CycB"), "cycle must be reported");
    g.params.forEach((p, i) => assert.ok(near(r.values[p.name], g.val[i]), `${p.name} outside the cycle`));
  }
});

t("test registered in package.json and CI manifest", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.strictEqual(pkg.scripts["test:formula-engine-laws"], "node tests/formula-engine-laws.test.cjs");
  const manifest = fs.readFileSync(path.join(root, "scripts/ci-unit-tests.mjs"), "utf8");
  assert.ok(isWired("test:formula-engine-laws"), "CI manifest must run this suite");
});

console.log(`formula-engine-laws: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
