/**
 * tests/ifc-split-progress.test.cjs
 *
 * Progress reporting for the in-browser IFC split path. Two things are
 * checked, both against the real modules:
 *
 *   1. `describeSplitProgress` maps every splitter phase onto a monotone
 *      overall bar. Before this mapping existed the importer forwarded only
 *      "indexing", so a large model sat at "indexing entities… 100%" through
 *      the whole assembly and relationship pass — indistinguishable from a
 *      hung conversion (measured on the live site: >5 min of no change on a
 *      150 MB / 80,000-product IFC).
 *   2. The splitter really does report the relationship pass, and the mapped
 *      bar never goes backwards while a real file is split through the Blob
 *      source (the path the browser takes).
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "ifcprogress-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");
execSync(
  `npx tsc src/features/ifc-split-progress.ts src/modules/ifc-semantics/ifc-splitter.ts ` +
    `src/modules/ifc-semantics/step-reader.ts --outDir ${out} --module commonjs --target es2020 ` +
    `--skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "inherit" },
);
const found = (name) => {
  const hit = fs.readdirSync(out, { recursive: true, withFileTypes: true }).filter((d) => d.isFile() && d.name === name);
  return require(path.join(hit[0].parentPath || out, name));
};
const { describeSplitProgress } = found("ifc-split-progress.js");
const splitter = found("ifc-splitter.js");

let pass = 0, fail = 0;
const jobs = [];
const t = (n, f) => {
  jobs.push((async () => {
    try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
  })());
};

t("indexing maps inside its own band and keeps its label", () => {
  const a = describeSplitProgress({ frac: 0, phase: "indexing" }, 0, 4);
  const b = describeSplitProgress({ frac: 0.5, phase: "indexing" }, 0, 4);
  const c = describeSplitProgress({ frac: 1, phase: "indexing" }, 0, 4);
  assert.strictEqual(a.pct, 8);
  assert.strictEqual(b.pct, 14);
  assert.strictEqual(c.pct, 20);
  assert.strictEqual(b.label, "indexing entities… 50%");
});

t("part assembly holds the bar and shows the part number", () => {
  const a = describeSplitProgress({ frac: 0, phase: "assembling parts" }, 0, 4);
  const b = describeSplitProgress({ frac: 0.7, phase: "assembling part 3" }, 0, 4);
  assert.strictEqual(a.pct, 20);
  assert.strictEqual(b.pct, 20);
  assert.strictEqual(b.label, "assembling part 3");
});

t("the relationship pass reports its own moving percentage", () => {
  const a = describeSplitProgress({ frac: 0, phase: "relationships" }, 0, 4);
  const b = describeSplitProgress({ frac: 0.5, phase: "relationships" }, 0, 4);
  const c = describeSplitProgress({ frac: 1, phase: "relationships" }, 0, 4);
  assert.deepStrictEqual([a.pct, b.pct, c.pct], [20, 25, 30]);
  assert.match(b.label, /relationships… 50%/);
});

t("part-ready events land in the conversion band, capped below 100", () => {
  const a = describeSplitProgress({ frac: 0.5, phase: "part 1/2 ready" }, 0, 2);
  const b = describeSplitProgress({ frac: 1, phase: "part 2/2 ready" }, 1, 2);
  assert.strictEqual(a.pct, 30);
  assert.strictEqual(b.pct, 64);
  assert.ok(b.pct <= 98, "mapping must never claim completion");
});

t("a whole simulated split never moves the bar backwards", () => {
  const events = [];
  for (let i = 0; i <= 4; i++) events.push({ frac: i / 4, phase: "indexing" });
  events.push({ frac: 0, phase: "assembling parts" });
  events.push({ frac: 0.3, phase: "assembling part 1" });
  events.push({ frac: 0.9, phase: "assembling part 2" });
  for (let i = 0; i <= 4; i++) events.push({ frac: i / 4, phase: "relationships" });
  let converted = 0;
  for (let n = 1; n <= 3; n++) {
    events.push({ frac: n / 3, phase: `part ${n}/3 ready` });
    converted = n;
  }
  let last = -1;
  for (const e of events) {
    const { pct, label } = describeSplitProgress(e, converted, 3);
    assert.ok(Number.isFinite(pct) && pct >= 0 && pct <= 98, `pct out of range: ${pct} (${label})`);
    assert.ok(pct >= last, `bar went backwards: ${last} -> ${pct} at "${label}"`);
    last = pct;
  }
  // The final part is reported ready before it is converted, so the bar tops
  // out inside the conversion band; 100 is only reported when the split ends.
  assert.ok(last >= 60 && last <= 98, `expected the bar to end high in the band, got ${last}`);
});

t("a real file split through the Blob source reports relationships, monotonically", async () => {
  const fixture = path.join(root, "tests/fixtures/ifc-corpus/third-party/duplex-mep.ifc");
  const buf = fs.readFileSync(fixture);
  const blob = new Blob([buf]);
  const phases = new Set();
  let converted = 0, last = -1, steps = 0;
  let parts = 0;
  for await (const part of splitter.splitIfcParts(splitter.blobSource(blob), {
    partMB: 4,
    baseName: "duplex",
    onProgress: (p) => {
      phases.add(p.phase === "indexing" ? "indexing" : p.phase.startsWith("assembling") ? "assembling" : p.phase === "relationships" ? "relationships" : "ready");
      const { pct, label } = describeSplitProgress(p, converted, 4);
      assert.ok(pct >= last, `bar went backwards on a real file: ${last} -> ${pct} at "${label}"`);
      last = pct;
      steps++;
    },
  })) {
    parts++;
    converted = parts;
    assert.ok(part.bytes.length > 0);
  }
  assert.ok(parts >= 2, `expected the file to split into several parts, got ${parts}`);
  assert.ok(phases.has("relationships"), "the relationship pass must report progress");
  assert.ok(steps > 5, `expected several progress events, got ${steps}`);
  assert.ok(last <= 98, "mapping must never claim completion");
});

(async () => {
  await Promise.all(jobs);
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
