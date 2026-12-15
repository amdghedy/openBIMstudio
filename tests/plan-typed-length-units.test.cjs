/*
 * Typed points and typed lengths in the plan workspace honour the project unit.
 * An Imperial project must accept 8' at the second point, and the prompt has to
 * name the unit it is asking in. The parser stays backward compatible: without a
 * unit-aware parser a bare number is still a plain number.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");

const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "planlen-"));
execSync(
  `npx tsc src/modules/plan/plan-commands.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; }
    else if (f.name === n) return p;
  }
};
const P = require(find(out, "plan-commands.js"));
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

/**
 * Feet and inches to metres, the way the units module parses them in an
 * Imperial project: a bare number is feet, "8'" is feet, `5'-6"` adds inches.
 */
const ftIn = (s) => {
  const raw = s.trim();
  const bare = /^-?\d+(?:\.\d+)?$/.exec(raw);
  if (bare) return Number(raw) * 0.3048;
  const m = /^(-?\d+(?:\.\d+)?)\s*'\s*(?:-\s*)?(?:(\d+(?:\.\d+)?)\s*")?$/.exec(raw);
  if (!m) return null;
  return Number(m[1]) * 0.3048 + Number(m[2] ?? 0) * 0.0254;
};

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("without a parser a bare number is still a plain distance", () => {
  const e = P.parsePointEntry("5000", { x: 0, z: 0 });
  assert.strictEqual(e.kind, "distance");
  assert.strictEqual(e.value, 5000);
});

t("an Imperial parser turns 8' into metres at the second point", () => {
  const e = P.parsePointEntry("8'", { x: 0, z: 0 }, ftIn);
  assert.strictEqual(e.kind, "distance");
  assert.ok(Math.abs(e.value - 2.4384) < 1e-9, `got ${e.value}`);
});

t("feet-inches text is accepted as a length", () => {
  const e = P.parsePointEntry(`5'-6"`, { x: 0, z: 0 }, ftIn);
  assert.strictEqual(e.kind, "distance");
  assert.ok(Math.abs(e.value - 1.6764) < 1e-9, `got ${e.value}`);
});

t("absolute typed points go through the parser too", () => {
  const e = P.parsePointEntry("10',20'", null, ftIn);
  assert.strictEqual(e.kind, "point");
  assert.ok(Math.abs(e.x - 3.048) < 1e-9 && Math.abs(e.z - 6.096) < 1e-9, JSON.stringify(e));
});

t("relative typed points go through the parser too", () => {
  const e = P.parsePointEntry("@10',0", { x: 1, z: 2 }, ftIn);
  assert.strictEqual(e.kind, "point");
  assert.ok(Math.abs(e.x - 4.048) < 1e-9 && Math.abs(e.z - 2) < 1e-9, JSON.stringify(e));
});

t("a rejected number yields no entry instead of a NaN point", () => {
  assert.strictEqual(P.parsePointEntry("8furlong", { x: 0, z: 0 }, ftIn), null);
  assert.strictEqual(P.parsePointEntry("8',x", { x: 0, z: 0 }, ftIn), null);
});

t("the plan workspace wires the unit-aware parser and names the unit", () => {
  const plan = read("src/features/plan-view-panel.ts");
  assert.ok(plan.includes("parsePointEntry(text, last, (raw) => units.parseLength(raw))"),
    "the typed point entry is not unit-aware");
  assert.ok(/const rl = units\.parseLength\(text\)/.test(plan), "the fillet radius is not unit-aware");
  assert.ok(/const len = units\.parseLength\(text\)/.test(plan), "the typed distance is not unit-aware");
  assert.ok(/units\.parseLength\(planTypedLength\)/.test(plan), "the digits entry is not unit-aware");
  assert.ok(plan.includes("${units.lengthUnitSuffix()}"),
    "the prompt does not name the project's length unit");
  assert.ok(plan.includes("units.formatLength(p.x, { precision: 3 })"),
    "the start point is not shown in the project unit");
});

t("the digits entry accepts feet and inches characters", () => {
  const math = read("src/features/plan-draw-math.ts");
  const m = /return \/\^\[([^\]]+)\]\$\/i\.test\(key\)/.exec(math);
  assert.ok(m, "isLengthChar no longer reads as a character class");
  for (const ch of ["'", '"', "f", "t", "i", "n", "-"]) {
    assert.ok(m[1].includes(ch), `isLengthChar rejects ${ch}`);
  }
});

t("a plain number still starts a length entry", () => {
  const plan = read("src/features/plan-view-panel.ts");
  assert.ok(/const startsEntry = \/\^\[0-9\.\,]\$\//.test(plan), "the digits entry no longer starts on a digit");
});

console.log(`plan-typed-length-units: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
