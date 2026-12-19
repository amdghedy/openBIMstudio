// The viewer's side of the block-reference decision: the user's explicit choice
// is three-state, and with no choice the mapper's own estimate decides. The
// numbers behind the decision come from mapDocument (see
// tests/native-blocks-estimate.test.cjs); this holds the wiring and the words
// the user sees.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = fs.readFileSync(path.join(root, "src", "features", "cad-viewer.ts"), "utf8");

console.log("== native block references: auto is decided by cost, not size ==");

t("the choice is three-state: the user's on, the user's off, or auto", () => {
  assert.ok(/const nativeBlocksChoice = \(\): "on" \| "off" \| "auto"/.test(src), "nativeBlocksChoice must keep the three states");
  assert.ok(/v === "1" \? "on" : v === "0" \? "off" : "auto"/.test(src), "stored 1/0 must map to on/off and unset to auto");
});

t("auto hands the decision to the mapper instead of guessing from bytes", () => {
  assert.ok(/const nativeBlocksFor = \(\): boolean \| undefined => \(nativeBlocksChoice\(\) === "auto" \? undefined : nativeBlocksOn\(\)\)/.test(src), "auto must pass no choice, so the mapper's estimate decides");
  assert.ok(!/NATIVE_BLOCKS_AUTO_BYTES|nativeBlocksAuto\(/.test(src), "the file-size rule must be gone");
  assert.ok(/readCadFile\(file, \{ nativeBlocks: nativeBlocksFor\(\) \}\)/.test(src), "the open path must pass the answer to the reader");
});

t("the user is told the estimate, the limit and the decision", () => {
  assert.ok(/Block references kept native: expanding them would make about \$\{fmtNumber\(bx\.estimate\)\} display entities, past the \$\{fmtNumber\(bx\.limit\)\}/.test(src), "the message must name both numbers");
  assert.ok(/NATIVEBLOCKS OFF expands them on the next open/.test(src), "the message must name the way out");
  assert.ok(/if \(bx\?\.kept\)/.test(src), "nothing is said when the drawing simply expanded");
  assert.ok(!/toLocaleString\(\)/.test(src), "the numbers go through fmtNumber, never the browser's locale");
});

t("NATIVEBLOCKS reports the state it is actually in", () => {
  assert.ok(/NATIVEBLOCKS: \$\{choice === "on" \? "ON" : choice === "off" \? "OFF" : "AUTO"\}/.test(src), "the command must name AUTO");
  assert.ok(/drawings whose block references would expand past the limit/.test(src), "the AUTO line must describe the rule it now follows");
});

t("the draw path culls a reference as one object when it is under a pixel", () => {
  assert.ok(/const bb = blockBoxOf\(e\);/.test(src), "the draw case must measure the reference's block");
  assert.ok(/M\.referenceIsSubPixel\(bb, \{ x: sx, y: sy \}, v\.scale\)/.test(src), "the decision must come from the shared rule");
  assert.ok(/function blockBoxOf\(e: Extract<DxfEntity, \{ type: "INSERT" \}>\)/.test(src), "the block box is computed once per definition, not per frame per instance");
  assert.ok(/blockBoxCacheDoc !== doc/.test(src), "the cache must reset when the drawing changes");
});

console.log(`\nnative-blocks-auto: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
