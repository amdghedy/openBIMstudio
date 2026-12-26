// Section & elevation generators honour per-view Visibility/Graphics: hidden categories and hide-rules draw nothing;
// halftone (category or filter rule) restyles to light grey; default VG leaves output unchanged.
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
let esbuild; try { esbuild = require("esbuild"); } catch { esbuild = null; }
// esbuild is in the lockfile (transitive); a missing install must FAIL, not silently skip.
if (!esbuild) { console.log("  FAIL esbuild is required to bundle the generators"); console.log("section-elevation-vg: 0 passed, 1 failed"); process.exit(1); }
const root = path.join(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "sevg-"));
const stub = (re, code) => ({ name: "stub-" + String(re), setup(b) {
  b.onResolve({ filter: re }, (a) => ({ path: a.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => (re.test(a.path) ? { contents: code, loader: "js" } : undefined));
} });
const build = (entry, file) => esbuild.build({
  entryPoints: [path.join(root, entry)], bundle: true, platform: "node", format: "cjs", outfile: path.join(out, file), logLevel: "silent",
  plugins: [
    { name: "stubs", setup(b) {
      const map = [
        [/features\/authoring$/, "module.exports = { getElements: () => globalThis.__els, getLevels: () => [] };"],
        [/view-templates\/view-templates-store$/, "module.exports = { viewTemplatesStore: { getEffectiveVg: () => globalThis.__vg } };"],
        [/phases\/phases$/, "module.exports = { phasesStore: { isVisible: () => true, phaseGraphicsFor: () => null } };"],
        [/design-options\/design-options$/, "module.exports = { designOptionsStore: { isVisible: () => true } };"],
      ];
      b.onResolve({ filter: /.*/ }, (a) => { for (const [re] of map) if (re.test(a.path)) return { path: a.path, namespace: "stub" }; });
      b.onLoad({ filter: /.*/, namespace: "stub" }, (a) => { for (const [re, code] of map) if (re.test(a.path)) return { contents: code, loader: "js" }; });
    } },
  ],
});
let S, E;

let pass = 0, fail = 0;
const tt = async (n, f) => { try { await f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + (e.stack || e.message).split("\n").slice(0, 3).join(" | ")); } };
const vg = (o = {}) => ({ categoryOverrides: {}, filters: [], showAnnotations: true, showModel: true, detailLevel: "medium", modelDisplay: "shaded", ...o });
const wall = (id, props = {}, params = {}) => ({ id, type: "wall", name: id, params: { start: [0, 0], end: [4, 0], height: 3, elevation: 0, thickness: 0.2, ...params }, properties: props });
const secDef = { id: "s", kind: "section", name: "S", scale: 50, discipline: "architecture", crop: null, createdAt: 0, updatedAt: 0, section: { cutLine: { x1: 2, z1: -2, x2: 2, z2: 2 }, lookDir: "right", top: 5, bottom: -1, farClip: 10 } };
const elevDef = { id: "e", kind: "elevation", name: "E", scale: 50, discipline: "architecture", crop: null, createdAt: 0, updatedAt: 0, elevation: { direction: "north", origin: [0, 0, 0], farClip: 20 } };
const count = (scene) => Object.values(scene.layers).reduce((n, l) => n + l.length, 0);
const strokes = (scene) => Object.values(scene.layers).flat().map((e) => e.stroke && e.stroke.color).filter(Boolean);
const run = async (gen, def, els, g) => { globalThis.__els = els; globalThis.__vg = g; return gen(def); };

(async () => {
  await build("src/modules/views/generators/section.ts", "section.cjs");
  await build("src/modules/views/generators/elevation.ts", "elevation.cjs");
  S = require(path.join(out, "section.cjs")); E = require(path.join(out, "elevation.cjs"));
  await tt("default VG: walls draw in both views", async () => {
    assert.ok(count(await run(S.generateSectionScene, secDef, [wall("w1")], vg())) > 0);
    assert.ok(count(await run(E.generateElevationScene, elevDef, [wall("w1")], vg())) > 0);
  });
  await tt("hidden category draws nothing", async () => {
    const g = vg({ categoryOverrides: { Walls: { visible: false, halftone: false, transparent: false } } });
    assert.equal(count(await run(S.generateSectionScene, secDef, [wall("w1")], g)), 0);
    assert.equal(count(await run(E.generateElevationScene, elevDef, [wall("w1")], g)), 0);
  });
  await tt("hide rule removes only matching elements", async () => {
    const rule = { id: "r", name: "r", category: "All", parameter: "FireRating", operator: "equals", value: "2h", hide: true, enabled: true };
    const els = [wall("a", { FireRating: "2h" }), wall("b", { FireRating: "1h" }, { start: [0, 1], end: [4, 1] })];
    const both = count(await run(E.generateElevationScene, elevDef, els, vg()));
    const one = count(await run(E.generateElevationScene, elevDef, els, vg({ filters: [rule] })));
    const none = count(await run(E.generateElevationScene, elevDef, [els[0]], vg({ filters: [rule] })));
    assert.ok(one > 0 && one < both, `${one} vs ${both}`); assert.equal(none, 0);
  });
  await tt("halftone (category and filter rule) restyles strokes to light grey", async () => {
    const base = strokes(await run(E.generateElevationScene, elevDef, [wall("a", { FireRating: "2h" })], vg()));
    assert.ok(base.some((c) => c !== "#9ca3af"));
    const cat = vg({ categoryOverrides: { Walls: { visible: true, halftone: true, transparent: false } } });
    const rule = vg({ filters: [{ id: "r", name: "r", category: "Walls", parameter: "FireRating", operator: "equals", value: "2h", hide: false, enabled: true, override: { halftone: true } }] });
    for (const g of [cat, rule]) {
      const e = strokes(await run(E.generateElevationScene, elevDef, [wall("a", { FireRating: "2h" })], g));
      assert.ok(e.length && e.every((c) => c === "#9ca3af"), JSON.stringify(e));
      const s = strokes(await run(S.generateSectionScene, secDef, [wall("a", { FireRating: "2h" })], g));
      assert.ok(s.length && s.every((c) => c === "#9ca3af"), JSON.stringify(s));
    }
  });
  await tt("a hidden host door/window no longer cuts an opening in the wall", async () => {
    const door = { id: "d", type: "door", name: "d", hostId: "w1", params: { position: [2, 0], width: 1, height: 2, elevation: 0, offset: 0.5 }, properties: {} };
    const withDoor = count(await run(E.generateElevationScene, elevDef, [wall("w1"), door], vg()));
    const hidden = count(await run(E.generateElevationScene, elevDef, [wall("w1"), door], vg({ categoryOverrides: { Doors: { visible: false, halftone: false, transparent: false } } })));
    const wallOnly = count(await run(E.generateElevationScene, elevDef, [wall("w1")], vg()));
    assert.equal(hidden, wallOnly, `${hidden} vs ${wallOnly}`); assert.ok(withDoor >= wallOnly);
  });
  console.log(`section-elevation-vg: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
