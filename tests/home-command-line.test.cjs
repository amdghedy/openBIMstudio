/**
 * The home screen carries a command line.
 *
 * The editor's command line only exists once a drawing is open, so typing on the
 * home screen used to do nothing at all: no command, no log line, no hint. A new
 * user's first attempt was met with silence. The home screen now keeps a command
 * line of its own and answers every command in its log.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/shell/home-screen.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

/** Run the extracted answer function as real code (its body has no type-only syntax). */
function answerFn() {
  const at = src.indexOf("export function homeCommandAnswer");
  assert.ok(at > 0, "homeCommandAnswer not found");
  const open = src.indexOf("{\n  const t = String", at);
  assert.ok(open > at, "the function body was not found");
  const close = src.indexOf("\n}\n", open);
  assert.ok(close > open, "the function body is not closed");
  const inner = src.slice(open + 1, close);
  return new Function("text", inner);
}

t("a command typed with no drawing open is answered, not swallowed", () => {
  const answer = answerFn();
  for (const typed of ["LINE", "L", "CIRCLE", "ZOOM", "SAVE"]) {
    const r = answer(typed);
    assert.ok(r.message && /No drawing open/.test(r.message), `${typed} must be answered with "No drawing open..."`);
    assert.ok(r.message.includes(typed), "the answer must name the command that was typed");
  }
});

t("an empty line says nothing", () => {
  const answer = answerFn();
  assert.strictEqual(answer("").message, "", "pressing Enter on an empty line must not log");
  assert.strictEqual(answer("   ").message, "", "whitespace is not a command");
});

t("the two commands that work here point at the right control", () => {
  const answer = answerFn();
  assert.strictEqual(answer("OPEN").action, "open", "OPEN must point at the file picker");
  assert.strictEqual(answer("O").action, "open", "O is OPEN's alias");
  assert.strictEqual(answer("NEW").action, "new", "NEW must point at the new-project form");
  assert.strictEqual(answer("LINE").action, undefined, "LINE has no action on the home screen");
});

t("the home screen renders the command line and its log", () => {
  assert.ok(/id="obs-home-cmd"/.test(src), "the command input must exist on the home screen");
  assert.ok(/data-home-cmd=""/.test(src), "the command input needs its hook attribute");
  assert.ok(/id="obs-home-cmd-log"/.test(src), "the log must exist next to it");
  assert.ok(/role="log" aria-live="polite"/.test(src), "the log must announce its answers");
});

t("typing a command answers in the log", () => {
  const wiring = src.match(/const answerHomeCommand = \(raw: string\): void => \{[\s\S]*?\n  \};/);
  assert.ok(wiring, "answerHomeCommand not found");
  assert.ok(/homeCmdLog\.textContent = answer\.message;/.test(wiring[0]), "the answer must reach the log");
  assert.ok(/homeCmdLog\.dataset\.lastCommand = raw\.trim\(\)/.test(wiring[0]), "the log must record what was typed");
  const keydown = src.match(/homeCmd\.addEventListener\("keydown", \(ev\) => \{[\s\S]*?\n    \}\);/);
  assert.ok(keydown, "the input must listen for Enter");
  assert.ok(/ev\.key !== "Enter"/.test(keydown[0]), "only Enter submits");
  assert.ok(/answerHomeCommand\(typed\)/.test(keydown[0]), "Enter must answer the command");
});

console.log(`\nhome-command-line: ${pass} passed, ${fail} failed`);
