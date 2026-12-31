/* An empty list must not eat the button that fills it.
 *
 * renderItems appended the "Add cost item" button and then did
 * `body.innerHTML += <note>`. Assigning innerHTML re-parses the body, so the
 * button the user just got came back from the parser with no click handler:
 * the one case where the button is the only way forward was the case where it
 * did nothing. The same trap sat in the QTO Rules empty state, where it would
 * drop the handlers on the rule buttons.
 *
 * Run: node tests/cost-panel-empty-state.test.cjs
 */
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert");
const src = fs.readFileSync(path.join(__dirname, "..", "src/features/cost-panel.ts"), "utf8");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

t("the Add cost item button keeps its handler when the list is empty", () => {
  const i = src.indexOf("add.onclick = () => { addCostItem(); renderBody(); };");
  assert.ok(i > 0, "the handler is wired");
  const after = src.slice(i, i + 900);
  assert.ok(!/body\.innerHTML\s*\+=/.test(after), "no innerHTML += after the button is appended");
  assert.ok(/body\.appendChild\(note\)/.test(after), "the empty-state note is appended as a node");
});

t("the QTO Rules empty state appends its note too", () => {
  const i = src.indexOf("No rule matched the current takeoff");
  assert.ok(i > 0, "the note exists");
  const before = src.slice(Math.max(0, i - 500), i);
  assert.ok(!/body\.innerHTML\s*\+=/.test(before.slice(-200)), "no innerHTML += just before it");
  assert.ok(/body\.appendChild\(note\)/.test(src.slice(i, i + 400)), "appended as a node");
});

t("no innerHTML += remains in the panel body", () => {
  const bad = [...src.matchAll(/body\.innerHTML\s*\+=/g)];
  assert.strictEqual(bad.length, 0, `${bad.length} left`);
});

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
