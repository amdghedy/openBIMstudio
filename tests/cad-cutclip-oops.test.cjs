// CUTCLIP and OOPS: two commands every drafter reaches for that were missing.
//
// CUTCLIP is the clipboard's cut: copy the selection, then erase it, exactly as
// the Home > Clipboard > Cut button does. OOPS restores the objects the last
// ERASE removed, which is not the same as undo: undo rewinds whatever happened
// last, OOPS always means "bring back what I just deleted".
const fs = require("fs"), assert = require("assert");
let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };
const viewer = fs.readFileSync("src/features/cad-viewer.ts", "utf8");
const row = (name) => {
  const m = viewer.match(new RegExp('\\{ name: "' + name + '", aliases: \\[([^\\]]*)\\], description: "([^"]*)" \\}'));
  assert.ok(m, `${name} must be in CAD_COMMANDS`);
  return { aliases: m[1], description: m[2] };
};

t("CUTCLIP and OOPS are catalogued", () => {
  assert.deepStrictEqual(row("CUTCLIP").aliases.trim(), "", "CUTCLIP takes no alias");
  assert.deepStrictEqual(row("OOPS").aliases.trim(), "", "OOPS takes no alias");
  assert.ok(row("CUTCLIP").description.length > 20, "CUTCLIP needs a real description");
  assert.ok(/last ERASE/.test(row("OOPS").description), "OOPS must say what it restores");
});

t("CUTCLIP is dispatched and does what the Clipboard > Cut button does", () => {
  const at = viewer.indexOf('cmd === "CUTCLIP"');
  assert.ok(at > 0, "CUTCLIP must be dispatched");
  const body = viewer.slice(at, at + 400);
  assert.ok(/if \(!sel\.size\)/.test(body), "must refuse with no selection");
  assert.ok(/copySelection\(\)/.test(body), "must copy first");
  assert.ok(/eraseSelected\(\)/.test(body), "must erase after a successful copy");
});

t("OOPS refreshes the properties palette, not only the drawing", () => {
  // The palette's drawing-level Objects field is rendered by showProps(); ERASE
  // called it and the restore did not, so the field read 0 beside three lines
  // that were visibly back. The behavioural check lives in
  // tests/e2e/cad-oops-props-counter.spec.ts; this pins the call itself.
  const at = viewer.indexOf("function restoreLastErase");
  assert.ok(at > 0, "restoreLastErase must exist");
  const body = viewer.slice(at, at + 900);
  assert.ok(/showProps\(\)/.test(body), "restoreLastErase must re-render the palette");
});

t("OOPS is dispatched to the restore, not to undo", () => {
  const at = viewer.indexOf('cmd === "OOPS"');
  assert.ok(at > 0, "OOPS must be dispatched");
  const body = viewer.slice(at, at + 120);
  assert.ok(/restoreLastErase\(\)/.test(body), "OOPS must call restoreLastErase");
  assert.ok(!/undo\(\)/.test(body), "OOPS must not be an undo alias");
});

t("ERASE remembers the batch it removed", () => {
  const at = viewer.indexOf("function eraseSelected");
  const body = viewer.slice(at, at + 1400);
  assert.ok(/lastErased = removed\.slice\(\)/.test(body), "eraseSelected must record the removed entities");
});

t("the restore puts the batch back once, as an undoable add", () => {
  const at = viewer.indexOf("function restoreLastErase");
  const body = viewer.slice(at, viewer.indexOf("\n  function ", at + 10));
  assert.ok(/lastErased\.filter\(\(e\) => !ents\.includes\(e\)\)/.test(body), "must not add an object that is already back");
  assert.ok(/pushUndoAct\(\{ type: "add", entities: back \}\)/.test(body), "the restore must be undoable");
  assert.ok(/lastErased = \[\]/.test(body), "must clear the batch after restoring");
  assert.ok(/nothing to restore/.test(body), "must say so when there is nothing to restore");
});

t("the restore leaves the selection and the block-edit session alone", () => {
  const at = viewer.indexOf("function restoreLastErase");
  const body = viewer.slice(at, viewer.indexOf("\n  function ", at + 10));
  assert.ok(!/sel\.(add|delete|clear)/.test(body), "OOPS must not change the selection");
  assert.ok(/layoutI < 0 && !blockEdit/.test(body), "model space must only be rebound outside a BEDIT session");
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
