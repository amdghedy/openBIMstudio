/* The registry that holds a drawing's embedded pictures: keyed by source digest
   and handle, never by name, and never handed to a document with another
   digest. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "embreg-"));
execSync(`npx tsc src/modules/drawings/embedded-pictures.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const R = require(find(out, "embedded-pictures.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };
const pics = (h, n) => new Map([[h, { kind: "wmf", bytes: new Uint8Array(n) }]]);

t("a picture is served by digest and handle", () => {
  R.clearEmbeddedPictures();
  R.registerEmbeddedPictures("d1", pics("24da2", 10));
  assert.ok(R.embeddedPictureFor("d1", "24DA2"), "handle case does not matter");
  assert.strictEqual(R.embeddedPictureFor("d1", "24da2").bytes.byteLength, 10);
});

t("two drawings with the same handle do not share pictures", () => {
  R.clearEmbeddedPictures();
  R.registerEmbeddedPictures("d1", pics("24da2", 10));
  R.registerEmbeddedPictures("d2", pics("24da2", 99));
  assert.strictEqual(R.embeddedPictureFor("d1", "24da2").bytes.byteLength, 10);
  assert.strictEqual(R.embeddedPictureFor("d2", "24da2").bytes.byteLength, 99);
});

t("a digest that does not match finds nothing - never a same-name fallback", () => {
  R.clearEmbeddedPictures();
  R.registerEmbeddedPictures("d1", pics("24da2", 10));
  assert.strictEqual(R.embeddedPictureFor("d3", "24da2"), undefined);
  assert.strictEqual(R.embeddedPictureFor(undefined, "24da2"), undefined);
});

t("closing a document releases its payload and its decoded bitmaps", () => {
  R.clearEmbeddedPictures();
  R.registerEmbeddedPictures("d1", pics("24da2", 10));
  R.rememberDecodedPicture("d1", "24da2", { fake: true });
  assert.ok(R.decodedPictureFor("d1", "24da2"));
  assert.strictEqual(R.embeddedPictureBytes("d1"), 10);
  R.clearEmbeddedPictures("d1");
  assert.strictEqual(R.embeddedPictureFor("d1", "24da2"), undefined);
  assert.strictEqual(R.decodedPictureFor("d1", "24da2"), undefined);
  assert.strictEqual(R.embeddedPictureBytes("d1"), 0);
});

t("without secure hashing there is no verifiable digest, and a session key is not one", () => {
  const saved = globalThis.crypto;
  try {
    Object.defineProperty(globalThis, "crypto", { value: {}, configurable: true });
    return R.sourceDigest(new Uint8Array([1, 2, 3])).then((d) => {
      assert.strictEqual(d, null, "no SubtleCrypto means no digest, not a weaker one");
      const key = R.sessionOnlyKey();
      assert.strictEqual(R.isVerifiableDigest(key), false, "a session key must never reattach a persisted source");
      assert.strictEqual(R.isVerifiableDigest("sha256:abc"), true);
    });
  } finally {
    Object.defineProperty(globalThis, "crypto", { value: saved, configurable: true });
  }
});

t("the digest changes when the bytes change", async () => {
  const a = await R.sourceDigest(new Uint8Array([1, 2, 3]));
  const b = await R.sourceDigest(new Uint8Array([1, 2, 4]));
  assert.notStrictEqual(a, b);
  assert.strictEqual(a, await R.sourceDigest(new Uint8Array([1, 2, 3])));
});

Promise.resolve().then(async () => {
  const a = await R.sourceDigest(new Uint8Array([1, 2, 3]));
  const b = await R.sourceDigest(new Uint8Array([1, 2, 4]));
  try { assert.notStrictEqual(a, b); pass++; console.log("  PASS the digest is stable and content-dependent"); }
  catch (e) { fail++; console.log("  FAIL digest: " + e.message); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});

t("each reason an embedded frame is not on screen is a different state", () => {
  const bytes = new Uint8Array([9, 9, 9]);
  R.registerEmbeddedPictures("sha256:one", new Map([["24da2", { kind: "wmf", bytes }]]));
  assert.strictEqual(R.embeddedFrameState("sha256:one", "24da2", "wmf"), "ready", "held but not decoded yet");
  R.rememberDecodedPicture("sha256:one", "24da2", { canvas: {} });
  assert.strictEqual(R.embeddedFrameState("sha256:one", "24da2", "wmf"), "drawn");
  // A budget skip is a fact about this parse, not about the file.
  assert.strictEqual(R.embeddedFrameState("sha256:one", "24da2", "wmf", ["24da2"]), "budget-skipped");
  // A format this build cannot draw is not a missing file. Every kind a
  // drawing carries draws now, so an unknown kind is the example; an EMF or a
  // raster frame with no held bytes is a missing source instead.
  assert.strictEqual(R.embeddedFrameState("sha256:one", "beef", "unknown"), "unsupported");
  assert.strictEqual(R.embeddedFrameState("sha256:one", "beef2", "emf"), "needs-source");
  assert.strictEqual(R.embeddedFrameState("sha256:one", "beef3", "raster"), "needs-source");
  // A raster frame whose bytes are held draws like any other picture.
  R.registerEmbeddedPictures("sha256:one", new Map([["beef4", { kind: "raster", bytes }]]));
  assert.strictEqual(R.embeddedFrameState("sha256:one", "beef4", "raster"), "ready");
  R.rememberDecodedPicture("sha256:one", "beef4", { canvas: {} });
  assert.strictEqual(R.embeddedFrameState("sha256:one", "beef4", "raster"), "drawn");
  // Bytes held but not decodable.
  R.registerEmbeddedPictures("sha256:two", new Map([["cafe", { kind: "wmf", bytes }]]));
  R.rememberUndecodable("sha256:two", "cafe");
  assert.strictEqual(R.embeddedFrameState("sha256:two", "cafe", "wmf"), "undecodable");
  // A digest that does not resolve is the source being gone, never a same-name fallback.
  assert.strictEqual(R.embeddedFrameState("sha256:other", "24da2", "wmf"), "needs-source");
  assert.strictEqual(R.embeddedFrameState(undefined, "24da2", "wmf"), "needs-source");
});

t("two documents holding the same digest: closing one leaves the other drawing", () => {
  const bytes = new Uint8Array([5, 5, 5, 5]);
  const pictures = () => new Map([["24d9e", { kind: "wmf", bytes }]]);
  R.registerEmbeddedPictures("sha256:same", pictures());
  R.registerEmbeddedPictures("sha256:same", pictures());
  assert.strictEqual(R.embeddedPictureHolders("sha256:same"), 2);
  R.rememberDecodedPicture("sha256:same", "24d9e", { canvas: {} });
  R.releaseEmbeddedPictures("sha256:same");
  assert.strictEqual(R.embeddedFrameState("sha256:same", "24d9e", "wmf"), "drawn", "the second document still draws");
  assert.ok(R.embeddedPictureFor("sha256:same", "24d9e"), "its bytes are still held");
  R.releaseEmbeddedPictures("sha256:same");
  assert.strictEqual(R.embeddedFrameState("sha256:same", "24d9e", "wmf"), "needs-source", "the last holder frees them");
  assert.strictEqual(R.embeddedPictureHolders("sha256:same"), 0);
});
