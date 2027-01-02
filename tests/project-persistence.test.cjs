/**
 * Production persistence & recovery tests — project-persistence.test.cjs
 *
 * Strategy (mirrors project-journal.test.cjs):
 *   1. compile the REAL production modules (project-schema.ts, project-file.ts)
 *      with tsc and exercise their exported behaviour directly;
 *   2. assert the real wiring in the sources that cannot run headless
 *      (IndexedDB projects.ts / store.ts / persistence.ts / file IO / UI);
 *   3. large-project + fuzz scenarios against the compiled implementations.
 *
 * Covers: save-close-reopen shape, interrupted/corrupted data, schema
 * migration, quota detection, atomic import, crash marker, unload guard,
 * save-state machine, and backward compatibility invariants.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.resolve(__dirname, "..");
const out = fs.mkdtempSync(path.join(os.tmpdir(), "obs-project-persist-"));
fs.symlinkSync(path.join(root, "node_modules"), path.join(out, "node_modules"), "junction");

/* ── compile the real production implementations ───────────────────────── */
execSync(
  `npx tsc src/modules/projects/project-schema.ts src/modules/projects/project-file.ts src/modules/projects/project-journal.ts src/modules/projects/project-integrity.ts src/modules/projects/save-queue.ts ` +
  `--outDir "${out}" --module commonjs --target ES2022 --moduleResolution node --lib ES2022,DOM --skipLibCheck --noCheck`,
  { cwd: root, stdio: "inherit" },
);
const find = (dir, name) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { const nested = find(file, name); if (nested) return nested; }
    else if (entry.name === name) return file;
  }
};
const schema = require(find(out, "project-schema.js"));
const pf = require(find(out, "project-file.js"));
const integrity = require(find(out, "project-integrity.js"));
const saveQueue = require(find(out, "save-queue.js"));
const src = (p) => fs.readFileSync(path.join(root, p), "utf8");

const validDoc = (over = {}) => ({
  id: "p-test-1", name: "Tower A", createdAt: 1000, updatedAt: 2000, schemaVersion: 2,
  elements: [{ id: "e1", type: "wall", name: "W1", params: { height: 3, thickness: 0.2, elevation: 0 } }],
  models: [{ id: "m1", name: "structure.ifc", bytes: 123 }],
  ...over,
});

let n = 0;
const t = (label, fn) => { n += 1; fn(); console.log(`  ok ${n} — ${label}`); };

(async () => {

  console.log("project-persistence: schema validation & migration");

  t("valid doc passes with schema stamped and no issues", () => {
    const r = schema.normalizeProjectDoc(validDoc());
    assert.equal(r.ok, true);
    assert.equal(r.doc.schemaVersion, schema.PROJECT_DOC_SCHEMA_VERSION);
    assert.deepEqual(r.issues, []);
    assert.deepEqual(r.migrations, []);
    assert.equal(r.doc.elements.length, 1);
    assert.equal(r.doc.models[0].bytes, 123);
  });

  t("missing collections are backfilled; missing timestamps are defaulted + reported", () => {
    const r = schema.normalizeProjectDoc({ id: "p-x", name: "N" });
    assert.equal(r.ok, true);
    for (const key of ["elements", "models", "grids", "levels", "issues"]) assert.deepEqual(r.doc[key], []);
    assert.ok(r.issues.some((i) => /createdAt/.test(i)));
    assert.ok(r.issues.some((i) => /updatedAt/.test(i)));
    assert.equal(r.doc.createdAt > 0, true);
    assert.equal(r.doc.updatedAt, r.doc.createdAt);
  });

  t("non-object input is refused with a fatal reason", () => {
    for (const bad of [null, 42, "doc", [], true]) {
      const r = schema.normalizeProjectDoc(bad);
      assert.equal(r.ok, false);
      assert.equal(typeof r.fatal, "string");
    }
  });

  t("missing id is fatal — identity is never invented", () => {
    const r = schema.normalizeProjectDoc({ name: "No id" });
    assert.equal(r.ok, false);
    assert.match(r.fatal, /id/);
  });

  t("corrupted timestamps are repaired and reported", () => {
    const r = schema.normalizeProjectDoc({ ...validDoc(), createdAt: "yesterday", updatedAt: null });
    assert.equal(r.ok, true);
    assert.equal(typeof r.doc.createdAt, "number");
    assert.equal(typeof r.doc.updatedAt, "number");
    assert.ok(r.issues.some((i) => /createdAt/.test(i)));
    assert.ok(r.issues.some((i) => /updatedAt/.test(i)));
  });

  t("corrupted collection (string instead of array) is reset and reported", () => {
    const r = schema.normalizeProjectDoc({ ...validDoc(), elements: "oops" });
    assert.equal(r.ok, true);
    assert.deepEqual(r.doc.elements, []);
    assert.ok(r.issues.some((i) => /elements/.test(i)));
  });

  t("model entries without id are dropped and counted — never silent", () => {
    const r = schema.normalizeProjectDoc(validDoc({
      models: [{ id: "m-ok", name: "a.ifc", bytes: 5 }, { name: "orphan.ifc" }, "junk", null],
    }));
    assert.equal(r.ok, true);
    assert.equal(r.doc.models.length, 1);
    assert.equal(r.doc.models[0].id, "m-ok");
    assert.ok(r.issues.some((i) => /3 linked model entr/.test(i)));
  });

  t("legacy v1 document (no schemaVersion) migrates to current", () => {
    const legacy = JSON.parse(JSON.stringify(validDoc()));
    delete legacy.schemaVersion;
    const m = schema.normalizeProjectDoc(legacy);
    assert.equal(m.ok, true);
    assert.deepEqual(m.migrations, ["schema v1 → v2"]);
    assert.equal(m.doc.schemaVersion, schema.PROJECT_DOC_SCHEMA_VERSION);
  });

  t("future schema version is refused with an upgrade hint", () => {
    const r = schema.normalizeProjectDoc(validDoc({ schemaVersion: 99 }));
    assert.equal(r.ok, false);
    assert.match(r.fatal, /Update the app/);
  });

  t("fuzz: malformed inputs never throw and always explain themselves", () => {
    const junk = [undefined, null, 0, -1, "", "x", [], [{ id: 1 }], { id: 5 }, { id: "ok", createdAt: {} },
      { id: "ok", models: { 0: "not-array" } }, { id: "ok", schemaVersion: "two" }, { id: "ok", schemaVersion: -3 },
      { id: "  " }, { id: "ok", name: 42 }, { id: "ok", elements: [undefined] }, { id: "ok", updatedAt: Infinity }, () => {}];
    for (const input of junk) {
      const r = schema.normalizeProjectDoc(input); // must not throw
      assert.equal(typeof r.ok, "boolean");
      assert.ok(Array.isArray(r.issues));
      if (r.ok === false) assert.equal(typeof r.fatal, "string");
    }
  });

  t("repairProjectDocInPlace fixes a typed doc in place and is idempotent", () => {
    const doc = validDoc({ elements: undefined, updatedAt: "bad" });
    const issues1 = schema.repairProjectDocInPlace(doc);
    assert.ok(issues1.length >= 2);
    assert.deepEqual(doc.elements, []);
    assert.equal(typeof doc.updatedAt, "number");
    assert.equal(doc.schemaVersion, schema.PROJECT_DOC_SCHEMA_VERSION);
    const issues2 = schema.repairProjectDocInPlace(doc);
    assert.deepEqual(issues2, []);
  });

  t("isQuotaError recognises Chromium and Gecko quota failures", () => {
    const q1 = new Error("encountered"); q1.name = "QuotaExceededError";
    assert.equal(schema.isQuotaError(q1), true);
    assert.equal(schema.isQuotaError(new Error("The quota has been exceeded")), true);
    const q2 = new Error("nope"); q2.name = "NS_ERROR_DOM_QUOTA_REACHED";
    assert.equal(schema.isQuotaError(q2), true);
    assert.equal(schema.isQuotaError(new Error("random failure")), false);
    assert.equal(schema.isQuotaError(undefined), false);
  });

  console.log("project-persistence: .obsproj format (real build/parse)");

  const docA = validDoc();
  const blobOf = (bytes) => new Blob([new Uint8Array(bytes)]);
  const blobs = [
    { modelId: "m1", name: "structure.ifc", blob: blobOf(2048) },
    { modelId: "m2", name: "arch.frag", blob: blobOf(4096) },
  ];
  const file = pf.buildProjectFile(docA, blobs);
  const parsed = await pf.parseProjectFile(file);
  assert.equal(parsed.doc.id, "p-test-1");
  assert.equal(parsed.doc.elements.length, 1);
  assert.equal(parsed.blobs.length, 2);
  assert.equal(parsed.blobs[0].blob.size, 2048);
  assert.equal(parsed.blobs[1].name, "arch.frag");
  n += 1; console.log(`  ok ${n} — .obsproj roundtrip preserves document and payload sizes`);

  // truncated payload
  const truncated = await file.slice(0, file.size - 3000).arrayBuffer();
  await assert.rejects(async () => pf.parseProjectFile(new Blob([truncated])), /truncated/);
  n += 1; console.log(`  ok ${n} — truncated file is refused with a precise message`);

  // wrong magic
  const allBytes = new Uint8Array(await file.arrayBuffer());
  await assert.rejects(async () => pf.parseProjectFile(new Blob([allBytes.fill(0)])), /not an Open BIM Studio project file/);
  n += 1; console.log(`  ok ${n} — wrong magic is refused`);

  // damaged header length
  const damaged = new Uint8Array(await file.arrayBuffer());
  new DataView(damaged.buffer).setUint32(8, 0xffffffff, true);
  await assert.rejects(async () => pf.parseProjectFile(new Blob([damaged])), /damaged/);
  n += 1; console.log(`  ok ${n} — damaged header length is refused`);

  // future file version — hand-built container
  const header = { format: "obsproj", version: 99, savedAt: 1, app: "x", doc: validDoc(), blobs: [] };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, json.byteLength, true);
  await assert.rejects(async () => pf.parseProjectFile(new Blob(["OBSPROJ1", len, json])), /newer version/);
  n += 1; console.log(`  ok ${n} — file from a newer app version is refused with an upgrade hint`);

  // valid container, garbage doc — the container parses, the schema gate must refuse
  const badHeader = { format: "obsproj", version: 1, savedAt: 1, app: "x", doc: { name: "no id" }, blobs: [] };
  const badJson = new TextEncoder().encode(JSON.stringify(badHeader));
  new DataView(len.buffer).setUint32(0, badJson.byteLength, true);
  const badFile = new Blob(["OBSPROJ1", len, badJson]);
  const badParsed = await pf.parseProjectFile(badFile); // container ok
  const gate = schema.normalizeProjectDoc(badParsed.doc);
  assert.equal(gate.ok, false);
  assert.match(gate.fatal, /id/);
  n += 1; console.log(`  ok ${n} — malformed project inside a valid container is caught by the schema gate (import refuses, file untouched)`);

  // save-close-reopen shape: JSON.stringify must carry everything needed to reopen
  const serialized = JSON.parse(JSON.stringify(parsed.doc));
  const reopened = schema.normalizeProjectDoc(serialized);
  assert.equal(reopened.ok, true);
  assert.equal(reopened.doc.models.length, 1);
  assert.equal(reopened.doc.elements.length, 1);
  n += 1; console.log(`  ok ${n} — save→close→reopen shape: JSON roundtrip revalidates cleanly`);

  // large project: 30k elements normalize quickly, large .obsproj roundtrips
  const big = validDoc({ elements: [] });
  for (let i = 0; i < 30_000; i++) big.elements.push({ id: `e${i}`, type: "wall", name: `W${i}`, params: { height: 3, thickness: 0.2, elevation: 0 } });
  const t0 = Date.now();
  const bigR = schema.normalizeProjectDoc(big);
  const dt = Date.now() - t0;
  assert.equal(bigR.ok, true);
  assert.equal(bigR.doc.elements.length, 30_000);
  assert.ok(dt < 2000, `normalize took ${dt}ms`);
  const bigFile = pf.buildProjectFile(bigR.doc, blobs);
  const bigParsed = await pf.parseProjectFile(bigFile);
  assert.equal(bigParsed.doc.elements.length, 30_000);
  assert.equal(bigParsed.blobs.length, 2);
  n += 1; console.log(`  ok ${n} — large project (30k elements, ${Math.round(bigFile.size / 1024)} KB file) normalizes in ${dt}ms and roundtrips intact`);

  console.log("project-persistence: stored save checksum (P0-02 residual)");

  // stamp → check is ok; the stamp is a 64-hex SHA-256 over the doc
  const stamped = validDoc();
  assert.equal(await integrity.stampProjectIntegrity(stamped), true);
  assert.match(stamped.integrity.docSha256, /^[a-f0-9]{64}$/);
  assert.equal(stamped.integrity.algorithm, "SHA-256");
  assert.equal(stamped.integrity.savedAt, stamped.updatedAt);
  assert.equal(await integrity.checkProjectDocIntegrity(stamped), "ok");
  n += 1; console.log(`  ok ${n} — stampProjectIntegrity stamps a SHA-256 checksum that verifies`);

  // determinism: same content, keys in a different order → same hash.
  // (Built by reversing the stamped doc's own keys, so it carries the
  // same repaired form — stamping backfills the missing arrays.)
  const reordered = {};
  for (const k of Object.keys(stamped).reverse()) reordered[k] = stamped[k];
  const h1 = await integrity.computeProjectDocChecksum(stamped);
  const h2 = await integrity.computeProjectDocChecksum(reordered);
  assert.equal(h1, h2);
  n += 1; console.log(`  ok ${n} — checksum is deterministic across key order`);

  // tamper detection: one changed value → mismatch (same sizes, so the
  // old size/count checks would still pass — this is the hole being closed)
  const tampered = JSON.parse(JSON.stringify(stamped));
  tampered.elements[0].params.height = 3.000001;
  assert.equal(await integrity.checkProjectDocIntegrity(tampered), "mismatch");
  const tamperedName = JSON.parse(JSON.stringify(stamped));
  tamperedName.name = "Tower B";
  assert.equal(await integrity.checkProjectDocIntegrity(tamperedName), "mismatch");
  n += 1; console.log(`  ok ${n} — same-size tampering (one param, one name char) is detected`);

  // legacy + malformed
  assert.equal(await integrity.checkProjectDocIntegrity(validDoc()), "legacy");
  const badAlgo = JSON.parse(JSON.stringify(stamped));
  badAlgo.integrity.algorithm = "MD5";
  assert.equal(await integrity.checkProjectDocIntegrity(badAlgo), "mismatch");
  const shortHash = JSON.parse(JSON.stringify(stamped));
  shortHash.integrity.docSha256 = "deadbeef";
  assert.equal(await integrity.checkProjectDocIntegrity(shortHash), "mismatch");
  const droppedField = JSON.parse(JSON.stringify(stamped));
  delete droppedField.integrity;
  assert.equal(await integrity.checkProjectDocIntegrity(droppedField), "legacy");
  n += 1; console.log(`  ok ${n} — legacy docs (no checksum) and malformed checksums are classified, not mistaken for ok`);

  // round-trip stability — the design trap: the hash must survive the
  // IndexedDB structured clone and the .obsproj JSON round-trip, and
  // normalizing an already-normalized doc must not change it.
  const viaJson = JSON.parse(JSON.stringify(stamped));
  assert.equal(await integrity.checkProjectDocIntegrity(viaJson), "ok");
  const normalized = schema.normalizeProjectDoc(JSON.parse(JSON.stringify(stamped)));
  assert.equal(normalized.ok, true);
  assert.equal(await integrity.computeProjectDocChecksum(normalized.doc), await integrity.computeProjectDocChecksum(stamped));
  const fileRoundtrip = await pf.parseProjectFile(pf.buildProjectFile(stamped, []));
  assert.equal(await integrity.checkProjectDocIntegrity(fileRoundtrip.doc), "ok");
  n += 1; console.log(`  ok ${n} — checksum survives JSON round-trip, normalization and .obsproj build/parse`);

  // JSON-drop semantics: an undefined-valued optional key hashes the
  // same as the key being absent (what JSON.stringify / IndexedDB do).
  // This is why the module does NOT reuse native-ifc canonicalJson,
  // which maps undefined to null instead.
  const withoutUndef = validDoc();
  assert.equal(
    await integrity.computeProjectDocChecksum(validDoc({ cost: undefined })),
    await integrity.computeProjectDocChecksum(withoutUndef),
  );
  assert.equal(integrity.canonicalProjectJson({ a: undefined, b: 1 }), '{"b":1}');
  assert.equal(integrity.canonicalProjectJson([undefined, 1]), '[null,1]');
  n += 1; console.log(`  ok ${n} — undefined keys are dropped (JSON semantics), not hashed as null`);

  // large project hashes fast — stamping must not slow saves down
  const bigDoc = validDoc({ elements: [] });
  for (let i = 0; i < 30_000; i++) bigDoc.elements.push({ id: `e${i}`, type: "wall", name: `W${i}`, params: { height: 3, thickness: 0.2, elevation: 0 } });
  const ht0 = Date.now();
  assert.equal(await integrity.stampProjectIntegrity(bigDoc), true);
  assert.equal(await integrity.checkProjectDocIntegrity(bigDoc), "ok");
  const hdt = Date.now() - ht0;
  assert.ok(hdt < 2000, `stamp+check of 30k-element doc took ${hdt}ms`);
  n += 1; console.log(`  ok ${n} — 30k-element doc stamps and verifies in ${hdt}ms`);

  console.log("project-persistence: save-state machine & failure handling (real sources)");

  const projects = src("src/modules/projects/projects.ts");

  // Run the real lifecycle module, holding the primary read-back open after
  // the simulated journal append. No timers or real IndexedDB scheduling.
  {
    const ts = require("typescript");
    const { runInNewContext } = require("node:vm");
    const camera = { three: { position: { x: 0, y: 0, z: 0 } }, controls: {} };
    const empty = () => [];
    let doc, verification, reachedVerification, writes = 0, marker = false;
    const noop = () => {};
    const stubs = {
      "./save-queue": saveQueue,
      "../../core/context": { ctx: { features: {}, world: { camera } } },
      "../../core/element-store": { serializeKind: empty },
      "../north/north": { getNorthState: noop },
      "../../features/authoring": { getGrids: empty, getLevels: empty },
      "../issues/issues": { getIssues: empty },
      "../cost/cost": { getCostData: noop },
      "../parametric-constraints/types": { exportConstraints: empty },
      "./project-schema": schema,
      "./project-integrity": integrity,
      "./project-info-context": { setProjectInfoContext: noop },
      // Batch 1b: projects.ts binds/applies per-project units.
      "../../core/units": {
        units: {
          getConfig: () => ({ length: "m" }),
          snapshotProjectUnits: () => ({
            system: "metric-m",
            config: { length: "m", area: "m2", volume: "m3", mass: "kg", angle: "deg", temperature: "C" },
          }),
          setProjectBound: noop,
          applyProjectUnitsConfig: noop,
          onChange: noop,
        },
        applyProjectUnitFamily: noop,
      },
      "../../core/units-config": require(find(out, "units-config.js")),
      "./auto-reopen": { recordLastProjectId: noop },
      "../bim-gaps/project-scope": { bindLiveStoresToDoc: noop },
      "./persistence": { clearCrashMarker: () => { marker = false; } },
      "./store": {
        putProject: async (snapshot) => { doc = snapshot; writes++; },
        loadProjectDoc: async () => {
          reachedVerification?.();
          await verification;
          return { loaded: true, doc, raw: doc };
        },
      },
    };
    const { outputText } = ts.transpileModule(projects, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    });
    const api = {};
    runInNewContext(outputText, {
      exports: api, require: (id) => stubs[id] ?? {}, crypto: globalThis.crypto, structuredClone,
      console: { warn: noop, error: (message) => assert.fail(message) },
    });
    await api.adoptSceneAsProject("Save overlap fixture");
    const before = writes;
    api.markDirty();
    marker = true;
    let release;
    verification = new Promise((resolve) => { release = resolve; });
    const readBackStarted = new Promise((resolve) => { reachedVerification = resolve; });
    const autosave = api.saveProject(true);
    await Promise.race([readBackStarted, autosave.then(() => assert.fail("save ended without verifying"))]);
    let explicitReturned = false;
    const explicit = api.saveProject().then(() => { explicitReturned = true; });
    await new Promise(setImmediate);
    const returnedBeforeVerification = explicitReturned;
    const markerBeforeVerification = marker;
    release();
    await Promise.all([autosave, explicit]);
    t("an overlapping Save waits for the first write, then writes the newer state", () => {
      assert.equal(returnedBeforeVerification, false, "Save resolved while the prior save still held the crash marker");
      assert.equal(markerBeforeVerification, true, "an unverified save must still be recoverable");
      assert.equal(marker, false, "verified clean save clears the marker");
      assert.equal(api.isDirty(), false);
      // The overlapping Save used to be answered with the in-flight promise,
      // which dropped whatever changed since that write snapshotted the
      // document. It is now coalesced into a follow-up write — but only when
      // the document actually moved past what the running write stored. Here
      // nothing changed between the two calls, so the follow-up has nothing to
      // carry and must not write the same snapshot twice. The dropped-save
      // case (an edit during the write) is covered by tests/save-queue.test.cjs
      // and by the recovery specs.
      assert.equal(writes, before + 1, "a save with nothing changed behind it must not write the same snapshot twice");
    });
  }

  t("saveProject is generation-guarded — edits during a write stay dirty", () => {
    assert.match(projects, /const genAtWrite = dirtyGeneration;/);
    assert.match(projects, /dirtyGeneration === genAtWrite/);
    assert.match(projects, /dirtyGeneration \+= 1;/);
  });

  t("save failure keeps the document dirty and is never silent", () => {
    const catchBlock = projects.slice(projects.indexOf("} catch (err) {"), projects.indexOf("} catch (err) {") + 1600);
    assert.match(catchBlock, /dirty = true;/, "failed save must keep dirty");
    assert.match(catchBlock, /isQuotaError\(err\)/);
    assert.match(catchBlock, /dispatchEvent\(new CustomEvent\("obs:save-failed"/);
    assert.match(catchBlock, /toast\("error"/, "silent autosave failures must still toast (throttled)");
    assert.match(catchBlock, /SAVE FAILED/);
  });

  t("P0-05 MEP topology gate is wired into saveProject", () => {
    assert.match(projects, /lifecycle\?\.validateCommit/);
    assert.match(projects, /topology commit blocked/);
    assert.match(projects, /MEP topology commit blocked/);
  });

  t("P0-02 verified save: saveProject re-reads and verifies before reporting saved", () => {
    assert.match(projects, /export async function verifySavedProject/);
    assert.match(projects, /await verifySavedProject\((current|snapshot)\);/);
    // Verification must happen after putProject and before the saved state.
    const saveFn = projects.slice(projects.indexOf("export async function saveProject"), projects.indexOf("Scene teardown"));
    assert.ok(saveFn.indexOf("await store.putProject(snapshot)") < saveFn.indexOf("await verifySavedProject(snapshot)"));
    assert.ok(saveFn.indexOf("await verifySavedProject(snapshot)") < saveFn.indexOf('setSaveState({ state: "saved"'));
    assert.ok(saveFn.indexOf("await verifySavedProject(snapshot)") < saveFn.indexOf('dispatchEvent(new CustomEvent("obs:project-saved"'));
    const verifyStart = projects.indexOf("export async function verifySavedProject");
    const verifyFn = projects.slice(verifyStart, verifyStart + 3000);
    assert.match(verifyFn, /loadProjectDoc\(expected\.id\)/);
    assert.match(verifyFn, /updatedAt mismatch/);
    assert.match(verifyFn, /element count mismatch/);
    assert.match(verifyFn, /missing model blob/);
    assert.match(verifyFn, /blob size mismatch/);
    // Stored checksum: the re-read record must hash to the stamped checksum.
    assert.match(verifyFn, /checkProjectDocIntegrity/);
    // The raw record comes from the re-read loadProjectDoc already did, so the
    // verifier never pays for a second full read of a multi-megabyte record.
    assert.match(verifyFn, /const raw = load\.raw;/);
    assert.doesNotMatch(verifyFn, /readProjectRecord\(expected\.id\)/);
    assert.match(verifyFn, /stored checksum/);
  });

  t("P0-02 stored checksum: save stamps it, open triages it, create stamps it", () => {
    const saveFn = projects.slice(projects.indexOf("export async function saveProject"), projects.indexOf("Scene teardown"));
    // Stamp after updatedAt, before putProject — the hashed form is the stored form.
    assert.ok(saveFn.indexOf("await stampProjectIntegrity(snapshot)") < saveFn.indexOf("await store.putProject(snapshot)"));
    assert.ok(saveFn.indexOf("await store.putProject(snapshot)") < saveFn.indexOf("await verifySavedProject(snapshot)"));
    // Stamping repairs to the stored form first, inside the helper, so a
    // doc normalize would change (backfilled arrays) hashes the same after a re-read.
    const integritySrc = src("src/modules/projects/project-integrity.ts");
    assert.match(integritySrc, /repairProjectDocInPlace\(doc\);/);
    // createProject writes directly (not via saveProject) — it must stamp too.
    const createStart = projects.indexOf("export async function createProject");
    const createFn = projects.slice(createStart, projects.indexOf("computeSceneBounds();", createStart));
    assert.match(createFn, /await stampProjectIntegrity\(snapshot\);/);
    assert.ok(createFn.indexOf("await stampProjectIntegrity(snapshot)") < createFn.indexOf("await store.putProject(snapshot)"));
    // Open refuses a checksum mismatch before touching the scene; legacy opens with a warning.
    const openStart = projects.indexOf("export async function openProject");
    const openFn = projects.slice(openStart, projects.indexOf("const resumeHistory = await history.beginDocumentTransition();", openStart));
    assert.match(openFn, /checkProjectDocIntegrity\(rawRecord\)/);
    assert.match(openFn, /integrityStatus === "mismatch"/);
    // The refusal offers the way back rather than naming a menu path: the
    // newest verified checkpoint, or an export of the damaged record, with the
    // stored record itself left untouched.
    assert.match(openFn, /showIntegrityRecoveryOffer/);
    assert.match(openFn, /store\.restoreProjectSnapshot\(id, newest\.id\)/);
    assert.match(openFn, /exportRawProjectRecord/);
    assert.match(openFn, /integrityStatus === "legacy"/);
    assert.match(openFn, /saved before integrity checks/);
    // The raw record read exists so verification never hashes the normalized doc.
    const store = src("src/modules/projects/store.ts");
    assert.match(store, /export async function readProjectRecord/);
    assert.match(store, /exactly as written/);
  });

  t("P0-02 stored checksum: file import/export and recovery paths keep it valid", () => {
    const fileIo = src("src/modules/projects/project-file-io.ts");
    // Written-file verification recomputes the checksum from the re-read file.
    const writtenFn = fileIo.slice(fileIo.indexOf("async function verifyWrittenFile"), fileIo.indexOf("function download("));
    assert.match(writtenFn, /checkProjectDocIntegrity\(parsed\.doc\)/);
    assert.match(writtenFn, /written file checksum/);
    // File import proves the file's checksum before trusting it, then
    // re-stamps after the import's own mutations (updatedAt, maybe id).
    const importFn = fileIo.slice(fileIo.indexOf("const { doc, blobs } = await parseProjectFile(file);"));
    assert.match(importFn, /checkProjectDocIntegrity\(doc\)/);
    assert.match(importFn, /failed its integrity check/);
    assert.ok(importFn.indexOf("await stampProjectIntegrity(clean)") < importFn.indexOf("await store.importProjectWithBlobs(clean, blobs, replace)"));
    // Journal recovery rebuilds the doc from ops — the snapshot's
    // checksum is stale for the rebuilt bytes, so it re-stamps.
    const recovery = src("src/modules/projects/journal-recovery.ts");
    assert.match(recovery, /await stampProjectIntegrity\(replay\.doc\);/);
    assert.ok(recovery.indexOf("await stampProjectIntegrity(replay.doc)") < recovery.indexOf("await putProject(replay.doc)"));
    // Save As copies the doc — the copy gets a fresh checksum, not the original's.
    const fileMenu = src("src/shell/file-menu.ts");
    assert.match(fileMenu, /await stampProjectIntegrity\(copy\);/);
    // Legacy JSON imports verify a carried checksum, then re-stamp.
    assert.match(fileMenu, /checkProjectDocIntegrity\(raw\)/);
    assert.match(fileMenu, /await stampProjectIntegrity\(parsed\.doc\);/);
    const interop = src("src/features/file-interop.ts");
    assert.match(interop, /checkProjectDocIntegrity\(loaded\.value\)/);
    assert.match(interop, /await stampProjectIntegrity\(doc\);/);
    // Checkpoint restore writes the RECOVERED document, not the checkpoint's
    // stored bytes: the checkpoint's checksum describes the state it was taken
    // from, so the restore re-stamps before the live write. Without this the
    // next open reads the restored record as damaged and offers checkpoints
    // for the project the user just restored.
    const storeSrc = src("src/modules/projects/store.ts");
    const restoreFn = storeSrc.slice(storeSrc.indexOf("export async function restoreProjectSnapshot"), storeSrc.indexOf("export function summarize"));
    assert.match(restoreFn, /await stampProjectIntegrity\(recovered\.doc\);/);
    assert.ok(restoreFn.indexOf("await stampProjectIntegrity(recovered.doc)") < restoreFn.indexOf("projects.put(recovered.doc)"),
      "the restored record must be stamped before it is written");
    // The stamp happens before the write transaction opens: an awaited hash
    // inside an IndexedDB transaction would deactivate it.
    assert.ok(restoreFn.indexOf("await stampProjectIntegrity(recovered.doc)") < restoreFn.indexOf('db.transaction([S_PROJECTS, S_BLOBS, S_JOURNAL, S_JOURNAL_BLOBS], "readwrite")'),
      "the checksum must be computed before the write transaction");
  });

  t("P0-02 verified file save: .obsproj is re-read after write, linked failures are not silent", () => {
    const fileIo = src("src/modules/projects/project-file-io.ts");
    assert.match(fileIo, /async function verifyWrittenFile/);
    assert.match(fileIo, /await verifyWrittenFile\(l\.handle, blob, doc\);/);
    assert.match(fileIo, /file size mismatch/);
    assert.match(fileIo, /parseProjectFile\(back\)/);
    // Linked-file autosave failure must toast and dispatch save-failed, not just console.warn.
    const linked = fileIo.slice(fileIo.indexOf("async function onProjectSaved"), fileIo.indexOf("export function setupProjectFileIO"));
    assert.match(linked, /toast\("error", `Linked file save failed/);
    assert.match(linked, /dispatchEvent\(new CustomEvent\("obs:save-failed"/);
    assert.match(linked, /await verifyWrittenFile\(l\.handle, blob, doc\);/);
  });

  t("markDirty is suppressed during open/create transitions", () => {
    assert.match(projects, /if \(transitioning\) return;/);
    const open = projects.slice(projects.indexOf("export async function openProject"), projects.indexOf("Banners"));
    assert.match(open, /transitioning = true;/);
    assert.match(open, /transitioning = false;/);
    const create = projects.slice(projects.indexOf("export async function createProject"), projects.indexOf("Open project"));
    assert.match(create, /transitioning = true;/);
    assert.match(create, /transitioning = false;/);
  });

  t("autosave interval moved to persistence.ts with guards (no bare interval left)", () => {
    assert.doesNotMatch(projects, /setInterval\(\(\) => \{ if \(dirty && current\) void saveProject\(true\); \}, 25_000\)/);
    const persistence = src("src/modules/projects/persistence.ts");
    assert.match(persistence, /setInterval\(\(\) => \{/);
    assert.match(persistence, /isTransitioning\(\)/);
    assert.match(persistence, /getSaveState\(\)\.state === "saving"/);
    assert.match(persistence, /document\.hidden/);
  });

  t("a save in flight supersedes a scheduled autosave (one edit, one journal entry)", () => {
    const persistence = src("src/modules/projects/persistence.ts");
    // The scheduled save and an explicit Save both call saveProject, and the
    // journal append is unconditional, so an armed timer let one edit append
    // two identical entries and made the corrupt-tail recovery spec read an
    // extra recovered wall about one run in six.
    assert.match(persistence, /addEventListener\("obs:save-state"/);
    assert.match(persistence, /if \(state !== "saving" \|\| changeSaveTimer === undefined\) return;/);
    assert.match(persistence, /clearTimeout\(changeSaveTimer\);/);
    // The append path itself stays unconditional; the dedupe is the supersede.
    const journal = src("src/modules/projects/indexeddb-journal.ts");
    assert.match(journal, /journal\.append\("replace-state", structuredClone\(doc\)\)/);
  });

  t("unload guard: beforeunload warns and writes the crash marker", () => {
    const persistence = src("src/modules/projects/persistence.ts");
    assert.match(persistence, /addEventListener\("beforeunload"/);
    assert.match(persistence, /e\.preventDefault\(\)/);
    assert.match(persistence, /e\.returnValue = /);
    assert.match(persistence, /writeCrashMarker\(\)/);
    assert.match(persistence, /clearCrashMarker\(\)/);
    assert.match(persistence, /visibilitychange/);
    assert.match(persistence, /visibilityState === "hidden"/);
    assert.match(persistence, /CRASH_MARKER_KEY = "obs\.session\.unsaved"/);
    assert.match(persistence, /navigator\.storage\?\.persist/);
    assert.match(persistence, /estimateStorage\(\)/);
  });

  t("no new window.__obs* globals and no confirm(/prompt( in new persistence code", () => {
    for (const f of ["src/modules/projects/persistence.ts", "src/modules/projects/project-schema.ts", "src/features/project-recovery.ts"]) {
      const s = src(f);
      assert.doesNotMatch(s, /window\.__obs/, `window.__obs in ${f}`);
      assert.doesNotMatch(s, /(?<![\w.])confirm\(/, `confirm( in ${f}`);
      assert.doesNotMatch(s, /(?<![\w.])prompt\(/, `prompt( in ${f}`);
    }
  });

  console.log("project-persistence: store layer (real sources)");

  const store = src("src/modules/projects/store.ts");

  t("atomic import: document + payloads in ONE readwrite transaction", () => {
    assert.match(store, /export async function importProjectWithBlobs/);
    const fn = store.slice(store.indexOf("export async function importProjectWithBlobs"), store.indexOf("estimateStorage"));
    assert.match(fn, /tx = db\.transaction\(\[S_PROJECTS, S_BLOBS, S_JOURNAL, S_JOURNAL_BLOBS\], "readwrite"\)/);
    assert.match(fn, /projects\.put\(doc\)/);
    assert.match(fn, /blobsStore\.put\(\{ key, projectId: doc\.id/);
    assert.match(fn, /if \(replace\)/);
  });

  t("writes are repaired before persisting; reads are normalized, corruption never discarded", () => {
    assert.match(store, /repairProjectDocInPlace\(doc\);/);
    assert.match(store, /const parsed = normalizeProjectDoc\(result\);/);
    assert.match(store, /export async function loadProjectDoc/);
    assert.match(store, /loaded: false, fatal: parsed\.fatal/);
  });

  t("existing store API surface is unchanged (backward compatibility)", () => {
    for (const fn of ["putProject", "getProject", "listProjectDocs", "deleteProjectRecord", "putModelBlob", "putImportedModel", "getModelBlobs", "deleteModelBlobs", "listProjectRecoverySnapshots", "restoreProjectSnapshot", "summarize"]) {
      assert.match(store, new RegExp(`export (async )?function ${fn}\\b`), fn);
    }
    // The schema lives in project-db.ts now: one opener, every store, so the
    // project store and the operation journal cannot disagree about it.
    assert.match(store, /openProjectDb\(\)/, "the project store must use the shared opener");
    assert.match(store, /await appendProjectState\(doc\)/, "project writes must enter the durable operation journal first");
    const db = src("src/modules/projects/project-db.ts");
    assert.match(db, /export const PROJECT_DB_VERSION = 5;/, "DB version must include the operation-journal migration, the #101 quarantine store and the single-schema repair");
    assert.match(db, /createObjectStore\(STORE_JOURNAL_QUARANTINE/);
    assert.match(db, /createObjectStore\(STORE_PROJECTS, \{ keyPath: "id" \}\)/);
  });

  console.log("project-persistence: file IO & menus (real sources)");

  const fileIo = src("src/modules/projects/project-file-io.ts");
  const browserRecovery = src("src/modules/projects/browser-recovery.ts");
  t("browser file overwrite and replacement paths retain bounded recovery copies", () => {
    assert.match(browserRecovery, /BROWSER_RECOVERY_KEEP = 5/);
    assert.match(browserRecovery, /BROWSER_RECOVERY_MAX_BYTES/);
    assert.match(browserRecovery, /before-file-overwrite/);
    assert.match(browserRecovery, /before-delete/);
    assert.match(browserRecovery, /slice\(Math\.max\(0, keep - 1\)\)/); // keep defaults to BROWSER_RECOVERY_KEEP; behaviour is tested in browser-recovery.test.cjs
    assert.match(fileIo, /backupExistingFileHandle\(l\.handle, doc\.id, doc\.name\)/);
    assert.match(fileIo, /reason: "before-import-replace"/);
    assert.match(fileIo, /backupProjectFile\(/);
    assert.match(src("src/modules/projects/store.ts"), /reason: "before-delete"/);
  });
  t("import validates the file's document before touching storage and imports atomically", () => {
    const imp = fileIo.slice(fileIo.indexOf("export async function importProjectFile"), fileIo.indexOf("export async function openProjectFromFile"));
    assert.match(imp, /normalizeProjectDoc\(doc\)/);
    assert.match(imp, /throw new ProjectFileError\(/);
    assert.match(imp, /importProjectWithBlobs\(clean, blobs, replace\)/);
    assert.doesNotMatch(imp, /for \(const b of blobs\) await store\.putModelBlob/);
    assert.doesNotMatch(imp, /store\.deleteModelBlobs\(id\);/);
  });

  const fileMenu = src("src/shell/file-menu.ts");
  t("Save-As copy is atomic; legacy JSON import is validated; recovery reachable", () => {
    assert.match(fileMenu, /importProjectWithBlobs\(copy, blobs, false\)/);
    assert.match(fileMenu, /normalizeProjectDoc\(raw\)/);
    assert.match(fileMenu, /Recovery checkpoints…/);
  });

  console.log("project-persistence: recovery UI & boot wiring (real sources)");

  const recovery = src("src/features/project-recovery.ts");
  t("the previously-unreachable recovery API now has real consumers", () => {
    assert.match(recovery, /listProjectRecoverySnapshots/);
    assert.match(recovery, /restoreProjectRecoverySnapshot/);
    assert.match(recovery, /id: "project\.recovery"/);
    assert.match(recovery, /obs:recovery-available/);
  });

  const statusBar = src("src/shell/status-bar.ts");
  t("status bar reflects the full save state machine incl. failure + retry", () => {
    assert.match(statusBar, /getSaveState/);
    assert.match(statusBar, /state === "saving"/);
    assert.match(statusBar, /state === "error"/);
    assert.match(statusBar, /state === "saved"/);
    assert.match(statusBar, /data-save-retry/);
    assert.match(statusBar, /obs:save-failed/, "status bar must react to save failures");
    assert.match(statusBar, /fmtDateTime/);
  });

  const main = src("src/main.ts");
  t("boot registers persistence + recovery steps (observable via boot health)", () => {
    assert.match(main, /step\("persistence", async \(\) => \(await import\("\.\/modules\/projects\/persistence"\)\)\.setupProjectPersistence\(\)\)/);
    assert.match(main, /step\("project-recovery"/);
  });

  t("ratchet: no __obs plan globals remain in projects.ts (Phase 1 migration; keep it at zero)", () => {
    // The 9 pre-existing reads (2 live + 1 pending fallback each for
    // planDims/planAnno/planRegions) moved to ctx.features in the Phase 1
    // window-global migration. Zero is the ratchet now: no new ones.
    const hits = (projects.match(/__obs[A-Za-z]*/g) ?? []).length;
    assert.equal(hits, 0, `expected 0 __obs plan reads after the ctx.features migration, found ${hits}`);
  });

  console.log(`\nPASS project persistence & recovery — ${n} checks against real production implementations`);
})().catch((e) => { console.error(e); process.exit(1); });
