// One drawing, one inventory (#1069).
//
// The Properties panel printed "Objects 50529" over type rows that summed to
// 50507, and STATUS printed "Model entities: 50529" over its own raw-type
// tally. Both numbers were real, but neither report said which was which, so
// the same drawing had two totals that disagreed. On his RCP drawing the panel
// showed TEXT 3,996 + MULTILEADER 8 while STATUS showed TEXT 4,004 and no
// MULTILEADER line at all.
//
// What is pinned here:
//   1. drawingObjectCount counts objects, not the pieces they are drawn from;
//   2. the type rows of both reports add up to that same number;
//   3. STATUS keeps the raw entity count visible on its own line, so nothing is
//      hidden - the two quantities are just named apart.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".object-count-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/compound-objects.ts src/modules/cad-viewer/acad-parity.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const Compound = require(find(out, "compound-objects.js"));
const Parity = require(find(out, "acad-parity.js"));

const P = (x, y) => ({ x, y });
// One callout drawn as three pieces, one hatch, one plain polyline, one line.
const ents = [
  { type: "LINE", layer: "0", start: P(0, 0), end: P(10, 0) },
  { type: "LWPOLYLINE", layer: "A-HATCH", closed: true, points: [P(0, 0), P(10, 0), P(10, 10)], hatch: { solid: true, loops: [] } },
  { type: "LWPOLYLINE", layer: "0", points: [P(0, 0), P(5, 5)] },
  { type: "LWPOLYLINE", layer: "comments P3", points: [P(1, 1), P(2, 2)], meta: { mleaderId: "ml-1", role: "leader" } },
  { type: "TEXT", layer: "comments P3", position: P(1, 1), height: 5, value: "note", meta: { mleaderId: "ml-1", role: "text" } },
];
const doc = { units: "mm", layers: [{ name: "0" }, { name: "A-HATCH" }, { name: "comments P3" }], entities: ents, layouts: [] };

const rows = () => Compound.countByObjectType(ents);
const sum = (pairs) => pairs.reduce((n, [, v]) => n + v, 0);

t("drawingObjectCount counts a callout once, not once per piece", () => {
  assert.strictEqual(Compound.drawingObjectCount(ents), 4);
});
t("the type rows add up to the object count", () => {
  assert.strictEqual(sum(rows()), Compound.drawingObjectCount(ents));
});
t("the panel's Objects figure is the object count, not the entity count", () => {
  const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/row\(\s*"Objects",\s*String\(Compound\.drawingObjectCount\(ents\)\)/.test(viewer.replace(/\s+/g, " ")),
    "the drawing-level Properties panel must print drawingObjectCount, so its rows add up");
});
t("STATUS names both quantities and its type rows add up to Objects", () => {
  const report = Parity.statusReport(doc, ents, { name: "t.dwg" });
  assert.ok(report.includes("Model entities: 5"), "raw entity count must stay visible: " + report);
  assert.ok(report.includes("Objects: 4"), "object count must be reported: " + report);
  const listed = [...report.matchAll(/^ {2}([A-Z0-9_]+): (\d+)$/gm)].map((m) => [m[1], Number(m[2])]);
  assert.ok(listed.length >= 3, "the report must list the types: " + report);
  assert.strictEqual(listed.reduce((n, [, v]) => n + v, 0), 4, "type rows must add up to Objects: " + report);
  assert.ok(listed.some(([k]) => k === "MULTILEADER"), "a callout is listed as MULTILEADER: " + report);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
