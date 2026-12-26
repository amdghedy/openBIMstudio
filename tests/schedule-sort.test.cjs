/**
 * Schedule sort policy unit tests — pure module
 * src/modules/schedules/schedule-sort.ts (house pattern: compile the
 * module with tsc and require it), plus source assertions locking the
 * panel/generator wiring.
 *
 * Regression locked here (Batch 0b fix 3): the schedules panel's column
 * headers flipped a module-local sortKey/sortDir and re-rendered the same
 * rows in the same order — the arrow moved, the data didn't. Sorting now
 * lives in the definition: the header click writes sortKeys/sortBy,
 * autosaves a saved schedule (sheets re-run the stored definition) and
 * regenerates; the generator sorts pre-grouping, orders a grouping
 * level's buckets by the sort direction when the sort key names that
 * level, and evaluates formula columns before sorting so they can be
 * sorted by at all.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "schedsort-"));
execSync(
  `npx tsc src/modules/schedules/schedule-sort.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { stdio: "inherit" },
);
const m = require(path.join(out, "schedule-sort.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const rows = (...vals) => vals.map((v, i) => ({ id: i, values: v }));
const ids = (rs) => rs.map((r) => r.id);
const col = (rs, key) => rs.map((r) => r.values[key]);

// ── numbers ──────────────────────────────────────────────────────────────
t("numbers sort numerically ascending", () => {
  const rs = rows({ area: 10 }, { area: 2 }, { area: 100 }, { area: -5 });
  m.sortScheduleRows(rs, [{ key: "area", dir: "asc" }]);
  assert.deepStrictEqual(col(rs, "area"), [-5, 2, 10, 100]);
});

t("numbers sort numerically descending", () => {
  const rs = rows({ area: 10 }, { area: 2 }, { area: 100 }, { area: -5 });
  m.sortScheduleRows(rs, [{ key: "area", dir: "desc" }]);
  assert.deepStrictEqual(col(rs, "area"), [100, 10, 2, -5]);
});

// ── strings: numeric collation ───────────────────────────────────────────
t("marks use numeric collation: D2 < D10 (not lexicographic)", () => {
  const rs = rows({ mark: "D10" }, { mark: "D2" }, { mark: "D1" }, { mark: "D20" });
  m.sortScheduleRows(rs, [{ key: "mark", dir: "asc" }]);
  assert.deepStrictEqual(col(rs, "mark"), ["D1", "D2", "D10", "D20"]);
  m.sortScheduleRows(rs, [{ key: "mark", dir: "desc" }]);
  assert.deepStrictEqual(col(rs, "mark"), ["D20", "D10", "D2", "D1"]);
});

t("text comparison ignores case", () => {
  assert.strictEqual(m.compareSortValues("door", "DOOR", "asc"), 0);
  assert.ok(m.compareSortValues("apple", "Banana", "asc") < 0);
});

// ── empties: null / "" / missing ─────────────────────────────────────────
t("null and \"\" sort last ascending, first descending", () => {
  const mk = () => rows(
    { level: "Level 2" }, { level: null }, { level: "Level 1" }, { level: "" }, {},
  );
  const asc = mk();
  m.sortScheduleRows(asc, [{ key: "level", dir: "asc" }]);
  assert.deepStrictEqual(ids(asc).slice(0, 2), [2, 0]);
  assert.deepStrictEqual(new Set(ids(asc).slice(2)), new Set([1, 3, 4]));

  const desc = mk();
  m.sortScheduleRows(desc, [{ key: "level", dir: "desc" }]);
  assert.deepStrictEqual(new Set(ids(desc).slice(0, 3)), new Set([1, 3, 4]));
  assert.deepStrictEqual(ids(desc).slice(3), [0, 2]);
});

// ── mixed types ──────────────────────────────────────────────────────────
t("mixed numbers and numeric strings compare numerically", () => {
  const rs = rows({ v: "10" }, { v: 2 }, { v: "100" }, { v: 30 });
  m.sortScheduleRows(rs, [{ key: "v", dir: "asc" }]);
  assert.deepStrictEqual(ids(rs), [1, 0, 3, 2]);
});

t("numbers sort before non-numeric text ascending, after descending", () => {
  const mk = () => rows({ v: "abc" }, { v: 5 }, { v: "def" }, { v: 1 });
  const asc = mk();
  m.sortScheduleRows(asc, [{ key: "v", dir: "asc" }]);
  assert.deepStrictEqual(ids(asc), [3, 1, 0, 2]);
  const desc = mk();
  m.sortScheduleRows(desc, [{ key: "v", dir: "desc" }]);
  assert.deepStrictEqual(ids(desc), [2, 0, 1, 3]);
});

// ── multi-key + stability ────────────────────────────────────────────────
t("multi-key falls through on ties, each key with its own direction", () => {
  const rs = rows(
    { level: "L1", area: 5 },
    { level: "L2", area: 1 },
    { level: "L1", area: 9 },
    { level: "L2", area: 7 },
  );
  m.sortScheduleRows(rs, [
    { key: "level", dir: "asc" },
    { key: "area", dir: "desc" },
  ]);
  assert.deepStrictEqual(ids(rs), [2, 0, 3, 1]);
});

t("ties on every key keep input order (stable)", () => {
  const rs = rows(
    { level: "L1" }, { level: "L1" }, { level: "L1" }, { level: "L1" },
  );
  m.sortScheduleRows(rs, [{ key: "level", dir: "desc" }]);
  assert.deepStrictEqual(ids(rs), [0, 1, 2, 3]);
});

t("empty sortKeys leaves rows untouched", () => {
  const rs = rows({ a: 3 }, { a: 1 });
  m.sortScheduleRows(rs, []);
  assert.deepStrictEqual(ids(rs), [0, 1]);
});

t("sort key lookup falls back case-insensitively (generator behaviour)", () => {
  const rs = rows({ level: "L2" }, { level: "L1" });
  m.sortScheduleRows(rs, [{ key: "Level", dir: "asc" }]);
  assert.deepStrictEqual(ids(rs), [1, 0]);
});

// ── definition resolution + header-click semantics ───────────────────────
t("resolveSortKeys: sortKeys win, sortBy is ascending, neither is empty", () => {
  assert.deepStrictEqual(
    m.resolveSortKeys({ sortBy: "mark", sortKeys: [{ key: "area", dir: "desc" }] }),
    [{ key: "area", dir: "desc" }],
  );
  assert.deepStrictEqual(m.resolveSortKeys({ sortBy: "mark" }), [{ key: "mark", dir: "asc" }]);
  assert.deepStrictEqual(m.resolveSortKeys({}), []);
  assert.strictEqual(m.primarySortKey({}), null);
});

t("header click: new column asc, same column flips asc→desc→asc", () => {
  assert.deepStrictEqual(m.nextSortForColumn({}, "area"), { key: "area", dir: "asc" });
  assert.deepStrictEqual(
    m.nextSortForColumn({ sortBy: "mark" }, "area"),
    { key: "area", dir: "asc" },
  );
  assert.deepStrictEqual(
    m.nextSortForColumn({ sortBy: "area" }, "area"),
    { key: "area", dir: "desc" },
  );
  assert.deepStrictEqual(
    m.nextSortForColumn({ sortKeys: [{ key: "area", dir: "desc" }] }, "area"),
    { key: "area", dir: "asc" },
  );
});

// ── group order ──────────────────────────────────────────────────────────
t("groupOrderDirection follows a matching sort key, else ascending", () => {
  assert.strictEqual(m.groupOrderDirection("level", [{ key: "level", dir: "desc" }]), "desc");
  assert.strictEqual(m.groupOrderDirection("level", [{ key: "area", dir: "desc" }]), "asc");
  assert.strictEqual(m.groupOrderDirection("level", []), "asc");
  // A later sort key naming the level still controls that level.
  assert.strictEqual(
    m.groupOrderDirection("category", [
      { key: "level", dir: "desc" },
      { key: "category", dir: "desc" },
    ]),
    "desc",
  );
});

t("sortGroupKeys flips bucket order for the group-key column only", () => {
  const keys = ["Level 2", "Level 10", "Level 1"];
  assert.deepStrictEqual(
    m.sortGroupKeys(keys, "level", [{ key: "level", dir: "asc" }]),
    ["Level 1", "Level 2", "Level 10"],
  );
  assert.deepStrictEqual(
    m.sortGroupKeys(keys, "level", [{ key: "level", dir: "desc" }]),
    ["Level 10", "Level 2", "Level 1"],
  );
  // Sorting by some other column must not flip group order.
  assert.deepStrictEqual(
    m.sortGroupKeys(keys, "level", [{ key: "area", dir: "desc" }]),
    ["Level 1", "Level 2", "Level 10"],
  );
});

t("flipped bucket order keeps each subtotal attached to its group", () => {
  // Mirror buildGroupedRows' emission: per bucket in sortGroupKeys order,
  // header row, data rows, then that bucket's subtotal.
  const data = rows(
    { level: "L1", area: 1 }, { level: "L2", area: 10 },
    { level: "L1", area: 2 }, { level: "L2", area: 20 },
  );
  const emit = (sortKeys) => {
    const buckets = new Map();
    for (const r of data) {
      const arr = buckets.get(r.values.level) ?? [];
      arr.push(r);
      buckets.set(r.values.level, arr);
    }
    const seq = [];
    for (const k of m.sortGroupKeys([...buckets.keys()], "level", sortKeys)) {
      seq.push(`header:${k}`);
      for (const r of buckets.get(k)) seq.push(`row:${r.id}`);
      seq.push(`subtotal:${k}=${buckets.get(k).reduce((s, r) => s + r.values.area, 0)}`);
    }
    return seq;
  };
  assert.deepStrictEqual(emit([{ key: "level", dir: "asc" }]), [
    "header:L1", "row:0", "row:2", "subtotal:L1=3",
    "header:L2", "row:1", "row:3", "subtotal:L2=30",
  ]);
  assert.deepStrictEqual(emit([{ key: "level", dir: "desc" }]), [
    "header:L2", "row:1", "row:3", "subtotal:L2=30",
    "header:L1", "row:0", "row:2", "subtotal:L1=3",
  ]);
});

// ── formula columns ──────────────────────────────────────────────────────
t("populated formula values sort like any other column", () => {
  // Values as evaluateFormulas leaves them: plain numbers under the
  // formula column's key.
  const rs = rows({ netArea: 8.5 }, { netArea: 42 }, { netArea: 0 });
  m.sortScheduleRows(rs, [{ key: "netArea", dir: "desc" }]);
  assert.deepStrictEqual(col(rs, "netArea"), [42, 8.5, 0]);
});

// ── wiring: generator + panel source ─────────────────────────────────────
const gen = fs.readFileSync("src/modules/schedules/schedule-generator.ts", "utf8");
const panel = fs.readFileSync("src/features/schedules-panel.ts", "utf8");

t("generator evaluates formulas before sorting (formula sort keys work)", () => {
  const run = gen.slice(gen.indexOf("export async function runSchedule"));
  const evalAt = run.indexOf("evaluateFormulas(def, all, compiled)");
  const sortAt = run.indexOf("sortScheduleRows(all, sortKeys)");
  assert.ok(evalAt >= 0 && sortAt >= 0, "both calls present in runSchedule");
  assert.ok(evalAt < sortAt, "evaluateFormulas must precede sortScheduleRows");
});

t("generator passes sortKeys into grouping for bucket order", () => {
  assert.ok(gen.includes("buildGroupedRows(all, def.grouping, numericCols, sortKeys)"));
  assert.ok(gen.includes("sortGroupKeys([...buckets.keys()], levels[level]!.key, sortKeys)"));
});

t("panel header click writes the definition and regenerates (not renderTable)", () => {
  assert.ok(panel.includes("currentDefinition.sortKeys = [next]"));
  assert.ok(panel.includes("currentDefinition.sortBy = col.key"));
  const click = panel.slice(panel.indexOf("th.onclick"));
  assert.ok(click.slice(0, 900).includes("void regenerate()"));
});

t("panel autosaves a saved schedule so sheets print the panel's order", () => {
  const click = panel.slice(panel.indexOf("th.onclick"), panel.indexOf("th.onclick") + 900);
  assert.ok(click.includes("listSavedSchedules().some((s) => s.id === currentDefinition.id)"));
  assert.ok(click.includes("saveSchedule(currentDefinition)"));
});

t("panel has no dead local sort state; arrow derives from the definition", () => {
  assert.ok(!/\blet sortKey\b/.test(panel), "sortKey state deleted");
  assert.ok(!/\bsortDir\b/.test(panel), "sortDir state deleted");
  assert.ok(panel.includes("primarySortKey(currentDefinition)"));
});

console.log(`\n=== Result: ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
