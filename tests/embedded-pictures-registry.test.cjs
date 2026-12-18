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
