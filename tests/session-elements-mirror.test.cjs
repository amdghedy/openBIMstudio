/**
 * Session geometry mirror — the authored elements a no-project session keeps.
 *
 * Measured on the deployed app: in a session with no project open, drawing a
 * wall and reloading left 0 elements, while sheets (which have a localStorage
 * mirror) survived. These assertions pin the mirror's contract: round trip,
 * clear when empty, size ceiling with a plain warning, corrupt copies ignored
 * rather than repaired, and no crash when storage is unavailable.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), assert = require("node:assert");
const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(root, ".tmp-session-elements-"));
execSync(`npx tsc src/modules/projects/session-elements.ts --outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`, { cwd: root, stdio: "inherit" });
fs.writeFileSync(path.join(out, "package.json"), JSON.stringify({ type: "commonjs" }));
const find = (dir, name) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { const n = find(f, name); if (n) return n; } else if (e.name === name) return f; } };
const mirror = require(find(out, "session-elements.js"));
const store = require(find(out, "element-store.js"));

let pass = 0, fail = 0;
const t = (n, f) => { try { f(); pass++; console.log("  PASS " + n); } catch (e) { fail++; console.log("  FAIL " + n + ": " + e.message); } };

const makeStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

let current = [{ id: "el-1", type: "wall", name: "Wall 001" }, { id: "el-2", type: "door", name: "Door 001" }];
let hydrated = null;
store.registerKind({
  kind: "authored",
  listIds: () => current.map((e) => e.id),
  owns: (id) => current.some((e) => e.id === id),
  applyParamChange: () => ({ ok: true }),
  serialize: () => current,
  hydrate: (records) => { hydrated = records; },
});

t("a session's geometry round-trips through the mirror", () => {
  globalThis.localStorage = makeStorage();
  assert.strictEqual(mirror.mirrorAuthoredElements(1000), "saved");
  const back = mirror.readMirroredElements();
  assert.ok(back, "the mirror must read back");
  assert.strictEqual(back.length, 2);
  assert.strictEqual(back[0].id, "el-1");
});

t("an empty session clears the mirror instead of keeping a stale model", () => {
  globalThis.localStorage = makeStorage();
  mirror.mirrorAuthoredElements();
  current = [];
  assert.strictEqual(mirror.mirrorAuthoredElements(), "empty");
  assert.strictEqual(globalThis.localStorage.getItem(mirror.SESSION_ELEMENTS_KEY), null);
  current = [{ id: "el-1", type: "wall" }];
});

t("geometry above the size ceiling is not stored, and the old copy is dropped", () => {
  globalThis.localStorage = makeStorage();
  mirror.mirrorAuthoredElements();
  const big = "x".repeat(mirror.SESSION_ELEMENTS_MAX_BYTES);
  current = [{ id: "el-big", type: "wall", blob: big }];
  mirror.resetSessionElementsWarningsForTest();
  assert.strictEqual(mirror.mirrorAuthoredElements(), "too-big");
  assert.strictEqual(globalThis.localStorage.getItem(mirror.SESSION_ELEMENTS_KEY), null, "a stale half-model must not survive");
  current = [{ id: "el-1", type: "wall" }];
});

t("a corrupt or wrongly shaped mirror is ignored, never repaired", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  ls.setItem(mirror.SESSION_ELEMENTS_KEY, "{not json");
  assert.strictEqual(mirror.readMirroredElements(), null);
  ls.setItem(mirror.SESSION_ELEMENTS_KEY, JSON.stringify({ version: 99, elements: [{ id: "a" }] }));
  assert.strictEqual(mirror.readMirroredElements(), null, "an unknown version is not guessed at");
  ls.setItem(mirror.SESSION_ELEMENTS_KEY, JSON.stringify({ version: 1, elements: [{ name: "no id" }] }));
  assert.strictEqual(mirror.readMirroredElements(), null, "a record without an id cannot be hydrated");
  ls.setItem(mirror.SESSION_ELEMENTS_KEY, JSON.stringify({ version: 1, elements: [] }));
  assert.strictEqual(mirror.readMirroredElements(), null, "an empty mirror is not a restore");
});

t("clearing removes the key", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  mirror.mirrorAuthoredElements();
  assert.ok(ls.getItem(mirror.SESSION_ELEMENTS_KEY));
  mirror.clearMirroredElements();
  assert.strictEqual(ls.getItem(mirror.SESSION_ELEMENTS_KEY), null);
});

t("no storage at all is a status, not a crash", () => {
  delete globalThis.localStorage;
  assert.strictEqual(mirror.mirrorAuthoredElements(), "unavailable");
  assert.strictEqual(mirror.readMirroredElements(), null);
  mirror.clearMirroredElements();
});

t("levels and grids have their own keys, so a too-large geometry mirror cannot cost a session its levels", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  const levels = [{ id: "lvl-1", name: "Level 0", elevation: 0 }, { id: "lvl-2", name: "Roof 2026", elevation: 12.5 }];
  assert.strictEqual(mirror.mirrorSmallListForTest(mirror.SESSION_LEVELS_KEY, levels, 1), "saved");
  const back = mirror.readMirroredList(mirror.SESSION_LEVELS_KEY);
  assert.ok(back, "the level mirror must read back");
  assert.strictEqual(back.length, 2);
  assert.strictEqual(back[1].name, "Roof 2026");
  assert.strictEqual(mirror.readMirroredList(mirror.SESSION_GRIDS_KEY), null);
});

t("an invalid level mirror is ignored rather than half-loaded", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  ls.setItem(mirror.SESSION_LEVELS_KEY, JSON.stringify({ version: 1, elements: [{ name: "no id" }] }));
  assert.strictEqual(mirror.readMirroredList(mirror.SESSION_LEVELS_KEY), null);
  ls.setItem(mirror.SESSION_LEVELS_KEY, JSON.stringify({ version: 2, elements: [{ id: "a" }] }));
  assert.strictEqual(mirror.readMirroredList(mirror.SESSION_LEVELS_KEY), null);
});

t("clearing the datums removes both keys", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  mirror.mirrorSmallListForTest(mirror.SESSION_LEVELS_KEY, [{ id: "l" }], 1);
  mirror.mirrorSmallListForTest(mirror.SESSION_GRIDS_KEY, [{ id: "g" }], 1);
  mirror.clearMirroredDatums();
  assert.strictEqual(ls.getItem(mirror.SESSION_LEVELS_KEY), null);
  assert.strictEqual(ls.getItem(mirror.SESSION_GRIDS_KEY), null);
});

t("a saved project waiting to reopen holds the mirror back; a scratch session does not", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  // No pointer: nothing will reopen, so the session mirror hydrates early.
  assert.strictEqual(mirror.reopenPending(), false);
  // A pointer means auto-reopen will put a project on screen; hydrating first
  // would flash a scratch session's geometry over it.
  ls.setItem("obs.projects.lastId", "proj-42");
  assert.strictEqual(mirror.reopenPending(), true);
  ls.removeItem("obs.projects.lastId");
  assert.strictEqual(mirror.reopenPending(), false);
});

t("hydrating marks the session restored, so the late fallback step never runs twice", () => {
  const ls = makeStorage();
  globalThis.localStorage = ls;
  mirror.resetSessionElementsWarningsForTest();
  assert.strictEqual(mirror.sessionRestored(), false);
  mirror.mirrorAuthoredElements(1);
  assert.strictEqual(mirror.sessionRestored(), false, "writing the mirror is not restoring it");
  assert.ok(mirror.readMirroredElements(), "the write above did leave a readable mirror");
  mirror.resetSessionElementsWarningsForTest();
  assert.strictEqual(mirror.sessionRestored(), false, "the reset hook clears the restored flag");
});

fs.rmSync(out, { recursive: true, force: true });

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
