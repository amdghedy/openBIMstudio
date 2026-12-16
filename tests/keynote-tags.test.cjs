/**
 * Keynote tags - the drawing half, plus the stable numbering the legend needs.
 *
 * Run: npm run test:keynote-tags
 */
const fs = require("fs");
const path = require("path");

const repo = path.join(__dirname, "..");
const outDir = path.join(repo, ".tmp-keynote-tags-test");
let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log("  PASS " + name);
  } catch (err) {
    failed++;
    console.log("  FAIL " + name + ": " + (err && err.message ? err.message : err));
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

(async () => {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const { rolldown } = require("rolldown");
  for (const entry of ["render", "types", "legend-scene"]) {
    const bundle = await rolldown({ input: path.join(repo, "src/modules/keynotes", entry + ".ts"), platform: "node" });
    await bundle.write({ format: "cjs", dir: outDir, entryFileNames: entry + ".cjs" });
    await bundle.close();
  }
  const R = require(path.join(outDir, "render.cjs"));
  const T = require(path.join(outDir, "types.cjs"));
  const L = require(path.join(outDir, "legend-scene.cjs"));

  const tag = (patch) => Object.assign({
    id: "e1@v1", number: 1, code: "05 10 00.A", anchor: [2, 3], offsetMm: [1200, 1200], leader: true,
  }, patch || {});

  console.log("numbering (stable per view):");

  check("numbers run 1, 2, 3 in a fresh view", () => {
    T.importKeynotesState({ keynotes: [], assignments: [] });
    expect(T.nextKeynoteNumber("v1") === 1, "first is 1");
    T.assignKeynote({ elementId: "a", viewId: "v1", code: "c", offsetMm: [0, 0], leader: true, number: 0 });
    T.assignKeynote({ elementId: "b", viewId: "v1", code: "c", offsetMm: [0, 0], leader: true, number: 0 });
    const nums = T.getAssignments("v1").map((a) => a.number);
    expect(JSON.stringify(nums) === "[1,2]", "numbers " + JSON.stringify(nums));
  });

  check("removing the middle tag does not renumber the ones after it", () => {
    T.removeAssignment("a", "v1");
    const nums = T.getAssignments("v1").map((a) => a.number);
    expect(JSON.stringify(nums) === "[2]", "numbers " + JSON.stringify(nums));
    expect(T.nextKeynoteNumber("v1") === 3, "next " + T.nextKeynoteNumber("v1"));
  });

  check("each view numbers its own tags", () => {
    T.assignKeynote({ elementId: "c", viewId: "v2", code: "c", offsetMm: [0, 0], leader: true, number: 0 });
    expect(T.getAssignments("v2")[0].number === 1, "v2 starts at 1");
    expect(T.nextKeynoteNumber("v1") === 3, "v1 unaffected");
  });

  check("an older document's unnumbered tags are numbered on import, in order", () => {
    T.importKeynotesState({
      keynotes: [],
      assignments: [
        { elementId: "a", viewId: "v1", code: "c", offsetMm: [0, 0], leader: true },
        { elementId: "b", viewId: "v1", code: "c", offsetMm: [0, 0], leader: true },
      ],
    });
    const nums = T.getAssignments("v1").map((a) => a.number);
    expect(JSON.stringify(nums) === "[1,2]", "numbers " + JSON.stringify(nums));
  });

  console.log("tag geometry:");

  check("the bubble sits at the element anchor plus the stored millimetre offset", () => {
    const g = R.keynoteTagGeometry([tag({})], { mode: "number" })[0];
    expect(Math.abs(g.bubble.cx - 3.2) < 1e-9, "cx " + g.bubble.cx);
    expect(Math.abs(g.bubble.cz - 4.2) < 1e-9, "cz " + g.bubble.cz);
    expect(Math.abs(g.bubble.r - R.KEYNOTE_BUBBLE_RADIUS_M) < 1e-9, "r " + g.bubble.r);
  });

  check("the tag draws the number by default and the code on request", () => {
    expect(R.keynoteTagGeometry([tag({})])[0].label === "1", "number label");
    expect(R.keynoteTagGeometry([tag({})], { mode: "code" })[0].label === "05 10 00.A", "code label");
  });

  check("the leader runs from the bubble to the element, and to a given target when set", () => {
    const g = R.keynoteTagGeometry([tag({})])[0];
    expect(g.leader && Math.abs(g.leader.x2 - 2) < 1e-9 && Math.abs(g.leader.z2 - 3) < 1e-9, JSON.stringify(g.leader));
    const h = R.keynoteTagGeometry([tag({ leaderTarget: [9, 9] })])[0];
    expect(h.leader.x2 === 9 && h.leader.z2 === 9, JSON.stringify(h.leader));
  });

  check("a tag dropped on its own element draws no stub leader", () => {
    const g = R.keynoteTagGeometry([tag({ offsetMm: [0, 0] })])[0];
    expect(g.leader === null, JSON.stringify(g.leader));
  });

  check("a tag with the leader turned off draws none", () => {
    expect(R.keynoteTagGeometry([tag({ leader: false })])[0].leader === null, "no leader");
  });

  console.log("legend rows and the assignment join:");

  check("two tags on the same keynote share one legend row, counted", () => {
    const rows = R.keynoteLegendRows([tag({ number: 1 }), tag({ id: "e2", number: 2 })]);
    expect(rows.length === 1, "rows " + rows.length);
    expect(rows[0].count === 2, "count " + rows[0].count);
    expect(rows[0].number === 1, "number " + rows[0].number);
  });

  check("legend rows carry the description from the loaded keynote file", () => {
    const rows = R.keynoteLegendRows([tag({})], { "05 10 00.A": "Structural Steel" });
    expect(rows[0].title === "Structural Steel", "title " + rows[0].title);
  });

  check("tags are joined to element anchors, and a tag on a deleted element is skipped", () => {
    const assignments = [
      { elementId: "a", viewId: "v1", code: "c1", offsetMm: [0, 0], leader: true, number: 2 },
      { elementId: "gone", viewId: "v1", code: "c1", offsetMm: [0, 0], leader: true, number: 3 },
      { elementId: "b", viewId: "v1", code: "c2", offsetMm: [0, 0], leader: true, number: 1 },
    ];
    const anchors = { a: [1, 1], b: [5, 5] };
    const tags = R.keynoteTagsFromAssignments(assignments, (id) => anchors[id] || null);
    expect(tags.length === 2, "tags " + tags.length);
    expect(tags[0].number === 1 && tags[1].number === 2, "order " + tags.map((t) => t.number).join(","));
  });

  console.log("keynote legend table:");

  check("the legend table has a title, a header row and one row per keynote", () => {
    const scene = L.buildKeynoteLegendScene([
      { number: 1, code: "05 10 00.A", title: "Structural Steel", count: 3 },
      { number: 2, code: "09 21 00", title: "Gypsum Board", count: 1 },
    ]);
    const texts = scene.layers.symbols.map((e) => e.text).filter(Boolean);
    expect(texts.includes("Keynote Legend"), "title: " + texts.join(" | "));
    expect(texts.includes("No.") && texts.includes("Keynote") && texts.includes("Qty"), "headers");
    expect(texts.includes("Structural Steel") && texts.includes("Gypsum Board"), "descriptions");
    expect(texts.filter((t) => t === "3").length === 1, "count column carries 3");
  });

  check("an empty legend still draws its header and says why it is empty", () => {
    const scene = L.buildKeynoteLegendScene([], { emptyMessage: "No keynotes on this sheet" });
    const texts = scene.layers.symbols.map((e) => e.text).filter(Boolean);
    expect(texts.includes("No keynotes on this sheet"), "message: " + texts.join(" | "));
    expect(texts.includes("No."), "header still there");
  });

  check("the table size grows one row at a time", () => {
    const a = L.keynoteLegendSize(1);
    const b = L.keynoteLegendSize(3);
    expect(b.heightMm - a.heightMm === 2 * L.LEGEND_ROW_H_MM, "row height");
    expect(a.widthMm === b.widthMm, "width fixed by the columns");
  });

  console.log("\nkeynote tags: " + passed + " passed, " + failed + " failed");
  fs.rmSync(outDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log("FAILED:", e && e.stack ? e.stack : e); process.exit(1); });
