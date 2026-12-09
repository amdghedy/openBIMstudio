import "./core/webgpu-compat";
import { setupOfflineIcons } from "./features/iconify-offline";
// Register the offline mdi collection before any UI mounts, so the vendor
// iconify runtime never attempts CSP-blocked CDN fetches for icons.
setupOfflineIcons();
import { APP_VERSION } from "./version";
import "./features/usage-boot";
import { setupManageLinks } from "./features/manage-links";
import { setupCadQueryPanel } from "./features/cad-query-panel";
import { setupIfcToFrag } from "./features/ifc-to-frag";
import { setupIfcSemantics } from "./features/ifc-semantics-service";
import "./critical-gaps-boot";
// Phase 3 item 4: dedicated workers register in one registry so idle ones are
// released instead of holding geometry copies for the life of the tab.
startWorkerIdleSweeper();
import "./critical-gaps-boot-strength";
import { setupPluginSystem } from "./plugins/boot";
/**
 * Open BIM Studio — main entry point.
 *
 * Open BIM Studio entry point: creates the viewer, then runs the named boot
 * steps below. See docs/ARCHITECTURE.md for how the code is organised.
 */
import { setupViewer } from "./core/setup";
import { startWorkerIdleSweeper } from "./core/worker-registry";
import { installEscapeAll } from "./core/escape-all";
import { setupInputRouter } from "./core/input-router";
import { setupDiagnostics } from "./core/diagnostics";
import { setupOptions } from "./core/options-registry";
import { setupNavigation } from "./features/navigation";
import { setupSelectionOrbit } from "./features/selection-orbit";
import { setupDblclickFit } from "./features/dblclick-fit";
import { setupCameraTools, computeSceneBounds } from "./features/camera-tools";
import { setupMeasure } from "./features/measure";
import { setupDrawing } from "./features/drawing";
import { setupSection } from "./features/section";
import { setupImporter } from "./features/importer";
import { ctx } from "./core/context";
import { setupSectionModal } from "./features/section-modal";
import { setupSectionPlanePanel } from "./features/section-plane-panel";
import { setupSectionArrowCameraSync } from "./features/section-arrow-camera-sync";
import { setupSchedulesUI } from "./features/schedules-ui";
import { setupPlanAuthoringBridge } from "./features/plan-authoring-bridge";

import { setupClash } from "./features/clash";
import { setupClashCategories } from "./features/clash-categories";
import { setupClashReview } from "./features/clash-review";
import { setupModelAlign } from "./features/model-align";

import { setupContextMenu } from "./features/context-menu";
import { setupProjects } from "./modules/projects/projects";
import { setupAuthoring } from "./features/authoring";
import { setupPlanGridTool } from "./features/plan-grid-tool";
import { setupFamilies } from "./modules/families";
import { setupFamilyBrowser } from "./features/family-browser";
import { setupFamilyGallery } from "./features/family-gallery";
import { setupIssues } from "./modules/issues/issues";
import { setupBcf } from "./modules/issues/bcf";
import { setupIssuesPanel } from "./features/issues-panel";
import { setupCost } from "./modules/cost/cost";
import { setupCostPanel } from "./features/cost-panel";
import { setupCdePanel } from "./features/cde-panel";
import { setupStandardsPanel } from "./features/standards-panel";
import { setupPanelWiring } from "./features/panel-wiring";
import { setupFileInterop } from "./features/file-interop";
import { setupFileMenu } from "./shell/file-menu";
import { setupViewsPanel } from "./features/views-panel";
import { setupSheets2dPanel } from "./features/sheets-2d-panel";
import { setupShell } from "./shell/shell";
import { setupLocale } from "./core/locale-boot";
import { setupDomTranslate, registerSwitcherLocales } from "./core/dom-translate";
import { buildPanel } from "./features/panel";
import { setupToolWindows } from "./features/tool-windows";

import { history } from "./features/history";
import { setupRVTTrustGates } from "./features/rvt-trust-gates";
import { selection, setupClickToSelect } from "./features/selection";
import { snapping } from "./features/snapping";
import { setupSelectionSnappingPalette } from "./features/selection-snapping-palette";
import { gizmo } from "./features/gizmo";
import { shortcuts } from "./features/shortcuts";
import { setupShortcutEditor } from "./features/shortcut-editor";
import { setupCommandAliases } from "./features/command-aliases";
import { setupViewportToolbar } from "./shell/viewport-toolbar";
import { registerDefaultShortcuts } from "./shell/default-shortcuts";
import { setupUserInterfaceMenu } from "./features/user-interface-menu";
import { setupNavigationBar } from "./features/navigation-bar";
import { setupOrthoHook } from "./features/ortho-hook";
import { setupNewFeatureBadges } from "./features/new-feature-badges";
import { setupViewCube } from "./features/viewcube";
import { setupSystemBrowser } from "./features/system-browser";
import { registerUiItems } from "./features/ui-items-register";

import { setupIdsPanel } from "./features/ids-panel";
import { setupModelTree } from "./modules/model-tree/tree";
import { setupModelTreePanel } from "./features/model-tree-panel";
import { setupPlanViewPanel } from "./features/plan-view-panel";
import { setupSchedulesPanel } from "./features/schedules-panel";
import { setupWalkMode } from "./features/walk-mode";
import { setupWalkMinimap } from "./features/walk-minimap";
import { setupCommandPalette } from "./features/command-palette";
import { setupCollaborationPanel } from "./features/collaboration-panel";
import "./features/activity-panel";
import "./features/team-panel";
import "./features/project-brief-panel";
import "./features/late-issues-panel";
import "./features/revision-history-panel";
// Continuous model-change tracking: turns the authoring change stream into
// bounded activity-log entries. Imported for its subscription side effect.
import "./features/model-activity-tracking";
import { setupWorkshareLocks } from "./modules/collaboration/workshare-locks";
import { setupSavedViews } from "./features/saved-views";
import { setupCursorTracker } from "./features/cursor-tracker";
import { setupFragEdit } from "./features/frag-edit";
import { setupAccuDraw } from "./features/accudraw";
import { setupPushPull } from "./features/push-pull";
import { setupPrimitives } from "./features/primitives";
import { setupWallHandles } from "./features/wall-handles";
import { setupAppLoader } from "./features/app-loader";
import { setupPropertyPalette } from "./features/property-palette";
import { setupMepColoring } from "./features/mep-coloring";
import { setupBoxSelection } from "./features/box-selection";
import { setupAiChat } from "./features/ai-chat";
import { setupTimelinePanel } from "./features/timeline-panel";
import { setupSheetsPanel } from "./features/sheets-panel";
import { setupAutomationPanel } from "./features/automation-panel";
import { setupFamilyCreatorPanel } from "./features/family-creator-panel";
import { setupProjectBrowser } from "./features/project-browser";
import { setupBimToolbox } from "./features/bim-toolbox";
import { refreshViewGraphics, setupViewGraphics } from "./features/view-graphics";
import { setupBimObjectStudio } from "./features/bim-object-studio";
import { setupLevelChip } from "./features/level-chip";
import { setupWorkspaceLayout } from "./features/workspace-boot";
import { setupRibbonPersist } from "./features/ribbon-persist";
import { setupStatusBarExtras } from "./features/status-bar-extras";

import type { Dispatch } from 'react';
import { Command } from './commands/CommandBase';
import { installGlobalErrorHandlers, renderBootFailure, logError, setWindowErrorSurface, isBenignErrorMessage } from "./core/errors";
import { isModuleLoadFailure, MODULE_LOAD_USER_MESSAGE } from "./core/module-load-failure";
import { recoverStaleBuildOnce } from "./core/pwa";
import { notify } from "./core/notify";
import { dumpServiceRegistry } from "./core/services";
import { createBootStepper } from "./core/boot-runner";
import { bootTheme } from "./core/theme";
import { setupExtras } from "./features/_extras";

// Install global error handlers before anything else boots. This is the ONLY
// place window error/unhandledrejection listeners are registered — their UI
// surface (the overlay below) is plugged in through setWindowErrorSurface,
// so detection and display share one BENIGN filter instead of two drifting
// copies.
installGlobalErrorHandlers();


const errOverlay = document.createElement("div");
errOverlay.style.cssText =
  "position:fixed;inset:auto 12px 12px 12px;z-index:99999;display:none;" +
  "background:#3b0d0d;color:#ffd7d7;border:1px solid #ef4444;border-radius:8px;" +
  "padding:10px 14px;font:12px/1.5 monospace;white-space:pre-wrap;max-height:45vh;overflow:auto";
document.body.appendChild(errOverlay);

function showError(title: string, err: unknown) {
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ""}` : String(err);
  if (isBenignErrorMessage(msg)) {
    console.warn(`[suppressed] ${title}: ${msg.split("\n")[0]}`);
    return;
  }
  console.error(`[OpenBIMStudio] ${title}`, err);
  // Every surfaced error also lands in the ring buffer — previously boot-step
  // failures shown here were invisible to recentErrors()/diagnostics exports.
  logError(err, title);
  errOverlay.style.display = "block";
  errOverlay.innerHTML = "";
  const pre = document.createElement("pre");
  pre.style.cssText = "margin:0;white-space:pre-wrap;font:inherit";
  pre.textContent = `✖ ${title}\n${msg}`;
  const dismiss = document.createElement("button");
  dismiss.textContent = "Dismiss";
  dismiss.style.cssText =
    "margin-top:8px;background:#7f1d1d;color:#fecaca;border:1px solid #ef4444;" +
    "border-radius:6px;padding:4px 10px;cursor:pointer;font:12px system-ui";
  dismiss.onclick = () => { errOverlay.style.display = "none"; errOverlay.innerHTML = ""; };
  errOverlay.append(pre, dismiss);
}

// Plug the overlay into the single global handler pair from core/errors.
setWindowErrorSurface(showError);

// One boot stepper for the whole chain: every step below is tracked, timed
// and retryable in the Startup health panel, and finalize() is called here
// at the true end of boot — not by whichever side module finishes first.
const boot = createBootStepper({
  onStepError: (title, err) => {
    // A lazy chunk that did not arrive is a deploy/cache problem, not a step
    // fault: keep the TypeError and its stack in the console, tell the user one
    // plain sentence, and use the one-time stale-build reload first.
    if (isModuleLoadFailure(err)) {
      console.error(`[OpenBIMStudio] ${title}`, err);
      logError(err, title);
      if (!recoverStaleBuildOnce()) notify("error", MODULE_LOAD_USER_MESSAGE);
      return;
    }
    showError(title, err);
  },
});

function step(name: string, fn: () => unknown | Promise<unknown>): Promise<void> {
  // Tracked + timed + retryable via the Startup health panel; failures are
  // reported once through the overlay with the original error object.
  return boot.step(name, fn).then(() => undefined);
}

// A reload into a session with no project open restores its work from the
// session mirrors a few seconds into this chain. Say so from the first moment,
// instead of leaving an empty viewport that reads as "my work is gone" — and
// only when there is actually something to bring back.
void (async () => {
  try {
    const mod = await import("./modules/projects/session-elements");
    if (mod.reopenPending() || !mod.hasSessionMirror()) return;
    (await import("./features/session-restore-notice")).showSessionRestoreNotice();
  } catch { /* the notice is a nicety; boot must never depend on it */ }
})();

await step("secure-store", async () => (await import("./core/secure-store")).initSecureStore());
// The landing screen is the first thing a person sees and it needs none of the
// viewer, the panels or the model. Mount it here, before the heavy chain, so a
// slow machine gets a readable screen in about a second instead of after every
// awaited import below; the workspace cards stay inert until markLandingReady().
await step("landing-screen", async () => (await import("./shell/home-screen")).showLandingScreen());
await step("setupViewer (core)", async () => {
  if (!document.getElementById("app")) {
    throw new Error('index.html has no <div id="app"> — check your HTML entry.');
  }
  try {
    await setupViewer();

    setupExtras();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isWorker = /worker|wasm|fragments/i.test(message);
    // A visitor following a link in a browser without WebGL2 (locked-down
    // machine, old browser, disabled hardware acceleration) hits this exact
    // screen; the hint must speak to them, not to a developer with a dev
    // server.
    const isWebGL = /webgl/i.test(message);
    renderBootFailure({
      title: "Open BIM Studio failed to start",
      message: isWebGL
        ? "The 3D viewer could not start because this browser did not provide a WebGL2 context. Nothing was uploaded or changed — models stay on your device."
        : "The application could not initialize. This is usually a build or environment problem, not a bug in your models.",
      hint: isWebGL
        ? "Open BIM Studio needs WebGL2 to draw 3D models. Open the link in a current version of Chrome, Edge, Firefox or Safari, make sure hardware acceleration is enabled in the browser settings, or try another device."
        : isWorker
        ? "The Fragments worker failed to load. This is often caused by COEP/CORS headers being missing on the dev server, or by the wasm file being served as HTML (a 404). Restart Vite after `npm install` and check the browser Network tab for `web-ifc.wasm`."
        : "Check the browser console for the full stack trace. If you just pulled new code, run `npm install && npm run dev` again.",
      details: err instanceof Error ? (err.stack ?? message) : message,
    });
    throw err;
  }
});

if (!ctx.world) {
  console.error("[Open BIM Studio] Viewer failed to initialize — aborting remaining boot steps.");
  // The landing screen is already open at this point (it mounts before the boot
  // chain), so it must say the engine did not start instead of leaving the
  // workspace cards inert with a hopeful "still loading" line.
  void import("./shell/home-screen")
    .then((m) => m.markLandingFailed("The 3D viewer did not start"))
    .catch(() => { /* the sentence is a nicety; the throw below is the truth */ });
  throw new Error("Boot aborted: viewer is not available.");
}

await step("diagnostics", () => setupDiagnostics());
await step("options", () => setupOptions());
bootTheme();
// escape-all MUST install before the input router: both add window-capture
// keydown listeners, and same-target/same-phase listeners fire in registration
// order. escape-all needs to see bare Escape first so one press cancels ALL
// active orders (router, modify orders, tool previews, modes) and can consume
// the key before the router's first-true-consumes path runs.
await step("escape-all", () => installEscapeAll());
await step("input-router", () => setupInputRouter());
await step("camera-tools", () => setupCameraTools());
await step("navigation", () => setupNavigation());
await step("selection-orbit", () => setupSelectionOrbit());
await step("dblclick-fit", () => setupDblclickFit());
await step("app-loader", () => setupAppLoader());
await step("accudraw", () => setupAccuDraw());
await step("push-pull", () => setupPushPull());
await step("primitives", () => setupPrimitives());
await step("wall-handles", () => setupWallHandles());

await step("saved-views", () => setupSavedViews());
await step("cursor-tracker", () => setupCursorTracker());
await step("command-palette", () => setupCommandPalette());
await step("collaboration-panel", () => setupCollaborationPanel());
await step("share-links", async () => (await import("./modules/collaboration/share-links")).setupShareLinks());
await step("workshare-locks", () => setupWorkshareLocks());
await step("walk-mode", () => setupWalkMode());
await step("walk-minimap", () => setupWalkMinimap());

await step("selection", () => { (ctx.features as any).selection = selection; });
await step("selection-click", () => { setupClickToSelect(); });
await step("box-selection", () => setupBoxSelection());
await step("snapping", () => { (ctx.features as any).snapping = snapping; });
await step("history", () => { (ctx.features as any).history = history; });
await step("trust-gates", () => setupRVTTrustGates());
await step("gizmo", () => {
  gizmo.setup(ctx.rightHost);
  (ctx.features as any).gizmo = gizmo;
});

await step("frag-edit", () => setupFragEdit());

await step("measure", () => setupMeasure());
// GIS point picking: setupGisPointPick() is wired directly here like the
// room tool, because setupBimGaps() (bim-gaps-boot.ts) — where the GIS
// inspector commands were first registered — is never invoked, so without
// this step the inspector and the pick mode would stay unwired in the
// shipped app. The setup registers the "GIS: inspect point coordinates"
// and "GIS: pick a point in the 3D view" commands itself.
await step("gis-point-pick", async () => (await import("./modules/gis/point-pick-mode")).setupGisPointPick());
await step("drawing", () => setupDrawing());
await step("section", () => setupSection());
await step("section-modal", () => {
  (ctx.features as any).openSectionModal = setupSectionModal();
  setupSectionPlanePanel();
  setupSectionArrowCameraSync();
  import("./features/command-palette").then(m => {
    m.registerCommand({
      id: "section-modal",
      label: "Section Cut",
      category: "View",
      hint: "Open the interactive section cut window",
      run: () => (ctx.features as any).openSectionModal?.(),
    });
  }).catch(e => console.warn("Failed to register section-modal command", e));
});

await step("property-palette", () => setupPropertyPalette());
await step("ai-chat", () => setupAiChat());
await step("agent-bridge", async () => {
  const m = await import("./features/agent-bridge");
  m.setupAgentBridge();
});
await step("timeline-panel", () => setupTimelinePanel());
await step("sheets-panel", () => setupSheetsPanel());
await step("automation-panel", () => setupAutomationPanel());
await step("family-creator-panel", () => setupFamilyCreatorPanel());
await step("project-browser", () => setupProjectBrowser());
await step("bim-toolbox", () => setupBimToolbox());
await step("mep-coloring", () => setupMepColoring());

await step("importer", async () => setupImporter());
await step("model-align", () => setupModelAlign());
await step("clash", () => setupClash());
await step("clash-categories", () => {
  (ctx.features as any).openClashCategories = setupClashCategories();
  // Register command palette entry
  import("./features/command-palette").then(m => {
    m.registerCommand({
      id: "clash-categories",
      label: "Category Clash Rules",
      category: "Clash",
      hint: "Run clashes between specific categories (Native vs IFC)",
      run: () => (ctx.features as any).openClashCategories?.(),
    });
  }).catch(e => console.warn("Failed to register clash-categories command", e));
});
await step("clash-review", () => setupClashReview());


await step("context-menu", () => setupContextMenu());
await step("viewport-toolbar", () => setupViewportToolbar());

await step("projects", async () => setupProjects());
await step("persistence", async () => (await import("./modules/projects/persistence")).setupProjectPersistence());
await step("cloud-account", async () => (await import("./features/cloud-account")).setupCloudAccount());
await step("pwa", async () => (await import("./core/pwa")).setupPwa());
await step("north-compass", async () => (await import("./features/north-ui")).setupNorthCompass());
await step("project-file", async () => (await import("./modules/projects/project-file-io")).setupProjectFileIO());
await step("publish-web", async () => (await import("./modules/publish/publish-web")).setupPublishWeb());
await step("project-recovery", async () => (await import("./features/project-recovery")).setupProjectRecovery());
await step("model-timeline", async () => (await import("./modules/history/model-timeline")).setupModelTimeline());
await step("authoring", () => setupAuthoring());
// Session mirror, early: a reload into a scratch session must show its
// geometry again within a second or two, not after the whole boot chain
// (crash recovery plus the workflow packs take ~15-20s). A user who sees an
// empty viewport that long concludes the work is gone.
// When a saved project is expected to reopen (obs.projects.lastId is set) the
// mirror waits instead, so a scratch session's geometry never flashes over a
// project; the late "session-elements-mirror" step below then hydrates as the
// fallback when no project actually opens.
await step("session-mirror-early", async () => {
  try {
    const mod = await import("./modules/projects/session-elements");
    if (!mod.reopenPending()) {
      const datums = await mod.hydrateSessionDatums();
      if (datums.levels || datums.grids) {
        console.info(`[session-elements] restored ${datums.levels} level(s) and ${datums.grids} grid(s) from the session mirror`);
      }
      const restored = await mod.hydrateSessionElements();
      if (restored > 0) {
        try { (ctx.features as any).authoring?.rebuildAuthored?.(); } catch { /* scene rebuild is best effort */ }
        console.info(`[session-elements] restored ${restored} authored element(s) from the session mirror`);
      }
      const plan = await mod.hydrateSessionPlanData();
      if (plan.dims || plan.anno || plan.regions || plan.dimLocks || plan.constraints) {
        console.info(`[session-elements] restored plan data: ${plan.dims} dimension(s), ${plan.regions} region(s), ${plan.dimLocks} lock(s), ${plan.constraints} constraint(s)`);
      }
    }
    try { (await import("./features/session-restore-notice")).hideSessionRestoreNotice(); } catch { /* */ }
    await mod.setupSessionElementsMirror();
  } catch (e) {
    console.warn("[boot] early session mirror failed; the late step still runs", e);
  }
});
// Critical workflow packs 5 and 8 — NL query, NL modelling and the
// generative grid study. These were registered but never invoked: the
// only caller, setupBimGaps() (bim-gaps-boot.ts), is itself never called
// (docs/engineering/BASELINE.md:83 — the whole M2 boot stays unwired as a
// separate task). Packs 5 and 8 are wired directly here because the AI
// surface depends on them; the other packs are wired the same way below,
// and the rest of what setupBimGaps() used to own (its setup steps and
// palette commands) is wired by the "bim-gaps-wiring" step. Both setups
// only register palette commands and expose a features api — they read
// authoring lazily per call.
// Packs 1-4, 6 and 7 — schedules/tags/sheets, worksets, MEP and the remaining workflow commands. Same reason as 5/8-14: setupBimGaps()
// is never invoked. Their setups only register palette commands and a features api (no listeners, timers or patches).
// Packs 9 and 10 — the 3D View commands (hide/isolate/section/zoom/wireframe/ortho/grids/levels/measure).
// Same reason as 5/8/11-14: setupBimGaps() is never invoked, so without these steps the commands never existed in the app.
// Room tool: setupBimGaps() (bim-gaps-boot) is never invoked, so without this
// step the fully-implemented room tool (detectRoomAt / placeRoomAt) never
// subscribes to authoring changes and the ribbon Room button was dead in the
// shipped app. Wired directly here like packs 5/8/11-14 above.
// The 14 critical workflow packs (5, 8, 1-4, 6, 7, 9-14) only register palette
// commands and a ctx.features api (nothing in the boot chain reads either), so
// they run AFTER the landing screen says ready, in the same order, as the same
// tracked steps. Until they finish, the command palette says more commands are
// still loading. See runDeferredCommandPacks() at the end of this file.
await step("room-tool", async () => (await import("./modules/bim-gaps/room-tool")).setupRoomTool());
// BIM-gaps wiring: the remaining setupBimGaps() steps (project scope,
// visibility bridge, floor/roof/ceiling from walls, stairs between levels,
// M2 elements, M3 views) and its 26 palette commands, wired here instead
// of by invoking setupBimGaps() — that function is deleted, because the
// pack setups have no idempotency guard and a second run would
// double-register their commands and listeners. See bim-gaps-wiring.ts.
await step("bim-gaps-wiring", async () => (await import("./modules/bim-gaps/bim-gaps-wiring")).setupBimGapsWiring());
await step("plan-authoring-bridge", () => setupPlanAuthoringBridge());
await step("central-binding", async () => (await import("./modules/collaboration/central-binding-setup")).setupCentralBinding());
await step("families", () => setupFamilies());
await step("family-browser", () => setupFamilyBrowser());
await step("family-gallery", () => setupFamilyGallery());
await step("issues", () => setupIssues());
await step("bcf", () => setupBcf());
await step("issues-panel", () => setupIssuesPanel());
await step("review-links", async () => (await import("./modules/review/review-links")).setupReviewLinks());
await step("cost", () => setupCost());
await step("cost-panel", () => setupCostPanel());
await step("cde-panel", () => setupCdePanel());
await step("standards-panel", () => setupStandardsPanel());
await step("panel-wiring", () => setupPanelWiring());

await step("ids-panel", () => setupIdsPanel());
await step("open-audit", async () => (await import("./modules/audit/open-audit")).setupOpenAudit());
await step("model-tree", () => setupModelTree());
await step("model-tree-panel", () => setupModelTreePanel());
await step("plan-view", () => setupPlanViewPanel());
await step("schedules", () => setupSchedulesPanel());
await step("schedules-ui", () => {
  (ctx.features as any).openSchedules = setupSchedulesUI();
  import("./features/command-palette").then(m => {
    m.registerCommand({
      id: "schedules-ui",
      label: "Element Schedule",
      category: "View",
      hint: "View quantity takeoffs and material schedules",
      run: () => (ctx.features as any).openSchedules?.(),
    });
  }).catch(e => console.warn("Failed to register schedules-ui command", e));
});

await step("file-interop", () => setupFileInterop());
await step("file-menu", () => setupFileMenu());
await step("manage-links", () => { (ctx.features as any).manageLinks = setupManageLinks(); });
await step("cad-query", () => setupCadQueryPanel());
await step("ifc-to-frag", () => setupIfcToFrag());
await step("ifc-semantics", () => setupIfcSemantics());
await step("views-panel", () => setupViewsPanel());
await step("sheets-2d-panel", () => setupSheets2dPanel());

await step("view-graphics", () => { setupViewGraphics(); refreshViewGraphics(); });
await step("bim-object-studio", () => setupBimObjectStudio());
await step("level-chip", () => setupLevelChip());
await step("i18n", () => { registerSwitcherLocales(); setupLocale(); setupDomTranslate(); });
await step("shell", () => setupShell());
await step("default-shortcuts", () => registerDefaultShortcuts());
await step("selection-snapping-palette", () => setupSelectionSnappingPalette());
await step("ui-menu", () => setupUserInterfaceMenu());
await step("viewcube", () => setupViewCube());
await step("navigation-bar", () => setupNavigationBar());
await step("system-browser", () => setupSystemBrowser());
await step("ui-items", () => registerUiItems());
await step("shortcuts-install", () => shortcuts.install());
await step("shortcut-editor", () => setupShortcutEditor());
await step("command-aliases", () => setupCommandAliases());
await step("panel", () => { buildPanel(); setupToolWindows(); });
await step("workspace-layout", () => setupWorkspaceLayout());
await step("ribbon-persist", () => setupRibbonPersist());
await step("status-bar-extras", () => setupStatusBarExtras());

// Ortho projection hook — re-fits the frustum when the camera switches
// perspective ↔ orthographic so the visible size stays consistent.
await step("ortho-hook", () => setupOrthoHook());
// New-feature discovery badges — green dots on newly shipped controls.
await step("new-feature-badges", () => setupNewFeatureBadges());

// Plugin SDK boots last, after every service is registered and the viewport
// is interactive. Plugins depend on `services.tryUse("authoring")` etc.
// returning non-null. The boot function adds a small delay internally so
// the viewport's initial render completes first.
await step("plugins", () => setupPluginSystem());

// Crash recovery (#101) runs BEFORE auto-reopen, never after it — and
// never on a clean boot (no marker, no replay). The order matters twice:
// a crash that lost the primary write makes the project invisible to the
// project list, so recovering after that check would conclude "project
// not found" and clear the auto-reopen pointer; and openProject refuses
// a corrupt primary record outright, so replaying after the open would
// be too late on both counts. Recovery restores the primary record
// first; auto-reopen then opens whatever is there through the normal
// pipeline. The outcome is dispatched for the recovery banner.
await step("project-crash-recovery", async () => {
  try {
    const { readCrashMarker } = await import("./modules/projects/persistence");
    const { recoverCrashedProject, dispatchRecoveryOutcome } = await import("./modules/projects/journal-recovery");
    const marker = readCrashMarker();
    if (!marker) return;
    const outcome = await recoverCrashedProject(marker.projectId);
    dispatchRecoveryOutcome(outcome);
  } catch (e) {
    console.warn("[boot] crash recovery failed; continuing with the primary record", e);
  }
});

// Auto-reopen the last opened project AFTER every setup step: the scene,
// importer, panels and loader are all live by now, so the reopen runs the
// normal hydration pipeline and the welcome overlay hides itself on success.
await step("project-auto-reopen", async () => {
  try {
    const { autoReopenLastProject } = await import("./modules/projects/auto-reopen");
    await autoReopenLastProject();
  } catch (e) {
    console.warn("[boot] project auto-reopen failed; welcome screen stays", e);
  }
});

// Session geometry mirror: a session with no project keeps authored geometry
// in memory only, so a reload used to discard everything drawn there. Hydrate
// the mirror when auto-reopen left no project open, then keep it in step.
await step("session-elements-mirror", async () => {
  try {
    const mod = await import("./modules/projects/session-elements");
    // The early step already put the session back (or a project opened and is
    // authoritative): never hydrate twice.
    if (mod.sessionRestored()) return;
    const datums = await mod.hydrateSessionDatums();
    if (datums.levels || datums.grids) {
      console.info(`[session-elements] restored ${datums.levels} level(s) and ${datums.grids} grid(s) from the session mirror`);
    }
    const restored = await mod.hydrateSessionElements();
    if (restored > 0) {
      try { (ctx.features as any).authoring?.rebuildAuthored?.(); } catch { /* scene rebuild is best effort */ }
      console.info(`[session-elements] restored ${restored} authored element(s) from the session mirror`);
    }
    const plan = await mod.hydrateSessionPlanData();
    if (plan.dims || plan.anno || plan.regions || plan.dimLocks || plan.constraints) {
      console.info(`[session-elements] restored plan data: ${plan.dims} dimension(s), ${plan.regions} region(s), ${plan.dimLocks} lock(s), ${plan.constraints} constraint(s)`);
    }
    try { (await import("./features/session-restore-notice")).hideSessionRestoreNotice(); } catch { /* */ }
    await mod.setupSessionElementsMirror();
  } catch (e) {
    console.warn("[boot] session geometry mirror failed; continuing without it", e);
  }
});

// A published page always opens its own bundled model (replacing any local
// copy): the published snapshot wins on every load, so a returning visitor
// sees the published model, not their own earlier edits.
await step("published-model", async () => {
  try {
    const { openPublishedModel } = await import("./modules/publish/publish-web");
    await openPublishedModel();
  } catch (e) {
    console.warn("[boot] published model auto-open failed; welcome screen stays", e);
  }
});

// A review link (?review=<hosted .obsproj URL>) opens the model view-only:
// after auto-reopen, so the link's model replaces whatever reopened, and
// after every panel is live, so the review banner can use the issues panel.
await step("review-link", async () => {
  try {
    const { openReviewLink } = await import("./modules/review/review-links");
    await openReviewLink();
  } catch (e) {
    console.warn("[boot] review link failed; continuing in normal mode", e);
  }
});

window.dispatchEvent(new Event("resize"));
computeSceneBounds();

try { dumpServiceRegistry(); } catch { /* */ }

// THE authoritative "boot finished" event. Every step above is tracked, so
// the Startup health chip now reflects the WHOLE chain (previously only the
// critical-gaps side modules called finalize() — racing ahead of most of
// these steps, so "boot complete" was claimed before the app was ready).
// Idempotent: late side-module finalize calls become no-ops.
const bootSummary = boot.finalize();
// Boot is over, but the command surface is not: the deferred command packs are
// still registering when boot.finalize() returns. Ready must mean "the commands
// a queued entry needs exist", otherwise a click taken during boot is entered
// into a workspace whose Section and 3D visibility commands are not registered
// yet. So readiness is advertised once those entry-critical packs settle
// (success or failure), and the rest register behind the open workspace while
// the palette says they are still loading. Export views to CAD and the
// reference-line commands are registered by the main boot chain, before ready.
// A boot that never gets to ready is caught by the landing screen's deadline.
void runDeferredCommandPacks().catch((e) => {
  console.warn("[boot] deferred command packs failed to start", e);
  void import("./shell/home-screen").then((m) => m.markLandingReady());
});
if (!bootSummary.ok) {
  console.warn(
    `[Open BIM Studio] boot finished with ${bootSummary.failed.length} failed step(s):`,
    bootSummary.failed.join(", "),
    "— see the Startup health chip for retry.",
  );
}

console.log(`[Open BIM Studio ${APP_VERSION}] ready`);



export type RootState = any;
export type AppDispatch = any;

export function pushCommand(cmd: Command): void {
  history.push(cmd as any);
}
export function undo(): void { void history.undo(); }
export function redo(): void { void history.redo(); }



void ctx;

// Deferred command packs: registered after ready, same order, same step names
// (so the Startup health panel and retry still cover them). Two groups: the
// entry-critical packs, which readiness waits for, and the rest, which keep
// registering behind the open workspace.
const ENTRY_CRITICAL_PACKS = ["critical-workflow-pack-9"];

async function runDeferredCommandPacks(): Promise<void> {
  const packs: Array<[string, () => unknown]> = [
  ["critical-workflow-pack-5", async () => (await import("./modules/bim-gaps/critical-workflow-pack-5")).setupCriticalWorkflowPack5()],
  ["critical-workflow-pack-8", async () => (await import("./modules/bim-gaps/critical-workflow-pack-8")).setupCriticalWorkflowPack8()],
  ["critical-workflow-pack-1", async () => (await import("./modules/bim-gaps/critical-workflow-pack")).setupCriticalWorkflowPack()],
  ["critical-workflow-pack-2", async () => (await import("./modules/bim-gaps/critical-workflow-pack-2")).setupCriticalWorkflowPack2()],
  ["critical-workflow-pack-3", async () => (await import("./modules/bim-gaps/critical-workflow-pack-3")).setupCriticalWorkflowPack3()],
  ["critical-workflow-pack-4", async () => (await import("./modules/bim-gaps/critical-workflow-pack-4")).setupCriticalWorkflowPack4()],
  ["critical-workflow-pack-6", async () => (await import("./modules/bim-gaps/critical-workflow-pack-6")).setupCriticalWorkflowPack6()],
  ["critical-workflow-pack-7", async () => (await import("./modules/bim-gaps/critical-workflow-pack-7")).setupCriticalWorkflowPack7()],
  ["critical-workflow-pack-9", async () => (await import("./modules/bim-gaps/critical-workflow-pack-9")).setupCriticalWorkflowPack9()],
  ["critical-workflow-pack-10", async () => (await import("./modules/bim-gaps/critical-workflow-pack-10")).setupCriticalWorkflowPack10()],
  ["critical-workflow-pack-11", async () => (await import("./modules/bim-gaps/critical-workflow-pack-11")).setupCriticalWorkflowPack11()],
  ["critical-workflow-pack-12", async () => (await import("./modules/bim-gaps/critical-workflow-pack-12")).setupCriticalWorkflowPack12()],
  ["critical-workflow-pack-13", async () => (await import("./modules/bim-gaps/critical-workflow-pack-13")).setupCriticalWorkflowPack13()],
  ["critical-workflow-pack-14", async () => (await import("./modules/bim-gaps/critical-workflow-pack-14")).setupCriticalWorkflowPack14()],
  ];
  const palette = await import("./features/command-palette");
  palette.setCommandsLoading(packs.length);
  let left = packs.length;
  const runPack = async ([name, run]: [string, () => unknown]) => {
    const started = performance.now();
    try {
      await step(name, run);
    } finally {
      // Per-pack cost, readable in the page with
      // performance.getEntriesByType("measure"). Diagnostics only: a browser
      // without measure support must never hold a pack back.
      try {
        performance.measure(`obs-pack:${name}`, { start: started, end: performance.now() });
      } catch { /* measurement is diagnostics only */ }
      palette.setCommandsLoading(--left);
    }
  };
  // Panels nothing on the landing screen or the engine path needs. They used to
  // be static imports of this module, so their bytes were part of the entry
  // graph and every first load paid for them before ready. They register here,
  // after ready, still as tracked boot steps.
  const postReadyPanels: Array<[string, () => unknown]> = [
    ["bim-experience", async () => (await import("./features/bim-experience")).setupBimExperience()],
    ["mep-fabrication", async () => (await import("./features/mep-fabrication")).setupMepFabrication()],
    ["parametric-tools", async () => (await import("./features/parametric-tools")).setupParametricTools()],
    ["pid-modeler", async () => (await import("./features/pid-modeler")).setupPidModeler()],
  ];
  const entry = packs.filter(([name]) => ENTRY_CRITICAL_PACKS.includes(name));
  const behind = packs.filter(([name]) => !ENTRY_CRITICAL_PACKS.includes(name));
  try {
    for (const pack of entry) await runPack(pack);
  } finally {
    // Ready: a queued entry needs the Section and 3D visibility commands. The
    // CAD, DWG and Drawings packs are still coming, behind the open workspace.
    void import("./shell/home-screen").then((m) => m.markLandingReady());
  }
  try {
    for (const [name, run] of postReadyPanels) await step(name, run);
    for (const pack of behind) await runPack(pack);
  } finally {
    palette.setCommandsLoading(0);
    boot.finalize(); // idempotent; re-emits so the chip reflects any pack that failed
  }
}
