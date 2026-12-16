/**
 * R17 — Views-pipeline dimension fixes (Revit floor plan parity audit).
 *
 * Proves, against the real implementation (no mocks):
 *   - grid / level / hosted / opening references resolve instead of "?"
 *   - face references on point elements resolve (column footprint faces)
 *   - the angular vertex resolves against the real element list
 *   - tick styles are honoured (diagonal / dot / arrow)
 *   - no silent display-only EQ in the canonical engine: dimensions always
 *     report their measured value and follow the element when it moves
 *
 * Modules under test are compiled with the PROJECT's own TypeScript
 * settings (same approach as tests/documentation-2d.test.cjs) and loaded
 * as ESM.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const { pathToFileURL } = require("url");
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-dim-r17-"));
const tsconfigPath = path.join(out, "tsconfig.dim-r17.json");
fs.writeFileSync(tsconfigPath, JSON.stringify({
  extends: path.join(root, "tsconfig.json"),
  compilerOptions: { noEmit: false, allowImportingTsExtensions: false, outDir: out },
  include: [
    "src/modules/views/dimension-engine.ts",
    "src/modules/views/tag-engine.ts",
    "src/modules/views/references.ts",
    "src/modules/views/annotations.ts",
    "src/modules/views/scene.ts",
    "src/modules/views/hatch-patterns.ts",
    "src/modules/drawings/hatch-patterns.ts",
    "src/vite-env.d.ts",
  ].map((f) => path.join(root, f)),
}));

try {
  execSync("npx tsc -p " + tsconfigPath, { cwd: root, stdio: "pipe" });
} catch (e) {
  console.error("tsc failed");
  process.exit(1);
}

const rewriteEsmSpecifiers = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { rewriteEsmSpecifiers(p); continue; }
    if (!entry.name.endsWith(".js")) continue;
    const text = fs.readFileSync(p, "utf8");
    const rewritten = text.replace(/(from\s+|import\s*\(\s*|import\s+)(["'])(\.[^"']*)\2/g, (m, pre, q, spec) => {
      if (/\.[a-zA-Z0-9]+$/.test(spec)) return m;
      const base = path.join(path.dirname(p), spec);
      const target = fs.existsSync(base + ".js") ? spec + ".js"
        : fs.existsSync(path.join(base, "index.js")) ? spec + "/index.js" : null;
      return target ? pre + q + target + q : m;
    });
    if (rewritten !== text) fs.writeFileSync(p, rewritten);
  }
};
rewriteEsmSpecifiers(out);

const locate = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) { const found = locate(p, name); if (found) return found; }
    else if (entry.name === name) return p;
  }
  return null;
};
const req = async (name) => {
  const p = locate(out, name);
  assert.ok(p, name + " not produced by tsc");
  return import(pathToFileURL(p).href);
};

let pass = 0, fail = 0;
const t = (n, f) => {
  try { f(); pass++; console.log("  PASS " + n); }
  catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); }
};
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const nearPt = (p, x, y, z, eps = 1e-9) => {
  assert.ok(p, "expected a point, got null");
  near(p[0], x, eps); near(p[1], y, eps); near(p[2], z, eps);
};

async function main() {
const refs = await req("references.js");
const eng = await req("dimension-engine.js");
const tags = await req("tag-engine.js");
const scene = await req("scene.js");
const { makeReference, resolveReference } = refs;
const { resolveDimension } = eng;

// ── Model fixture ──────────────────────────────────────────────────────
// Fresh elements per test group (resolveReference mutates ref.valid only,
// but wall moves are expressed by rebuilding the list).
function model() {
  return [
    { id: "wall-a", type: "wall", name: "Wall A", params: { start: [0, 0], end: [6, 0], height: 3, thickness: 0.2, elevation: 0 } },
    { id: "wall-b", type: "wall", name: "Wall B", params: { start: [6, 0], end: [6, 4], height: 3, thickness: 0.2, elevation: 0 } },
    { id: "wall-c", type: "wall", name: "Wall C", params: { start: [0, 0], end: [0, 4], height: 3, thickness: 0.2, elevation: 0 } },
    { id: "door-1", type: "door", name: "Door", hostId: "wall-a", params: { width: 0.9, offsetAlongHost: 2, height: 2.1, thickness: 0.05, elevation: 0 } },
    { id: "win-1", type: "window", name: "Window", hostId: "wall-a", params: { width: 1.2, offsetAlongHost: 4.5, sillHeight: 0.9, height: 1.5, thickness: 0.05, elevation: 0 } },
    { id: "open-1", type: "vertical-opening", name: "Opening", hostId: "wall-a", params: { width: 1.0, offsetAlongHost: 5, height: 2.4, thickness: 0.1, elevation: 0 } },
    { id: "col-1", type: "column", name: "Column", params: { point: [5, 5], height: 3, thickness: 0.4, depth: 0.6, elevation: 0 } },
    { id: "grid-b", type: "grid", name: "Grid B", params: { start: [2, 0], end: [2, 4], label: "B", elevation: 0 } },
  ];
}
const ctx = {
  grids: [{ id: "grid-a", label: "A", start: [0, 0], end: [0, 6] }],
  levels: [{ id: "lvl-1", name: "Level 1", elevation: 3 }],
};
function dim(over) {
  return {
    id: "d1", viewId: "v1", kind: "aligned", styleId: "aligned-mm",
    offsetMm: 10, createdAt: 1, ...over,
  };
}

// ── Grid references ────────────────────────────────────────────────────
t("grid datum resolves to its midpoint by default", () => {
  nearPt(resolveReference(makeReference("grid", "grid-a"), model(), ctx), 0, 0, 3);
});
t("grid datum endpoints via endpointIndex", () => {
  nearPt(resolveReference(makeReference("grid", "grid-a", { endpointIndex: 0 }), model(), ctx), 0, 0, 0);
  nearPt(resolveReference(makeReference("grid", "grid-a", { endpointIndex: 1 }), model(), ctx), 0, 0, 6);
});
t("grid element fallback when no datum context is passed", () => {
  nearPt(resolveReference(makeReference("grid", "grid-b"), model()), 2, 0, 2);
});
t("unknown grid returns null", () => {
  assert.strictEqual(resolveReference(makeReference("grid", "grid-nope"), model(), ctx), null);
});
t("dimension on a grid reference resolves instead of '?'", () => {
  const els = model();
  const d = dim({
    kind: "linear",
    ref1: makeReference("grid", "grid-a"),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  });
  const r = resolveDimension(d, els, 100, ctx);
  assert.ok(r.valid, "dimension should be valid");
  assert.notStrictEqual(r.text, "?", "must not render '?'");
  near(r.value, 6);
});

// ── Level references ───────────────────────────────────────────────────
t("level datum resolves to the origin at its elevation", () => {
  nearPt(resolveReference(makeReference("level", "lvl-1"), model(), ctx), 0, 3, 0);
});
t("spot-elevation on a level reference reports the level height", () => {
  const r = resolveDimension(dim({
    kind: "spot-elevation",
    ref1: makeReference("level", "lvl-1"),
  }), model(), 100, ctx);
  assert.ok(r.valid);
  assert.strictEqual(r.text, "EL 3000");
  near(r.value, 3);
});
t("unknown level returns null", () => {
  assert.strictEqual(resolveReference(makeReference("level", "lvl-nope"), model(), ctx), null);
});

// ── Hosted / opening references ────────────────────────────────────────
t("hosted door resolves to its centre on the host wall", () => {
  nearPt(resolveReference(makeReference("hosted", "door-1"), model()), 2, 0, 0);
});
t("hosted door follows the host wall when it moves", () => {
  const els = model();
  nearPt(resolveReference(makeReference("hosted", "door-1"), els), 2, 0, 0);
  // Stretch the wall; the offset along the host does not change.
  els.find((e) => e.id === "wall-a").params.end = [8, 0];
  nearPt(resolveReference(makeReference("hosted", "door-1"), els), 2, 0, 0);
  // Move the door along the host.
  els.find((e) => e.id === "door-1").params.offsetAlongHost = 5;
  nearPt(resolveReference(makeReference("hosted", "door-1"), els), 5, 0, 0);
});
t("hosted offset clamps to the drawn opening (wall-hole rule)", () => {
  const els = model();
  // 6 m wall, 0.9 m door: centre must stay in [0.45, 5.55].
  els.find((e) => e.id === "door-1").params.offsetAlongHost = 5.9;
  nearPt(resolveReference(makeReference("hosted", "door-1"), els), 5.55, 0, 0);
});
t("opening reference resolves like a hosted element", () => {
  nearPt(resolveReference(makeReference("opening", "open-1"), model()), 5, 0, 0);
});
t("unhosted door falls back to its own point", () => {
  const els = model();
  const door = els.find((e) => e.id === "door-1");
  delete door.hostId;
  door.params.point = [3, 2];
  nearPt(resolveReference(makeReference("hosted", "door-1"), els), 3, 0, 2);
});
t("dimension on a hosted door resolves instead of '?'", () => {
  const els = model();
  const d = dim({
    kind: "linear",
    ref1: makeReference("hosted", "door-1"),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  });
  const r = resolveDimension(d, els, 100);
  assert.ok(r.valid);
  assert.notStrictEqual(r.text, "?");
  near(r.value, 4);
});
t("work-plane reference has no model and returns null", () => {
  assert.strictEqual(resolveReference(makeReference("work-plane", "wp-1"), model(), ctx), null);
});

// ── Face references on point elements ───────────────────────────────────
t("face reference on a column resolves to the footprint faces", () => {
  const els = model();
  // Column at (5,5): half-width 0.2 (thickness 0.4), half-depth 0.3.
  nearPt(resolveReference(makeReference("element-face", "col-1", { side: "right" }), els), 5.2, 0, 5);
  nearPt(resolveReference(makeReference("element-face", "col-1", { side: "left" }), els), 4.8, 0, 5);
  nearPt(resolveReference(makeReference("element-face", "col-1", { side: "top" }), els), 5, 0, 4.7);
  nearPt(resolveReference(makeReference("element-face", "col-1", { side: "bottom" }), els), 5, 0, 5.3);
});
t("faceIndex falls back to +X / -X faces on point elements", () => {
  const els = model();
  nearPt(resolveReference(makeReference("element-face", "col-1", { faceIndex: 0 }), els), 5.2, 0, 5);
  nearPt(resolveReference(makeReference("element-face", "col-1", { faceIndex: 1 }), els), 4.8, 0, 5);
});
t("face reference on a wall is unchanged (existing behaviour)", () => {
  const els = model();
  // Wall A along +X, thickness 0.2: face 0 is the +Z side.
  nearPt(resolveReference(makeReference("element-face", "wall-a", { faceIndex: 0 }), els), 3, 0, 0.1);
  nearPt(resolveReference(makeReference("element-face", "wall-a", { faceIndex: 1 }), els), 3, 0, -0.1);
});

// ── Angular vertex ─────────────────────────────────────────────────────
t("angular vertex resolves against the real element list", () => {
  const els = model();
  const d = dim({
    kind: "angular",
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
    ref2: makeReference("element-endpoint", "wall-c", { endpointIndex: 1 }),
    vertexRef: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
  });
  const r = resolveDimension(d, els, 100);
  assert.ok(r.valid);
  // The arc must be centred on the vertex (0,0) — not the midpoint (3,2)
  // of p1/p2, which the old empty-list resolution always fell back to.
  const arc = r.entities.find((e) => e.kind === "arc");
  assert.ok(arc, "angular dimension draws an arc");
  near(arc.cx, 0); near(arc.cz, 0);
  near(r.value, 90, 1e-6);
});
t("angular without a vertex still falls back to the midpoint", () => {
  const els = model();
  const d = dim({
    kind: "angular",
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
    ref2: makeReference("element-endpoint", "wall-c", { endpointIndex: 1 }),
  });
  const r = resolveDimension(d, els, 100);
  assert.ok(r.valid);
  const arc = r.entities.find((e) => e.kind === "arc");
  assert.ok(arc, "angular dimension draws an arc");
  near(arc.cx, 3); near(arc.cz, 2);
});

// ── Tick styles ────────────────────────────────────────────────────────
function dimEnds(d, els, styleId) {
  const r = resolveDimension(dim({ ...d, styleId }), els, 100, ctx);
  assert.ok(r.valid, "dimension should resolve");
  return r.entities;
}
t("diagonal tick: two diagonal line ticks, no circles or polylines", () => {
  const es = dimEnds({
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  }, model(), "aligned-mm");
  assert.strictEqual(es.filter((e) => e.kind === "line").length, 5, "2 witness + 1 dim + 2 ticks");
  assert.strictEqual(es.filter((e) => e.kind === "circle").length, 0);
  assert.strictEqual(es.filter((e) => e.kind === "polyline").length, 0);
});
t("dot tick: two filled circles at the dimension-line ends", () => {
  const es = dimEnds({
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  }, model(), "dot-mm");
  assert.strictEqual(es.filter((e) => e.kind === "line").length, 3, "2 witness + 1 dim line only");
  const dots = es.filter((e) => e.kind === "circle");
  assert.strictEqual(dots.length, 2);
  const off = scene.paperToWorld(10, 100);
  const centres = dots.map((c) => [c.cx, c.cz]).sort((a, b) => a[0] - b[0]);
  near(centres[0][0], 0); near(centres[0][1], off);
  near(centres[1][0], 6); near(centres[1][1], off);
  // Filled with the printed ink, not the style highlight: a sheet prints ink.
  assert.ok(dots.every((c) => c.fill && c.fill.color === eng.DIMENSION_INK), "dots are filled with the printed ink");
});
t("arrow tick: two filled triangles, tips on the witness points", () => {
  const es = dimEnds({
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  }, model(), "decimal-m");
  assert.strictEqual(es.filter((e) => e.kind === "line").length, 3, "2 witness + 1 dim line only");
  const arrows = es.filter((e) => e.kind === "polyline");
  assert.strictEqual(arrows.length, 2);
  const off = scene.paperToWorld(10, 100);
  const tips = arrows.map((a) => a.points[0]).sort((a, b) => a[0] - b[0]);
  near(tips[0][0], 0); near(tips[0][1], off);
  near(tips[1][0], 6); near(tips[1][1], off);
  assert.ok(arrows.every((a) => a.closed && a.fill && a.fill.color === eng.DIMENSION_INK), "arrows are closed and filled with the printed ink");
  assert.ok(arrows.every((a) => a.points.length === 3), "arrow is a triangle");
});

// ── Tags on datum references ───────────────────────────────────────────
t("tag on a grid reference resolves its anchor", () => {
  const r = tags.resolveTag({
    id: "t1", viewId: "v1", ref: makeReference("grid", "grid-a"),
    kind: "category", offsetMm: [0, 0], leader: false, leaderShape: "none", rotation: 0, createdAt: 1,
  }, model(), 100, ctx);
  assert.ok(r.valid, "tag should resolve against the grid datum");
});

// ── EQ: no silent display-only equality in the canonical engine ───────
t("dimensions never emit EQ text", () => {
  const els = model();
  const r = resolveDimension(dim({
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  }), els, 100);
  assert.ok(r.valid);
  assert.notStrictEqual(r.text, "EQ");
});
t("a dimension follows the element when it moves (no hidden enforcement)", () => {
  const els = model();
  const d = dim({
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  });
  near(resolveDimension(d, els, 100).value, 6);
  els.find((e) => e.id === "wall-a").params.end = [8, 0];
  const r = resolveDimension(d, els, 100);
  near(r.value, 8);
  assert.notStrictEqual(r.text, "EQ");
});

// ── Printed ink (sheet/PDF colour) ─────────────────────────────────────
// A dimension style's colour is a screen highlight. What a sheet prints is the
// drawing's annotation ink, lines and text alike; a blue dimension reads faint
// next to the walls at print size.
t("every part of a dimension prints in the annotation ink, not the style highlight", () => {
  const ink = eng.DIMENSION_INK;
  assert.ok(ink, "DIMENSION_INK is exported");
  const d = dim({
    kind: "linear",
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  });
  const r = resolveDimension(d, model(), 100);
  assert.ok(r.valid && r.entities.length, "the dimension resolved");
  const colours = [];
  for (const e of r.entities) {
    if (e.stroke) colours.push(e.stroke.color);
    if (e.fill) colours.push(e.fill.color);
    if (e.kind === "text") colours.push(e.color);
  }
  assert.ok(colours.length >= 3, "lines and text both carry a colour");
  for (const c of colours) assert.strictEqual(c, ink, `printed colour ${c} is not the ink ${ink}`);
  assert.ok(!colours.includes("#1d4ed8"), "the blue style highlight never reaches the print");
});

t("the measurement text prints in the ink as well as the lines", () => {
  const d = dim({
    kind: "linear",
    ref1: makeReference("element-endpoint", "wall-a", { endpointIndex: 0 }),
    ref2: makeReference("element-endpoint", "wall-a", { endpointIndex: 1 }),
  });
  const r = resolveDimension(d, model(), 100);
  const texts = r.entities.filter((e) => e.kind === "text");
  assert.ok(texts.length >= 1, "the dimension has a text entity");
  for (const t of texts) assert.strictEqual(t.color, eng.DIMENSION_INK);
});

t("the ink is distinct from every style colour, so no style can bring the highlight back", () => {
  const ink = eng.DIMENSION_INK;
  for (const st of eng.DEFAULT_DIM_STYLES ?? []) {
    assert.notStrictEqual(st.color, ink, `style ${st.id} uses the print ink as its highlight`);
  }
});

console.log(`\nplan-dimensions-r17: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
