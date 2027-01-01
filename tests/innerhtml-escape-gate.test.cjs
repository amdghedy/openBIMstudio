/* A ratchet on the innerHTML rendering surface.
 *
 * docs/SECURITY_AUDIT.md (S-7) records that escaping in the UI's template
 * strings is a pattern rather than a proof: 300+ template assignments build
 * the DOM, escapeHtml is called hundreds of times, and nothing stops the next
 * one from interpolating a model-supplied name raw. This gate makes the count
 * visible and one-directional: a file may keep the sites it has or lose them,
 * and adding one fails the suite.
 *
 * It does not judge whether an interpolation is safe - a call to a helper that
 * already escapes (renderList(), tabBtn()) is counted like any other - so the
 * baseline is a ratchet, not a clean bill. Fixing a site lowers its file's
 * number; the baseline is edited down in the same commit.
 */
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert");
const { execFileSync } = require("node:child_process");

const root = path.join(__dirname, "..");
const baseline = JSON.parse(fs.readFileSync(path.join(root, "tests/innerhtml-escape-baseline.json"), "utf8"));
const scan = JSON.parse(execFileSync("node", [path.join(root, "scripts/innerhtml-escape-scan.mjs"), "--json"], { encoding: "utf8" }));

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

t("no file gains an unescaped interpolation", () => {
  const grew = [];
  for (const [file, count] of Object.entries(scan.files)) {
    const was = baseline.files[file] ?? 0;
    if (count > was) grew.push(`${file}: ${was} -> ${count}`);
  }
  assert.deepStrictEqual(grew, [], `new unescaped interpolations in template innerHTML:\n  ${grew.join("\n  ")}\nWrap them in escapeHtml() (src/core/html-escape.ts) or lower the risk another way, then re-run.`);
});

t("the baseline does not list files that no longer have any", () => {
  const stale = Object.keys(baseline.files).filter((f) => !(f in scan.files));
  assert.deepStrictEqual(stale, [], `baseline lists files with no unescaped interpolations left - drop them from tests/innerhtml-escape-baseline.json:\n  ${stale.join("\n  ")}`);
});

t("the recorded totals match the tree", () => {
  const measured = scan.unescapedTotal;
  assert.ok(measured <= baseline.measured.unescapedInterpolations,
    `unescaped interpolations went UP: ${baseline.measured.unescapedInterpolations} -> ${measured}. Lower is the only direction this ratchet turns.`);
  if (measured < baseline.measured.unescapedInterpolations) {
    console.log(`   (down from ${baseline.measured.unescapedInterpolations} to ${measured} - update the baseline in the same commit)`);
  }
});

console.log(`innerhtml-escape-gate: ${n} passed (${scan.unescapedTotal} unescaped interpolations in ${Object.keys(scan.files).length} files, ${scan.assignments} template assignments)`);
