#!/usr/bin/env node
/**
 * Run the CI unit-test battery as one process so GitHub Actions shows a
 * single step result instead of 70 separate red/green rows.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const scripts = [

"test:architecture-map", "test:cad-constraint-solver", "test:cad-constraint-bridge", "test:cad-constraint-store", "test:bim-gaps", "test:critical-workflow-pack", "test:batch0c-palette-honesty", "test:critical-workflow-packs-34567", "test:critical-workflow-pack-8", "test:project-auto-reopen", "test:qto-property-filters", "test:ifc-interop-report", "test:ifc-per-entity-report", "test:ifc-fidelity-report-ui", "test:ifc-per-entity-roundtrip", "test:ifc-per-entity-corpus", "test:step-preflight", "test:streaming-budget-wiring", "test:heap-budget", "test:zip-stream", "test:import-cancel-overlay", "test:dwg-parse-cancel", "test:import-timeout", "test:ifc-link-limits", "test:save-as-project", "test:adopt-save-clean", "test:file-guard", "test:file-import-boundaries", "test:file-import-hostile", "test:camera-fitall-bounded", "test:offline-icons", "test:catalog-type-ids", "test:ifc-type-objects", "test:dxf-malformed", "test:ifc-corpus-manifest", "test:property-invariants", "test:property", "test:property-palette-type-selector", "test:tool-catalog-gate", "test:cad-ribbon-asi", "test:cad-ribbon-wiring", "test:cad-2d-extras", "test:native-curves", "test:native-twin-ifc-entities", "test:perf-budget-gate", "test:safe-load", "test:safe-load-audit", "test:zod-boundaries", "test:qto-classification-rollup", "test:bcf21", "test:open-audit", "test:publish-web", "test:model-timeline", "test:clash-scenarios", "test:autosave-policy", "test:mep", "test:kb-bim-csd", "test:kb-bim-rules", "test:mep-plumbing", "test:mep-sizing-methods", "test:mep-equipment", "test:mep-network", "test:mep-hvac-loads", "test:stacked-wall", "test:constraint-autosolve", "test:mep-lighting", "test:mep-hosted-elements", "test:mep-demand-factors", "test:vertical-openings", "test:parametric-wiring", "test:join-advanced", "test:stack-heal", "test:curtain-grid-props", "test:constraint-persistence", "test:sloped-floor-authoring", "test:mep-flow-assignment", "test:mep-panel-wire", "test:mep-drainage", "test:mep-distribution", "test:mep-convert", "test:mep-fire", "test:mep-electrical-calc", "test:mep-insulation", "test:mep-run-tools", "test:mep-electrical", "test:mep-connectors", "test:mep-family-connectors", "test:family-connector-definitions", "test:family-connector-preview", "test:family-connector-orientation", "test:mep-lifecycle", "test:hip", "test:hatch", "test:stairs", "test:rebar", "test:cad-index-append", "test:cad-spatial-index-levels", "test:cad-engine-native-blocks", "test:cad-block-edit", "test:cad-block-refs", "test:cad-imperial", "test:cad-typed-point", "test:schedule-display", "test:legal-pages", "test:units-live-readouts", "test:units-live-readouts-2", "test:units-live-readouts-3", "test:options-bar-panel-overlap", "test:form-length-fields", "test:units-walk-hud", "test:palette-3d-commands", "test:units-toasts", "test:project-units-apply", "test:family-panel-place-fallback", "test:section-elevation-vg", "test:section-box-repaint", "test:section-caps-repatch", "test:view-filter-rules", "test:cad-ncs-layers", "test:units-imperial-roundtrip", "test:cad-xref-engine", "test:dxf-complete", "test:model-unload-disposal",  "test:v40", "test:collab", "test:p1-gaps", "test:view-crop", "test:plan-crop-r14", "test:selection-box", "test:selection-semantics", "test:selection-snapping", "test:history", "test:context-menu", "test:modify-registry", "test:central-model", "test:central-sync", "test:central-binding", "test:selection-generations",
  "test:dwg-isolation", "test:solid-reader-isolation", "test:dwg-worker-lifecycle", "test:native-bim", "test:cad-link", "test:worker-lifecycle",  "test:walk", "test:elbow", "test:props", "test:fitting-outline", "test:slope", "test:section-marker-plan",
  "test:cad-viewer", "test:cad-context-menu", "test:cad-dimension-tools", "test:cad-dim-arrows-ext", "test:cad-dimension-system", "test:cad-drafting-completions", "test:cad-drafting-aids-2d2", "test:smart-perp", "test:cad-ribbon-layout", "test:cad-native-engine", "test:cad-layer-visibility", "test:cad-save", "test:cad-visibility-persistence", "test:cad-dwg-export", "test:cad-styles", "test:cad-ribbon-collapse", "test:plan-commands", "test:plan-fillet", "test:plan-modify-r5", "test:revit-g3-tab-cycle", "test:cad-dwg-roundtrip", "test:dwg-image-reference", "test:render-parity-images", "test:cad-layout-save", "test:cad-layouts", "test:cad-hatch-save", "test:wall-reveal-cutter", "test:clash-review-dock", "test:door-window-place", "test:cad-clipboard", "test:cad-ray-xline", "test:cad-tools", "test:ocs", "test:dxf-features", "test:dxf-independent-validation", "test:dwg-features", "test:dwg-convert-limits", "test:cad-acad-engine", "test:minsert-array", "test:proxy-placeholder",
  "test:north", "test:nav-math", "test:controls-target", "test:cursor-zoom", "test:viewcube-pole", "test:ai-modeling", "test:nl-model", "test:nl-query-authored",
  "test:native-twin-resize", "test:twin-dimensions", "test:twin-export", "test:mtext", "test:render-svg-mtext-lines", "test:level-constraints", "test:mep-stretch", "test:linear-follow", "test:point-cloud", "test:ui-honesty", "test:batch0c-ribbon-honesty", "test:wall-sweep-ifc", "test:wall-detect", "test:shortcut-keys", "test:shortcut-sequences", "test:revit-g5-double-click", "test:revit-g8-keyboard", "test:magnet", "test:up-axis", "test:nwc-bridge", "test:section-handle-filter", "test:dimension-edit", "test:schedule-4d", "test:schedule-4d-ui", "test:schedule-import", "test:gis", "test:gis-crs", "test:ifc-georef", "test:paper-sizes", "test:no-compiled-js", "test:cad-typed-distance", "test:solids", "test:solid-kernel-weld", "test:validation-gate", "test:validator-holes", "test:boolean-postcondition", "test:kernel-invariants", "test:kernel-forms-invariants", "test:kernel-shell-sweep-invariants", "test:kernel-voids-invariants", "test:mep-connectivity-laws", "test:solid-bvh", "test:csg-spatial-index", "test:perf-harness", "test:authored-box-cache", "test:seed-families", "test:seed-catalog-dedup", "test:family-gallery", "test:builtin-family-data", "test:standards-json-pack", "test:icu-lite", "test:block-library-store", "test:i18n-dropdown", "test:icu-catalog", "test:i18n-audit", "test:region-dir", "test:family-sketch", "test:snap-freshness", "test:parameter-scope", "test:formula-scientific-notation", "test:families-in-project", "test:orbit-frame", "test:view-to-cad", "test:model-to-dxf3d", "test:hidden-line", "test:no-gpl-shipped", "test:reference-tracking", "test:session-state", "test:gradient-hatch", "test:acad-byblock", "test:acad-engine-identity", "test:wasm-staleness-guard", "test:acad-solid-entities", "test:stroke-font", "test:acad-extra-entities", "test:acad-mleader-block-content", "test:acad-mleader-leader-path", "test:acad-engine-memory-release", "test:acad-mleader-flattened-note", "test:acad-image-skip-note", "test:cad-images-panel", "test:cad-lineweight-settings-ui", "test:export-cad-dwg", "test:live-ifc-link", "test:pdf-to-dwg", "test:rtl-css", "test:region-format", "test:bulk-native-twin", "test:native-ifc-versions", "test:undo-transaction", "test:uniqueness", "test:boot-health", "test:boot-failure-fallback", "test:module-load-failure", "test:boot-architecture", "test:boot-deferred-packs", "test:boot-step-retry", "test:ai-privacy", "test:anthropic", "test:ai-presets", "test:cad-insert", "test:ui-reachability", "test:rvt", "test:rfa-import", "test:clash-engine", "test:plan-fragment-gpu-attribute", "test:clash-selection", "test:constraints", "test:structural", "test:structural-3d", "test:no-cdn", "test:parametric-closure", "test:parametric-loft", "test:parametric-nested-families", "test:parametric-voids-sweeps-lofts", "test:sketch-arcs-constraints", "test:catalog-shared-parameters", "test:shared-parameters", "test:parametric-type-propagation", "test:parametric-manual-sync", "test:parametric-type-swap", "test:parametric-rectangular-family", "test:family-creator", "test:parametric-family-hosting", "test:parametric-revolve", "test:mass-to-elements", "test:family-migration", "test:family-store-bridge",
  "test:mep-pressure", "test:work-planes", "test:adaptive", "test:adaptive-native", "test:project-crypto", "test:secret-crypto", "test:element-store", "test:cad-store-adapter",

  "test:server-security", "test:server-users", "test:server-backup", "test:server-backup-on-load", "test:safe-expr", "test:formula-engine", "test:formula-engine-laws", "test:ifc-splitter", "test:async-prefetch", "test:part-frag-key", "test:file-hash", "test:web-ifc-patches", "test:dimensional-analysis", "test:mep-connectivity", "test:boundary-edit",
  "test:grip-axis-lock", "test:universal-3d-grips", "test:grips-engine",
  "test:project-file", "test:project-journal", "test:core-journal", "test:journal-replay", "test:checkpoint-quarantine", "test:project-persistence", "test:crash-marker-single-owner", "test:module-state", "test:plan-tags", "test:filled-regions", "test:plan-poche", "test:plan-fragment-fill", "test:plan-element-probe", "test:project-integrity-actions", "test:views-project-portability", "test:plan-stats-accessor", "test:plan-fill-fixtures", "test:plan-openings-r7", "test:plan-view-range-r10", "test:section-elevation-doc", "test:section-authored-clip", "test:clash-triangle-cache", "test:plan-refresh-on-import", "test:plan-geometry-retry", "test:plan-fragment-dedupe", "test:ribbon-view-plan-toggle",
  "test:schedule-sheet", "test:schedule-totals", "test:schedule-category", "test:schedule-sort", "test:schedule-classification", "test:dim-geometry", "test:plan-region-cut", "test:plan-dim-orphan", "test:plan-grid-dim-ref", "test:plan-dimensions-r17", "test:auto-dim", "test:annotate-distinctions", "test:rcp-mirror", "test:print-text", "test:sheet-furniture", "test:sheet-annotation-merge", "test:documentation-2d", "test:view-templates", "test:vg-graphic-overrides", "test:revisions", "test:annotation-interactions-wiring",
  "test:section-band", "test:dwg-polyline-bulge", "test:cad-no-auto-rotate", "test:vg-category-cut", "test:cad-block-ref-paint", "test:cad-fit-all-content", "test:cad-command-options", "test:cad-saved-view-twist", "test:section-plane", "test:snap-points", "test:plan-draw", "test:plan-snap-override-g14", "test:plan-temp-dims", "test:plan-dock-live-sync-g12", "test:view-lock", "test:cad-open-view-fallback", "test:cad-declared-extents", "test:cad-viewcube-home", "test:cad-open-saved-zoom", "test:cad-group-pick", "test:cad-select-polygon", "test:cad-select-grammar", "test:home-command-line", "test:plan-typed-length-units", "test:cad-snap-override-names", "test:cad-osnap-list", "test:cad-dimstyle-cli", "test:dimstyle-variables", "test:dimblk-separate", "test:hatchedit-report", "test:dimstyle-continuation",  "test:wheel-zoom", "test:section-box", "test:section-box-arrows", "test:cad-tables-fidelity", "test:batch0c-panels-honesty", "test:documentation-portability", "test:batch1-per-view", "test:batch1-templates",
  "test:cad-ui-wiring", "test:cad-ocs-absorb", "test:cad-native-annotation", "test:cad-tabs-compatibility",
  "test:v68-core", "test:v68-solids", "test:v68-interaction", "test:v68-acceptance",
  "test:v69", "test:v70", "test:tolerance-policy", "test:v71", "test:v72",
  "test:v73-just", "test:v73-mag", "test:v73-panels", "test:v73-rel",


  "test:ifc-semantics", "test:native-ifc-entities", "test:native-ifc-independent-validation", "test:ifc-corpus-manifest", "test:malformed-generators", "test:ifc-exchange", "test:fuzz-ifc", "test:fuzz-dxf", "test:fuzz-bcf", "test:fuzz-capture", "test:fuzz-kind", "test:pdf-underlay-loader", "test:dep-safety", "test:webifc-abi", "test:ribbon-collapse", "test:project-browser-g11", "test:project-browser-menu-g11", "test:ribbon-tab-order", "test:ribbon-draw-order", "test:ribbon-a12", "test:modify-tab-completion", "test:server-hardening", "test:share-links", "test:service-worker", "test:plugins", "test:feature-registry", "test:review-links", "test:escape-all", "test:multi-move-copy", "test:layer-lock-enforcement", "test:dimension-writer", "test:dimblk-roundtrip", "test:detail-catalog", "test:grid-snap", "test:fillet-chamfer", "test:cad-snap-override", "test:cad-snap-a15", "test:cad-layer-manager-a16", "test:cad-annotation-a10", "test:cad-polyline-a7", "test:cad-selection-a11", "test:cad-selection-a18", "test:autocad-parity", "test:dead-code-a14", "test:cad-viewport-a8", "test:cad-dwg-a19", "test:revit-g9-view-controls",
  "test:welcome-screen", "test:cad-ai", "test:walk-key-guard", "test:auth-ux", "test:account-delete", "test:collab-sync-properties", "test:ai-local-models", "test:ai-ollama-request", "test:base-survey-command", "test:bim-gaps-wiring", "test:cad-rect-2d8", "test:cad-selection-2d15", "test:cad-table-2d7", "test:georef-command", "test:gis-crs-reprojection", "test:gis-placement", "test:gis-point-picking", "test:ifc-authored-external-roundtrip", "test:ifc-oom-explain", "test:ifc-schema-coverage", "test:ifc-split-progress", "test:ifc-splitter-reads", "test:inspector-live-refresh", "test:mep-fitting-arms", "test:native-ifc-proxy-warning", "test:plan-extras-view", "test:plan-graphics-toggles", "test:plan-workspace-toggles", "test:point-coordinate-system", "test:family-creator-booster", "test:family-creator-table", "test:family-creator-sizes", "test:family-creator-catalogue-auto", "test:ai-attachments-ocr", "test:kb-csd-profile-persist", "test:mep-csd-coordination", "test:mep-kb-csd-profile", "test:mep-panel-distribution", "test:project-db-single-schema", "test:session-elements-mirror", "test:sheet-index-cover", "test:sheet-revision-currency", "test:sheet-scale-check", "test:view-filter-edit", "test:tube-caps", "test:rect-loft", "test:wall-layers", "test:user-state", "test:local-scope", "test:secure-scope", "test:modeling-depth",
  // X-12: previously unwired suites, each verified green standalone.
  // Deliberately NOT wired: the 8 OUT_DIR tests (geometry, ifc, m2-geometry,
  // m2-tools, m3-plan, m3-register, m3-views, visibility) — they require a
  // pre-compiled OUT_DIR no script sets up; and test:native-twin-linear,
  // a duplicate subset of test:native-twin (same file).
  "test:browser-recovery", "test:cad-dimension", "test:classification", "test:critical-workflow-pack-2", "test:digital-twin-capabilities", "test:family-creator-elevation", "test:family-creator-outline", "test:linkedin-publishing-config", "test:mep-calculation-basis", "test:mep-connectivity-index", "test:mep-ifc-export", "test:mep-ifc-reconstruction", "test:mep-protection-coordination", "test:mep-system-tree", "test:mesh-plan-deform", "test:native-twin-preserve-geometry", "test:param-geometry-sync", "test:qto-rules", "test:source-archive", "test:workflow-pack-11", "test:workflow-pack-12", "test:workflow-pack-13-14",
  "test:ai-agent", "test:ai-embeddings", "test:ai-evidence", "test:cad-block-edit-a9", "test:cad-dim-tools", "test:cad-draw-order", "test:cad-dynblock-a9", "test:cad-dynvalues-xdata", "test:cad-layout-plot-a20", "test:cad-space-add-a9", "test:cad-workspace", "test:critical-workflow-pack-10", "test:hatch-engine", "test:hatch-islands", "test:hatch-gradient", "test:vg-emphasize", "test:keynote-tags", "test:libredwg-toolkit", "test:mep-code-reference-checks", "test:mep-stored-connectors", "test:native-twin", "test:openings-chain", "test:pdf-svg-fill", "test:pdf-vector", "test:pick-arbiter", "test:worker-audit-x3",
  "verify:v70", "verify:v71", "verify:v72", "verify:v73", "verify:v68",
  "test:project-activity", "test:model-activity", "test:transmittal-log", "test:titleblock-fields", "test:project-brief", "test:issue-deadlines", "test:issue-filters", "test:overdue-issues", "test:project-team", "test:revision-history", "test:revision-tool", "test:team-workload", "test:team-workload-tool", "test:team-issue-open", "test:activity-links", "test:late-issue-open", "test:brief-open", "test:brief-loading-guard", "test:arc-wall-plan", "test:arc-wall-3d", "test:detail-ribbon-route", "test:grid-bubbles", "test:matchline",
];

const failed = [];
const passed = [];

// Ratchet: a test:* script that is in package.json but not listed above never runs in CI (a regression in it goes
// unseen). The suites that were already unlisted are frozen in ungated-test-scripts.json; a NEW unlisted one fails.
{
  const listed = new Set(scripts);
  const baseline = new Set(JSON.parse(readFileSync(join(root, "scripts", "ungated-test-scripts.json"), "utf8")).scripts);
  const fresh = Object.keys(pkg.scripts || {}).filter((k) => k.startsWith("test:") && !listed.has(k) && !baseline.has(k));
  for (const k of fresh) {
    failed.push(k);
    console.log(`UNWIRED  ${k} is a package.json test script that CI never runs: add it to the list in scripts/ci-unit-tests.mjs`);
  }
  const stale = [...baseline].filter((k) => listed.has(k) || !pkg.scripts?.[k]);
  if (stale.length) console.log(`note: ${stale.length} entries in ungated-test-scripts.json are now wired or gone; remove them: ${stale.join(", ")}`);
  console.log(`note: ${baseline.size} test scripts remain ungated (frozen baseline)`);
}
const skipped = [];

for (const name of scripts) {
  if (!pkg.scripts?.[name]) {
    // A listed suite whose package.json script vanished (a merge once dropped four) must fail, not silently skip.
    failed.push(name);
    console.log(`MISSING  ${name} is listed here but has no package.json script`);
    continue;
  }
  process.stdout.write(`RUN   ${name} ... `);
  const r = spawnSync("npm", ["run", "-s", name], {
    cwd: root,
    encoding: "utf8",
    env: process.env,
    maxBuffer: 20 * 1024 * 1024,
    shell: true,
  });
  if (r.status === 0) {
    passed.push(name);
    console.log("ok");
  } else {
    failed.push(name);
    console.log("FAIL");
    const out = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
    if (out) console.log(out.slice(-4000));
    if (process.env.GITHUB_ACTIONS) {
      // Annotation: visible on the run page and through the check-runs API even when raw logs are restricted.
      const esc = (t) => t.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
      const fails = out.split("\n").filter((l) => /FAIL|Error|error TS|Cannot find|AssertionError/.test(l)).slice(0, 12).join("\n");
      console.log(`::error title=${name} failed::${esc((fails || out.slice(-1500)).slice(0, 3500))}`);
    }
  }
}

console.log("\n======== CI unit summary ========");
console.log(`passed:  ${passed.length}`);
console.log(`failed:  ${failed.length}`);
console.log(`skipped: ${skipped.length}`);
if (failed.length) {
  console.log("failed scripts:");
  for (const f of failed) console.log("  -", f);
  process.exit(1);
}
console.log("All CI unit scripts passed.");
