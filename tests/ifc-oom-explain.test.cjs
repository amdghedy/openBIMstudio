/* IFC->FRAG out-of-memory handling: raw web-ifc abort text is turned into an actionable
 * message that names the offline converter; other errors pass through; the script exists.
 * Run: node tests/ifc-oom-explain.test.cjs */
const { execSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/ifc-to-frag.ts"), "utf8");
const m = src.match(/export function explainConvertFailure[\s\S]*?\n}\n/);
assert(m, "explainConvertFailure present");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "oom-"));
fs.writeFileSync(path.join(out, "f.ts"), m[0]);
execSync(`npx tsc ${out}/f.ts --outDir ${out} --module commonjs --target es2020 --skipLibCheck --strict`, { stdio: "inherit" });
const { explainConvertFailure } = require(path.join(out, "f.js"));
let pass = 0; const t = (n, f) => { f(); pass++; console.log("  PASS " + n); };
t("abort text becomes actionable", () => {
  const r = explainConvertFailure("RuntimeError: Aborted(native code called abort())", 412, "SGS_IFC2x3.ifc");
  assert(/ran out of memory/.test(r) && /412 MB/.test(r) && /scripts\/ifc-to-frag\.mjs/.test(r) && /SGS_IFC2x3\.frag/.test(r) && /Link FRAG/.test(r));
});
t("bad_alloc is recognised", () => assert(/ran out of memory/.test(explainConvertFailure("bad_alloc was thrown", 10, "a.ifc"))));
t("unrelated errors pass through", () => assert.strictEqual(explainConvertFailure("not a valid IFC file", 1, "a.ifc"), "not a valid IFC file"));
t("offline converter script exists", () => assert(fs.existsSync(path.join(root, "scripts/ifc-to-frag.mjs"))));
console.log(`ifc-oom-explain: ${pass} passed`);
