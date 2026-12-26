/* MLEADER / TABLE / MLINE / IMAGE / TOLERANCE conversion from the engine's JSON. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "acadx-"));
execSync(`npx tsc src/modules/drawings/acad-extra-entities.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const X = require(find(out, "acad-extra-entities.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };
const notes = []; const cx = { pt: (a) => ({ x: +(a?.[0] ?? 0), y: +(a?.[1] ?? 0), z: +(a?.[2] ?? 0) }), clean: (s) => s.replace(/\\P/g, " "), deg: 180 / Math.PI, note: (m) => notes.push(m) };
const c = { layer: "L" };

t("MLEADER: leader lines, the arrowhead and the text all survive", () => {
  const r = X.convertMleader({ text: "Door D1\\Pfire", textLocation: [10, 5, 0], textHeight: 3, textRotation: 0, lines: [[[0, 0, 0], [5, 2, 0], [10, 5, 0]]] }, c, cx);
  assert.strictEqual(r.length, 3, "leader line, arrowhead, text");
  assert.strictEqual(r[0].type, "LWPOLYLINE"); assert.strictEqual(r[0].points.length, 3);
  assert.strictEqual(r[1].type, "LWPOLYLINE", "the arrowhead is geometry, not a flag");
  assert.strictEqual(r[1].closed, true);
  assert.deepStrictEqual(r[1].points[0], { x: 0, y: 0, z: 0 }, "the tip sits on the arrow end of the leader");
  assert.ok(r[1].hatch && r[1].hatch.solid, "the arrowhead is a solid triangle");
  assert.strictEqual(r[2].type, "TEXT"); assert.strictEqual(r[2].value, "Door D1\nfire", "a \\P is a line break, not a space"); assert.strictEqual(r[2].height, 3);
});
t("MLEADER: the leader line, the arrowhead and the note are ONE tagged object", () => {
  // His DWGs are read by acadrust and arrive through acad-engine.ts, which sends
  // MLEADER here - not through dwg-convert.ts or the DXF reader. Without the tag
  // on this path the callout draws but QSELECT TYPE MULTILEADER finds nothing and
  // a pick takes one LWPOLYLINE (compound-objects.ts groups them by this id).
  const r = X.convertMleader({ handle: "1eda59", text: "{\\fTimes New Roman|b0;PK-1}", textLocation: [10, 0, 0], textHeight: 4, lines: [[[0, 0, 0], [10, 0, 0]]] }, c, cx);
  assert.strictEqual(r.length, 3, "leader line, arrowhead, note");
  const ids = new Set(r.map((e) => e.meta && e.meta.mleaderId));
  assert.strictEqual(ids.size, 1, "every piece shares one id");
  assert.strictEqual([...ids][0], "ml-1eda59", "the id comes from the entity handle");
  assert.deepStrictEqual(r.map((e) => e.meta.role), ["leader", "arrow", "text"], "each piece keeps its role");
});
t("MLEADER: two callouts are two objects, not one", () => {
  const a = X.convertMleader({ handle: "aa01", text: "A", textLocation: [1, 0, 0], textHeight: 1, lines: [[[0, 0, 0], [1, 0, 0]]] }, c, cx);
  const b = X.convertMleader({ handle: "bb02", text: "B", textLocation: [5, 0, 0], textHeight: 1, lines: [[[4, 0, 0], [5, 0, 0]]] }, c, cx);
  const ids = new Set([...a, ...b].map((e) => e.meta && e.meta.mleaderId));
  assert.strictEqual(ids.size, 2, "each callout keeps its own id");
});
t("MLEADER: the arrowhead is sized from the text height when no style says otherwise", () => {
  const r = X.convertMleader({ text: "A", textLocation: [10, 0, 0], textHeight: 4, lines: [[[0, 0, 0], [10, 0, 0]]] }, c, cx);
  const arrow = r.find((e) => e.closed && e.hatch);
  assert.ok(arrow, "no arrowhead emitted");
  const tip = arrow.points[0], back = arrow.points[1];
  // The triangle's base corners sit half a head-width off the axis, so measure
  // the length along the leader, which is the size the arrow was given.
  const len = Math.hypot(back.x - tip.x, back.y - tip.y) / Math.hypot(1, 1 / 6);
  assert.ok(Math.abs(len - 4) < 1e-6, `arrow length ${len} should be the 4 mm text height`);
});
t("MLEADER: one arrowhead per leader root, and none when the arrow is off", () => {
  const two = X.convertMleader({ text: "A", textLocation: [0, 0, 0], textHeight: 2.5, lines: [[[0, 0, 0], [5, 0, 0]], [[0, 9, 0], [5, 9, 0]]] }, c, cx);
  assert.strictEqual(two.filter((e) => e.closed && e.hatch).length, 2, "two roots, two arrows");
  const off = X.convertMleader({ text: "A", textLocation: [0, 0, 0], textHeight: 2.5, arrowEnabled: false, lines: [[[0, 0, 0], [5, 0, 0]]] }, c, cx);
  assert.strictEqual(off.filter((e) => e.closed && e.hatch).length, 0, "arrowEnabled false draws no arrow");
});
t("MLEADER: MTEXT formatting codes are stripped from the note", () => {
  // The engine hands a multileader text over as MTEXT markup, which is what his
  // reflected ceiling plan carries: the bubble used to show the codes.
  const r = X.convertMleader({ text: "{\\fTimes New Roman|b0|i0|c0|p18;PK-1 to raise an RFI\\PSecond line}", textLocation: [0, 0, 0], textHeight: 2.5, lines: [[[0, 0, 0], [5, 0, 0]]] }, c, cx);
  const text = r.find((e) => e.type === "TEXT");
  assert.ok(text, "the note is still placed");
  assert.strictEqual(text.value, "PK-1 to raise an RFI\nSecond line");
  assert.ok(!/\\f|\\C\\d|\{\}/.test(text.value), `no formatting left: ${text.value}`);
  // Stripping the codes is not enough: the family the code named has to reach
  // the note, or every multileader draws in the default stroke face whatever the
  // drawing asks for. A family the machine does not have falls back inside the
  // CSS stack (Times New Roman -> serif), which is visible and consistent.
  assert.strictEqual(text.font, "Times New Roman", "the \\f family rides on the note");
});
t("MLEADER: text-only and empty cases", () => {
  assert.strictEqual(X.convertMleader({ text: "A", textLocation: [1, 1, 0], lines: [] }, c, cx).length, 1);
  assert.strictEqual(X.convertMleader({ text: "", lines: [] }, c, cx).length, 0);
});
t("TABLE: one editable TABLE entity keeps the grid, the cells and the frame", () => {
  const r = X.convertTable({ position: [100, 50, 0], dir: [1, 0, 0], colWidths: [20, 30], rowHeights: [10, 10], cells: [["Mark", "Type"], ["D1", ""]], textHeight: 2.5 }, c, cx);
  assert.strictEqual(r.length, 1, "one entity, not loose geometry");
  assert.strictEqual(r[0].type, "TABLE");
  assert.deepStrictEqual(r[0].position, { x: 100, y: 50, z: 0 });
  assert.deepStrictEqual(r[0].colWidths, [20, 30]);
  assert.deepStrictEqual(r[0].rowHeights, [10, 10]);
  assert.deepStrictEqual(r[0].cells, [["Mark", "Type"], ["D1", ""]]);
  assert.strictEqual(r[0].textHeight, 2.5);
  assert.strictEqual(r[0].rotation, undefined, "axis-aligned tables carry no rotation");
});
t("TABLE: a rotated table keeps its rotation on the entity", () => {
  const r = X.convertTable({ position: [0, 0, 0], dir: [0, 1, 0], colWidths: [10], rowHeights: [4], cells: [["X"]] }, c, cx);
  assert.strictEqual(r.length, 1);
  assert.strictEqual(r[0].type, "TABLE");
  assert.ok(Math.abs((r[0].rotation ?? 0) - 90) < 1e-9, "rotation 90, got " + r[0].rotation);
  assert.deepStrictEqual(r[0].cells, [["X"]]);
});
t("TABLE: an oversized table stays loose grid + text (no data lost to the 50x50 cap)", () => {
  const big = X.convertTable({ position: [0, 0, 0], dir: [1, 0, 0], colWidths: Array.from({ length: 60 }, () => 10), rowHeights: [10], cells: [Array.from({ length: 60 }, (_, i) => `C${i}`)] }, c, cx);
  assert.ok(big.length > 1, "loose geometry, got " + big.length);
  assert.ok(big.some((e) => e.type === "TEXT" && e.value === "C59"));
});
t("TABLE without rows is reported, not silently dropped", () => {
  notes.length = 0; assert.strictEqual(X.convertTable({ position: [0, 0, 0], colWidths: [], rowHeights: [] }, c, cx).length, 0); assert.ok(notes.length);
});
const wallStyle = { offsets: [-0.5, 0.5], startCap: true, endCap: true };
const cxs = { ...cx, mlineStyle: () => wallStyle };
t("MLINE with a style: two parallel lines 1 apart plus square end caps", () => {
  const r = X.convertMline({ style: "WALL", scale: 1, vertices: [[0, 0, 0], [10, 0, 0]], miters: [[0, 1, 0], [0, 1, 0]] }, c, cxs);
  const pl = r.filter((e) => e.type === "LWPOLYLINE");
  assert.strictEqual(pl.length, 2); assert.strictEqual(r.filter((e) => e.type === "LINE").length, 2);
  const ys = pl.map((e) => e.points[0].y).sort((a, b) => a - b);
  assert.ok(Math.abs(ys[0] + 0.5) < 1e-9 && Math.abs(ys[1] - 0.5) < 1e-9, ys.join());
});
t("MLINE scale factor multiplies the offsets", () => {
  const r = X.convertMline({ scale: 200, vertices: [[0, 0, 0], [1000, 0, 0]], miters: [[0, 1, 0], [0, 1, 0]] }, c, cxs);
  const ys = r.filter((e) => e.type === "LWPOLYLINE").map((e) => e.points[0].y).sort((a, b) => a - b);
  assert.ok(Math.abs(ys[1] - ys[0] - 200) < 1e-9, ys.join());
});
t("MLINE right-angle corner: offset lines meet at a true mitre (constant distance from both segments)", () => {
  const s2 = Math.SQRT1_2;
  const r = X.convertMline({ scale: 1, vertices: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], miters: [[0, 1, 0], [-s2, s2, 0], [-1, 0, 0]] }, c, cxs);
  const outer = r.filter((e) => e.type === "LWPOLYLINE").map((e) => e.points[1]);
  const p = outer.find((q) => q.y < 0); // the line on the outside of the turn
  assert.ok(Math.abs(p.x - 10.5) < 1e-9 && Math.abs(p.y + 0.5) < 1e-9, JSON.stringify(p));
});
t("MLINE without style data falls back to the centre path and says so", () => {
  notes.length = 0; const r = X.convertMline({ vertices: [[0, 0, 0], [10, 0, 0]], miters: [] }, c, cx);
  assert.strictEqual(r.length, 1); assert.ok(notes.some((n) => n.includes("centre path only")));
});
t("MLINE: centre path drawn and the limitation is reported", () => {
  notes.length = 0; const r = X.convertMline({ vertices: [[0, 0, 0], [10, 0, 0], [10, 5, 0]] }, c, cx);
  assert.strictEqual(r.length, 1); assert.ok(notes.some((n) => n.includes("centre path only")));
});
t("IMAGE: frame uses the u/v vectors and says pixels are not drawn", () => {
  notes.length = 0; const r = X.convertImage({ position: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], size: [40, 20] }, c, cx);
  assert.deepStrictEqual(r[0].points.map((p) => [p.x, p.y]), [[0, 0], [40, 0], [40, 20], [0, 20]]); assert.ok(r[0].closed); assert.ok(notes.some((n) => n.includes("pixels not drawn")));
});
t("TOLERANCE becomes text", () => { assert.strictEqual(X.convertTolerance({ position: [1, 2, 0], text: "{\\Fgdt;j}%%v0.1" }, c, cx).length, 1); });
t("WIPEOUT: polygonal clip maps through the u/v frame and fills with the background", () => {
  const r = X.convertWipeout({ position: [10, 20, 0], u: [100, 0, 0], v: [0, 50, 0], clipEnabled: true, clipType: 2, clip: [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] }, c, cx);
  assert.strictEqual(r.length, 1); assert.ok(r[0].hatch.wipeout && r[0].hatch.solid && r[0].closed);
  assert.deepStrictEqual(r[0].points.map((p) => [p.x, p.y]), [[10, 20], [110, 20], [110, 70], [10, 70]]);
});
t("WIPEOUT: 2-vertex rectangular clip and unclipped default both give a rectangle", () => {
  const a = X.convertWipeout({ position: [0, 0, 0], u: [10, 0, 0], v: [0, 10, 0], clipEnabled: true, clipType: 1, clip: [[-0.5, -0.5], [0, 0.5]] }, c, cx);
  assert.deepStrictEqual(a[0].points.map((p) => [p.x, p.y]), [[0, 0], [5, 0], [5, 10], [0, 10]]);
  const b = X.convertWipeout({ position: [0, 0, 0], u: [10, 0, 0], v: [0, 10, 0], clipEnabled: false, clip: [] }, c, cx);
  assert.strictEqual(b[0].points.length, 4);
});
console.log(`acad-extra-entities: ${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
