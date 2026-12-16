/**
 * Hatch island detection — nested-loop detection on the point pick, the three
 * island styles, the DXF group 75 round trip, and even-odd fill picking.
 *
 * Run: npm run test:hatch-islands
 */
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
const outDir = path.join(repo, ".tmp-hatch-islands-test");
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}: ${err && err.message ? err.message : err}`);
  }
}

function expect(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const { rolldown } = require("rolldown");
  for (const entry of ["hatch-patterns", "hatch-boundary", "dxf-writer", "dxf-reader"]) {
    const bundle = await rolldown({ input: path.join(repo, "src/modules/drawings", `${entry}.ts`), platform: "node" });
    await bundle.write({ format: "cjs", dir: outDir, entryFileNames: `${entry}.cjs` });
    await bundle.close();
  }
  const vmBundle = await rolldown({ input: path.join(repo, "src/modules/cad-viewer/viewer-math.ts"), platform: "node" });
  await vmBundle.write({ format: "cjs", dir: outDir, entryFileNames: "viewer-math.cjs" });
  await vmBundle.close();

  const HB = require(path.join(outDir, "hatch-boundary.cjs"));
  const { writeDxf } = require(path.join(outDir, "dxf-writer.cjs"));
  const { parseDxf } = require(path.join(outDir, "dxf-reader.cjs"));
  const M = require(path.join(outDir, "viewer-math.cjs"));

  const rect = (x0, y0, x1, y1) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
  const closedPoly = (pts, layer = "0") => ({ type: "LWPOLYLINE", layer, points: pts, closed: true });

  const geomOf = (entities) => HB.collectHatchGeometry(entities);

  console.log("hatch-boundary (island detection):");

  check("no island: a plain room reports one loop and no islands", () => {
    const res = HB.detectLoopsAt(geomOf([closedPoly(rect(0, 0, 100, 60))]), { x: 50, y: 30 });
    expect(res.ok, "detected");
    expect(res.islands.length === 0, `islands ${res.islands.length}`);
    expect(res.nest === 1, `nest ${res.nest}`);
    expect(Math.abs(res.area - 6000) < 1e-6, `area ${res.area}`);
  });

  check("one island: a column inside the room is found at depth 1", () => {
    const res = HB.detectLoopsAt(geomOf([closedPoly(rect(0, 0, 100, 60)), closedPoly(rect(40, 20, 60, 40))]), { x: 10, y: 10 });
    expect(res.ok, "detected");
    expect(res.islands.length === 1, `islands ${res.islands.length}`);
    expect(res.islands[0].depth === 1, `depth ${res.islands[0].depth}`);
    expect(Math.abs(res.islands[0].area - 400) < 1e-6, `island area ${res.islands[0].area}`);
    // Even-odd: the island is cut out of the 6000 room.
    expect(Math.abs(res.area - 5600) < 1e-6, `net area ${res.area}`);
  });

  check("nested islands: depth 2 is found and the net area alternates back in", () => {
    const ents = [closedPoly(rect(0, 0, 100, 60)), closedPoly(rect(20, 10, 80, 50)), closedPoly(rect(40, 20, 60, 40))];
    const res = HB.detectLoopsAt(geomOf(ents), { x: 5, y: 5 });
    expect(res.ok, "detected");
    expect(res.islands.length === 2, `islands ${res.islands.length}`);
    const depths = res.islands.map((i) => i.depth).sort();
    expect(depths[0] === 1 && depths[1] === 2, `depths ${depths}`);
    // 6000 - 2400 + 400
    expect(Math.abs(res.area - 4000) < 1e-6, `net area ${res.area}`);
  });

  check("traced room: a closed column inside loose walls is still an island", () => {
    const seg = (x0, y0, x1, y1) => ({ type: "LINE", layer: "0", start: { x: x0, y: y0 }, end: { x: x1, y: y1 } });
    const walls = [seg(0, 0, 100, 0), seg(100, 0, 100, 60), seg(100, 60, 0, 60), seg(0, 60, 0, 0)];
    const res = HB.detectLoopsAt(geomOf([...walls, closedPoly(rect(40, 20, 60, 40))]), { x: 10, y: 10 });
    expect(res.ok, "detected");
    expect(res.source === "traced", `source ${res.source}`);
    expect(res.islands.length === 1, `islands ${res.islands.length}`);
  });

  check("nest: a pick inside a nested closed object reports how deep it landed", () => {
    const ents = [closedPoly(rect(0, 0, 100, 60)), closedPoly(rect(20, 10, 80, 50))];
    const res = HB.detectLoopsAt(geomOf(ents), { x: 50, y: 30 });
    expect(res.ok, "detected");
    expect(res.nest === 2, `nest ${res.nest}`);
    // The innermost closed object is the boundary itself, so it has no islands.
    expect(res.islands.length === 0, `islands ${res.islands.length}`);
  });

  console.log("hatch-boundary (styles):");

  check("islandLoopsFor: ignore fills over, outer stops at depth 1, normal keeps every level", () => {
    const ents = [closedPoly(rect(0, 0, 100, 60)), closedPoly(rect(20, 10, 80, 50)), closedPoly(rect(40, 20, 60, 40))];
    const res = HB.detectLoopsAt(geomOf(ents), { x: 5, y: 5 });
    expect(HB.islandLoopsFor(res, "ignore").length === 1, "ignore");
    expect(HB.islandLoopsFor(res, "outer").length === 2, "outer");
    expect(HB.islandLoopsFor(res, "normal").length === 3, "normal");
  });

  check("isIslandStyle accepts the three styles and nothing else", () => {
    expect(HB.isIslandStyle("normal") && HB.isIslandStyle("outer") && HB.isIslandStyle("ignore"), "known styles");
    expect(!HB.isIslandStyle("OUTER") && !HB.isIslandStyle("none"), "unknown styles rejected");
  });

  console.log("DXF round trip (group 75):");

  check("writer writes 75 = 0/1/2 and the reader reads the style back", () => {
    for (const [style, code] of [[undefined, 0], ["normal", 0], ["outer", 1], ["ignore", 2]]) {
      const ent = {
        ...closedPoly(rect(0, 0, 100, 60)),
        hatch: {
          solid: false,
          pattern: "ANSI31",
          angle: 0,
          scale: 1,
          loops: [rect(0, 0, 100, 60), rect(20, 10, 80, 50)],
          ...(style ? { islandStyle: style } : {}),
        },
      };
      const dxf = writeDxf({ entities: [ent], layers: [{ name: "0", color: 7 }] });
      const text = typeof dxf === "string" ? dxf : Buffer.from(dxf).toString("utf8");
      expect(new RegExp(`\\n75\\n${code}\\n`).test(text), `group 75 = ${code} for ${style || "unset"}`);
      const back = parseDxf(text);
      const h = (back.entities || []).find((e) => e.hatch)?.hatch;
      expect(h, "hatch read back");
      expect((h.islandStyle || "normal") === (style || "normal"), `style back ${h.islandStyle} for ${style || "unset"}`);
      expect(h.loops.length === 2, `loops back ${h.loops.length}`);
    }
  });

  console.log("viewer-math (even-odd fill picking):");

  check("hatchFillHit: inside the fill hits, inside an island hole passes through", () => {
    const ent = {
      ...closedPoly(rect(0, 0, 100, 60)),
      hatch: { solid: true, loops: [rect(0, 0, 100, 60), rect(40, 20, 60, 40)] },
    };
    expect(M.hatchFillHit(ent, 10, 10), "fill hits");
    expect(!M.hatchFillHit(ent, 50, 30), "island hole passes through");
    expect(!M.hatchFillHit(ent, 200, 200), "outside misses");
  });

  fs.rmSync(outDir, { recursive: true, force: true });
  console.log(`\nhatch islands: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
