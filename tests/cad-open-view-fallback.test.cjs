/**
 * A saved view that shows nothing must not be the view the drawing opens on.
 *
 * The real file (NEW_LAYOUT_CRVAN22.dwg) stores its view at centre (960.07,
 * 25.64) height 1472.23 with a 41.45° rotation, while its content sits at
 * x 605,937 to 613,862 and y 807,121 to 812,759. Opening on that view put a
 * blank canvas in front of a loaded drawing: the view is inside the content
 * bounds (the file also holds geometry near the origin), so the bounds guard in
 * savedViewToView accepted it, and nothing drawable is in the box it covers.
 *
 * These cases use his numbers.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "open-view-fallback-"));
execSync(
  `npx tsc src/modules/cad-viewer/viewer-math.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "pipe" },
);
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const M = require(find(out, "viewer-math.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

const L = (x1, y1, x2, y2) => ({ type: "LINE", layer: "0", start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const PT = (x, y) => ({ type: "POINT", layer: "0", position: { x, y } });

// The corridor: the drawing's real content, at grid coordinates.
const corridor = [];
for (let i = 0; i < 300; i++) {
  const x = 605937 + i * 26, y = 807121 + i * 18;
  corridor.push(L(x, y, x + 40, y + 12));
}
// The origin cluster the file also holds: points and a few small marks near 0,0.
const origin = [];
for (let i = 0; i < 200; i++) origin.push(PT(900 + i, 20 + i));
const all = [...origin, ...corridor];

const SAVED = { cx: 960.0712158049319, cy: 25.64070178509553, height: 1472.2327295914026, twist: 41.44875228950279 };
const W = 1230, H = 633;

t("the saved view passes the bounds guard, so the guard is not the defence", () => {
  const b = M.contentBounds(all);
  const sv = M.savedViewToView(SAVED, b, W, H, true);
  assert.ok(sv, "savedViewToView must still accept it - that is why the content check exists");
});

t("his saved view shows nothing drawable: the open must fall back", () => {
  const b = M.contentBounds(all);
  const sv = M.savedViewToView(SAVED, b, W, H, true);
  const shown = M.viewShowsContent(sv, all);
  assert.strictEqual(shown.shown, 0, `expected no drawable entity in the saved view, got ${shown.shown}`);
});

t("a saved view over the corridor is kept", () => {
  const b = M.contentBounds(all);
  const overCorridor = { cx: 609900, cy: 809900, height: 1472.2327295914026, twist: 0 };
  const sv = M.savedViewToView(overCorridor, b, W, H, true);
  assert.ok(sv, "a saved view over the content must survive the guard");
  const shown = M.viewShowsContent(sv, all);
  assert.ok(shown.shown > 0, "a saved view over the corridor must count its geometry");
});

t("zero-extent points do not count as something on screen", () => {
  const v = { cx: 960, cy: 25, scale: 0.43, w: W, h: H };
  const shown = M.viewShowsContent(v, origin);
  assert.strictEqual(shown.shown, 0, "a box full of POINTs draws nothing and must not count");
});

t("a view showing part of the drawing reports what it shows", () => {
  const v = { cx: 609900, cy: 809900, scale: 0.43, w: W, h: H };
  const shown = M.viewShowsContent(v, all);
  assert.ok(shown.shown > 0 && shown.total === all.length, `expected a positive count, got ${JSON.stringify(shown)}`);
});

t("the viewer asks the question and fits instead of opening on nothing", () => {
  const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(p.includes("M.viewShowsContent(sv, modelEnts)"), "the saved view is checked against what it shows");
  assert.ok(p.includes("looks at empty space"), "the fallback is explained in the command log");
  assert.ok(/if \(sv && !svShowsNothing\)/.test(p), "the saved view is only applied when it shows something");
});

t("the zoom percentage is measured against the working view, not junk-widened bounds", () => {
  const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(p.includes("const zoomBase = M.zoomReadoutBase(layoutI, bounds, openFitBounds);"), "the zoom baseline is the working fit in model space, and the sheet in a layout");
  assert.ok(!/fitView\(bounds, view\.w, view\.h\)\.scale \* 100/.test(p), "the percentage must not divide by a fit of the whole content box");
});


t("the first open uses the declared extents, and Zoom Extents still covers everything", () => {
  // His file declares the corridor as its extents and puts stray geometry
  // 610,000 ft away at the origin, so contentBounds is 3 million units wide.
  const declared = { minX: 605937.4689457719, minY: 807121.7468769313, maxX: 613862.9365772246, maxY: 812759.2388 };
  const content = { minX: -610657.6879278137, minY: 163.8563, maxX: 2450896.020966953, maxY: 3248622.8148 };
  const open = M.fitView(declared, W, H, 0.06, 0);
  const all = M.fitView(content, W, H, 0.06, 0);
  const openShown = M.viewShowsContent(open, all.length ? all : corridor);
  assert.ok(open.scale / all.scale > 100, "opening on the declared extents must be far closer than fitting everything");
  assert.ok(M.viewShowsContent(open, corridor).shown > 0, "the declared extents must show the drawing");
  assert.ok(M.viewShowsContent(all, corridor).shown > 0, "Zoom Extents must still show the drawing");
  const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(p.includes("openFitBounds = declared ??"), "the first open uses the file's declared extents");
  assert.ok(p.includes("const declared = M.usableExtentsBox(doc.extents);"),
    "the declared extents are read from the document through the guard");
  // The guard rejects a box with no extent in one axis: a DXF whose extents come
  // from insertion points only reports height 0, and fitting that divides by zero.
  assert.strictEqual(M.usableExtentsBox({ min: { x: 0, y: 0 }, max: { x: 200, y: 0 } }), null,
    "a zero-height box is not a view");
  assert.deepStrictEqual(M.usableExtentsBox({ min: { x: declared.minX, y: declared.minY }, max: { x: declared.maxX, y: declared.maxY } }), declared,
    "the corridor extents pass through the guard unchanged");
});


t("framing the drawing keeps the file's own rotation", () => {
  const p = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(p.includes("const fitTwist = ucsActive && doc.savedView?.twist"),
    "the fit must take the file's saved rotation when UCS display is on");
  assert.ok(p.includes("view = M.fitView(fitTo, view.w, view.h, 0.06, fitTwist)"),
    "the fit must pass that rotation as the view's rotation");
});

t("a fit at the file's rotation turns his corridor horizontal, not vertical", () => {
  const W = 1200, H = 700, twist = 41.449;
  const declared = { minX: 605937.4689457719, minY: 807121.7468769313, maxX: 613862.9365772246, maxY: 812759.2388 };
  const corridor = { minX: 607343, minY: 807121, maxX: 607343 + 199 * 30, maxY: 807121 + 199 * 25 };
  const v = M.fitView(declared, W, H, 0.06, twist);
  assert.strictEqual(v.rot, twist, "the view rotation is the file's saved rotation");
  // Screen angle is world angle + view rotation (rotPair). His corridor's long
  // axis is -37.1 deg; +4.3 is horizontal, -78.6 would be vertical.
  const screen = -37.12 + v.rot;
  const off = Math.abs((((screen % 180) + 180) % 180) - 0);
  const dist = Math.min(off, 180 - off);
  assert.ok(dist < 10, `the corridor must lie near horizontal on screen, got ${screen.toFixed(1)} deg`);
  // And it still centres on the box it was given.
  assert.strictEqual(v.cx, (declared.minX + declared.maxX) / 2, "the fit centres on the corridor");
  assert.ok(v.scale > 0, "the fit has a usable scale");
});

console.log(`\ncad-open-view-fallback: ${pass} passed, ${fail} failed`);
