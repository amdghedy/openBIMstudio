/* #1012 follow-up: XCLIP and XBIND must work on the reference the user actually
 * attaches. XATTACH (and the ribbon Attach button) fill an XrefStore and draw
 * the composed entities; the legacy `xrefs` array is only filled by the old
 * merge-into-drawing path. Both commands guarded on `xrefs`, so on the served
 * build XCLIP and XBIND answered "this drawing has no attached references" one
 * line after XATTACH reported loading one. This pins the store side of the fix:
 * a clip set on a reference is honoured by the composer, OFF stops it clipping,
 * DELETE removes it, and a bound reference leaves the store.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "xref-store-"));
fs.symlinkSync(path.join(__dirname, "..", "node_modules"), path.join(out, "node_modules"), "junction");
execSync(`npx tsc src/modules/drawings/xref-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "inherit" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r; } else if (f.name === n) return p; } };
const { XrefStore, composeXrefs } = require(find(out, "xref-engine.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const line = (x0, y0, x1, y1) => ({ type: "LINE", layer: "GRID", start: { x: x0, y: y0, z: 0 }, end: { x: x1, y: y1, z: 0 } });
// A 100 x 100 grid corner-to-corner plus one line far outside it.
const refDoc = {
  layers: [{ name: "GRID", color: 3 }],
  entities: [
    line(0, 0, 100, 0), line(100, 0, 100, 100), line(100, 100, 0, 100), line(0, 100, 0, 0),
    line(0, 0, 100, 100),
    line(500, 500, 600, 600),
  ],
  units: "mm",
};
const store = () => new XrefStore("/host.dxf", () => refDoc, () => 1);
const composed = (s) => composeXrefs(s, { units: "mm" });

(async () => {
  const s = store();
  const ref = await s.attach("xclip-ref.dxf", { name: "xclip-ref", kind: "attach" });

  t("a reference attached the way XATTACH attaches is in the store", () => {
    assert.strictEqual(s.list().length, 1);
    assert.strictEqual(s.byName("xclip-ref").id, ref.id);
    const c = composed(s);
    assert.strictEqual(c.length, 1, "one composed reference");
    assert.strictEqual(c[0].entities.length, 6, "all six entities composed");
    assert.ok(c[0].entities.every((e) => String(e.layer).startsWith("xclip-ref|")), "composed layers carry the reference prefix");
  });

  t("a rectangle set on the reference clips what falls outside it", () => {
    s.setClip(ref.id, [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }]);
    const c = composed(s)[0];
    assert.ok(c.clipped > 0, `clipped ${c.clipped} entities`);
    assert.ok(c.entities.length < 6, "fewer entities drawn");
    assert.ok(c.entities.length >= 1, "the ones inside are still drawn");
  });

  t("XCLIP OFF draws the reference whole again", () => {
    s.setClipOn(ref.id, false);
    const c = composed(s)[0];
    assert.strictEqual(c.entities.length, 6, "all six back");
    assert.strictEqual(c.clipped, 0, "nothing clipped");
    assert.ok(s.byName("xclip-ref").clip, "the boundary is kept, not deleted");
  });

  t("XCLIP ON clips again, and DELETE removes the boundary", () => {
    s.setClipOn(ref.id, true);
    assert.ok(composed(s)[0].clipped > 0, "clipping is back on");
    s.setClip(ref.id, null);
    const c = composed(s)[0];
    assert.strictEqual(c.clipped, 0, "nothing clipped");
    assert.strictEqual(c.entities.length, 6, "all six drawn");
    assert.strictEqual(s.byName("xclip-ref").clip, undefined, "boundary gone");
  });

  t("binding a stored reference takes it out of the store", () => {
    const c = composed(s)[0];
    const before = c.entities.length;
    assert.ok(before > 0, "geometry to bind");
    const removed = s.detach(ref.id);
    assert.ok(removed.includes(ref.id), "detach reported the id");
    assert.strictEqual(s.list().length, 0, "store empty");
    assert.strictEqual(composed(s).length, 0, "nothing composed any more");
  });

  t("setClip refuses an id it does not know", () => {
    assert.strictEqual(s.setClip("nope", [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]), false);
    assert.strictEqual(s.setClipOn("nope", true), false);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
})();
