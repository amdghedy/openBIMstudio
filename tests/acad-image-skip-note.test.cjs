/* An IMAGE the reader cannot place says which file it skipped. */
const { execSync } = require("child_process"); const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "acadimg-"));
execSync(`npx tsc src/modules/drawings/acad-engine.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck${process.env.TSC_IGNORE_CONFIG ? " --ignoreConfig" : ""}`, { stdio: "pipe" });
const find = (d, n) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { const r = find(p, n); if (r) return r } else if (f.name === n) return p } };
const E = require(find(out, "acad-engine.js"));
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n) } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message) } };

const doc = (image) => E.mapDocument({ entities: [image], layers: [], linetypes: [] }, "dwg");
const skipped = (d) => Object.entries(d.skipped || {}).map(([k, v]) => `${v}x ${k}`).join(" | ");

t("an IMAGE with no pixel size is skipped with its file named", () => {
  const d = doc({ handle: "1", type: "IMAGE", layer: "0", position: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], size: [0, 0], file: "C:/refs/roof-plan.tif" });
  assert.strictEqual(d.entities.length, 0, "nothing drawable, so nothing drawn");
  const s = skipped(d);
  assert.ok(/no usable pixel size/.test(s), `skip note: ${s}`);
  assert.ok(/roof-plan\.tif/.test(s), `the note must name the file, not just the class: ${s}`);
});

t("an IMAGE without a path still says what was skipped", () => {
  const d = doc({ handle: "2", type: "IMAGE", layer: "0", position: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], size: [0, 0] });
  const s = skipped(d);
  assert.ok(/IMAGE/.test(s) && /no usable pixel size/.test(s), `skip note: ${s}`);
  assert.ok(!/undefined|null/.test(s), `no placeholder text in the note: ${s}`);
});

t("an IMAGE that does have a size is not skipped", () => {
  const d = doc({ handle: "3", type: "IMAGE", layer: "0", position: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], size: [10, 10], file: "photo.jpg" });
  assert.strictEqual(d.entities.filter((e) => e.type === "IMAGE").length, 1);
  assert.ok(!/no usable pixel size/.test(skipped(d)), `unexpected skip: ${skipped(d)}`);
});

console.log(`\nacad-image-skip-note: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
