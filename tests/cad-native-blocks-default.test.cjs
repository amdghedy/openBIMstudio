/**
 * A big drawing opens with its block references kept native (#868, part 2).
 *
 * Expanded, every reference is copied out into primitives before anything is
 * drawn, and on his 16 MB file that copy is what ran a 2 GB machine out of
 * memory: 1.82 GB pinned and a crash at 171 s, before "Loaded:" ever printed.
 *
 * The default is AUTO: a file of NATIVE_BLOCKS_AUTO_BYTES or more keeps its
 * references native, a smaller one expands them exactly as it always did. The
 * user's NATIVEBLOCKS ON or OFF wins in both directions, and the import summary
 * says which of the two shapes the reader produced.
 */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "native-blocks-default-"));
execSync(
  `npx tsc src/modules/drawings/native-blocks.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --ignoreDeprecations 5.0`,
  { cwd: root, stdio: "pipe" },
);
const N = require(path.join(out, "native-blocks.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };
const MB = 1024 * 1024;

t("only an explicit ON or OFF is a user choice", () => {
  assert.strictEqual(N.nativeBlocksChoice("1"), "on");
  assert.strictEqual(N.nativeBlocksChoice("0"), "off");
  assert.strictEqual(N.nativeBlocksChoice(null), "auto");
  assert.strictEqual(N.nativeBlocksChoice(undefined), "auto");
  assert.strictEqual(N.nativeBlocksChoice(""), "auto");
  assert.strictEqual(N.nativeBlocksChoice("yes"), "auto", "anything unrecognised must not silently disable the default");
});

t("AUTO keeps a big file native and expands a small one", () => {
  assert.strictEqual(N.nativeBlocksFor("auto", 16 * MB), true);
  assert.strictEqual(N.nativeBlocksFor("auto", N.NATIVE_BLOCKS_AUTO_BYTES), true, "the threshold itself qualifies");
  assert.strictEqual(N.nativeBlocksFor("auto", N.NATIVE_BLOCKS_AUTO_BYTES - 1), false);
  assert.strictEqual(N.nativeBlocksFor("auto", 4.8 * MB), false, "his layout file stays on the expanded path it has always used");
  assert.strictEqual(N.nativeBlocksFor("auto", undefined), false, "an unknown size does not change behaviour");
});

t("the user's choice wins over the size", () => {
  assert.strictEqual(N.nativeBlocksFor("off", 64 * MB), false, "OFF expands even a huge file");
  assert.strictEqual(N.nativeBlocksFor("on", 1024), true, "ON keeps even a tiny file native");
});

t("the summary says what the read produced, with the count", () => {
  assert.strictEqual(N.blockSummary(758, 1653), "758 block references kept native from 1653 block definitions");
  assert.strictEqual(N.blockSummary(0, 1653), "block references expanded from 1653 block definitions");
  assert.strictEqual(N.blockSummary(0, 0), "no block definitions");
});

t("the command line says which mode is in force", () => {
  assert.match(N.nativeBlocksStatus("auto"), /AUTO/);
  assert.match(N.nativeBlocksStatus("auto"), /8 MB/);
  assert.match(N.nativeBlocksStatus("on"), /^ON/);
  assert.match(N.nativeBlocksStatus("off"), /^OFF/);
});

t("the viewer opens files through the size-aware decision, not a fixed flag", () => {
  const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");
  assert.ok(/nativeBlocks:\s*nativeBlocksForFile\(file\)/.test(src), "the open path asks the size-aware helper");
  assert.ok(/nativeBlocks:\s*nativeBlocksForFile\(f\)/.test(src), "the import path asks the size-aware helper");
  assert.ok(/nativeBlocksForFile\s*=\s*\(file/.test(src), "the helper takes the file, so its size can decide");
  assert.ok(/blockLine\(doc\.entities, doc\.blocks\)/.test(src), "the Loaded line reports what the read produced");
  assert.ok(/blockLine\(incoming, r\.doc\.blocks\)/.test(src), "the import summary reports what the read produced");
  assert.ok(!/nativeBlocks:\s*nativeBlocksOn\(\)/.test(src), "no read path still uses the bare ON flag");
});

console.log(`\n${pass} passed, ${fail} failed`);
