/* An OLE frame is a picture embedded in the drawing itself, not a raster the
   drawing points at: it is placed from the frame's own box, it travels with the
   file, and nothing in it may be offered as a file to supply. The fixture is
   synthetic - a real sheet's embedded pictures are private content. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "oleframe-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };

const frame = (h, extra) => ({ handle: h, type: "OLE2FRAME", layer: "0", color: { t: "byLayer" }, sourceApplication: "Picture (Metafile)", paperSpace: true, ...extra });
const doc = () => ({
  entities: [
    // Direct on the sheet: 20 x 10 units, a metafile.
    frame("10", { upperLeft: [0, 10, 0], lowerRight: [20, 0, 0], presentation: "wmf", presentationBytes: 1234, signature: "d7cdc69a" }),
    // The same sheet also places a block whose contents hold a frame.
    { handle: "11", type: "INSERT", block: "LEGENDS", layer: "0", position: [100, 0, 0], rotation: 90, xScale: 2, yScale: 2, zScale: 1, color: { t: "byLayer" } },
    frame("20", { upperLeft: [0, 1, 0], lowerRight: [2, 0, 0], presentation: "emf", presentationBytes: 99 }),
    // A frame with no area cannot be placed and is reported, not drawn.
    frame("30", { upperLeft: [5, 5, 0], lowerRight: [5, 9, 0], presentation: "raster" }),
  ],
  blockRecords: [
    { name: "*Paper_Space0", blockHandle: "1", entityHandles: ["10", "11"] },
    { name: "LEGENDS", blockHandle: "2", entityHandles: ["20"] },
  ],
  layers: [], linetypes: [],
});
const mapped = () => E.mapDocument(doc(), "dwg");
const imgs = () => [...((mapped().entities) || []), ...(mapped().layouts || []).flatMap((l) => l.entities)].filter((e) => e.type === "IMAGE");

t("a direct frame becomes an image with the frame's own box", () => {
  const d = mapped();
  const l = (d.layouts || []).find((x) => x.entities.some((e) => e.type === "IMAGE"));
  assert.ok(l, "a sheet carries the frame");
  const direct = l.entities.filter((e) => e.type === "IMAGE").find((e) => e.embedded === "wmf");
  assert.ok(direct, "the wmf frame is on the sheet");
  assert.strictEqual(direct.worldW, 20); assert.strictEqual(direct.worldH, 10);
  assert.strictEqual(direct.position.x, 0); assert.strictEqual(direct.position.y, 0);
  assert.strictEqual(direct.embeddedBytes, 1234);
});

t("an embedded picture carries no file and no picture bytes", () => {
  const j = JSON.stringify(mapped());
  assert.ok(!/d7cdc69a/.test(j), "the format signature is not carried into the document");
  const img = imgs()[0];
  assert.strictEqual(img.file, undefined);
  assert.ok(!("data" in img) && !("bytes" in img), "no payload field");
});

t("a frame nested in a placed block is placed once, through the INSERT transform", () => {
  const d = mapped();
  const nested = (d.layouts || []).flatMap((x) => x.entities).filter((e) => e.type === "IMAGE").filter((e) => e.embedded === "emf");
  assert.strictEqual(nested.length, 1, "one placement, not one per payload");
  const n = nested[0];
  // The handle is what joins the placement to the bytes in the registry: the
  // registry is keyed by it, and a frame that arrives without one cannot find
  // its own picture. On a real sheet every frame arrived nameless.
  assert.strictEqual(n.handle, "20", "the frame keeps the handle that joins it to its bytes");
  // Scale 2 turns the 2x1 frame into 4x2, and the 90-degree rotation puts its
  // axes along +Y, so the image still starts at the INSERT point.
  assert.ok(Math.abs(Math.hypot(n.u.x, n.u.y) - 4) < 1e-6, `u length ${Math.hypot(n.u.x, n.u.y)}`);
  assert.ok(Math.abs(Math.hypot(n.v.x, n.v.y) - 2) < 1e-6, `v length ${Math.hypot(n.v.x, n.v.y)}`);
  assert.ok(Math.abs(n.position.x - 100) < 1e-6 && Math.abs(n.position.y - 0) < 1e-6, `position ${n.position.x},${n.position.y}`);
});

t("no frame leaks into model space, and a frameless-area frame is skipped, not drawn", () => {
  const d = mapped();
  assert.strictEqual(((d.entities) || []).filter((e) => e.type === "IMAGE").length, 0);
  const all = imgs();
  assert.strictEqual(all.length, 2, "the zero-area frame is not drawn");
});

t("the skipped frame is named so the drawing reports it", () => {
  const d = mapped();
  const skipped = (d.summary || "") + JSON.stringify(d.skipped || {});
  assert.ok(/OLE2FRAME/.test(skipped), `summary mentions it: ${skipped.slice(0, 120)}`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
