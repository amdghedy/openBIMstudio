// tests/sheet-viewport-resize.test.cjs
//
// The other half of sheet editing. Move and persistence already worked; a
// placed viewport kept the size it was created at, because the sheet SVG drew
// no resize handle and the drag handler only ever moved things (measured on
// the served build 2026-12-20: zero elements matching resize/handle/grip in
// the sheet SVG).
//
// The fix: `resizeViewportRect` in src/modules/sheets/sheet-placement.ts does
// the arithmetic (opposite corner anchored, minimum and maximum honoured), and
// the panel draws four corner handles on the selected viewport that start a
// resize drag.
//
// Run: node tests/sheet-viewport-resize.test.cjs
// CI:  test:sheet-viewport-resize (package.json — auto-discovered)

const { execSync } = require("child_process");
const fs = require("fs"), path = require("path"), assert = require("assert");

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => assert.deepStrictEqual(a, b, m);

const root = path.resolve(__dirname, "..");
const tmpOut = fs.mkdtempSync(path.join(root, ".sheet-resize-test-"));
fs.writeFileSync(path.join(tmpOut, "package.json"), '{"type": "commonjs"}');
process.on("exit", () => {
  try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch { /* */ }
});
execSync(
  "npx tsc src/modules/sheets/sheet-placement.ts"
  + " --outDir " + JSON.stringify(tmpOut)
  + " --module commonjs --moduleResolution node --target ES2022 --skipLibCheck --noCheck",
  { cwd: root, stdio: "inherit", shell: true },
);
const find = (name) => {
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { const r = walk(p); if (r) return r; }
      else if (f.name === name) return p;
    }
    return null;
  };
  return walk(tmpOut);
};
const { resizeViewportRect } = require(find("sheet-placement.js"));

const START = { x: 20, y: 20, w: 96, h: 82 };

// ── Each corner anchors the opposite one ───────────────────────────────────
{
  eq(resizeViewportRect(START, "se", 10, 5), { x: 20, y: 20, w: 106, h: 87 },
    "south-east drag grows right and down, top-left anchored");
  eq(resizeViewportRect(START, "nw", 10, 5), { x: 30, y: 25, w: 86, h: 77 },
    "north-west drag moves the corner in and keeps the south-east corner put");
  eq(resizeViewportRect(START, "ne", 10, 5), { x: 20, y: 25, w: 106, h: 77 },
    "north-east keeps the south-west corner put");
  eq(resizeViewportRect(START, "sw", 10, 5), { x: 30, y: 20, w: 86, h: 87 },
    "south-west keeps the north-east corner put");
}

// The anchored edge must not creep: for every corner the untouched edges are
// identical to the start rect's.
{
  const corners = ["nw", "ne", "sw", "se"];
  for (const c of corners) {
    const r = resizeViewportRect(START, c, 12, 7);
    if (c === "se" || c === "ne") ok(r.x === START.x, `${c}: left edge held`);
    else ok(r.x + r.w === START.x + START.w, `${c}: right edge held`);
    if (c === "se" || c === "sw") ok(r.y === START.y, `${c}: top edge held`);
    else ok(r.y + r.h === START.y + START.h, `${c}: bottom edge held`);
  }
}

// ── Minimum size, dragging past the opposite edge ─────────────────────────
{
  const collapsed = resizeViewportRect(START, "se", -500, -500, { minW: 20, minH: 20 });
  eq(collapsed, { x: 20, y: 20, w: 20, h: 20 },
    "dragging the south-east corner past the minimum stops at 20 x 20 with the top-left held");

  const collapsedNw = resizeViewportRect(START, "nw", 500, 500, { minW: 20, minH: 20 });
  eq(collapsedNw, { x: 96, y: 82, w: 20, h: 20 },
    "dragging the north-west corner past the minimum stops at 20 x 20 with the south-east corner held");
}

// ── Maximum size ──────────────────────────────────────────────────────────
{
  const big = resizeViewportRect(START, "se", 1000, 1000, { maxW: 300, maxH: 200 });
  eq(big, { x: 20, y: 20, w: 300, h: 200 }, "the maximum is honoured");
}

// ── Defaults and rounding ─────────────────────────────────────────────────
{
  const d = resizeViewportRect(START, "se", 0, 0);
  eq(d, START, "a zero drag changes nothing");
  const r = resizeViewportRect(START, "se", 3.33333, 1.11111);
  eq(r, { x: 20, y: 20, w: 99.3, h: 83.1 }, "the result is rounded to 0.1 mm");
}

// ── The panel wiring ──────────────────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(root, "src/features/sheets-2d-panel.ts"), "utf8");
  ok(/resizeViewportRect/.test(src), "the panel calls resizeViewportRect");
  ok(/data-viewport-resize/.test(src), "corner handles are marked for hit-testing");
  ok(/data-resize-vp/.test(src), "each handle names the viewport it resizes");
  ok(/mode: "resize"/.test(src), "the drag state carries a resize mode");
  ok(/Resize viewport/.test(src), "a resize is its own undo label");
  ok(/if \(selectedVpId === vp\.id\)/.test(src), "handles are drawn only on the selected viewport");
}

console.log(`sheet viewport resize: ${n} assertions passed`);
