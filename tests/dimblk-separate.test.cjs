/* DIMBLK1 / DIMBLK2 / DIMSAH: two different arrowheads on one dimension.
 *
 * DIMBLK is the single form both ends draw. DIMSAH says the ends draw their
 * own forms instead: DIMBLK1 at the first end, DIMBLK2 at the second, each
 * falling back to DIMBLK when it is empty (AutoCAD's reading of an empty
 * DIMBLK1/DIMBLK2). Turning DIMSAH off keeps both values and stops drawing
 * them, so turning it back on restores them.
 *
 * This suite pins the resolver, the drawing the two ends produce, and the DXF
 * round trip through groups 6/7/173 with the block handles 343/344.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "dimends-"));
try { fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction"); } catch { /* zod is a runtime dep of compiled safeLoad */ }
execSync(
  "npx tsc src/modules/cad-viewer/dimension-system.ts src/modules/drawings/dxf-reader.ts src/modules/drawings/dxf-writer.ts " +
  "--outDir " + out + " --module commonjs --target es2020 --skipLibCheck --esModuleInterop",
  { stdio: "pipe", cwd: root },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const DIM = require(find(out, "dimension-system.js"));
const { parseDxf } = require(find(out, "dxf-reader.js"));
const { writeDxf } = require(find(out, "dxf-writer.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };

const STYLE = { name: "ISO-25", textHeight: 2.5, arrowSize: 2.5, precision: 2, suffix: "", linearScale: 1 };

t("with DIMSAH off both ends draw DIMBLK", () => {
  assert.deepStrictEqual(DIM.dimArrowEnds(STYLE), { first: "tick", second: "tick" }, "the stock style is tick at both ends");
  assert.deepStrictEqual(DIM.dimArrowEnds({ ...STYLE, arrowType: "dot" }), { first: "dot", second: "dot" });
  // The two stored values are not consulted while DIMSAH is off.
  assert.deepStrictEqual(
    DIM.dimArrowEnds({ ...STYLE, arrowType: "dot", arrowType1: "open", arrowType2: "arrow" }),
    { first: "dot", second: "dot" },
  );
});

t("with DIMSAH on the ends draw DIMBLK1 and DIMBLK2", () => {
  assert.deepStrictEqual(
    DIM.dimArrowEnds({ ...STYLE, arrowSeparate: true, arrowType1: "dot", arrowType2: "arrow" }),
    { first: "dot", second: "arrow" },
  );
});

t("an empty DIMBLK1 or DIMBLK2 falls back to DIMBLK", () => {
  assert.deepStrictEqual(
    DIM.dimArrowEnds({ ...STYLE, arrowSeparate: true, arrowType: "open", arrowType2: "arrow" }),
    { first: "open", second: "arrow" },
  );
  assert.deepStrictEqual(
    DIM.dimArrowEnds({ ...STYLE, arrowSeparate: true, arrowType: "open", arrowType1: "dot" }),
    { first: "dot", second: "open" },
  );
  assert.deepStrictEqual(DIM.dimArrowEnds({ ...STYLE, arrowSeparate: true }), { first: "tick", second: "tick" });
});

t("the drawing puts the dot at the first end and the filled arrow at the second", () => {
  const style = { ...STYLE, arrowSeparate: true, arrowType1: "dot", arrowType2: "arrow" };
  const rec = {
    id: "d1", styleName: "ISO-25", mode: "linear", layer: "DIMS", axis: "x",
    p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, placement: { x: 0, y: -20 },
  };
  const ents = DIM.buildDimEntities(rec, style, "100");
  const arrows = ents.filter((e) => e.meta && e.meta.role === "arrow");
  assert.ok(arrows.length >= 2, `two arrowheads expected, got ${arrows.length}`);
  // A dot is a 32-sided filled loop centred on its tip; a filled arrow is a
  // three-point filled triangle. Their sizes tell them apart in the drawing.
  const loops = arrows.map((e) => ({ pts: (e.points || []).length, x: (e.points || []).reduce((a, p) => a + p.x, 0) / Math.max(1, (e.points || []).length) }));
  const dot = loops.find((l) => l.pts === 32);
  const tri = loops.find((l) => l.pts === 3);
  assert.ok(dot, "no dot loop at either end");
  assert.ok(tri, "no filled triangle at either end");
  assert.ok(Math.abs(dot.x - 0) < 3, `the dot sits at the first end (x=0), not at ${dot.x}`);
  assert.ok(Math.abs(tri.x - 100) < 3, `the filled arrow sits at the second end (x=100), not at ${tri.x}`);
});

t("the same style with DIMSAH off draws one form at both ends", () => {
  const style = { ...STYLE, arrowType: "dot", arrowType1: "dot", arrowType2: "arrow" };
  const rec = {
    id: "d2", styleName: "ISO-25", mode: "linear", layer: "DIMS", axis: "x",
    p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, placement: { x: 0, y: -20 },
  };
  const arrows = DIM.buildDimEntities(rec, style, "100").filter((e) => e.meta && e.meta.role === "arrow");
  assert.strictEqual(arrows.filter((e) => (e.points || []).length === 3).length, 0, "DIMBLK2 must not be drawn while DIMSAH is off");
  assert.strictEqual(arrows.filter((e) => (e.points || []).length === 32).length, 2, "both ends are the dot");
});

const dimDoc = (style) => ({
  units: "mm",
  layers: [{ name: "0", color: 7 }, { name: "DIMS", color: 3 }],
  linetypes: {},
  entities: [{
    type: "DIMENSION", layer: "DIMS", dimType: 0,
    extOrigin1: { x: 0, y: 0 }, extOrigin2: { x: 100, y: 0 }, defPoint: { x: 50, y: 30 },
    text: "100.00 mm", styleName: "ISO-25",
  }],
  dimStyleTable: { "ISO-25": { textHeight: 2.5, arrowSize: 2.5, decimals: 2, ...style } },
});

t("separate ends survive a DXF round trip through groups 6/7/173 and handles 343/344", () => {
  const dxf = writeDxf(dimDoc({ arrowType: "tick", arrowType1: "dot", arrowType2: "arrow", arrowSeparate: true }));
  assert.ok(/\n6\n_Dot\n/.test(dxf), "DIMBLK1 is written as a block name in group 6");
  assert.ok(/\n7\n_ClosedFilled\n/.test(dxf), "DIMBLK2 is written as a block name in group 7");
  assert.ok(/\n173\n1\n/.test(dxf), "DIMSAH is written as group 173");
  assert.ok(/\n343\n/.test(dxf), "DIMBLK1 points at its block record by handle (group 343)");
  assert.ok(/\n344\n/.test(dxf), "DIMBLK2 points at its block record by handle (group 344)");
  const back = parseDxf(dxf).dimStyleTable["ISO-25"];
  assert.strictEqual(back.arrowType1, "dot", `DIMBLK1 came back as ${back.arrowType1}`);
  assert.strictEqual(back.arrowType2, "arrow", `DIMBLK2 came back as ${back.arrowType2}`);
  assert.strictEqual(back.arrowSeparate, true, "DIMSAH came back on");
});

t("values typed while DIMSAH is off are saved and come back", () => {
  // The parent's rule: keep them, just do not draw them, so turning DIMSAH
  // back on restores what the user chose.
  const dxf = writeDxf(dimDoc({ arrowType: "tick", arrowType1: "open", arrowType2: "closed-blank" }));
  assert.ok(!/\n173\n1\n/.test(dxf), "DIMSAH stays off");
  const back = parseDxf(dxf).dimStyleTable["ISO-25"];
  assert.strictEqual(back.arrowType1, "open", "the stored first end is kept");
  assert.strictEqual(back.arrowType2, "closed-blank", "the stored second end is kept");
  assert.notStrictEqual(back.arrowSeparate, true, "and they are still not drawn");
});

t("a pre-2000 file that names DIMBLK1 only in group 6 still recovers it", () => {
  const legacy = [
    0, "SECTION", 2, "TABLES", 0, "TABLE", 2, "DIMSTYLE", 70, 1,
    0, "DIMSTYLE", 2, "ISO-25", 70, 0, 140, 2.5, 41, 2.5, 5, "_ArchTick", 6, "_Dot", 7, "_ClosedFilled", 173, 1,
    0, "ENDTAB", 0, "ENDSEC",
    0, "SECTION", 2, "ENTITIES", 0, "ENDSEC", 0, "EOF",
  ].join("\n") + "\n";
  const back = parseDxf(legacy).dimStyleTable["ISO-25"];
  assert.strictEqual(back.arrowType, "tick");
  assert.strictEqual(back.arrowType1, "dot", "the legacy DIMBLK1 name resolves");
  assert.strictEqual(back.arrowType2, "arrow", "the legacy DIMBLK2 name resolves");
  assert.strictEqual(back.arrowSeparate, true);
});

t("the editor style carries the three fields from a reopened file", () => {
  const styles = DIM.dimStylesFromDxf({
    dimStyles: ["ISO-25"],
    dimStyleTable: { "ISO-25": { textHeight: 2.5, arrowSize: 2.5, arrowType: "tick", arrowType1: "dot", arrowType2: "arrow", arrowSeparate: true } },
  });
  const iso = styles.find((s) => s.name === "ISO-25");
  assert.strictEqual(iso.arrowType1, "dot");
  assert.strictEqual(iso.arrowType2, "arrow");
  assert.strictEqual(iso.arrowSeparate, true);
  assert.deepStrictEqual(DIM.dimArrowEnds(iso), { first: "dot", second: "arrow" });
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\ndimblk separate ends: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
