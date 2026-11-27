# Browser support policy

What openBIMstudio runs on, what CI proves, and what is known-broken where.
Measured 2026-11-27 on the production build (issue #100, X-6); re-measure
after any engine-related change and update the numbers here.

## Supported engines

| Engine | Status | CI gate |
|---|---|---|
| Chromium | Fully supported; the release gate | `browser-smoke` in `.github/workflows/unit-tests.yml` — blocking, every push/PR |
| Firefox | Supported for the green set below | `browser-smoke` in `.github/workflows/cross-browser.yml` — every push/PR, no `continue-on-error` |
| WebKit (Safari) | Supported for the green set below | Same job as Firefox (matrix) |

"Supported" means: the app boots, WebGL renders, and the spec files in
the gate pass. Anything outside the gate is best-effort until its failures
are fixed and it is added to a gate.

## What runs where

| Spec file | Chromium (blocking) | Firefox | WebKit | Notes |
|---|---|---|---|---|
| `smoke.spec.ts` (3) | ✅ | ✅ 3/3 | ✅ 3/3 | Boot, 2D plan, command line |
| `native-ifc-roundtrip.spec.ts` (1) | ✅ | ✅ 1/1 | ✅ 1/1 | Import → edit → commit → diff → restore → export |
| `document-chain.spec.ts` (1) | ✅ | ✅ 1/1 | ✅ 1/1 | Wall → openings → schedules → section → sheets |
| `edit-undo-save.spec.ts` | fixme (skipped everywhere) | fixme | fixme | Needs `data-testid` hooks the app does not have yet; the issue's "edit/undo/save on all engines" criterion is open until they land |
| `orbit-rtl.spec.ts` (30) | ✅ (blocking) | ❌ isolated | ❌ isolated | See below |
| Recovery specs (11) | ✅ (`browser-recovery` job) | — | — | Chromium-only: they crash the renderer via CDP `Page.crash` |
| CAD editor specs | ✅ | — | — | `cad-e2e.yml`, Chromium-only |

## orbit-rtl: isolated, not deleted (owner: #100)

`orbit-rtl.spec.ts` fails deterministically on both non-Chromium engines
and is therefore Chromium-only until fixed. It is NOT in the cross-browser
job; re-adding it means fixing the failures below and removing this section
plus the isolation comment in `.github/workflows/cross-browser.yml` together.

Measured 2026-11-27 (production build, `--workers=1`, 35 tests total):

- **WebKit: 26 passed, 7 failed, 2 skipped.** Failures, all in
  `orbit-rtl`: editable grips hover/drag (cursor never becomes the open
  hand), WALK MODE up / down / full-storey / options / Space-C (the walker
  does not reach the expected position — frame-rate dependent under
  software rendering), reference-lines 3rd-wall. The grips and three
  staircase WALK tests were re-run with retries and failed twice each:
  deterministic, not flakes.
- **Firefox: 28 passed, 5 failed, 2 skipped.** Failures, all in
  `orbit-rtl`: editable grips hover/drag, SECTION BOX, SECTION CAPS,
  reference-lines 3rd-wall + new-chain. (Firefox retry outcomes were not
  measured — a runtime restart cut the retry run short; the WebKit retry
  evidence is what the isolation rests on.)

The failures differ per engine — WALK fails on WebKit but passes on
Firefox; SECTION fails on Firefox but passes on WebKit — which is the
signature of software-rendering timing, not one shared product bug.
The two failures common to both engines (grips hover, reference-lines
3rd-wall) are the sharpest leads for a fix.

## Engine constraints (why the CI jobs are shaped this way)

- **Firefox cannot create WebGL headless on a GPU-less runner**
  (`FEATURE_FAILURE_WEBGL_EXHAUSTED_DRIVERS`); the job runs it headed
  under `xvfb` with the Mesa stack (`libegl1 libgl1-mesa-dri libglx-mesa0
  libgles2 libegl-mesa0 mesa-utils xvfb`) and it renders through llvmpipe.
  Headless Firefox boots the page but the viewer aborts ("viewer is not
  available").
- **WebKit needs its system libraries** (`npx playwright install-deps
  webkit`); without them the browser cannot even launch
  (`libgstreamer-1.0.so.0` missing). Headless WebKit renders WebGL fine
  once the deps exist.
- **Chromium** runs headless with SwiftShader (`--use-gl=swiftshader` in
  `playwright.config.ts`).

## Failure evidence

Every browser job uploads `test-results/` on every run (`if: always()`):
videos retained on failure, screenshots on failure only, and Playwright
traces retained on failure (`screenshot: 'only-on-failure'`,
`trace: 'retain-on-failure'` in `playwright.config.ts`). Open a trace
with `npx playwright show-trace <path>/trace.zip`.

## What #100 still owes

- `edit-undo-save.spec.ts` is `test.fixme` until the `data-testid` hooks
  exist — the save/reopen + edit/undo/save-on-all-engines criterion.
- `orbit-rtl` on Firefox/WebKit (this page, above).
- The cross-browser job is not a *required* check in branch protection
  yet — that is a Settings decision (see #142); the job runs and reports
  on every push/PR either way.
