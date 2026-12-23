/* #1020 follow-up: XCLIP must CUT the reference at the boundary, not merely hide the entities whose box
 * misses it. The served build clipped a 21 x 21 grid of full-length lines into a cross-hatch band, because
 * every line's bounding box touches the boundary and the old composer only tested the box. This pins the
 * geometry: lines and polyline segments are trimmed at the rectangle, a polyline is split into the runs that
 * survive, everything left lies inside the boundary, and XCLIP OFF still draws the reference whole.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "xref-trim-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/drawings/xref-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { XrefStore, composeXrefs, clipEntityToPoly } = require(find(out, "xref-engine.js"));

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const BOX = [{ x: 0, y: 0, z: 0 }, { x: 40, y: 0, z: 0 }, { x: 40, y: 40, z: 0 }, { x: 0, y: 40, z: 0 }];
const line = (x0, y0, x1, y1, handle) => ({ type: "LINE", layer: "GRID", handle, start: { x: x0, y: y0, z: 0 }, end: { x: x1, y: y1, z: 0 } });
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const insideBox = (p) => p.x >= -1e-6 && p.x <= 40 + 1e-6 && p.y >= -1e-6 && p.y <= 40 + 1e-6;

(async () => {
await t("a vertical line through the boundary is cut at it, not left whole", () => {
  const got = clipEntityToPoly(line(20, 0, 20, 100), BOX);
  assert.strictEqual(got.length, 1);
  const e = got[0];
  assert.strictEqual(e.type, "LINE");
  assert.ok(near(e.start.x, 20) && near(e.start.y, 0), `start ${JSON.stringify(e.start)}`);
  assert.ok(near(e.end.x, 20) && near(e.end.y, 40), `end ${JSON.stringify(e.end)}`);
});

await t("a horizontal line through the boundary is cut at it", () => {
  const got = clipEntityToPoly(line(0, 20, 100, 20), BOX);
  assert.strictEqual(got.length, 1);
  const e = got[0];
  assert.ok(near(e.start.x, 0) && near(e.start.y, 20), `start ${JSON.stringify(e.start)}`);
  assert.ok(near(e.end.x, 40) && near(e.end.y, 20), `end ${JSON.stringify(e.end)}`);
});

await t("a line wholly inside keeps its exact geometry (same object)", () => {
  const src = line(10, 10, 30, 30);
  const got = clipEntityToPoly(src, BOX);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0], src);
});

await t("a line wholly outside is dropped", () => {
  assert.deepStrictEqual(clipEntityToPoly(line(50, 50, 60, 60), BOX), []);
});

await t("a diagonal crossing a corner is cut where it leaves the boundary", () => {
  const got = clipEntityToPoly(line(0, 0, 100, 100), BOX);
  assert.strictEqual(got.length, 1);
  const e = got[0];
  assert.ok(near(e.start.x, 0) && near(e.start.y, 0), `start ${JSON.stringify(e.start)}`);
  assert.ok(near(e.end.x, 40) && near(e.end.y, 40), `end ${JSON.stringify(e.end)}`);
});

await t("a polyline is split into the runs that survive and every point lies inside", () => {
  // A U shape: down the left side inside the box, across below the box, back up outside it.
  const poly = { type: "LWPOLYLINE", layer: "GRID", handle: "2A", closed: false,
    points: [{ x: 10, y: 30, z: 0 }, { x: 10, y: -20, z: 0 }, { x: 60, y: -20, z: 0 }, { x: 60, y: 30, z: 0 }] };
  const got = clipEntityToPoly(poly, BOX);
  assert.ok(got.length >= 1, "nothing survived");
  for (const e of got) {
    assert.strictEqual(e.type, "LWPOLYLINE");
    for (const p of e.points) assert.ok(insideBox(p), `point outside the boundary: ${JSON.stringify(p)}`);
  }
  const first = got[0];
  assert.ok(near(first.points[0].x, 10) && near(first.points[0].y, 30), "the run starts where the polyline was inside");
});

await t("a closed rectangle that straddles the boundary is cut to it", () => {
  const poly = { type: "LWPOLYLINE", layer: "GRID", handle: "2B", closed: true,
    points: [{ x: -10, y: -10, z: 0 }, { x: 20, y: -10, z: 0 }, { x: 20, y: 20, z: 0 }, { x: -10, y: 20, z: 0 }] };
  const got = clipEntityToPoly(poly, BOX);
  assert.ok(got.length >= 1, "nothing survived");
  for (const e of got) for (const p of e.points) assert.ok(insideBox(p), `point outside the boundary: ${JSON.stringify(p)}`);
});

await t("a closed rectangle that encloses the boundary contributes nothing, its edges are all outside", () => {
  const poly = { type: "LWPOLYLINE", layer: "GRID", handle: "2C", closed: true,
    points: [{ x: -10, y: -10, z: 0 }, { x: 60, y: -10, z: 0 }, { x: 60, y: 60, z: 0 }, { x: -10, y: 60, z: 0 }] };
  assert.deepStrictEqual(clipEntityToPoly(poly, BOX), []);
});

// The composer: a 21 x 21 grid of full-length lines, the drawing the served build showed as a band.
const gridEntities = [];
for (let i = 0; i <= 20; i++) {
  gridEntities.push(line(0, i * 5, 100, i * 5, `V${i}`));
  gridEntities.push(line(i * 5, 0, i * 5, 100, `H${i}`));
}
const refDoc = { layers: [{ name: "GRID", color: 3 }], entities: gridEntities, units: "mm" };
const buildStore = async () => {
  const st = new XrefStore("/host.dxf", () => refDoc, () => 1);
  const ref = await st.attach("xclip-ref.dxf", { name: "xclip-ref", kind: "attach" });
  return { st, ref };
};

await t("composeXrefs cuts the whole grid to the boundary: nothing sticks out past 40", async () => {
  const { st, ref } = await buildStore();
  st.setClip(ref.id, BOX);
  const composed = composeXrefs(st, { units: "mm" });
  const ents = composed.flatMap((c) => c.entities);
  assert.ok(ents.length > 0, "no geometry composed");
  let maxX = -Infinity, maxY = -Infinity;
  for (const e of ents) {
    const pts = e.type === "LINE" ? [e.start, e.end] : e.points;
    for (const p of pts) { maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  }
  assert.ok(maxX <= 40 + 1e-6, `geometry reaches x=${maxX}, past the 40 mm boundary`);
  assert.ok(maxY <= 40 + 1e-6, `geometry reaches y=${maxY}, past the 40 mm boundary`);
});

const sampleArc = (e, steps = 24) => {
  const a0 = e.startAngle * Math.PI / 180;
  let a1 = e.endAngle * Math.PI / 180;
  while (a1 <= a0) a1 += Math.PI * 2;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * (i / steps);
    pts.push({ x: e.center.x + e.radius * Math.cos(a), y: e.center.y + e.radius * Math.sin(a) });
  }
  return pts;
};

await t("a circle that crosses the boundary is cut into the arcs that survive it", () => {
  const src = { type: "CIRCLE", layer: "GRID", center: { x: 20, y: 20, z: 0 }, radius: 25 };
  const got = clipEntityToPoly(src, BOX);
  assert.ok(got.length >= 1, "nothing survived");
  assert.ok(got.every((e) => e.type === "ARC"), "a cut circle is drawn as arcs");
  for (const e of got) for (const p of sampleArc(e)) assert.ok(insideBox(p), `arc point outside the boundary: ${JSON.stringify(p)}`);
});

await t("a circle inside the boundary is left exactly as it was", () => {
  const src = { type: "CIRCLE", layer: "GRID", center: { x: 20, y: 20, z: 0 }, radius: 10 };
  const got = clipEntityToPoly(src, BOX);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0], src);
});

await t("a circle wholly outside is dropped", () => {
  assert.deepStrictEqual(clipEntityToPoly({ type: "CIRCLE", layer: "GRID", center: { x: 200, y: 200, z: 0 }, radius: 5 }, BOX), []);
});

await t("a circle whose own line lies outside the boundary but surrounds it contributes nothing", () => {
  const src = { type: "CIRCLE", layer: "GRID", center: { x: 20, y: 20, z: 0 }, radius: 30 };
  assert.deepStrictEqual(clipEntityToPoly(src, BOX), []);
});

await t("an arc crossing the boundary is trimmed to the part inside", () => {
  const src = { type: "ARC", layer: "GRID", center: { x: 20, y: 20, z: 0 }, radius: 25, startAngle: 0, endAngle: 90 };
  const got = clipEntityToPoly(src, BOX);
  assert.ok(got.length >= 1, "nothing survived");
  for (const e of got) for (const p of sampleArc(e)) assert.ok(insideBox(p), `arc point outside the boundary: ${JSON.stringify(p)}`);
});

await t("the reference is found by the name XATTACH reports and by the file name with its extension", async () => {
  const { st } = await buildStore();
  assert.ok(st.byName("xclip-ref"), "by the reported name");
  assert.ok(st.byName("XCLIP-REF"), "case-insensitively");
  assert.ok(st.byName("xclip-ref.dxf"), "by the attached file name");
  assert.strictEqual(st.byName("nope"), undefined, "an unknown name still misses");
});

await t("composeXrefs with the clip OFF still draws the whole reference", async () => {
  const { st, ref } = await buildStore();
  st.setClip(ref.id, BOX);
  st.setClipOn(ref.id, false);
  const composed = composeXrefs(st, { units: "mm" });
  const ents = composed.flatMap((c) => c.entities);
  let maxX = -Infinity, maxY = -Infinity;
  for (const e of ents) {
    const pts = e.type === "LINE" ? [e.start, e.end] : e.points;
    for (const p of pts) { maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  }
  assert.ok(maxX >= 100 && maxY >= 100, `clip OFF should draw the whole grid, got x=${maxX} y=${maxY}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();
