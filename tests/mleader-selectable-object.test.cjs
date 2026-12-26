// A multileader is one object, not the geometry it is drawn from (#1059 follow-up).
//
// Both readers flatten a MULTILEADER: the leader line(s) become open
// LWPOLYLINEs, the arrowhead a filled triangle, the note a TEXT. The pieces were
// anonymous, so the drawing reported "8 MULTILEADER read as geometry" and then
// QSELECT TYPE MULTILEADER selected 0 objects — the object existed on screen but
// not in the selection model. A click selected one piece (the note or one
// leader segment), and the Properties panel called it LWPOLYLINE.
//
// What is pinned here:
//   1. every piece of one callout carries the same meta.mleaderId, and its
//      object type reads MULTILEADER;
//   2. picking any piece expands to the whole callout, and an ordinary entity
//      stays itself;
//   3. a callout counts as one object in a selection and in the drawing totals,
//      however many entities it is drawn from.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { execSync } = require("child_process");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const out = fs.mkdtempSync(path.join(root, ".mleader-object-"));
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
process.on("exit", () => { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } });
const find = (d, n) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p;
  }
};
execSync(`npx tsc src/modules/cad-viewer/compound-objects.ts src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --esModuleInterop`, { cwd: root, stdio: "pipe" });
const Compound = require(find(out, "compound-objects.js"));
const reader = require(find(out, "dxf-reader.js"));

const piece = (type, extra = {}) => ({ type, layer: "comments P3", ...extra });
const FIXTURE = path.join(root, "tests", "fixtures", "mleader-straight-leader.dxf");

/**
 * The fixture is a straight leader: one stored vertex, so the reader draws the
 * note and no leader line. Give that leader a second vertex to get the dogleg
 * shape a real callout has, which is what produces the leader polyline and the
 * arrowhead alongside the note.
 */
const doglegDxf = () => {
  const lines = fs.readFileSync(FIXTURE, "utf8").split("\n");
  const open = lines.findIndex((l) => l.trim() === "LEADER_LINE{");
  assert.ok(open > 0, "the fixture still carries a LEADER_LINE block");
  for (let i = open; i < lines.length - 1; i++) {
    if (lines[i].trim() === "305" && lines[i + 1].trim() === "}") {
      lines.splice(i, 0, " 10", "10.0", " 20", "-6.0");
      return lines.join("\n");
    }
  }
  throw new Error("no closing marker for the leader line");
};

t("the reader tags a multileader's pieces with one shared id", () => {
  const doc = reader.parseDxf(doglegDxf());
  const tagged = doc.entities.filter((e) => e.meta && e.meta.mleaderId);
  assert.ok(tagged.length >= 3, `expected leader + arrowhead + note, found ${tagged.length}`);
  const ids = new Set(tagged.map((e) => e.meta.mleaderId));
  assert.strictEqual(ids.size, 1, `pieces of one callout must share one id, saw ${ids.size}`);
  assert.ok(tagged.some((e) => e.type === "LWPOLYLINE" && e.meta.role === "leader"), "the leader line keeps its role");
  assert.ok(tagged.some((e) => e.meta.role === "arrow"), "the arrowhead keeps its role");
  assert.ok(tagged.some((e) => e.type === "TEXT" && e.meta.role === "text"), "the note keeps its role");
  for (const e of tagged) assert.strictEqual(Compound.objectTypeOf(e), "MULTILEADER");
});

t("a straight-leader callout is still one object", () => {
  const doc = reader.parseDxf(fs.readFileSync(FIXTURE, "utf8"));
  const tagged = doc.entities.filter((e) => e.meta && e.meta.mleaderId);
  assert.strictEqual(tagged.length, 1, "only the note is drawn for a one-vertex leader");
  assert.strictEqual(Compound.objectTypeOf(tagged[0]), "MULTILEADER");
});

t("an ordinary entity keeps its own type", () => {
  const ents = [piece("LINE", { start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 } })];
  assert.strictEqual(Compound.objectTypeOf(ents[0]), "LINE");
  assert.deepStrictEqual(Compound.expand(ents, [0]), [0]);
  assert.strictEqual(Compound.objectCount(ents, [0]), 1);
});

t("picking one piece brings the whole callout", () => {
  const ents = [
    piece("LWPOLYLINE", { points: [], meta: { mleaderId: "ml-a", role: "leader" } }),
    piece("TEXT", { position: { x: 0, y: 0, z: 0 }, height: 2.5, value: "NOTE", meta: { mleaderId: "ml-a", role: "text" } }),
    piece("LINE", { start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 } }),
  ];
  assert.deepStrictEqual(Compound.expand(ents, [1]), [0, 1]);
  assert.deepStrictEqual(Compound.expand(ents, [2]), [2]);
  assert.deepStrictEqual(Compound.expand(ents, [0, 2]), [0, 1, 2]);
  assert.strictEqual(Compound.objectCount(ents, [0, 1]), 1, "the callout counts once");
  assert.strictEqual(Compound.objectCount(ents, [0, 1, 2]), 2, "the callout plus the line");
  const units = Compound.units(ents, [0, 1, 2]);
  assert.deepStrictEqual(units.map((u) => u.type), ["MULTILEADER", "LINE"]);
  assert.deepStrictEqual(units[0].indices, [0, 1]);
});

t("the drawing's object totals count each callout once", () => {
  const ents = [
    piece("LWPOLYLINE", { points: [], meta: { mleaderId: "ml-a", role: "leader" } }),
    piece("TEXT", { position: { x: 0, y: 0, z: 0 }, height: 2.5, value: "A", meta: { mleaderId: "ml-a", role: "text" } }),
    piece("LWPOLYLINE", { points: [], meta: { mleaderId: "ml-b", role: "leader" } }),
    piece("LWPOLYLINE", { points: [], closed: true, meta: { mleaderId: "ml-b", role: "arrow" } }),
    piece("TEXT", { position: { x: 0, y: 0, z: 0 }, height: 2.5, value: "B", meta: { mleaderId: "ml-b", role: "text" } }),
    piece("LINE", { start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 } }),
  ];
  const counts = Object.fromEntries(Compound.countByObjectType(ents));
  assert.deepStrictEqual(counts, { MULTILEADER: 2, LINE: 1 });
});

t("the fixture's callout is one selectable object", () => {
  const doc = reader.parseDxf(doglegDxf());
  const tagged = doc.entities.map((e, i) => ({ e, i })).filter(({ e }) => e.meta && e.meta.mleaderId);
  for (const { i } of tagged) {
    const expanded = Compound.expand(doc.entities, [i]);
    assert.deepStrictEqual(expanded, tagged.map(({ i }) => i), "every piece of the callout is selected together");
    assert.strictEqual(Compound.objectCount(doc.entities, expanded), 1);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
