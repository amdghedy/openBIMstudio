# Architecture

A short map of how OpenBIMStudio is put together and where to add things.
It describes the code as it is, including the parts that are still being consolidated.

## Layers

| Layer | Path | What lives there |
|-------|------|------------------|
| Boot | `src/main.ts` | Creates the viewer, then runs ~100 named `step(name, fn)` calls through `core/boot-runner.ts`. Every step is tracked, timed and retryable in `core/boot-health.ts`; a failing step is logged, surfaced in the Startup health panel, and skipped — it does not stop the rest. Boot completion is finalized once, at the end of the chain. |
| Core | `src/core/` | The viewer context (`context.ts`), the typed service registry (`services.ts`), the input router, notifications, units, i18n, secure storage. No UI features. |
| Features | `src/features/` | User-facing tools and panels (authoring, clash, schedules, link tools, shortcut editor, dialogs). Most are one `setupX()` called from `main.ts`. |
| Modules | `src/modules/` | Logic that should not depend on the DOM where possible: parsers, geometry, engines (clash, wall detection, point-cloud parsers, magnet/join planning). Prefer putting new logic here so it can be unit-tested. |
| Shell | `src/shell/` | The ribbon, file menu, status bar, home screen. |
| Workers | `src/workers/`, `worker/` | Heavy work off the main thread; the `worker/` folder is the Cloudflare Worker. |

## Key pieces

- **`core/context.ts`** holds shared singletons (`ctx`): the 3D world, fragments manager, highlighter, clipper. Features read from it.
- **`core/services.ts`** is the typed registry. New cross-feature calls should go through `register(...)` and `services.*`, not through `window.__obs*`. The `ctx.features` bag and `window.__obs*` globals are legacy and are being retired.
- **`features/authoring.ts`** owns natively authored elements (walls, beams, ducts, ...). Edits go through `applyElementParamChange` (validated, atomic). Callers push undo steps; `withParamHistory` snapshots params for a single undo step.
- **`core/input-router.ts`** decides whether a pointer event is a viewport gesture or UI. Panels and menus need an `obs-` id, `data-obs-ui`, or must live outside the viewport host.
- **`features/form-modal.ts`** is the one place for dialogs: `openFormModal`, `promptLine`, `confirmDialog`, `showTableDialog`. Do not use `alert()`, `prompt()` or `confirm()`; use `uiAlert()` from `core/notify` for messages.
- **`features/feature-maturity.ts`** is the honest status of each capability (verified / limited / experimental / planned / unavailable) and is shown in the app under User Interface -> Feature Status.
- **`features/shortcuts.ts`** is the shortcut registry; users rebind keys in the Keyboard Shortcuts window (`KS`).

## Coordinates

World axes: X east, Y up, Z north. Element params such as `start`, `end` and `point` are `[x, z]` in metres.

## Adding a feature

1. Put the logic in `src/modules/<name>/` with no DOM access if you can.
2. Add a unit test in `tests/<name>.test.cjs` and a `test:<name>` script; add it to `scripts/ci-unit-tests.mjs`.
3. Add the UI in `src/features/` (or a ribbon item in `src/shell/ribbon.ts`).
4. Add an entry to `FEATURE_MATURITY` with honest limitations and an evidence path.
5. Run `npm run typecheck` and `npm run test:ui-honesty`.

## Known structural debt

- Several generations of the same feature exist in places (the per-release `scripts/verify-v*.mjs` gates — v50–v67 retired 2026-11-21 to `scripts/archive/`, v68/v70–v73 still live via the CI batch runner; see `docs/PROCESS_SURFACE.md` — and some parallel panels; the old `v40/v67/v68-register` files are now `module-globals`, `engineering-engines`, `authoring-core`). New work should reuse the current implementation rather than adding another.
- `window.__obs*` globals are still used for some cross-feature calls (roughly 190 references by the `tests/ui-honesty.test.cjs` measure, down from 747 on 2026-11-22; the exact ceiling is `GLOBALS_BASELINE` in that test, with the migration history beside it). The test only lets the count go down; new code uses imports or `ctx.features`.
- No native `prompt()`/`confirm()`/`alert()` calls remain; `tests/ui-honesty.test.cjs` keeps it that way.
- Unit tests cover logic. Browser-level coverage lives in `tests/e2e/` (92 Playwright spec files). The blocking CI jobs run 36 of them in `Browser smoke (blocking, Chromium)` and 5 crash/recovery specs in `Browser recovery specs (blocking, Chromium)`; the job list in `.github/workflows/unit-tests.yml` is the source of truth, and specs not named there do not gate merges.


## Full engineering map

The concise overview above is supplemented by the [Engineering Architecture Map](engineering/ARCHITECTURE.md), which documents the actual boot lifecycle, domain boundaries, IFC/FRAG and collaboration flows, all top-level `src/modules/` directories, and current structural limitations. CI checks that the directory inventory remains synchronized with source.
