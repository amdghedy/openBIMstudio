/**
 * tests/cad-undo-wiring.test.cjs
 *
 * Every change the 2D drawing records must reach the one shared history, so a
 * single Undo walks the document in the order the user worked. These are
 * source-level pins on that wiring in src/features/cad-viewer.ts: they catch the
 * regression this used to have - a command that edits the entity list and
 * records the step somewhere the shared history never sees, which leaves the
 * user with an edit they cannot undo from the other space.
 *
 * They pin shape, not behaviour: the behaviour is proven served on the user's
 * drawing (see the transaction-undo-redo row in docs/gap-register.json).
 *
 * Run: node tests/cad-undo-wiring.test.cjs
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    fail++;
    console.log(`  FAIL ${name}: ${e.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg || "assertion failed");
}

/**
 * The braced body of a function declared either as `function name(` or as
 * `const name = (`. Braces inside strings, template literals and comments are
 * ignored, so a message like `${...}` cannot unbalance the scan.
 */
function fnBody(name) {
  let at = src.indexOf(`function ${name}(`);
  if (at < 0) at = src.indexOf(`const ${name} = (`);
  if (at < 0) at = src.indexOf(`const ${name}=(`);
  if (at < 0) return null;
  // Skip the parameter list first: a parameter can carry an object type
  // (`blocks?: { before: ... }`) whose brace would otherwise look like the body.
  const paren = src.indexOf("(", at);
  if (paren < 0) return null;
  let pd = 0;
  let close = -1;
  for (let i = paren; i < src.length; i++) {
    if (src[i] === "(") pd++;
    else if (src[i] === ")") { pd--; if (pd === 0) { close = i; break; } }
  }
  if (close < 0) return null;
  const open = src.indexOf("{", close);
  if (open < 0) return null;
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (lineComment) { if (c === "\n") lineComment = false; continue; }
    if (blockComment) { if (c === "*" && n === "/") { blockComment = false; i++; } continue; }
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "/" && n === "/") { lineComment = true; i++; continue; }
    if (c === "/" && n === "*") { blockComment = true; i++; continue; }
    if (c === '"' || c === "'" || c === "`") { quote = c; continue; }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  return null;
}
function count(haystack, needle) {
  let n = 0;
  let i = 0;
  while ((i = haystack.indexOf(needle, i)) >= 0) { n++; i += needle.length; }
  return n;
}

console.log("cad-undo-wiring");

check("the drawing's undo stack has exactly one push site", () => {
  const n = count(src, "undoStack.push(");
  assert(n === 1, `undoStack.push( appears ${n} times; every push must go through pushUndoStack so the depth bound cannot be bypassed`);
  const body = fnBody("pushUndoStack");
  assert(body && body.includes("undoStack.push(act)"), "pushUndoStack must be the push site");
});

check("pushUndoAct records the step with the shared history", () => {
  const body = fnBody("pushUndoAct");
  assert(body, "pushUndoAct not found");
  assert(body.includes("pushUndoStack(act)"), "pushUndoAct must keep the drawing's own stack for BEDIT and depth");
  assert(body.includes("documentHistory.push("), "pushUndoAct must register the step with the shared history");
  assert(/if \(!act\.inBlockEdit\)/.test(body), "a BEDIT session's acts belong to its working copy and must not join the document order");
});

check("pushUndoAct keeps the toast labels the user sees", () => {
  const body = fnBody("pushUndoAct");
  assert(body, "pushUndoAct not found");
  for (const label of ['"Draw"', '"Erase"', '"Draw order"', '"Edit"']) {
    assert(body.includes(label), `pushUndoAct no longer assigns the label ${label}`);
  }
});

check("the drawing's Undo and Redo ask the shared history outside BEDIT", () => {
  const undo = fnBody("undo");
  const redo = fnBody("redo");
  assert(undo && undo.includes("documentHistory.undo()"), "undo() must delegate to the shared history outside a BEDIT session");
  assert(redo && redo.includes("documentHistory.redo()"), "redo() must delegate to the shared history outside a BEDIT session");
  assert(undo.includes("if (blockEdit)"), "undo() must keep the BEDIT path on the drawing's own stack");
  assert(redo.includes("if (blockEdit)"), "redo() must keep the BEDIT path on the drawing's own stack");
});

check("the local apply helpers do not register a step a second time", () => {
  for (const name of ["undoActLocal", "redoActLocal"]) {
    const body = fnBody(name);
    assert(body, `${name} not found`);
    assert(!body.includes("documentHistory.push("), `${name} must not register with the shared history: the shared history already owns that command and is walking its own order`);
  }
});

check("every commit helper the modify commands use records through pushUndoAct", () => {
  // addDraftEntity: every draw. commitModify: MOVE / COPY / ROTATE / SCALE /
  // MIRROR / STRETCH / OFFSET. commitReplace: TRIM / BREAK / EXPLODE / JOIN /
  // FILLET / CHAMFER / AUDIT.
  for (const name of ["addDraftEntity", "commitModify", "commitReplace"]) {
    const body = fnBody(name);
    assert(body, `${name} not found`);
    assert(body.includes("pushUndoAct("), `${name} records its edit without pushUndoAct, so the step never reaches the shared history`);
  }
});

check("the commit helpers record the act type their undo path expects", () => {
  assert(fnBody("commitModify").includes('type: "modify"'), "commitModify must record a modify act");
  assert(fnBody("commitReplace").includes('type: "replace"'), "commitReplace must record a replace act");
  assert(fnBody("addDraftEntity").includes('type: "add"'), "addDraftEntity must record an add act");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
