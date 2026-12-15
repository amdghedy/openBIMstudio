/**
 * AutoCAD's Select objects grammar, typed at the prompt.
 *
 * At "Select objects:" AutoCAD takes W (window), C (crossing), F (fence),
 * P (previous), L (last), ALL, A (add) and R (remove). Every one of those
 * letters is a different command everywhere else in the app - A is ARC, R is
 * REDO, L is LINE, C is CIRCLE, W is WBLOCK, F is FILLET - so the prompt has to
 * consume them itself, before the command dispatch, or a line meant to select
 * starts a command instead.
 */
const fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.resolve(__dirname, "..");
const src = fs.readFileSync(path.join(root, "src/features/cad-viewer.ts"), "utf8");

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  ok  " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); process.exitCode = 1; } };

/** Run the extracted option table as real code (its body has no type annotations). */
function optionTable() {
  const m = src.match(/export function cadSelectOption\(input: string\): CadSelectOption \| null \{[\s\S]*?\n\}/);
  assert.ok(m, "cadSelectOption not found");
  const inner = m[0].slice(m[0].indexOf("{") + 1, m[0].lastIndexOf("}"));
  return new Function("input", inner);
}

t("every pick letter AutoCAD takes is a pick option here", () => {
  const fn = optionTable();
  const cases = {
    W: "window", WINDOW: "window",
    C: "crossing", CROSSING: "crossing",
    F: "fence", FENCE: "fence",
    P: "previous", PREVIOUS: "previous",
    L: "last", LAST: "last",
    ALL: "all",
    A: "add", ADD: "add",
    R: "remove", REMOVE: "remove",
  };
  for (const [text, want] of Object.entries(cases)) {
    assert.strictEqual(fn(text), want, `${text} must mean ${want}`);
  }
});

t("anything else at the prompt is not a pick option", () => {
  const fn = optionTable();
  for (const text of ["ZOOM", "MOVE", "ERASE", "", "1,2", "G", "SI"]) {
    assert.strictEqual(fn(text), null, `${JSON.stringify(text)} must not be read as a pick option`);
  }
});

t("the select prompt consumes the option before the command dispatch", () => {
  const consumer = src.indexOf("if (consumeSelectStageInput(imp.text)) return;");
  assert.ok(consumer > 0, "the select-stage consumer is missing");
  const dispatch = src.indexOf('if (cmd === "L" || cmd === "LINE"', consumer);
  assert.ok(dispatch > consumer, "the consumer must run before the command dispatch chain");
});

t("the consumer only acts during a Select objects stage", () => {
  const body = src.match(/function consumeSelectStageInput\(raw: string\): boolean \{[\s\S]*?\n  \}/);
  assert.ok(body, "consumeSelectStageInput not found");
  assert.ok(/const inModSelect = !!mod && mod\.stage === "select";/.test(body[0]),
    "the modify tools' select stage is one of the prompts");
  assert.ok(/const inToolSelect = !mod && SELECT_STAGE_TOOLS\.has\(tool as string\)/.test(body[0]),
    "the pick tools that prompt Select objects themselves are the other");
  assert.ok(/if \(!inModSelect && !inToolSelect\) return false;/.test(body[0]),
    "the grammar must not swallow these letters anywhere else");
  // ERASE, JOIN and FIX prompt from the tool; they must be covered too, or P at
  // "Select objects to erase:" pans instead of restoring the previous set.
  assert.ok(/new Set\(\["erase", "join", "confix"\]\)/.test(src),
    "the pick tools that own a Select objects prompt must be listed");
});

t("each option does something real, not just log", () => {
  const body = src.match(/function consumeSelectStageInput\(raw: string\): boolean \{[\s\S]*?\n  \}/)[0];
  assert.ok(/setSel\(ids, selectAddMode\)/.test(body), "ALL must select every pickable object");
  assert.ok(/const i = ents\.length - 1;/.test(body), "LAST must take the last object drawn");
  assert.ok(/restorePreviousSelection\(\)/.test(body), "PREVIOUS must restore the previous set");
  assert.ok(/selectBandMode = what;/.test(body) && /setTool\("box"\)/.test(body),
    "WINDOW and CROSSING must start a band with their mode forced");
  assert.ok(/setTool\("fence"\)/.test(body), "FENCE must start the fence tool");
});

t("a typed W or C decides the band's mode, and a plain drag keeps the direction rule", () => {
  assert.ok(/const mode: "window" \| "crossing" = selectBandMode \?\? \(isWindow \? "window" : "crossing"\);/.test(src),
    "the typed mode must win over the drag direction");
  assert.ok(/selectBandMode = null;/.test(src), "the forced mode must clear after one band");
});

t("Remove mode takes objects out of the set, and Add mode puts them back", () => {
  const body = src.match(/function consumeSelectStageInput\(raw: string\): boolean \{[\s\S]*?\n  \}/)[0];
  assert.ok(/if \(what === "add"\) \{ selectAddMode = true;/.test(body), "A must set add mode");
  assert.ok(/if \(what === "remove"\) \{ selectAddMode = false;/.test(body), "R must set remove mode");
  assert.ok(/let selectAddMode = true;/.test(src), "the prompt starts in add mode");
});

console.log(`\ncad-select-grammar: ${pass} passed, ${fail} failed`);
