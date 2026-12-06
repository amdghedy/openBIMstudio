# Production acceptance — P0-01 to P0-10

**Status: NOT PRODUCTION READY. Do not deploy to production on the basis of this document.**

Date: 2026-11-28. Repo: `amdghedy/openBIMstudio` (v0.74.0 at audit time).
This is the P0-10 end-to-end acceptance record. It states, per P0 item, what is
proven, what was fixed in this work, what is only partial, and what still
blocks production. It deliberately does **not** claim production readiness.

Related records: `docs/COMMERCIAL-READINESS.md` (licensing and reference-app
gaps, 2026-11-16), `docs/IFC_COMPATIBILITY_MATRIX.md`,
`docs/engineering/PER_ENTITY_IFC_REPORT.md`, `bench/BENCHMARKS.md`,
`docs/engineering/SERVER-ROUTE-AUDIT.md`.

## How to read the statuses

| Status | Meaning |
|---|---|
| PROVEN | Evidence exists in the repo (a passing test or measured run) and is cited below. |
| FIXED IN THIS WORK | Code was changed in this work and a test pins the fix. Residuals are listed under the item. |
| PARTIAL | Real evidence exists, but a named gap remains. Not a pass. |
| NOT PROVEN | No evidence in the repo. Not a pass. |

A status is only as good as its cited evidence. Where the fix changed
behaviour but the external proof is still missing, the item is PARTIAL, not
FIXED.

## P0 checklist

### P0-01 — IFC interoperability not fully proven — PARTIAL

- **What exists:** per-entity corpus report, `tests/fixtures/ifc-corpus/
  per-entity-reports/summary.json`: 42 files, 2,740 products, 2,602 preserved
  (95.0%), 76 transformed, 33 approximated, 26 unsupported, 1 skipped,
  2 failed. Best file `third-party/duplex-mep.ifc` 974/974; worst
  `third-party/gymzaal-amersfoort.ifc` 91.1% preserved. GlobalId
  validation and de-duplication in `src/modules/ifc-semantics/validate.ts`
  and `src/modules/bim-gaps/ifc-guid.ts`; export/re-import joined per
  GlobalId in `src/modules/ifc-semantics/per-entity-report.ts`.
  Tests: `tests/ifc-per-entity-roundtrip.test.cjs`,
  `tests/ifc-per-entity-corpus.test.mjs`, `tests/e2e/native-ifc-roundtrip.spec.ts`.
- **What is missing:** no full-schema compatibility matrix. The writers cover
  ~17 kinds (`src/modules/bim-gaps/authored-ifc.ts`) and exactly 18 types
  (`src/modules/export/native-twin-ifc.ts`, `NATIVE_IFC_ENTITY_MAP`); everything
  else becomes `IfcBuildingElementProxy`. No IFC4.3 writing. No external
  round-trip in CI — exported IFC is validated by the repo's own reader, not
  by Revit, ArchiCAD or IfcOpenShell. The per-entity report is per *file*,
  not per schema entity/relationship, and its web-ifc leg is a Node
  cross-check, not a browser FRAG proof (`per-entity-report.ts:24-33`).
- **To close:** generate a schema-coverage table (entity × relationship ×
  full/partial/unsupported), fail CI on unlisted exports, and add one
  IfcOpenShell round-trip gate on exported files.

### P0-02 — Incomplete save/recovery crash verification — FIXED IN THIS WORK

- **Fix:** verified save. `src/modules/projects/projects.ts`:
  `verifySavedProject()` re-reads the project with `loadProjectDoc()` after
  `putProject()` and checks id, `updatedAt`, element count, and that every
  model with bytes has a blob of exactly the right size — before dirty is
  cleared, before `SaveState` becomes `saved`, and before
  `obs:project-saved` is dispatched. On mismatch it throws, so the existing
  catch keeps the project dirty and reports an error. `createProject()` gets
  the same check. `src/modules/projects/project-file-io.ts`:
  `verifyWrittenFile()` re-reads a just-written `.obsproj` file (size +
  `parseProjectFile()` + id/`updatedAt`) before toasting success; a failed
  linked-file autosave now toasts an error and dispatches `obs:save-failed`
  instead of only logging; download-only saves say "Download started —
  verify by re-opening the file".
- **Tests:** `tests/project-persistence.test.cjs` — two new wiring tests
  pinning verify-before-saved ordering and the linked-file failure path.
- **Residuals (still open):** model-blob bytes are still checked by size
  only — the doc checksum does not cover blobs (hashing multi-GB blobs on
  every save is too expensive; blob hashing is deferred to a later step
  or Save As). Cloud save still trusts an HTTP 200 without a re-download
  check.
- **Stored checksum (P0-02 residual, implemented 2026-11-29):** every save
  stamps `ProjectDoc.integrity` — SHA-256 of the canonical (key-sorted,
  JSON-drop-undefined) serialization of the doc, integrity field excluded
  (`src/modules/projects/project-integrity.ts`). `verifySavedProject()`
  recomputes it from the raw stored record, `openProject()` refuses a
  checksum mismatch before touching the scene (legacy records without a
  checksum open with a warning and are stamped on first save), and the
  `.obsproj` write/import paths verify and re-stamp it (import, Save As,
  legacy JSON import, journal recovery all re-stamp after their own
  mutations, so a restored or copied doc never trips the check on stale
  bytes). Tests: `tests/project-persistence.test.cjs` — determinism,
  tamper detection, legacy/malformed classification, round-trip
  stability, 30k-element stamp+check timing, and wiring assertions.

### P0-03 — Incomplete server route security evidence — PARTIAL

- **Fix in this work:** tokenless loopback is closed — the server now
  requires `OBS_SERVER_TOKEN` even on loopback unless the explicit dev flag
  `OBS_DEV_UNSAFE_TOKENLESS=1` is set (`server/index.mjs`,
  `server/startup-config.mjs`); `verifySseToken`/`verifyShareToken` reject an
  empty secret. Trusted-proxy handling via `OBS_TRUSTED_PROXY`
  (`server/rate-limit.mjs`). Pre-existing hardening credited: fail-closed
  startup, Bearer-only auth with timing-safe comparison, short-lived HMAC
  share/SSE tokens, CORS allow-list, size caps and validation.
- **Tests:** `tests/server-security.test.cjs`,
  `tests/server-hardening.test.cjs`, `tests/share-links.test.cjs`.
- **Fixed for the collab server (2026-11-29, P0-03 G1/G8):** per-user
  Bearer tokens (SHA-256 hashes in `users.json`; master `OBS_SERVER_TOKEN`
  is the operator/admin). Projects carry `ownerId` + `members`
  (non-member 404, viewer 403 on write; legacy records claimed by their
  first writer); central members are keyed by the verified identity, so
  the body `clientId` can no longer impersonate the owner; share minting
  needs central editor+ or project write access; agent orders and convert
  jobs belong to their caller. Evidence: `tests/server-users.test.cjs`
  10 passed, `tests/server-hardening.test.cjs` 84 passed (8 new per-user),
  `tests/central-model.test.cjs` 21 passed (5 new identity), 35/35 live
  smoke run. **Still open:** the Cloudflare Worker (`worker/index.ts`,
  `worker/auth.ts`) is the production API surface for `/api/*` and was not
  fully audited here; rate limits are still per IP; agent orders are still
  broadcast to every connected studio.

### P0-04 — Rate limiting not fully established — PARTIAL

- **Fix in this work:** per-route budgets added — share creation 10/min/IP,
  convert status/download 60/min/IP, central GETs 120/min/IP
  (`server/index.mjs`, `server/rate-limit.mjs`); trusted-proxy keying so all
  clients behind a proxy no longer share one bucket.
- **Tests:** `tests/server-hardening.test.cjs`.
- **Still blocking (not fixed):** the limiter is in-memory and per-process —
  a restart resets all budgets and multiple instances multiply them; no
  global cap, so a distributed flood (many IPs × 300/min, 16 MB bodies,
  single-threaded Node) can exhaust CPU. Convert still buffers up to 200 MB
  in memory per upload (concurrency 3 ⇒ ~600 MB RAM). Needs a shared store
  (Redis / Durable Object), a global concurrent-request guard, and streamed
  uploads with per-IP byte quotas before production.

### P0-05 — MEP connector integrity insufficiently proven — FIXED IN THIS WORK

- **Fix:** direction-opposition check in `evaluateConnectorCompatibility()`
  (`src/modules/mep/connectors.ts`): connectors must face each other
  (dot product < −cos(30°), new `direction-opposition` reason; missing or
  zero-length directions are incompatible). Same check in `scanPortPairs()`
  (`src/modules/mep/stored-connectors.ts`). Topology commit gate:
  `assertTopologyCommitReady()` / `validateCommit()` /
  `commitElementChange()` (`src/modules/mep/model-lifecycle.ts`) — blocking
  issues (dangling, duplicate, self-connection, multiple connections per
  port, compatibility, invalid route, engagement mismatch,
  size-jump-without-fitting) throw and roll back; non-blocking issues
  (disconnected equipment, closed loops) require explicit confirmation.
  The gate is wired into the save path: `saveProject()` calls
  `lifecycle.validateCommit()` (`src/modules/projects/projects.ts:237-249`),
  so a blocking topology failure fails the save instead of reporting success.
- **Tests:** `tests/mep-connectors.test.cjs` (19 passed),
  `tests/mep-lifecycle.test.cjs` (14 passed),
  `tests/mep-stored-connectors.test.cjs` (19 passed), plus
  `tests/v68-authoring-interaction.test.cjs` (33) and
  `tests/v68-acceptance.test.cjs` (10) — all exit 0.
- **Residuals (still open):** geometry-derived connectivity is still
  proximity-only in `src/modules/mep/connectivity.ts` (12 cm plan / 25 cm
  vertical) and is not required to agree on system/domain before a hydraulic
  audit. Imported IFC MEP ports are trusted, not validated
  (`src/modules/mep/ifc-reconstruction.ts`), and the authored writer emits no
  `IfcDistributionPort` / `IfcRelConnectsPorts`, so MEP topology does not
  survive an IFC round-trip.

### P0-06 — Undo/redo consistency across all tools unproven — FIXED IN THIS WORK (partial scope)

- **Fix:** `EntityUndoStack.undo()`/`redo()` in `src/core/undo-stack.ts` are
  now atomic — the list is snapshotted first, restored in place on any op
  failure, and the entry is not moved to the other stack. The BIM history
  manager (`src/features/history.ts`) already handled failed undo/redo
  correctly (command pushed back onto its own stack, error re-thrown).
- **Tests:** `tests/undo-transaction-architecture.test.cjs`,
  `tests/property/undo-invariant.test.ts`.
- **Residuals (still open):** there is still no registry or gate proving
  every model-mutating tool pushes to `history` or is explicitly listed as
  non-undoable — only 13 files import `features/history`, and MEP/AI modules
  show no direct `history.*` mutation calls. The CAD-viewer undo failure
  path was not re-verified in this task. Extend the architecture test to
  CAD-viewer, MEP, AI and sheet tools before claiming full coverage.

### P0-07 — DWG reference-application validation incomplete — PARTIAL

- **Fix in this work (fail-closed):** `src/features/cad-viewer.ts` — a lossy
  DWG export now warns prominently and keeps the drawing dirty
  (`markDirty()`, never `markSaved()`); a DWG request that falls back to DXF
  tells the user in plain terms that the file on disk is DXF, not DWG, and
  keeps the drawing unsaved; if the DXF fallback also fails, nothing is
  reported as saved.
- **Tests:** `tests/cad-dwg-export.test.cjs` (cross-reads written DWG with
  LibreDWG), `tests/cad-dwg-roundtrip.test.cjs` (same-engine read-back — its
  own header says this does not prove the file opens elsewhere),
  `tests/dxf-independent-validation.test.cjs` (ezdxf, skips when ezdxf is not
  installed).
- **Still blocking (not fixed):** DWG export has never been opened in desktop
  CAD software. No AutoCAD / BricsCAD / LibreCAD / ODA validation exists
  anywhere in the repo (`docs/DXF_DWG_INTEROP.md:139`,
  `docs/COMMERCIAL-READINESS.md` §2). Only 3 real DWG fixtures exist
  (`tests/fixtures/r11_entities_2d.dwg`, `sample_2000.dwg`,
  `sample_2018.dwg`); no fixtures for AC1018/AC1021/AC1027, R13/R14,
  encrypted or corrupt files. The fail-closed behaviour is fixed; the
  validation evidence is NOT PROVEN.

### P0-08 — Incomplete malformed-file testing — PARTIAL

- **What exists:** `src/core/file-guard.ts` (size, signature, XML, ZIP
  directory guards), `src/modules/ifc-semantics/step-preflight.ts` (bounded
  STEP preflight: `MAX_DEPTH = 256`, `MAX_DATA_RECORDS = 1,000,000`),
  enforced before the WASM call in `src/features/importer.ts`, regression
  fixtures in `tests/fixtures/ifc-corpus/malformed/` and `invalid/`,
  `tests/step-preflight.test.cjs`, `tests/malformed-input-generators.test.cjs`,
  fuzz gate in `scripts/fuzz-ifc-corpus.mjs`.
- **What is missing (fix pending):** the whole file is buffered with
  `arrayBuffer()` before preflight runs; ZIP entries are not inflate-limited
  (declared sizes can lie); web-ifc runs single-threaded
  (`forceSingleThread=true`), so an unknown tokenizer hang class hangs the
  tab with no recovery except killing it — see "Production blockers" below.
  The fuzz gate tolerates ~25% contained crashes (fails only above 35%).
  `MAX_DATA_RECORDS` rejects any legitimate model over 1M entities outright.

### P0-09 — Large-model memory behaviour not qualified — PARTIAL

- **What exists:** FRAG cache (IndexedDB) helps on second load of the same
  file; `src/modules/streaming/memory-budget-manager.ts` (512 MB budget, LOD,
  eviction) and `src/modules/streaming/spatial-octree.ts` exist.
- **What is missing (fix pending):** the memory-budget manager is not wired
  to the import path — zero `registerChunk()` / `evaluateStreaming()` /
  `enforceBudget()` calls from import/render; only the boot instantiation and
  a UI panel with a manual enforce button. Import makes up to 3 copies of the
  FRAG buffer plus the original IFC bytes (`src/features/importer.ts`
  `snapshotBytes()`). No heap pre-check before conversion. The advertised
  limit (up to 4 GB / `browserSafeMaxMB` 2,300 MB) contradicts the UI's own
  warning that conversion above ~700 MB risks a tab crash. Largest tested
  fixture is 2,036 elements / 2.4 MB; the 20,398-element scale target in
  `bench/BENCHMARKS.md` §9 is UNMEASURED on real hardware, and
  import/parse budgets are measured but not gated in CI
  (`src/features/feature-maturity.ts`, `performance-budgets`, status `limited`).
- **Rebase note (2026-11-28, onto `eac1e76`):** the P0-09 700 MB
  `browserSafeMaxMB` default was NOT restored over upstream's multi-GB work
  (2500 MB / 8192 MB, `allowUnsafeLargeIfc: true`). Upstream's own
  `maxSafeDirectIfcMB()` (~120 MB) marks where one in-tab StreamMeshes pass
  stops being safe; above it the importer splits the file into parts and links
  each part as it lands (#523, sized by #525, halved and retried on a
  timeout by #529), so a large model opens instead of being refused. Measured
  on the deployed site with dense grid fixtures (one wall per ~400 bytes of
  IFC): a 130 MB, 348k-wall model converted in 2 parts in ~2.5 min with the
  heap flat at 38 MB of a 1020 MB ceiling; a 188 MB, 500k-wall model killed
  the tab during its second part, twice in a row, and no retry can catch that.
  What remains is the linked model's own footprint in the tab — that, plus the
  P0 heap pre-check, is the honest limit, and it is far below any figure the
  settings gate suggests. `tests/ifc-link-limits.test.cjs` was updated to pin the
  reconciled contract.

### P0-10 — No comprehensive end-to-end engineering acceptance evidence — PARTIAL

- **Fix in this work:** this document, plus the acceptance skeleton
  `tests/e2e/production-acceptance.spec.ts` (see "End-to-end acceptance
  workflow" below). It is a skeleton, not a passing gate: the grounded chain
  (create → author → verified save → reload → identical state) reuses the
  proven patterns from `tests/e2e/edit-undo-save.spec.ts`; the MEP, IFC
  export/re-import, DWG export and clash/BCF legs are explicitly marked
  `test.skip` with the reason and the intended steps written out, because
  their UI/service surfaces were not verified in this task.
- **To close:** un-skip one leg at a time by verifying its real surface,
  run the full chain green in Chromium in CI, and record the run (date,
  commit, browser, fixtures) in this document. A skeleton that has never run
  green is not acceptance evidence.

## Production blockers (summary — all must close before production)

1. **Per-user auth (P0-03, G1/G8).** One shared server token; self-asserted
   central identity. No per-project ACL, no token scoping/rotation.
2. **Multi-instance rate limiting (P0-04).** In-memory, per-process limiter;
   no shared store, no global cap; 200 MB in-memory convert uploads.
3. **External DWG/IFC reference-app validation (P0-01, P0-07).** No AutoCAD /
   BricsCAD / LibreCAD / Revit / ArchiCAD / IfcOpenShell round-trip of
   exported files in CI. No full IFC schema matrix.
4. **Large-model 20k-element measurement (P0-09).** The 20,398-element target
   is unmeasured; the memory-budget manager is unwired; the honest direct
   in-tab conversion limit is ~120 MB (maxSafeDirectIfcMB(), upstream
   eac1e76), not the advertised 2.5–8 GB settings gate.
5. **Single-threaded WASM hang (P0-08).** web-ifc runs with
   `forceSingleThread=true`; the watchdog can only fire between yields, so an
   unknown hang class hangs the tab. Move conversion off the main thread
   (worker with a killable timeout) or document tab-kill as the recovery.
6. **Save integrity checksum (P0-02 residual) — DONE 2026-11-29.**
   Stored SHA-256 on the doc, verified on save, open and file import.
   Remaining: model-blob bytes are still size-checked only (blob hashing
   deferred); cloud save still trusts an HTTP 200.
7. **MEP IFC round-trip (P0-05 residual).** No `IfcDistributionPort` /
   `IfcRelConnectsPorts` emission; imported ports are trusted, not validated.
8. **Undo coverage registry (P0-06 residual).** No proof every mutating tool
   pushes to the canonical history stack.

## End-to-end acceptance workflow

The chain below is the acceptance workflow. Each leg states its pass
criterion and whether it runs headless (node) or needs a browser
(Playwright/Chromium). The Playwright skeleton is
`tests/e2e/production-acceptance.spec.ts`; headless counterparts are listed
per leg.

| # | Leg | Pass criterion | How it runs |
|---|---|---|---|
| 1 | Create project | Project created, `obs.projects.lastId` set, no page errors | Browser (grounded, in skeleton) |
| 2 | Author wall / door / window | Wall created via `__obsAuthoring.createElementByType('wall', …)`; door and window hosted on it via `hostId`; ids stable | Browser (grounded, in skeleton) |
| 3 | MEP connect | Two connectors pass `evaluateConnectorCompatibility` only when facing each other; bad graph is blocked by `validateCommit()` on save | Headless: `tests/mep-connectors.test.cjs`, `tests/mep-lifecycle.test.cjs` — PASS. Browser leg: SKIPPED in skeleton (UI surface unverified) |
| 4 | Save (verified) | Ctrl+S → `getSaveState().state === 'saved'` only after re-read verification; a corrupted store would stay `error` and dirty | Browser (grounded, in skeleton). Headless wiring: `tests/project-persistence.test.cjs` |
| 5 | Reopen | Reload → boot auto-reopens the same project id; wall/door/window ids and parameters identical | Browser (grounded, in skeleton) |
| 6 | IFC export | Export produces a parseable `.ifc`; re-import preserves GlobalIds and types | Headless: `tests/ifc-per-entity-roundtrip.test.cjs`, `tests/e2e/native-ifc-roundtrip.spec.ts`. Browser export leg: SKIPPED in skeleton (export hook unverified) |
| 7 | Re-import | The exported file re-imports; per-entity report shows no `unsupported` regression vs the corpus baseline (95.0% preserved) | Headless corpus report; browser leg SKIPPED (see leg 6) |
| 8 | DWG export | Export succeeds, or fails closed (DXF fallback clearly labelled, drawing stays dirty, never `markSaved()`) | Headless: `tests/cad-dwg-export.test.cjs`. Browser leg: SKIPPED in skeleton (CAD-viewer export surface unverified). External validation: NOT DONE — see blocker 3 |
| 9 | Clash / BCF | A clash run reports the expected clash; a BCF issue round-trips (viewpoint + snapshot preserved) | Browser leg: SKIPPED in skeleton (clash-run and BCF-export hooks unverified). No headless counterpart yet |

### How to run

```bash
# Headless legs (node; no browser needed)
node tests/project-persistence.test.cjs
node tests/mep-connectors.test.cjs
node tests/mep-lifecycle.test.cjs
node tests/mep-stored-connectors.test.cjs
node tests/server-hardening.test.cjs
node tests/server-security.test.cjs
node tests/undo-transaction-architecture.test.cjs
node tests/cad-dwg-export.test.cjs
node tests/ifc-per-entity-roundtrip.test.cjs

# Browser legs (Playwright; @playwright/test is not a dependency yet —
# see tests/e2e/README.md — install it first on a machine with registry access)
npm i -D @playwright/test
npx playwright install chromium
npx playwright test tests/e2e/production-acceptance.spec.ts
```

### Recording a green run

When the full chain runs green, record here: date, commit, browser + version,
fixtures used, and the per-leg result. Until that entry exists, P0-10 stays
PARTIAL and production is blocked on it.

| Date | Commit | Browser | Result |
|---|---|---|---|
| — | — | — | No green end-to-end run recorded yet. |
