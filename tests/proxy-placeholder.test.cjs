// Proxy objects: an AEC wall, door or window arrives as ACAD_PROXY_ENTITY.
//
// A custom object written without the application that made it becomes a proxy:
// the file keeps the object's class name and its extents, but not geometry a
// plain CAD program can draw. The reader used to count it as skipped and drop
// it, which left a wall-shaped hole with nothing on screen and nothing in the
// report. It now draws the extents as a stand-in frame and counts the class, so
// the import report can say which objects are placeholders.
//
// Proved against tests/fixtures/proxy-aec.dxf, built from invented coordinates by
// scripts/make-proxy-fixture.mjs — no client drawing involved:
//   1. each proxy becomes a closed polyline frame at the extents the file states;
//   2. the frame carries the class name, so the renderer can label it;
//   3. the document counts the placeholders by class for the import report;
//   4. ordinary geometry in the same file is untouched.
const fs = require("fs"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".proxy-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { stdio: "pipe", cwd: root });
const dxfReader = require(find(out, "dxf-reader.js"));

const doc = dxfReader.parseDxf(fs.readFileSync(path.join(root, "tests", "fixtures", "proxy-aec.dxf"), "utf8"));
const frames = doc.entities.filter((e) => e.type === "LWPOLYLINE" && e.placeholder);

console.log("== a proxy becomes a stand-in frame ==");

t("both proxies are drawn as frames, not dropped", () => {
  assert.strictEqual(frames.length, 2, `expected 2 placeholder frames, got ${frames.length}`);
});

t("each frame is a closed rectangle at the extents the file states", () => {
  const wall = frames.find((e) => e.placeholder.cls === "AecDbWall");
  assert.ok(wall, "no frame for AecDbWall");
  assert.ok(wall.closed, "the frame is not closed");
  const xs = wall.points.map((p) => p.x), ys = wall.points.map((p) => p.y);
  assert.deepStrictEqual([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], [0, 600, 900, 720]);
});

t("the frame carries the class name so it can be labelled", () => {
  const classes = frames.map((e) => e.placeholder.cls).sort();
  assert.deepStrictEqual(classes, ["AecDbDoor", "AecDbWall"]);
});

t("the document counts the placeholders by class for the report", () => {
  assert.deepStrictEqual(doc.placeholders, { AecDbWall: 1, AecDbDoor: 1 });
});

t("ordinary geometry in the same file is untouched", () => {
  const plain = doc.entities.filter((e) => e.type === "LWPOLYLINE" && !e.placeholder);
  assert.strictEqual(plain.length, 1, `expected the one drawn polyline, got ${plain.length}`);
  assert.ok(!doc.skipped || !doc.skipped.ACAD_PROXY_ENTITY, "proxies should no longer be counted as skipped");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
