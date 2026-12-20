/**
 * Critical Gaps Boot - wires every BIM-compatibility module.
 *
 * Import once from main.ts (`import "./critical-gaps-boot"`).
 *
 * Design rules for zero-crash boot:
 *  - Only ctx is a static import
 *  - Everything else loads via dynamic import() inside safe()
 *  - One failure never stops the rest
 */

import { ctx } from "./core/context";
import { bootHealth, setupBootHealth, trackedBootStep } from "./core/boot-health";
import { createListenerScope } from "./core/listener-scope";
import { diagnostics } from "./core/diagnostics";

type Any = Record<string, any>;

let started = false;

function isReady(): boolean {
  const c = ctx as Any;
  const renderer = c.world?.renderer?.three ?? c.world?.renderer;
  const hasRenderer = !!renderer && typeof renderer.render === "function";
  const hasHost =
    !!c.rightHost ||
    !!document.getElementById("viewport") ||
    !!document.querySelector(".obs-viewport");
  return hasRenderer && hasHost;
}

async function safe(label: string, fn: () => unknown): Promise<void> {
  // Tracked: outcome lands in the startup-health panel (retryable), not just
  // the console. Previously failures were invisible to users.
  trackedBootStep(label, fn);
  await bootHealth.runStep(label, fn);
}

async function runOnce(): Promise<void> {
  if (started) return;
  started = true;
  (window as Any).__OBS_CTX__ = ctx;

  // Existing project modules
  await safe("performance-optimizer", async () => {
    const m: Any = await import("./core/performance-optimizer");
    m.setupPerformanceOptimizer?.();
  });
  await safe("hosted-openings", async () => {
    const m: Any = await import("./features/hosted-openings");
    m.setupHostedOpenings?.();
  });
  await safe("constraint-solver", async () => {
    const m: Any = await import("./features/constraint-solver");
    m.setupConstraintSolver?.();
  });
  await safe("drafting-2d", async () => {
    const m: Any = await import("./features/drafting-2d");
    m.setupDrafting2D?.();
  });
  await safe("drafting-bridge", async () => {
    const m: Any = await import("./features/drafting-bridge");
    m.setupDraftingBridge?.();
  });
  await safe("lod-manager", async () => {
    const m: Any = await import("./features/lod-manager");
    m.setupLodManager?.();
  });
  await safe("focus-service", async () => { await import("./features/focus-service"); });
  await safe("hosted-place-sync", async () => { await import("./features/hosted-place-sync"); });

  // Core BIM-compatibility stores
  await safe("rooms", async () => {
    const m: Any = await import("./modules/rooms/rooms");
    m.setupRooms?.();
  });
  await safe("phases", async () => {
    const m: Any = await import("./modules/phases/phases");
    m.setupPhases?.();
  });
  await safe("groups", async () => {
    const m: Any = await import("./modules/groups/groups");
    m.setupGroups?.();
  });
  await safe("design-options", async () => {
    const m: Any = await import("./modules/design-options/design-options");
    m.setupDesignOptions?.();
  });
  await safe("ref-planes", async () => {
    const m: Any = await import("./modules/ref-planes/ref-planes");
    m.setupRefPlanes?.();
  });
  await safe("shared-params", async () => {
    const m: Any = await import("./modules/shared-params/shared-params");
    m.setupSharedParams?.();
  });
  await safe("project-scope", async () => {
    const m: Any = await import("./modules/bim-gaps/project-scope");
    await m.setupProjectScope?.();
  });
  await safe("visibility-filter", async () => {
    const m: Any = await import("./modules/visibility/visibility-filter");
    m.setupVisibilityFilter?.();
  });
  // Wire filter → viewport (authored meshes + OBC.Hider for fragments).
  // Without this, right-click Visibility / review.hide|isolate|reveal only toast.
  await safe("visibility-bridge", async () => {
    const m: Any = await import("./modules/bim-gaps/visibility-bridge");
    m.setupVisibilityBridge?.();
  });

  // Geometry generators
  await safe("stairs", async () => {
    const m: Any = await import("./modules/stairs/stairs");
    m.setupStairs?.();
  });
  await safe("railings", async () => {
    const m: Any = await import("./modules/railings/railings");
    m.setupRailings?.();
  });
  await safe("curtain-wall", async () => {
    const m: Any = await import("./modules/curtain-wall/curtain-wall");
    m.setupCurtainWall?.();
  });
  await safe("architecture-depth", async () => {
    const m: Any = await import("./modules/architecture-depth");
    m.setupArchitectureDepth?.();
  });
  await safe("parametric-wire", async () => {
    const m: Any = await import("./modules/parametric/wire-authoring");
    m.wireParametricToAuthoring?.();
  });
  await safe("native-ifc-workflow", async () => {
    const m: Any = await import("./features/native-ifc-workflow");
    m.setupNativeIfcWorkflow?.();
  });

  // Vertical (stacked) wall joins across level boundaries
  await safe("wall-join-vertical", async () => {
    const m: Any = await import("./modules/wall-join/setup");
    m.setupVerticalJoin?.();
  });
  // Transitive host→child delete cascade + orphan detection
  await safe("host-cascade", async () => {
    const m: Any = await import("./modules/hosts/setup");
    m.setupHostCascade?.();
  });
  // Sloped floors (per-corner elevations + slab mesh builder)
  await safe("sloped-floors", async () => {
    const m: Any = await import("./modules/floors/setup");
    m.setupSlopedFloors?.();
  });

  // MEP auto-routing + ASHRAE sizing
  await safe("mep", async () => {
    const m: Any = await import("./modules/mep");
    m.setupMep?.();
  });

  // Rebar detailing engine + viewport integration
  await safe("rebar-engine", async () => {
    const m: Any = await import("./modules/rebar");
    m.setupRebar?.();
  });
  await safe("rebar-viewport", async () => {
    const m: Any = await import("./features/rebar-viewport");
    const svc = m.setupRebarViewport?.();
    if (svc) (ctx.features as Any).rebarViewport = svc;
  });

  // Wall sweeps & reveals (cornice, baseboard, wainscot, reveal)
  await safe("wall-sweeps", async () => {
    const m: Any = await import("./modules/wall-sweeps");
    const svc = m.setupWallSweeps?.();
    if (svc) (ctx.features as Any).wallSweeps = svc;
  });

  // Performance engine: BVH raycasting + InstancedMesh batching
  await safe("perf-engine", async () => {
    const m: Any = await import("./core/performance-engine");
    const svc = m.setupPerformanceEngine?.();
    if (svc) (ctx.features as Any).perf = svc;
  });

  // Area plans & color fill (spatial analysis: color rooms by department)
  await safe("area-plans", async () => {
    const m: Any = await import("./modules/area-plans");
    const svc = m.setupAreaPlans?.();
    if (svc) (ctx.features as Any).areaPlans = svc;
  });

  // Detail components & repeating details
  await safe("detail-components", async () => {
    const m: Any = await import("./modules/detail-components");
    const svc = m.setupDetailComponents?.();
    if (svc) (ctx.features as Any).detailComponents = svc;
  });

  // Keynotes
  await safe("keynotes", async () => {
    const m: Any = await import("./modules/keynotes");
    const svc = m.setupKeynotes?.();
    if (svc) (ctx.features as Any).keynotes = svc;
  });

  // Model curves on faces
  await safe("model-curves", async () => {
    const m: Any = await import("./modules/model-curves");
    const svc = m.setupModelCurves?.();
    if (svc) (ctx.features as Any).modelCurves = svc;
  });

  // Filled regions & masking regions (2D detail annotation)
  await safe("filled-regions", async () => {
    const m: Any = await import("./modules/filled-regions");
    m.setupFilledRegions?.();
  });

  // Material assignment engine (3D rendering + quantity takeoff)
  await safe("material-assignment", async () => {
    const m: Any = await import("./modules/material-assignment");
    const svc = m.setupMaterialAssignment?.();
    if (svc) (ctx.features as Any).materials = svc;
  });

  // Parametric constraints (lock dimensions, equality, alignment)
  await safe("parametric-constraints", async () => {
    const m: Any = await import("./modules/parametric-constraints");
    const svc = m.setupParametricConstraints?.();
    if (svc) (ctx.features as Any).constraints = svc;
  });

  // Dimension chains (continuous + baseline)
  await safe("dimension-chains", async () => {
    const m: Any = await import("./modules/dimension-chains");
    m.setupDimensionChains?.();
  });

  // BIM / Navisworks import (RVT → IFC conversion via APS)
  await safe("bim-import", async () => {
    const m: Any = await import("./features/bim-import");
    const svc = m.setupBIMImport?.();
    if (svc) (ctx.features as Any).bimImport = svc;
  });

  // Sun settings & shadows (solar study)
  await safe("sun-settings", async () => {
    const m: Any = await import("./modules/sun-settings");
    const svc = m.setupSunSettings?.();
    if (svc) (ctx.features as Any).sun = svc;
  });

  // Object styles / line patterns / line styles / line weights
  // (Batch 4 Wave 2; the old line-weights table is absorbed into it)
  await safe("object-styles", async () => {
    const m: Any = await import("./modules/object-styles");
    const svc = m.setupObjectStyles?.();
    if (svc) {
      (ctx.features as Any).objectStyles = svc;
      (ctx.features as Any).lineWeights = svc.lineWeights;
    }
  });

  // Fill patterns + material library/graphics (Batch 4 Wave 3)
  await safe("fill-patterns", async () => {
    const m: Any = await import("./modules/fill-patterns");
    const svc = m.setupFillPatterns?.();
    if (svc) (ctx.features as Any).fillPatterns = svc;
  });
  await safe("materials", async () => {
    const m: Any = await import("./modules/materials");
    const svc = m.setupMaterials?.();
    if (svc) (ctx.features as Any).materialLibrary = svc;
  });
  // Phase graphic overrides (Batch 4 Wave 4)
  await safe("phase-graphics", async () => {
    const m: Any = await import("./modules/phases");
    const svc = m.setupPhaseGraphics?.();
    if (svc) (ctx.features as Any).phaseGraphics = svc;
  });

  // Grid bubbles & level markers in views
  await safe("grid-bubbles", async () => {
    const m: Any = await import("./modules/grid-bubbles");
    const svc = m.setupGridBubbles?.();
    if (svc) (ctx.features as Any).gridBubbles = svc;
  });

  // In-place mass / freeform (conceptual massing)
  await safe("in-place-mass", async () => {
    const m: Any = await import("./modules/in-place-mass");
    const svc = m.setupInPlaceMass?.();
    if (svc) (ctx.features as Any).mass = svc;
  });

  // Structural analytical model (FEM nodes + members + loads)
  await safe("analytical-model", async () => {
    const m: Any = await import("./modules/analytical-model");
    const svc = m.setupAnalyticalModel?.();
    if (svc) (ctx.features as Any).analytical = svc;
  });

  // Energy analysis (heat loss, solar gain, gbXML export)
  await safe("energy-analysis", async () => {
    const m: Any = await import("./modules/energy-analysis");
    const svc = m.setupEnergyAnalysis?.();
    if (svc) (ctx.features as Any).energy = svc;
  });

  // Plugin marketplace registry
  await safe("plugin-marketplace", async () => {
    const m: Any = await import("./modules/plugin-marketplace");
    const svc = m.setupPluginMarketplace?.();
    if (svc) (ctx.features as Any).marketplace = svc;
  });

  // Project base point & survey point (shared coordinates)
  await safe("project-base-point", async () => {
    const m: Any = await import("./modules/project-base-point");
    m.setupProjectBasePoint?.();
  });

  // DWG linking (live CAD references)
  await safe("cad-link", async () => {
    const m: Any = await import("./modules/cad-link");
    m.setupCadLinks?.();
  });

  // Model groups (group + reuse elements)
  await safe("model-groups", async () => {
    const m: Any = await import("./modules/model-groups");
    m.setupModelGroups?.();
  });

  // Work planes (set active sketch plane for modeling)
  await safe("work-planes", async () => {
    const m: Any = await import("./modules/work-planes");
    m.setupWorkPlanes?.();
  });

  // Coordination
  await safe("copy-monitor", async () => {
    const m: Any = await import("./modules/copy-monitor/copy-monitor");
    m.setupCopyMonitor?.();
  });
  await safe("type-catalog", async () => {
    const m: Any = await import("./modules/type-catalog/type-catalog");
    m.setupTypeCatalog?.();
  });

  // Tools
  await safe("align-tool", async () => {
    const m: Any = await import("./features/align-tool");
    m.setupAlignTool?.();
  });
  await safe("temp-dimensions", async () => {
    const m: Any = await import("./features/temp-dimensions");
    m.setupTempDimensions?.();
  });

  // Parametric families - full engine upgrade + sample door + UI
  await safe("parametric-families", async () => {
    const m: Any = await import("./modules/families/families-parametric-boot");
    m.setupParametricFamilies?.();
  });
  await safe("parametric-family-panel", async () => {
    const m: Any = await import("./features/parametric-family-panel");
    m.setupParametricFamilyPanel?.();
  });

  // UI
  await safe("gap-panels", async () => {
    const m: Any = await import("./features/panels/gap-panels");
    m.setupGapPanels?.();
  });
  await safe("ui-items-gap-patch", async () => {
    const m: Any = await import("./features/ui-items-register-patch");
    m.registerClosedGapUiItems?.();
  });
  await safe("bim-compatibility-bridge", async () => {
    const m: Any = await import("./features/bim-compatibility-bridge");
    m.setupBimCompatibilityBridge?.();
  });
  await safe("bim-command-center", async () => {
    const m: Any = await import("./features/bim-command-center");
    m.setupBimCommandCenter?.();
  });
  await safe("selection-orbit-pivot", async () => {
    const m: Any = await import("./features/selection-orbit-pivot");
    m.setupSelectionOrbitPivot?.();
  });
  await safe("nav-cog-force", async () => {
    const m: Any = await import("./features/nav-cog-force");
    m.setupNavCogForce?.();
  });
  await safe("shift-lmb-orbit", async () => {
    const m: Any = await import("./features/shift-lmb-orbit");
    m.setupShiftLmbOrbit?.();
  });
  await safe("nav-selection-pivot-patch", async () => {
    const m: Any = await import("./features/nav-selection-pivot-patch");
    m.setupNavSelectionPivotPatch?.();
  });
  await safe("bim-input-compatibility", async () => {
    const m: Any = await import("./features/bim-input-compatibility");
    m.setupBimInputCompatibility?.();
  });
  await safe("cad-compatibility", async () => {
    const m: Any = await import("./features/cad-compatibility");
    m.setupCadCompatibility?.();
  });
  await safe("dwg-engine", async () => {
    const m: Any = await import("./modules/drawings/dwg-engine");
    m.setupDwgEngine?.();
  });
  await safe("drawings-panel", async () => {
    const m: Any = await import("./features/drawings-panel");
    m.setupDrawingsPanel?.();
  });
  await safe("libredwg-toolkit", async () => {
    const m: Any = await import("./features/libredwg-toolkit");
    m.setupLibreDwgToolkit?.();
  });
  await safe("compatibility-tab-bar", async () => {
    const m: Any = await import("./features/compatibility-tab-bar");
    m.setupCompatibilityTabBar?.();
  });
  await safe("section-arrow-select-block", async () => {
    const m: Any = await import("./features/section-arrow-select-block");
    m.setupSectionArrowSelectBlock?.();
  });
  await safe("section-cut-interaction", async () => {
    const m: Any = await import("./features/section-cut-interaction");
    m.setupSectionCutInteraction?.();
  });
  await safe("ribbon-compatibility-inject", async () => {
  });
  await safe("critical-gaps-ui", async () => {
    const m: Any = await import("./features/critical-gaps-ui");
    m.setupCriticalGapsUI?.();
  });

  // Enable previously-stubbed features
  await safe("navigation-bar", async () => {
    const m: Any = await import("./features/navigation-bar");
    m.setupNavigationBar?.();
  });
  await safe("system-browser", async () => {
    const m: Any = await import("./features/system-browser");
    m.setupSystemBrowser?.();
  });
  await safe("mep-fabrication", async () => {
    const m: Any = await import("./features/mep-fabrication");
    m.setupMepFabrication?.();
  });
  await safe("pid-modeler", async () => {
    const m: Any = await import("./features/pid-modeler");
    m.setupPidModeler?.();
  });

  await safe("wheel-arbiter", async () => {
    const m: Any = await import("./core/wheel-arbiter");
    m.setupWheelArbiter?.();
  });
  await safe("realtime-client", async () => {
    const m: Any = await import("./modules/collaboration/realtime-client");
    m.setupRealtimeClient?.();
  });
  await safe("bim-mouse-policy", async () => {
    const m: Any = await import("./core/bim-mouse-policy");
    m.setupBIMMousePolicy?.();
  });

  // ── v40 module globals ────────────────────────────────────────────────
  await safe("module-globals", async () => {
    await import("./modules/module-globals");
  });

  // ── v67 engineering engines (constraints / structural / MEP pressure / adaptive)
  await safe("engineering-engines", async () => {
    const m: Any = await import("./modules/engineering-engines");
    m.setupEngineeringEngines?.();
  });

  // ── v68 authoring core (dependency graph / solids / snapping / modify / properties)
  await safe("authoring-core", async () => {
    const m: Any = await import("./modules/authoring-core");
    m.setupAuthoringCore?.();
  });

  // ── v69 engine UI (ribbon buttons + dialogs + panels for every engine)
  await safe("engine-ui", async () => {
    const m: Any = await import("./features/engine-ui");
    m.setupEngineUi?.();
  });

  // ── View Tools Manager panel (replaces console.log dumps) ─────────────
  await safe("view-tools-manager", async () => {
    const m: Any = await import("./features/view-tools-manager");
    const svc = m.setupViewToolsManager?.();
    if (svc) (ctx.features as Any).openViewToolsManager = svc;
  });

  // ── Element right-click context menu (native elements) ─────────────────
  await safe("element-context-menu", async () => {
    const m: Any = await import("./features/element-context-menu");
    m.setupElementContextMenu?.();
  });

  // ── Global Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z (capture-phase safety net) ───
  await safe("global-undo", async () => {
    const m: Any = await import("./features/global-undo");
    m.setupGlobalUndo?.();
  });

  // ── Parametric constraint tools (UI creation surface for the solver) ───
  await safe("constraint-tools", async () => {
    const m: Any = await import("./features/constraint-tools");
    m.setupConstraintTools?.();
  });

  // ── Federation panel (registers ctx.features.federationPanel) ──────────
  await safe("federation-panel", async () => {
    const m: Any = await import("./features/federation-panel");
    m.setupFederationPanel?.();
  });

  // ── Ramp mesh builder (authored ramp elements render as real ramps) ────
  await safe("ramp-builder", async () => {
    const m: Any = await import("./features/ramp-builder");
    m.setupRampBuilder?.();
  });

  // ── M4 layer: View Templates + Visibility/Graphics + Auto-Dimensions ───
  // M4 was originally delivered as an external installer package
  // (scripts/install-m4.mjs, retired 2026-11-21 — see
  // docs/engineering/decisions/2026-11-21-installer-patch-retired.md).
  // It is wired directly here instead, so modules/auto-dimensions +
  // view-templates are reachable at boot.
  await safe("m4-view-dims", async () => {
    const m: Any = await import("./features/m4-view-dims-boot");
    await m.setupM4ViewDims?.();
  });

  console.log("[critical-gaps-boot] all critical gaps wired", bootHealth.status().failed.length ? `(with ${bootHealth.status().failed.length} failed step(s) — see Startup health)` : "clean");
  // Service lifecycle watchdog: which core services never registered?
  try {
    void (async () => {
      const { services } = await import("./core/services");
      const missing = services.missing(["selection", "authoring", "camera", "projects"] as const);
      if (missing.length) {
        diagnostics.warn(
          "boot-health",
          `core service(s) still unregistered after boot: ${missing.join(", ")}`,
        );
      }
    })();
  } catch {
    /* */
  }
  // NOTE: no bootHealth.finalize() here — "boot complete" is claimed exactly
  // once, by boot-runner at the end of main.ts's step chain, AFTER every
  // tracked step (including the ~90 main.ts steps) has reported. Finalizing
  // here raced ahead of most of the boot and could mark a broken boot clean.
}

// Readiness polling — owned by a listener scope so the interval AND the
// 120s fallback timer are cleared together, deterministically (previously
// two hand-managed ids with cross-clearing logic).
const readinessScope = createListenerScope();

function armReadinessPolling(): void {
  readinessScope.interval(() => {
    if (isReady()) {
      readinessScope.dispose();
      void runOnce();
    }
  }, 200);
  // Hard fallback: never wait forever (e.g. a renderer that never reports).
  readinessScope.timeout(() => {
    readinessScope.dispose();
    void runOnce();
  }, 120000);
}

armReadinessPolling();

setupBootHealth();
