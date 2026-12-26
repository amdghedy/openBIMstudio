// BASE, RENAME, MINSERT and XBIND: the reference and naming batch.
//
// BASE is a value the file itself carries ($INSBASE), so the proof that matters
// is a round trip: what the writer puts in the file is what the reader gives
// back. The other three act on the drawing's own state, so they are pinned on
// the viewer source where they live: a layer rename must move the objects that
// sat on that layer, a bound reference must hand its prefixed layers over to
// local layers, and a block array must place rows x columns references.
const fs = require("fs"), assert = require("assert"), path = require("path"), os = require("os"), crypto = require("crypto");
const { execSync } = require("child_process");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const root = path.resolve(__dirname, "..");
const viewer = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

// The writer and the reader import each other's neighbours, so the round trip
// is compiled once into a temp dir and required from there.
// Inside the repo so the compiled modules resolve the repo's node_modules.
const out = fs.mkdtempSync(path.join(root, ".xbind-"));
// The repo is an ES-module package; the compiled output is CommonJS.
fs.writeFileSync(path.join(out, "package.json"), '{"type":"commonjs"}');
execSync(
  `npx tsc src/modules/drawings/dxf-writer.ts src/modules/drawings/dxf-reader.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`,
  { stdio: "pipe", cwd: root },
);
const findOut = (dir, name) => {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { const r = findOut(p, name); if (r) return r; } else if (f.name === name) return p;
  }
  return null;
};
const loadTs = (name) => require(findOut(out, name));

const W = loadTs("dxf-writer.js");
const R = loadTs("dxf-reader.js");

/* ── BASE: the file carries it ───────────────────────────────────────── */

t("the writer puts the base point in the header", () => {
  const doc = {
    units: "mm",
    layers: [{ name: "0", color: 7, lineType: "Continuous" }],
    entities: [],
    basePoint: { x: 12.5, y: -3.25, z: 0 },
  };
  const dxf = W.writeDxf(doc);
  assert.ok(dxf.includes("$INSBASE"), "the header must carry $INSBASE");
  const lines = dxf.split(/\r?\n/).map((s) => s.trim());
  const at = lines.indexOf("$INSBASE");
  assert.ok(at > 0, "$INSBASE must be a header variable");
  const pairs = lines.slice(at + 1, at + 7);
  assert.strictEqual(pairs[0], "10", "the x value is group 10");
  assert.strictEqual(Number(pairs[1]), 12.5, `x round-trips, got ${pairs[1]}`);
  assert.strictEqual(pairs[2], "20", "the y value is group 20");
  assert.strictEqual(Number(pairs[3]), -3.25, `y round-trips, got ${pairs[3]}`);
});

t("a drawing with no base point writes none, so the file means the origin", () => {
  const dxf = W.writeDxf({ units: "mm", layers: [{ name: "0", color: 7, lineType: "Continuous" }], entities: [] });
  assert.ok(!dxf.includes("$INSBASE"), "no base point means no $INSBASE, which reads as 0,0");
});

t("the reader gives the base point back", () => {
  const doc = {
    units: "mm",
    layers: [{ name: "0", color: 7, lineType: "Continuous" }],
    entities: [],
    basePoint: { x: 40, y: 25, z: 0 },
  };
  const back = R.parseDxf(W.writeDxf(doc));
  assert.ok(back.basePoint, "the parsed drawing must carry the base point");
  assert.strictEqual(back.basePoint.x, 40);
  assert.strictEqual(back.basePoint.y, 25);
});

/* ── the commands exist and are dispatched ───────────────────────────── */

t("all four commands are catalogued and dispatched", () => {
  for (const n of ["BASE", "RENAME", "MINSERT", "XBIND"]) {
    assert.ok(new RegExp('\\{ name: "' + n + '",').test(viewer), `${n} must be in CAD_COMMANDS`);
    assert.ok(viewer.includes(`cmd === "${n}"`), `${n} must be dispatched`);
  }
});

/* ── RENAME moves what sat on the old name ───────────────────────────── */

t("renaming a layer moves the objects that sat on it", () => {
  const at = viewer.indexOf('cmd === "RENAME"');
  assert.ok(at > 0, "RENAME must be dispatched");
  const body = viewer.slice(at, viewer.indexOf('if (cmd === "MINSERT"', at));
  assert.ok(/hit\.name = to/.test(body), "the layer record takes the new name");
  assert.ok(/e\.layer === was/.test(body) && /e\.layer = to/.test(body), "every object on the old layer follows it");
  assert.ok(/currentLayer === was/.test(body), "the current layer follows too, so CLAYER cannot point at a name that is gone");
  assert.ok(/already exists/.test(body), "a clash is refused rather than merged silently");
  assert.ok(/blockLib\.rename\(from, to\)/.test(body), "a block is renamed through the library");
});

/* ── MINSERT places rows x columns ───────────────────────────────────── */

t("MINSERT places one reference per cell", () => {
  const at = viewer.indexOf('cmd === "MINSERT"');
  const body = viewer.slice(at, viewer.indexOf('if (cmd === "XBIND"', at));
  assert.ok(/for \(let r = 0; r < rows; r\+\+\)/.test(body) && /for \(let c = 0; c < cols; c\+\+\)/.test(body), "it must loop rows and columns");
  assert.ok(/instantiateBlock\(def, \{ x: b\.x \+ c \* dx, y: b\.y \+ r \* dy \}/.test(body), "each cell is placed at its own offset");
  assert.ok(/addEntities\(placed\)/.test(body), "one commit places the whole array");
  assert.ok(/its own insert in this engine, not one array insert/.test(body), "the difference from AutoCAD's array insert is stated, not hidden");
});

/* ── XBIND hands the prefixed layers over ────────────────────────────── */

t("XBIND makes the reference's layers local and drops the prefix", () => {
  const at = viewer.indexOf('cmd === "XBIND"');
  assert.ok(at > 0, "XBIND must be dispatched");
  // Bound by the next command dispatch, not a character count: the handler grew
  // a store-first branch (XATTACH keeps references in an XrefStore, and XBIND
  // has to bind those too), which pushed the legacy lines past the old 2600
  // character window without changing them.
  const end = viewer.indexOf('cmd === "XCLIP"', at);
  const body = viewer.slice(at, end > at ? end : at + 6000);
  assert.ok(/rec\.layerPrefix/.test(body), "it must work from the reference's own layer prefix");
  assert.ok(/l\.name\.slice\(prefix\.length\)/.test(body), "the local name is the prefixed name without the prefix");
  assert.ok(/e\.layer === l\.name/.test(body) && /e\.layer = hit\.name/.test(body), "the geometry moves onto the local layer");
  assert.ok(/xrefs\.splice\(/.test(body) && /xrefManager\.detach\(rec\.name\)/.test(body), "the reference is gone once its symbols are local");
  assert.ok(/the reference itself is gone/.test(body), "the message says what happened to the reference");
});

/* ── the small message fix from the previous batch ───────────────────── */

t("the OSMODE refusal agrees in number", () => {
  assert.ok(!/bit\$\{unknown === 1 \? "" : "s"\}/.test(viewer), "the old singular/plural splice is gone");
  assert.ok(/bit 1 means nothing to this engine and was ignored/.test(viewer), "one bit reads as a singular sentence");
  assert.ok(/bits \$\{unknown\} mean nothing to this engine and were ignored/.test(viewer), "several bits read as a plural sentence");
});

fs.rmSync(out, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
