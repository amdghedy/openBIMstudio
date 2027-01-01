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

// ── plan-view work: dimensions, annotations, regions, dimension locks,
//    parametric constraints. Same contract, one key each, and a session that
//    reloads gets them back through the APIs a project open uses.
(async () => {
  const check = (n, ok, msg) => { if (ok) { pass++; console.log("  PASS " + n); } else { fail++; console.log("  FAIL " + n + (msg ? ": " + msg : "")); } };
  const fakeFeatures = () => {
    const restored = { dims: null, anno: null, regions: null, locks: null };
    return {
      restored,
      planDims: { serialize: () => [{ id: "d1", kind: "linear" }], load: (v) => { restored.dims = v; } },
      planAnno: { serialize: () => ({ annotations: [{ id: "a1" }] }), load: (v) => { restored.anno = v; } },
      planRegions: { serialize: () => [{ id: "r1" }], load: (v) => { restored.regions = v; } },
      authoring: { getDimLocks: () => [{ elementId: "el-1", param: "width", value: 5 }], setDimLocks: (v) => { restored.locks = v; return v.length; } },
    };
  };

  const ls = makeStorage();
  globalThis.localStorage = ls;
  mirror.resetSessionElementsWarningsForTest();
  const f = fakeFeatures();
  const wrote = await mirror.mirrorSessionPlanData(1000, { features: f, exportConstraints: () => [{ id: "c1", elementIds: ["el-1"] }] });
  check("plan data mirrors under its own keys", wrote.planDims === "saved" && wrote.planAnno === "saved"
    && wrote.planRegions === "saved" && wrote.dimLocks === "saved" && wrote.constraints === "saved", JSON.stringify(wrote));
  check("every mirrored plan value reads back", Array.isArray(mirror.readMirroredJsonValue(mirror.SESSION_PLAN_DIMS_KEY))
    && mirror.readMirroredJsonValue(mirror.SESSION_PLAN_ANNO_KEY).annotations.length === 1
    && mirror.readMirroredJsonValue(mirror.SESSION_DIMLOCKS_KEY)[0].elementId === "el-1"
    && mirror.readMirroredJsonValue(mirror.SESSION_CONSTRAINTS_KEY)[0].id === "c1");

  const h = await mirror.hydrateSessionPlanData({ features: f, projectOpen: false, importConstraints: (v) => { f.restored.cons = v; return v.length; } });
  check("hydrating restores each store through the project-open APIs",
    h.dims === 1 && h.regions === 1 && h.dimLocks === 1 && h.constraints === 1 && h.anno === 1, JSON.stringify(h));
  check("the restore actually reached the stores", f.restored.dims.length === 1 && f.restored.locks.length === 1
    && f.restored.anno.annotations.length === 1);

  const closed = await mirror.hydrateSessionPlanData({ features: fakeFeatures(), projectOpen: true });
  check("a project that opened is authoritative: nothing is hydrated over it",
    closed.dims === 0 && closed.anno === 0 && closed.regions === 0 && closed.dimLocks === 0 && closed.constraints === 0);

  const empty = { planDims: { serialize: () => [] }, planAnno: { serialize: () => null }, planRegions: { serialize: () => [] }, authoring: { getDimLocks: () => [] } };
  const cleared = await mirror.mirrorSessionPlanData(2000, { features: empty, exportConstraints: () => [] });
  check("an empty session clears every plan key instead of keeping stale work",
    cleared.planDims === "empty" && cleared.constraints === "empty"
    && ls.getItem(mirror.SESSION_PLAN_DIMS_KEY) === null && ls.getItem(mirror.SESSION_CONSTRAINTS_KEY) === null);

  mirror.resetSessionElementsWarningsForTest();
  const huge = { planDims: { serialize: () => Array.from({ length: 60000 }, (_, i) => ({ id: "d" + i, pad: "x".repeat(20) })) }, planAnno: {}, planRegions: {}, authoring: {} };
  const tooBig = await mirror.mirrorSessionPlanData(3000, { features: huge, exportConstraints: () => [] });
  check("an oversized plan mirror is dropped, not half-written",
    tooBig.planDims === "too-big" && ls.getItem(mirror.SESSION_PLAN_DIMS_KEY) === null);

  await mirror.mirrorSessionPlanData(4000, { features: f, exportConstraints: () => [{ id: "c1" }] });
  mirror.clearMirroredPlanData();
  check("a project taking over clears the plan mirror",
    [mirror.SESSION_PLAN_DIMS_KEY, mirror.SESSION_PLAN_ANNO_KEY, mirror.SESSION_PLAN_REGIONS_KEY, mirror.SESSION_DIMLOCKS_KEY, mirror.SESSION_CONSTRAINTS_KEY]
      .every((k) => ls.getItem(k) === null));

t("a mirror written with a project carries that project's id", () => {
  globalThis.localStorage = makeStorage();
  current = [{ id: "el-1", type: "wall" }];
  assert.strictEqual(mirror.mirrorAuthoredElements(2000, "proj-a"), "saved");
  const payload = mirror.readMirrorPayload();
  assert.strictEqual(payload.projectId, "proj-a");
  assert.strictEqual(payload.at, 2000);
  assert.strictEqual(payload.elements.length, 1);
});

t("a mirror only overrides the document it belongs to, and only when it is newer", () => {
  const proj = { id: "proj-a", updatedAt: 5000 };
  const at = (t, projectId) => ({ version: 1, at: t, elements: [{ id: "el-1" }], projectId });
  assert.strictEqual(mirror.mirrorOverridesProject(at(6000, "proj-a"), proj), true, "newer, same project");
  assert.strictEqual(mirror.mirrorOverridesProject(at(5000, "proj-a"), proj), false, "same stamp is not newer");
  assert.strictEqual(mirror.mirrorOverridesProject(at(4000, "proj-a"), proj), false, "older than the save");
  assert.strictEqual(mirror.mirrorOverridesProject(at(6000, "proj-b"), proj), false, "another project's geometry never lands here");
  assert.strictEqual(mirror.mirrorOverridesProject(at(6000, null), proj), false, "a scratch session never hydrates over a project");
  assert.strictEqual(mirror.mirrorOverridesProject(null, proj), false, "no mirror, no restore");
  assert.strictEqual(mirror.mirrorOverridesProject(at(6000, "proj-a"), null), false, "no project, nothing to override");
});

  t("applying a newer mirror replaces the document's elements; an older or foreign one leaves them alone", () => {
    const ls = makeStorage();
    globalThis.localStorage = ls;
    const doc = { id: "proj-a", updatedAt: 5000 };
    const put = (at, projectId, elements) => ls.setItem(mirror.SESSION_ELEMENTS_KEY,
      JSON.stringify({ version: 1, at, elements, projectId }));
    put(4000, "proj-a", [{ id: "old-1" }, { id: "old-2" }]);
    hydrated = null;
    check("an older mirror is not applied", mirror.applyMirrorOverDocument(doc) === 0 && hydrated === null);
    put(6000, "proj-b", [{ id: "b-1" }]);
    check("another project's mirror is not applied", mirror.applyMirrorOverDocument(doc) === 0 && hydrated === null);
    put(6000, "proj-a", [{ id: "new-1" }, { id: "new-2" }, { id: "new-3" }]);
    const kept = mirror.applyMirrorOverDocument(doc);
    check("a newer mirror for the same project is applied", kept === 3 && Array.isArray(hydrated) && hydrated.length === 3 && hydrated[0].id === "new-1");
  });

  t("a project's empty write does not delete a mirror that may hold unsaved edits", () => {
    const ls = makeStorage();
    globalThis.localStorage = ls;
    current = [{ id: "el-1" }];
    assert.strictEqual(mirror.mirrorAuthoredElements(7000, "proj-a"), "saved");
    assert.ok(ls.getItem(mirror.SESSION_ELEMENTS_KEY), "the mirror is there");
    current = [];
    assert.strictEqual(mirror.mirrorAuthoredElements(8000, "proj-a"), "empty");
    assert.ok(ls.getItem(mirror.SESSION_ELEMENTS_KEY), "an empty project write leaves it alone");
    assert.strictEqual(mirror.mirrorAuthoredElements(9000, null), "empty");
    assert.ok(ls.getItem(mirror.SESSION_ELEMENTS_KEY), "a boot-time write that names no project keeps a project's mirror");
    ls.setItem(mirror.SESSION_ELEMENTS_KEY, JSON.stringify({ version: 1, at: 9000, elements: [{ id: "s-1" }], projectId: null }));
    assert.strictEqual(mirror.mirrorAuthoredElements(10000, null), "empty");
    assert.strictEqual(ls.getItem(mirror.SESSION_ELEMENTS_KEY), null, "a scratch session still clears its own");
  });

  fs.rmSync(out, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
