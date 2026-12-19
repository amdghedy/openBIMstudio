// A drawing whose block references would expand into millions of entities is
// opened with the references kept, unless the user has chosen otherwise.
//
// His Ground Floor RCP is 15.7 MB with 13,586 inserts: expanded it becomes
// 2,568,859 display entities (1.25 GB of heap), kept it is 50,529. Below the
// threshold nothing changes, and an explicit NATIVEBLOCKS ON or OFF always
// wins, so this is a default for the case that used to crash, not a new rule
// for every drawing.
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "..");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const src = fs.readFileSync(path.join(root, "src", "features", "cad-viewer.ts"), "utf8");

console.log("== native block references: automatic for large drawings ==");

t("the choice is three-state: the user's on, the user's off, or auto", () => {
  assert.ok(/const nativeBlocksChoice = \(\): "on" \| "off" \| "auto"/.test(src), "nativeBlocksChoice must keep the three states");
  assert.ok(/v === "1" \? "on" : v === "0" \? "off" : "auto"/.test(src), "stored 1/0 must map to on/off and unset to auto");
  assert.ok(/const nativeBlocksOn = \(\): boolean => nativeBlocksChoice\(\) === "on"/.test(src), "ON must still mean on");
});

t("auto keeps references only at or above the size where expansion explodes", () => {
  const m = src.match(/const NATIVE_BLOCKS_AUTO_BYTES = (\d+) \* 1024 \* 1024/);
  assert.ok(m, "the threshold must be stated in whole megabytes");
  assert.strictEqual(Number(m[1]), 8, "the threshold moved; say so in the commit and re-measure");
  assert.ok(/nativeBlocksChoice\(\) === "auto" && file\.size >= NATIVE_BLOCKS_AUTO_BYTES/.test(src), "auto must compare the file size, and only when the user has not chosen");
  assert.ok(/nativeBlocksOn\(\) \|\| nativeBlocksAuto\(file\)/.test(src), "an explicit ON must apply at any size");
});

t("the open path uses the rule, and says when it applied it", () => {
  assert.ok(/const keepNative = nativeBlocksFor\(file\);/.test(src), "the open path must ask the rule");
  assert.ok(/readCadFile\(file, \{ nativeBlocks: keepNative \}\)/.test(src), "the open path must pass the answer to the reader");
  assert.ok(/Block references kept native: this drawing is \$\{/.test(src), "the user must be told why his drawing opened with references kept");
  assert.ok(/NATIVEBLOCKS OFF expands them/.test(src), "the message must name the way out");
});

t("an explicit OFF is never overridden by the size rule", () => {
  // nativeBlocksAuto requires the "auto" state, so OFF (stored 0) can never reach it.
  const auto = src.match(/const nativeBlocksAuto = \(file: File\): boolean => (.+);/);
  assert.ok(auto, "nativeBlocksAuto must exist");
  assert.ok(/=== "auto"/.test(auto[1]), "auto must require the auto state, not merely the absence of ON");
});

t("NATIVEBLOCKS reports the state it is actually in", () => {
  assert.ok(/NATIVEBLOCKS: \$\{choice === "on" \? "ON" : choice === "off" \? "OFF" : "AUTO"\}/.test(src), "the command must name AUTO instead of claiming a default that is no longer true");
  assert.ok(/drawings over 8 MB/.test(src), "the AUTO line must say where the line is");
});

console.log(`\nnative-blocks-auto: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
