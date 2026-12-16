/* Detail catalogue: the built-in detail components become real drawing geometry.
 *
 * The row that used to exist seeded an unread localStorage key. What matters
 * now is that the components land as ordinary LINE/TEXT entities on a DETAILS
 * layer, laid out without overlap, tolerant of junk in a component's line list,
 * and with every component labelled.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "detcat-"));
const flag = process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : "";
execSync(`npx tsc src/modules/cad-viewer/detail-catalog.ts src/modules/detail-components/types.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${flag}`, { stdio: "pipe", cwd: root });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { buildDetailCatalog } = require(find(out, "detail-catalog.js"));
const { BUILTIN_COMPONENTS } = require(find(out, "types.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const validSegments = (c) => (c.lines ?? []).filter((l) => Array.isArray(l) && l.length === 4 && l.every((v) => typeof v === "number" && Number.isFinite(v)));

t("every built-in component lands as geometry plus a label", () => {
  const built = buildDetailCatalog({ x: 0, y: 0 });
  assert.strictEqual(built.placements.length, BUILTIN_COMPONENTS.length, "one placement per component");
  const expectedLines = BUILTIN_COMPONENTS.reduce((n, c) => n + validSegments(c).length, 0);
  assert.strictEqual(built.lines, expectedLines, `line count matches the library (${expectedLines})`);
  assert.strictEqual(built.labels, BUILTIN_COMPONENTS.length, "one label per component");
  assert.strictEqual(built.entities.length, expectedLines + BUILTIN_COMPONENTS.length);
});

t("everything lands on the DETAILS layer and nothing else", () => {
  const built = buildDetailCatalog({ x: 0, y: 0 });
  assert.ok(built.entities.every((e) => e.layer === "DETAILS"), "all entities on DETAILS");
  const lines = built.entities.filter((e) => e.type === "LINE");
  const texts = built.entities.filter((e) => e.type === "TEXT");
  assert.strictEqual(lines.length, built.lines);
  assert.strictEqual(texts.length, built.labels);
  assert.deepStrictEqual(texts.map((e) => e.value), BUILTIN_COMPONENTS.map((c) => c.name), "labels carry the component names");
});

t("junk in a component's line list is dropped, not drawn and not fatal", () => {
  const junk = { id: "junk", name: "Junk", category: "Test", width: 100, height: 50,
    lines: [[0, 0, 10, 0], [0, 0, 10], [0, 0, "x", 0], [5, 5, 15, 5]] };
  const built = buildDetailCatalog({ x: 0, y: 0 }, {}, [junk]);
  assert.strictEqual(built.lines, 2, "only the two well-formed segments are drawn");
  assert.strictEqual(built.labels, 1);
});

t("components are laid out side by side and wrapped without overlap", () => {
  const built = buildDetailCatalog({ x: 100, y: 200 }, { perRow: 3, gap: 50 });
  const first = built.placements[0], second = built.placements[1], fourth = built.placements[3];
  assert.strictEqual(first.at.x, 100, "the first component starts at the origin");
  assert.strictEqual(first.at.y, 200);
  assert.strictEqual(second.at.x, 100 + first.component.width + 50, "the next one clears the first plus the gap");
  assert.strictEqual(fourth.at.x, 100, "the fourth wraps back to the left edge");
  const rowHeight = Math.max(...built.placements.slice(0, 3).map((pl) => pl.component.height));
  assert.strictEqual(fourth.at.y, 200 - rowHeight - 50, "the second row sits below the tallest of the first");
});

t("the origin is honoured and an empty library yields nothing", () => {
  const moved = buildDetailCatalog({ x: -500, y: 250 });
  assert.strictEqual(moved.placements[0].at.x, -500);
  assert.strictEqual(moved.placements[0].at.y, 250);
  const none = buildDetailCatalog({ x: 0, y: 0 }, {}, []);
  assert.deepStrictEqual(none.entities, []);
  assert.strictEqual(none.placements.length, 0);
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\ndetail catalogue: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
