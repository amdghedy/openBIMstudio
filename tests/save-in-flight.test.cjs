/* A save in flight must be visible, and a reload during it must not lose the
 * session.
 *
 * Measured on the deployed app: "Save as project" creates the document at
 * 0.7 s and the write lands at 5.6 s, with the last-project pointer recorded at
 * the same moment. Two consequences are pinned here:
 *  - the ribbon pill must say SAVING… during that window instead of a plain
 *    UNSAVED (nothing else on the ribbon said anything once the button went),
 *  - the session mirror must not be cleared until the project is actually
 *    persisted, or a reload inside the window has nothing left to restore.
 */
const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert");
const rd = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };

const ribbon = rd("src/shell/ribbon.ts");
const mirror = rd("src/modules/projects/session-elements.ts");

t("the pill reports a save in flight", () => {
  assert(/getSaveState/.test(ribbon), "the pill must read the save state machine");
  assert(/status\.textContent = saving \? "SAVING…"/.test(ribbon), "the pill must render SAVING… while a save runs");
  assert(/obs:save-state/.test(ribbon), "the pill must redraw when the save state changes");
});

t("the session mirror survives until the project is persisted", () => {
  assert(/function projectIsPersisted\(id: string\): boolean/.test(mirror), "the persisted check is missing");
  const handler = mirror.slice(mirror.indexOf("const onChange = () => {"), mirror.indexOf("onProjectChanged(onChange)"));
  assert(/const cur = getCurrentProject\(\);/.test(handler), "the handler must capture the current project");
  assert(/cur && projectIsPersisted\(cur\.id\)/.test(handler), "the mirrors may only be cleared once the project is persisted");
  assert(/else \{/.test(handler), "an unpersisted project must still mirror the session");
});

t("the persisted signal is the pointer recorded after the write", () => {
  assert(/localStorage\.getItem\("obs\.projects\.lastId"\) === id/.test(mirror), "projectIsPersisted must compare the last-project pointer");
});

console.log(`save-in-flight: ${n} passed`);
