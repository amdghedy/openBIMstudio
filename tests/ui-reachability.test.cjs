// Static drift guard: features added in this work stay reachable from the UI.
// Not a browser test: it proves wiring exists in source (button -> handler -> command), not that it renders.
const fs = require("fs");
const read = (p) => fs.readFileSync(p, "utf8");
const cad = read("src/features/cad-viewer.ts"), ai = read("src/features/ai-chat.ts"), presets = read("src/features/ai-presets.ts"),
  prov = read("src/features/ai-providers.ts"), clash = read("src/features/clash.ts"), html = read("index.html"),
  plan = read("src/features/plan-view-panel.ts"), ribbon = read("src/shell/ribbon.ts"), bimx = read("src/features/bim-experience.ts");
let pass = 0, fail = 0;
const t = (n, fn) => { try { fn(); pass++; console.log("  PASS", n); } catch (e) { fail++; console.log("  FAIL", n + ": " + e.message); } };
const must = (c, m) => { if (!c) throw new Error(m); };

t("Pseudo-locale (xx-PS) is reachable from the globe button, the Options list and a URL", () => {
  const dom = read("src/core/dom-translate.ts"), boot = read("src/core/locale-boot.ts"),
    i18nSrc = read("src/core/i18n.ts"), pseudo = read("src/core/pseudo-locale.ts");
  must(/code: PSEUDO_LOCALE/.test(dom), "globe switcher has no pseudo entry");
  must(/isPseudoLocale\(current\)/.test(dom), "DOM layer does not transform in pseudo mode");
  must(/i18n\.register\(PSEUDO_LOCALE/.test(boot), "pseudo locale is not registered at boot");
  must(/pseudoFromSearch\(location\.search\)/.test(boot), "?locale=xx-PS is not read at boot");
  must(/value: PSEUDO_LOCALE/.test(boot), "Options language list has no pseudo choice");
  must(/isPseudoLocale\(this\.current\) \? pseudoText\(text\)/.test(i18nSrc), "t() does not transform in pseudo mode");
  must(/!isPseudoLocale\(locale\)\) localStorage\.setItem/.test(i18nSrc), "QA mode is persisted to the saved locale");
  must(/OPEN/.test(pseudo) && /placeholder/i.test(pseudo), "pseudo transform lost its guard rules");
});
t("Export: Views -> CAD is reachable from the File menu and the command palette", () => {
  const fm = read("src/shell/file-menu.ts"), ex = read("src/features/export-cad-views.ts"), boot = read("src/critical-gaps-boot-strength.ts");
  must(/Views → CAD/.test(fm) && /export-cad-views/.test(fm), "file menu item missing");
  must(/id: "export\.cad_views"/.test(ex), "command not registered");
  must(/setupExportCadViews\(\)/.test(boot), "setup not called at boot");
  must(/data-go/.test(ex) && /buildCadExport\(req\)/.test(ex), "dialog export button not wired");
});
t("Export: Views -> CAD also has a one-click ribbon button on the 3D File tab", () => {
  // The File menu entry sits below the fold on short screens, so the same dialog
  // gets a ribbon button in the File tab's Export group next to IFC4 / IFC2X3 / FRAG.
  const ribbon = read("src/shell/ribbon.ts");
  const hits = ribbon.match(/b\("file", "Views → CAD"/g) || [];
  must(hits.length >= 2, `expected the button on every File tab definition, found ${hits.length}`);
  must(/await import\("\.\.\/features\/export-cad-views"\)/.test(ribbon), "ribbon button does not open the export dialog");
});
t("File menu overlay stays inside the viewport and its columns scroll", () => {
  // Regression: the overlay grew to its content height (~1190px) from a fixed 100px top,
  // so on any viewport shorter than that the 2D Docs Zone items were clipped and unreachable.
  const fm = read("src/shell/file-menu.ts");
  must(/max-height:calc\(100vh - 112px\)/.test(fm), "menu overlay is not viewport-bounded");
  must(/overflow-y:auto/.test(fm), "menu columns do not scroll");
  const uses = fm.match(/\$\{MENU_MAX_H\}/g) || [];
  must(uses.length >= 3, `viewport bound applied to only ${uses.length} of the overlay, left and right columns`);
});
t("CAD Insert tab: every new button has a ribbon entry AND a handler", () => {
  for (const id of ["blk-make", "blk-insert", "blk-file", "blk-write", "blk-lib", "blk-explode", "svg-import", "ins-field", "ins-table"]) {
    must(cad.includes(`data-a="${id}"`), `${id}: no ribbon button`);
    must(new RegExp(`"${id}":\\s*\\(`).test(cad), `${id}: no handler in the action map`);
  }
});
t("CAD Insert tab: hidden file inputs exist and have onchange handlers", () => {
  for (const r of ["blockfile", "svgfile", "importfile"]) {
    must(cad.includes(`data-r="${r}"`), `${r}: input missing`);
  }
  must(/blockIn\.onchange/.test(cad) && /svgIn\.onchange/.test(cad), "file input handlers missing");
});
t("CAD commands typed in the command line: listed, completable and dispatched", () => {
  for (const c of ["BLOCK", "INSERT", "WBLOCK", "BLOCKLIB", "SVGIMPORT", "FIELD", "IMPORT", "DWGVERSION"]) {
    must(new RegExp(`name: "${c}"`).test(cad), `${c}: not in the command table`);
    must(new RegExp(`cmd === "${c}"`).test(cad), `${c}: no dispatch`);
  }
  must(!/name: "IMPORT", aliases: \[[^\]]*"INSERT"/.test(cad), "INSERT alias must belong to the block command");
});
t("CAD Insert tab groups are tagged to the insert tab", () => {
  for (const g of ["Block", "Import", "Fields"]) {
    must(new RegExp(`rg\\(\\s*"${g}"[\\s\\S]*?"insert",\\s*\\)`).test(cad), `group ${g} not on insert tab`);
  }
});
t("Placement session shows a command label for INSERT / SVGIMPORT / FIELD", () => {
  must(/beginPlacement\([^)]*"INSERT"\)/.test(cad) && /"SVGIMPORT"\)/.test(cad) && /"FIELD"\)/.test(cad), "placement labels missing");
});
t("AI: Claude appears in the provider dropdown, presets, dispatch and CSP", () => {
  must(ai.includes('value="anthropic"'), "dropdown option missing");
  must(/kind: "anthropic"/.test(presets), "Claude presets missing");
  must(/callAnthropic\(cfg, req\)/.test(prov) && /callAnthropicStream\(cfg, req, onToken\)/.test(prov), "dispatch missing");
  must(html.includes("https://api.anthropic.com"), "CSP missing api.anthropic.com");
  must(ai.includes("Claude with your own account"), "key guidance tip missing");
});
t("AI: extra provider presets are used by the settings pane", () => {
  must(/PRESETS/.test(ai) && /from "\.\/ai-presets"/.test(ai), "ai-chat does not use ai-presets");
  for (const n of ["xAI", "Fireworks", "SambaNova", "NVIDIA NIM", "Hyperbolic", "Moonshot", "Qwen", "llama.cpp", "vLLM", "Jan"]) must(presets.includes(n), `${n} preset missing`);
});
t("Clash: native elements in the A/B tree, category dialog API, coverage line", () => {
  must(/ids\.push\(AUTHORED_MODEL_ID\)/.test(clash), "native elements not offered in the selection tree");
  must(/setSelectionA,\s*\n\s*setSelectionB,/.test(clash), "setSelectionA/B not on the clash service");
  must(/coverageSummary\(getLastCollectionReport\(\)\)/.test(clash), "coverage line not shown");
  must(/planScope\(/.test(clash), "run does not use the scope plan");
  must(/obs:authoring-changed/.test(clash), "native elements do not refresh in the tree as you model");
});
t("Earlier features stay reachable: plan command line, DWG version, place options, reveal, clash dock", () => {
  must(/ensurePlanCommandLine\(\)\.el/.test(plan), "plan command line not mounted");
  must(/PLACE_TOOLS/.test(ribbon) && /buildPlaceOptions/.test(bimx), "door/window place options not wired");
  must(read("src/shell/ribbon.ts").includes('"Wall Reveal"'), "Wall Reveal button missing");
  must(/makeDockable/.test(read("src/features/clash-review.ts")), "clash review dock missing");
});
t("RVT view: routed from import, ribbon and palette entry points, honest fallback when the decoder is absent", () => {
  must(/rvt-viewer/.test(read("src/features/file-interop.ts")), "import router does not open RVT files");
  must(/View RVT Model/.test(read("src/shell/ribbon.ts")), "ribbon button missing");
  must(/file\.view-rvt/.test(read("src/features/command-palette.ts")), "palette command missing");
  must(/not installed on this deployment/.test(read("src/features/rvt-viewer.ts")), "missing-decoder message missing");
  must(/RVT Model Browser/.test(read("src/shell/ribbon.ts")) && /rvt\.browser/.test(read("src/features/command-palette.ts")), "RVT browser has no ribbon button or palette command");
});
t("GIS and schedule imports: reachable from Open File and the timeline pickers", () => {
  must(/\.geojson,\.shp/.test(read("src/features/file-interop.ts")), "Open File does not accept GeoJSON/Shapefile");
  must(/gis-import/.test(read("src/features/file-interop.ts")), "import router does not open GIS files");
  must(/\.xer,\.xml,\.txt,\.csv/.test(read("src/features/timeline-panel.ts")), "timeline picker does not accept CSV / MS Project XML");
});
t("Multi-file linking: RVT picker is multi-select; DWG/DXF, RVT and IFC batches run in one step", () => {
  must(/multiple = true/.test(read("src/features/rvt-viewer.ts")), "RVT picker is single-file");
  const fi = read("src/features/file-interop.ts");
  must(/linkCadFilesBatch/.test(fi) && /openRVTFiles/.test(fi) && /handled\.has\(file\)/.test(fi), "importFiles has no batch pass");
  must(/linkCadFilesBatch/.test(read("src/features/link-tools.ts")), "Link CAD still links one by one");
  must(/link\.many/.test(read("src/features/command-palette.ts")), "no palette entry for multi-file linking");
});
t("Drag-and-drop: files other than IFC/FRAG/CAD reach the universal importer instead of being ignored", () => {
  const im = read("src/features/importer.ts");
  must(/others\.length\) void import\("\.\/file-interop"\)/.test(im), "viewport drop ignores RVT / GLB / GeoJSON files");
});
t("Solid models: STEP/IGES/BREP/3dm routed from Open File and drop, with an honest missing-reader message", () => {
  must(/\.step,\.stp,\.iges,\.igs,\.brep,\.3dm/.test(read("src/features/file-interop.ts")), "Open File does not accept solid formats");
  must(/solid-import/.test(read("src/features/file-interop.ts")), "import router does not open solid formats");
  must(/not installed on this deployment/.test(read("src/features/solid-import.ts")), "missing-reader message missing");
});
t("Standards: JSON pack loading is reachable from the panel (button and drop)", () => {
  const sp = read("src/features/standards-panel.ts");
  must(/Load pack file/.test(sp) && /loadPackText/.test(sp), "no Load pack file button");
  must(/addEventListener\("drop"/.test(sp), "no drop target for pack files");
});
t("Family sketch editor is reachable from the Parametric Families panel and the palette", () => {
  const pf = read("src/features/parametric-family-panel.ts");
  must(/data-act="sketch"/.test(pf) && /data-act="sketch-new"/.test(pf) && /family-sketch-editor/.test(pf), "panel has no sketch buttons");
  must(/family\.sketch-new/.test(read("src/features/command-palette.ts")), "no palette command for the family sketch");
});
t("Every ribbon tab label is a dictionary key, so the tab row translates as one piece", () => {
  // Regression: the ribbon tabs read as a mix — File / Architecture / Structure
  // were translated while Home / Systems / Parametric / Collaborate / Output
  // stayed English, because those five were never added to the dictionaries.
  // "X Dim" is a product name and stays untranslated on purpose (see the header
  // of src/core/i18n-dicts.ts).
  const dicts = read("src/core/i18n-dicts.ts");
  const tabs = [...ribbon.matchAll(/\{\s*\n\s*id:\s*"[a-z0-9-]+",\s*\n\s*label:\s*"([^"]+)"/g)].map((m) => m[1]);
  must(tabs.length >= 15, `expected the tab definitions, found ${tabs.length}`);
  const langs = [...dicts.matchAll(/^  ([a-z]{2}): \{$/gm)].map((m) => m[1]);
  must(langs.length >= 9, `expected every dictionary, found ${langs.length}`);
  for (const lang of langs) {
    const start = dicts.indexOf(`  ${lang}: {`);
    const block = dicts.slice(start, dicts.indexOf("\n  },", start));
    for (const label of tabs) {
      if (label === "X Dim") continue;
      must(block.includes(`"${label}":`), `${lang} dictionary is missing the ribbon tab "${label}"`);
    }
  }
});
t("Home tab ribbon labels exist in the Arabic dictionary", () => {
  // Arabic is the language this user reads, so it is the first dictionary to
  // complete. The Home tab is the default tab: its group labels and tool
  // buttons are the first thing anyone sees in the ribbon.
  const dicts = read("src/core/i18n-dicts.ts");
  const start = ribbon.indexOf('id: "home"');
  const end = ribbon.indexOf('id: "file"');
  must(start > 0 && end > start, "Home tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/toolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 20, `expected the Home tab labels, found ${labels.size}`);
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Home tab labels: ${missing.join(", ")}`);
});
t("Architecture tab ribbon labels exist in the Arabic dictionary", () => {
  // Second slice of the ribbon Arabic work: the Architecture tab carries the
  // authoring tools (Build, Openings, Adaptive, Datum, Circulation, Direct
  // Modeling, Sweeps, Constraints, Massing), so it is the next tab to read
  // Arabic. The wall-sweep button is "Wall Reveal" so it does not collide with
  // the View bar's "Reveal" (reveal hidden elements), which keeps its own
  // wording.
  const dicts = read("src/core/i18n-dicts.ts");
  const start = ribbon.indexOf('id: "architecture"');
  const end = ribbon.indexOf('id: "structure"');
  must(start > 0 && end > start, "Architecture tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/toolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/m2Btn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  // Buttons the tab builds from helper functions rather than inline.
  for (const extra of ["Objects", "Model Group", "Lock Dim", "Equality"]) labels.add(extra);
  must(labels.size >= 45, `expected the Architecture tab labels, found ${labels.size}`);
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Architecture tab labels: ${missing.join(", ")}`);
});
t("Structure tab ribbon labels exist in the Arabic dictionary", () => {
  // Third slice of the ribbon Arabic work. The Structure tab carries the
  // framing, foundation, connection and reinforcement tools.
  const dicts = read("src/core/i18n-dicts.ts");
  const start = ribbon.indexOf('id: "structure"');
  const end = ribbon.indexOf('id: "systems"');
  must(start > 0 && end > start, "Structure tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/toolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/m2Btn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 20, `expected the Structure tab labels, found ${labels.size}`);
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Structure tab labels: ${missing.join(", ")}`);
});
t("Systems tab ribbon labels exist in the Arabic dictionary", () => {
  // Fourth slice of the ribbon Arabic work: the MEP tab.
  const dicts = read("src/core/i18n-dicts.ts");
  const start = ribbon.indexOf('id: "systems"');
  const end = ribbon.indexOf('id: "insert"');
  must(start > 0 && end > start, "Systems tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/toolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/m2Btn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 30, `expected the Systems tab labels, found ${labels.size}`);
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Systems tab labels: ${missing.join(", ")}`);
});
t("BIM Command Center labels exist in the Arabic dictionary", () => {
  // The panel main found still English on the live Arabic Structure tab lives
  // in src/features/bim-toolbox.ts, not in the ribbon: about 110 actions, the
  // section headings and the field / option labels inside the panel.
  const tb = read("src/features/bim-toolbox.ts");
  const labels = new Set();
  for (const m of tb.matchAll(/\baction\("([^"]+)"/g)) labels.add(m[1]);
  for (const m of tb.matchAll(/makeSection\("[^"]+",\s*"([^"]+)"/g)) labels.add(m[1]);
  for (const m of tb.matchAll(/\bselect(?:<[^>]+>)?\("([^"]+)"/g)) labels.add(m[1]);
  for (const m of tb.matchAll(/numberField\("([^"]+)"/g)) labels.add(m[1]);
  for (const m of tb.matchAll(/label:\s*"([^"]+)"/g)) labels.add(m[1]);
  must(labels.size >= 120, `expected the BIM Command Center labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  // Acronyms (IDS, P&ID) are kept as they are on purpose, so only labels that
  // contain lowercase letters have to be in the dictionary.
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing BIM Command Center labels: ${missing.join(", ")}`);
});
t("BIM Command Center toasts have Arabic copy", () => {
  // The panel's labels go through the DOM dictionary, but a toast is built at
  // runtime and never lands in the page markup, so the dictionary never sees
  // it: "Select one authored element first." was still English on the Arabic
  // panel after #627. Every toast now goes through tMsg(), and tMsg() only has
  // Arabic when the sentence has an entry in the panel's MSG_AR table.
  const tb = read("src/features/bim-toolbox.ts");
  const raw = [...tb.matchAll(/toast\(["`]/g)].map((m) => tb.slice(m.index, m.index + 60));
  must(raw.length === 0, `toast() call that skips tMsg(): ${raw.join(" | ")}`);
  const keys = new Set();
  for (const m of tb.matchAll(/tMsg\("((?:[^"\\]|\\.)*)"/g)) keys.add(m[1]);
  must(keys.size >= 20, `expected the panel's toast sentences, found ${keys.size}`);
  const table = new Set();
  for (const m of tb.matchAll(/^  "((?:[^"\\]|\\.)*)":/gm)) table.add(m[1]);
  const missing = [...keys].filter((k) => !table.has(k));
  must(missing.length === 0, `no Arabic toast copy for: ${missing.join(", ")}`);
  must(/currentDomLang\(\) === "ar"/.test(tb), "tMsg() does not switch on the live language");
});

t("Insert tab ribbon labels exist in the Arabic dictionary", () => {
  const start = ribbon.indexOf('    id: "insert",');
  const end = ribbon.indexOf('    id: "annotate"', start);
  must(start > 0 && end > start, "Insert tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 30, `expected the Insert tab labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  // IFC, FRAG and the other format names are kept as they are on purpose, so
  // only labels that contain lowercase letters have to be in the dictionary.
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Insert tab labels: ${missing.join(", ")}`);
});

t("Annotate tab ribbon labels exist in the Arabic dictionary", () => {
  const start = ribbon.indexOf('    id: "annotate"');
  const end = ribbon.indexOf('    id: "parametric"', start);
  must(start > 0 && end > start, "Annotate tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 35, `expected the Annotate tab labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Annotate tab labels: ${missing.join(", ")}`);
});

t("Parametric tab ribbon labels exist in the Arabic dictionary", () => {
  // Three of this tab's labels are built by helper functions, which is exactly
  // how the Systems tab looked done while four of its buttons stayed English.
  // The tab block and the helpers it calls are both checked.
  const start = ribbon.indexOf('    id: "parametric"');
  const end = ribbon.indexOf('    id: "analyze"', start);
  must(start > 0 && end > start, "Parametric tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(/parametricToolkitButton\(\)/.test(block), "the toolkit button left the Parametric tab");
  must(/lockDimensionButton\(\)/.test(block) && /equalityButton\(\)/.test(block), "the constraint buttons left the Parametric tab");
  for (const helper of ["parametricToolkitButton", "lockDimensionButton", "equalityButton"]) {
    const at = ribbon.indexOf(`function ${helper}(`);
    must(at > 0, `${helper} not found`);
    const body = ribbon.slice(at, ribbon.indexOf("\n}", at));
    for (const m of body.matchAll(/obs-rb__label">([^<]+)</g)) labels.add(m[1]);
    for (const m of body.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  }
  must(labels.size >= 8, `expected the Parametric tab labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Parametric tab labels: ${missing.join(", ")}`);
});

t("Analyze tab ribbon labels exist in the Arabic dictionary", () => {
  const start = ribbon.indexOf('    id: "analyze"');
  const end = ribbon.indexOf('    id: "massing-site"', start);
  must(start > 0 && end > start, "Analyze tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\btoolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 30, `expected the Analyze tab labels, found ${labels.size}`);
  // Format and standard names stay Latin on purpose: gbXML, BCF 2.1, COBie,
  // ASCE. Everything else is Arabic, acronyms inside an Arabic label included.
  const KEEP_LATIN = new Set(["gbXML", "BCF 2.1", "COBie", "ASCE"]);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => !KEEP_LATIN.has(l) && /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Analyze tab labels: ${missing.join(", ")}`);
});

t("Massing & Site tab ribbon labels exist in the Arabic dictionary", () => {
  const start = ribbon.indexOf('    id: "massing-site"');
  const end = ribbon.indexOf('    id: "collaborate"', start);
  must(start > 0 && end > start, "Massing & Site tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\btoolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 12, `expected the Massing & Site tab labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Massing & Site tab labels: ${missing.join(", ")}`);
});

t("Collaborate tab ribbon labels exist in the Arabic dictionary", () => {
  const start = ribbon.indexOf('    id: "collaborate"');
  const end = ribbon.indexOf('    id: "view"', start);
  must(start > 0 && end > start, "Collaborate tab definition not found");
  const block = ribbon.slice(start, end);
  const labels = new Set();
  for (const m of block.matchAll(/groupLabel\("([^"]+)"\)/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\bb\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  for (const m of block.matchAll(/\btoolBtn\("[^"]+",\s*"([^"]+)"\s*,/g)) labels.add(m[1]);
  must(labels.size >= 6, `expected the Collaborate tab labels, found ${labels.size}`);
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = [...labels].filter((l) => /[a-z]/.test(l) && !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing Collaborate tab labels: ${missing.join(", ")}`);
});

t("View tab: the labels the generated catalogue left in English are translated", () => {
  // The generated catalogue already covers most of the View ribbon. These
  // seven did not exist in any catalogue, so the deployed tab rendered them
  // in English: Graphic…, Consistent, Full Screen, Drawing Register,
  // User Interface, Sheets 2D, Controls. Each one is asserted against the
  // ribbon source too, so a label that moves fails here instead of silently
  // going back to English.
  const hand = ["Graphic…", "Consistent", "Full Screen", "Drawing Register", "User Interface", "Sheets 2D", "Controls"];
  for (const label of hand) {
    must(ribbon.includes(label), `the ribbon no longer builds a "${label}" label — update this guard with the new label`);
  }
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const missing = hand.filter((l) => !arBlock.includes(`"${l}":`));
  must(missing.length === 0, `Arabic dictionary is missing View tab labels: ${missing.join(", ")}`);
  // The machine translations that read wrong in an Arabic ribbon are pinned
  // here so a catalogue refresh cannot quietly bring them back.
  for (const [en, ar] of [["Section Cut", "قطع المقطع"], ["Legends", "وسائل إيضاحية"], ["Render", "تصيير"], ["Reset Iso", "إعادة تعيين العزل"], ["Dependent", "منظر تابع"], ["List Boxes", "قائمة الصناديق"], ["Size 50m", "المقاس 50م"], ["Size 100m", "المقاس 100م"], ["Plan", "مسقط أفقي"]]) {
    must(arBlock.includes(`"${en}": "${ar}"`), `Arabic dictionary should read "${en}" as "${ar}"`);
  }
});

t("Manage tab: the label the generated catalogue left in English is translated", () => {
  // On the deployed Arabic ribbon every Manage button was Arabic or mixed
  // Arabic and a product acronym except one: CAD Editor, in no catalogue.
  must(ribbon.includes("CAD Editor"), "the ribbon no longer builds a \"CAD Editor\" label, update this guard");
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  must(arBlock.includes('"CAD Editor": "محرر CAD"'), "Arabic dictionary should read CAD Editor as محرر CAD");
});

t("Output tab: the labels the generated catalogue left in English are translated", () => {
  const hand = [["Print", "طباعة"], ["Batch Plot", "طباعة دفعية"], ["Views → CAD", "المشاهد إلى CAD"]];
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  for (const [en, ar] of hand) {
    must(ribbon.includes(`"${en}"`), `the ribbon no longer builds a "${en}" label, update this guard`);
    must(arBlock.includes(`"${en}": "${ar}"`), `Arabic dictionary should read ${en} as ${ar}`);
  }
});

t("Canvas strings: stale-build prompt, select hint and compass caption are translated", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const pwa = read("src/core/pwa.ts");
  const hint = read("src/features/bim-experience.ts");
  const north = read("src/features/north-ui.ts");
  const strings = [
    ["A new version is ready. You have unsaved changes, so save them before reloading.", pwa],
    ["A new version is ready. Reload the app to use it.", pwa],
    ["The app was updated and part of it did not load. You have unsaved changes, so it has not reloaded. Save first, then reload.", pwa],
    ["Save and reload", pwa], ["Reload now", pwa], ["Not now", pwa],
    ["Modify: click to select. Ctrl adds, Shift toggles, Alt removes. Tab cycles candidates.", hint],
    ["True = Project N", north], ["True N", north],
  ];
  for (const [en, src] of strings) {
    must(src.includes(en), `the source no longer builds "${en}", update this guard`);
    must(arBlock.includes(`"${en}": "`), `Arabic dictionary is missing "${en}"`);
  }
  // The caption is refreshed every frame. It is written only when it changes,
  // with the words and the angle in separate nodes so the words can translate.
  must(/function setCompassCaption/.test(north) && /next === lastCaption/.test(north), "the compass caption must be written only when it changes");
  must(!/label\.textContent = st\.trueNorthAngle/.test(north), "the per-frame caption write came back");
});

t("Tooltips: the English title attributes are translated", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const sources = read("src/shell/ribbon.ts") + read("src/features/cloud-account.ts") + read("src/features/cad-viewer.ts");
  const strings = [
    "Sign in to save your projects to the cloud",
    "New project (home screen)",
    "Open a file (any format)",
    "Save project (Ctrl+S)",
    "Redo (Ctrl+Y)",
    "No project is open. Create one via File → New Project.",
    "Double-click point A then point B. Red = X, green = Y, blue = Z, cyan = total",
  ];
  for (const en of strings) {
    must(sources.includes(en), `the source no longer builds "${en}", update this guard`);
    must(arBlock.includes(`"${en}": "`), `Arabic dictionary is missing the tooltip "${en}"`);
  }
});

t("Labels: the last English ribbon labels are translated", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const ribbon = read("src/shell/ribbon.ts");
  const hand = [
    ["View RVT Model", "عرض نموذج RVT"],
    ["RVT Model Browser", "مستعرض نموذج RVT"],
    ["Selection & Snapping", "التحديد والالتقاط"],
    ["Curves", "المنحنيات"],
    ["Import EPD", "استيراد EPD"],
    ["P6 Planning", "تخطيط P6"],
    ["BOQ", "جدول الكميات"],
  ];
  for (const [en, ar] of hand) {
    must(ribbon.includes(`"${en}"`), `the ribbon no longer builds a "${en}" label, update this guard`);
    must(arBlock.includes(`"${en}": "${ar}"`), `Arabic dictionary should read ${en} as ${ar}`);
  }
});

t("Architecture tab: every tooltip has an Arabic entry", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const strings = [
    "Add a 1.2 m wainscot panel to the selected walls",
    "Add a 100 mm baseboard to the selected walls (both faces)",
    "Add a crown moulding at the top of the selected walls",
    "Align modeling tool",
    "Array modeling tool",
    "Ceiling (CL)",
    "Column (CM)",
    "Comp modeling tool",
    "Convert a conceptual mass into native walls, floors and roof",
    "Copy modeling tool",
    "Curtain Wall (CW)",
    "Cut a 10 mm groove into the selected straight walls",
    "Delete (Del)",
    "Door (DR)",
    "Edit the selected adaptive component's placement points and profile; regenerate its native geometry",
    "Extend modeling tool",
    "Floor (SL)",
    "Grid (GR)",
    "Host a family instance on a wall or a face — it follows the host when the host moves",
    "Level (LV)",
    "Mirror modeling tool",
    "Model Group (GP)",
    "Model Line modeling tool",
    "Move (G)",
    "Offset modeling tool",
    "Place an opening on a wall — in Floor Plan click the wall, else the validated opening dialog (overlap checks, layer offsets)",
    "Push/Pull (PU)",
    "Railing (RA)",
    "Ramp modeling tool",
    "Ref plane modeling tool",
    "Remove baseboards, cornices, wainscots and reveals from the selected walls",
    "Roof (RF)",
    "Room (RM)",
    "Rotate (R)",
    "Select (Esc)",
    "Shaft modeling tool",
    "Split modeling tool",
    "Stair (ST)",
    "Stair L-Shape placement tool — click points in the viewport (Esc cancels)",
    "Stair U-Shape placement tool — click points in the viewport (Esc cancels)",
    "Trim modeling tool",
    "Wall (WA)",
    "Window (WN)",
  ];
  const missing = strings.filter((en) => !arBlock.includes(`"${en}": "`));
  must(missing.length === 0, `Arabic dictionary is missing ${missing.length} architecture tooltips: ${missing.slice(0, 5).join(" / ")}`);
});
t("ViewCube: every view name and tooltip has an Arabic line", () => {
  const cube = read("src/features/viewcube.ts");
  const enh = read("src/features/viewcube-enhancements.ts");
  const types = read("src/modules/navigation/types.ts");
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  // The cube builds each label as "<directions> view" from these ids, so the
  // guard spells them out, checks the source still has them, and asks the
  // dictionary for the English the cube would render.
  const ids = [
    "front", "back", "left", "right", "top", "bottom",
    "front-right", "back-right", "front-left", "back-left",
    "top-front", "top-back", "top-right", "top-left",
    "bottom-front", "bottom-back", "bottom-right", "bottom-left",
    "top-front-right", "top-front-left", "top-back-right", "top-back-left",
    "bottom-front-right", "bottom-front-left", "bottom-back-right", "bottom-back-left",
  ];
  must((cube.match(/view`/g) || []).length >= 3, "the cube no longer builds its labels as <directions> view");
  for (const id of ids) {
    must(types.includes(`"${id}"`), `types.ts no longer declares the cube id ${id}`);
    const english = id.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ") + " view";
    must(arBlock.includes(`"${english}": `), `Arabic dictionary should carry the ViewCube view ${english}`);
  }
  for (const tooltip of [
    "Rotate left (counterclockwise)",
    "Rotate right (clockwise)",
    "Rotate up",
    "Rotate down",
    "Go Home (restore the saved Home view)",
    "View options (right-click the cube)",
    "ViewCube settings",
    "ViewCube navigation",
    "Open view options menu",
  ]) {
    // The arrows are declared with a hold-to-repeat note and the tooltip is set
    // from that declaration with the note stripped, so the key is the short form.
    must(cube.includes(tooltip) || enh.includes(tooltip) || cube.includes(`${tooltip} — hold to repeat`), `viewcube.ts no longer sets the tooltip ${tooltip}`);
    must(arBlock.includes(`"${tooltip}": `), `Arabic dictionary should carry the ViewCube tooltip ${tooltip}`);
  }
  // The container tooltip is written once, at build. It used to be rewritten on
  // every render, which put the English literal back over the Arabic text the
  // translator had already written there, so the tooltip never followed the UI.
  const renderBody = cube.slice(cube.indexOf("const render = () =>"), cube.indexOf("const markDirty"));
  must(!renderBody.includes("container.title"), "the ViewCube container tooltip must not be rewritten inside render()");
  must(cube.includes("translateRoot(refs.container)"), "the ViewCube must translate itself when it is built");
});

t("Home screen: the workspace and file zones read Arabic", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const home = read("src/shell/home-screen.ts");
  // The two file zones are the first thing a person sees after the hero, and
  // they are static text, so the dictionary alone should cover them. Every key
  // is checked against the literal in the source: an em dash or a middle dot
  // that differs by one character is an English string that never translates.
  for (const text of [
    "2D DRAWING FILES",
    "Drafting drawings",
    "Open a drawing straight into the full-screen drafting engine — no project setup, no hunting through tabs.",
    "3D BIM PROJECT FILES",
    "Create a workspace or reopen a project — data stays in your browser unless you explicitly export it.",
    "History — recent drawings",
    "History — recent projects",
    "2D and 3D files",
    "Open DWG / DXF / PDF…",
    "Open a DWG, DXF, PDF or LandXML file in the drafting engine",
    "LAYERS · LTYPES · STYLES",
    "HATCH · DIMS · LEADERS",
    "BATCH PLOT → PDF",
    "AUDIT · TABLES · CENSUS",
    "Open a DWG / DXF file or start a new drawing — everything you open or save shows up here for one-click reopen.",
    "Starting the workspace… the 3D engine and panels are still loading; this screen is ready.",
  ]) {
    // The booting note is written with a \u2026 escape in the source, so it is
    // present as the rendered character only after the module runs.
    const inSource = text.startsWith("Starting the workspace")
      ? home.includes("Starting the workspace\\u2026 the 3D engine and panels are still loading; this screen is ready.")
      : home.includes(text);
    must(inSource, `home-screen.ts no longer carries the string ${text}`);
    must(arBlock.includes(`"${text}": `), `Arabic dictionary should carry the home string ${text}`);
  }
});

t("Plan footer and prompt: the words are translated, the numbers are not", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const plan = read("src/features/plan-view-panel.ts");
  const shim = read("src/core/dom-translate.ts");
  // A sentence built from a count and a word is never a dictionary key, so the
  // DOM pass can never translate it. The words go through domT instead.
  must(shim.includes("export function domT("), "dom-translate.ts should export domT for text built in code");
  for (const word of ["authored", "fragments", "segments", "zoom", "truncated", "Command", "Plan:", "Cut +"]) {
    must(plan.includes(`domT("${word}")`), `plan-view-panel.ts should look up ${word} through domT`);
    must(arBlock.includes(`"${word}": `), `Arabic dictionary should carry the plan word ${word}`);
  }
  must(plan.includes('domT("Wheel: zoom · MMB pan · Shift+LMB pan · Dbl-click: fit · Esc: cancel")'), "the plan footer hint should go through domT");
  must(arBlock.includes('"Wheel: zoom · MMB pan · Shift+LMB pan · Dbl-click: fit · Esc: cancel": '), "Arabic dictionary should carry the plan footer hint");
});

t("Welcome showcase: command tokens and card codes stay Latin in Arabic mode", () => {
  const home = read("src/shell/home-screen.ts");
  const gen = read("src/core/i18n-catalogs/ar.gen.ts");
  // The generated Arabic catalogue translates bare command tokens ("LINE" ->
  // "خط", "OFFSET" -> "إزاحة", "FAM" -> "عائلة"). On the welcome screen those
  // are command names and card codes, so they must not be translated: the
  // chip row for the drafting topic and every card icon opt out of the DOM pass.
  for (const token of ['\\"LINE\\":', '\\"OFFSET\\":', '\\"FAM\\":']) {
    must(gen.includes(token), `the generated catalogue no longer carries ${token}, update this guard`);
  }
  must(
    home.includes('class="obs-fcard__icon" data-i18n-skip="1"'),
    "showcase card icons are codes (FAM, LAY, HAT...): they must opt out of the DOM translation pass",
  );
  must(
    home.includes('chipsAreCommands: true'),
    "the drafting topic's chips are command tokens and must be marked as such",
  );
  must(
    home.includes('${"chipsAreCommands" in p ? \' data-i18n-skip="1"\' : ""}'),
    "the chip row must carry data-i18n-skip when its chips are command tokens",
  );
  must(home.includes('chips: ["LINE", "PLINE", "OFFSET"'), "the drafting topic chips are no longer the command tokens this guard covers");
});

t("Plan panel toolbar: every button and its tooltip read Arabic", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const plan = read("src/features/plan-view-panel.ts");
  // The leading question marks are the product's own icon placeholders, so the
  // dictionary key keeps them: strip them and the button never translates.
  for (const text of [
    "? Regenerate",
    "?? Link drawing",
    "Clear CAD",
    "?? Print",
    "? Close",
    "Dock",
    "Filter…",
    "Select Previous",
    "Select All Instances",
    "Filter the current selection by category",
    "Restore the previous selection (Ctrl+Left)",
    "Select all instances of the selected element's type visible in this view",
    "Dock the plan beside the 3D view",
    "Move the docked plan to the bottom edge",
    "Open the AI engine (same agent as 3D) docked in this Floor Plan",
  ]) {
    must(plan.includes(text), `plan-view-panel.ts no longer carries ${text}`);
    must(arBlock.includes(`"${text}": `), `Arabic dictionary should carry the plan toolbar string ${text}`);
  }
});

t("Drawing workspace: the side panels and the command window read Arabic", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const cad = read("src/features/cad-viewer.ts");
  for (const text of [
    "Drawing Engine Ready — Drop a DWG, DXF or vector PDF file here",
    "or click Open from the Quick Access toolbar",
    "Layers",
    "Manager (LA)",
    "Filter layers…",
    "All on",
    "All off",
    "Isolate the selected object's layer",
    "Measurements & History",
    "Command: Drawing engine initialized. Type a command or alias (L, C, REC, Z, DI, LA...)",
    "Command:",
    "Type a command or press Enter to repeat",
    "Save (BCLOSE)",
    "Discard",
  ]) {
    // The heading is written as an HTML entity in the template, so the source
    // carries &amp; while the rendered text, and the dictionary key, carry &.
    const inSource = text === "Measurements & History" ? cad.includes("Measurements &amp; History") : cad.includes(text);
    must(inSource, `cad-viewer.ts no longer carries ${text}`);
    must(arBlock.includes(`"${text}": `), `Arabic dictionary should carry the drawing workspace string ${text}`);
  }
});

t("2D canvas right-click menu: every section and item is Arabic, the shortcut hints stay Latin", () => {
  const cad = read("src/features/cad-viewer.ts");
  const dict = read("src/core/i18n-dicts.ts");
  const arBlock = dict.slice(dict.indexOf("ar: {"));
  // The idle menu and the snap-override menu that replaces it while a tool
  // waits for a pick. Headers first, then one entry per item: a menu that is
  // half English reads worse than one that is all English, so every label is
  // covered in one block.
  const labels = [
    "DRAWING COMMANDS", "SELECTION", "VISIBILITY", "CLIPBOARD & TRANSFORM",
    "EDIT GEOMETRY", "LAYERS", "DRAWING & SHAPES", "ANNOTATION & DIMENSIONS", "DRAWING",
    "SNAP OVERRIDES — NEXT PICK ONLY",
    "Zoom to Selected", "Zoom Extents", "Zoom Previous", "Pan",
    "Select All", "Select Similar (Type + Layer)", "Invert Selection", "Deselect All",
    "Select Previous", "Quick Select…", "Selection Filter…", "Fence Select…", "Lasso Select…",
    "Hide Selected", "Isolate Selected", "Show All", "Restore Previous Visibility",
    "Copy", "Copy to Clipboard", "Paste", "Paste at Original Coordinates", "Move", "Rotate",
    "Mirror", "Scale", "Select Similar", "Array", "Polar Array", "Path Array", "Offset",
    "Bring to Front", "Send to Back", "Match Properties", "Erase Selected",
    "Trim", "Extend", "Break", "Fillet", "Chamfer", "Join", "Explode", "Stretch", "Align",
    "Lengthen", "Divide", "Measure",
    "Isolate Object Layer", "Turn Off Object Layer", "Lock Object Layer",
    "Unlock Object Layer", "Move to Source Layer", "Layer Properties",
    "Line", "Polyline", "Circle", "Rectangle", "Arc", "Polygon", "Spline", "Ellipse",
    "Donut", "Point", "XLine", "Ray", "Hatch", "Wipeout",
    "Boundary from Pick…", "Hatch & Boundaries Panel…", "Edit Hatch…",
    "Text", "Multiline Text", "Edit Text", "Leader", "Multileader", "Table", "Dimension",
    "Linear Dimension", "Ordinate Dimension", "Angular Dimension", "Arc Length Dimension",
    "Diameter Dimension", "Center Mark", "Continue Dimension", "Baseline Dimension",
    "Dimension Style…", "Object Properties", "Undo", "Redo", "Clear override",
    "Endpoint", "Midpoint", "Center", "Intersection", "Nearest",
  ];
  for (const label of labels) {
    must(cad.includes(`"${label}"`), `the context menu no longer builds "${label}", update this guard`);
    must(arBlock.includes(`"${label}": `), `Arabic dictionary should carry the context menu label ${label}`);
  }
  // The selection header is built as `${sel.size} OBJECT(S) SELECTED`, so it
  // resolves through the count templates rather than a dictionary entry.
  must(cad.includes("OBJECT(S) SELECTED`"), "the context menu selection header changed shape");
  must(read("src/core/dom-translate.ts").includes('"OBJECT(S) SELECTED": "counts.objectsSelected"'),
    "the OBJECT(S) SELECTED header should resolve through the counts.objectsSelected message");
  const arLocale = read("src/locales/ar.json");
  must(arLocale.includes('"objectsSelected"'), "Arabic locale should carry the counts.objectsSelected message");
  // Shortcut hints are separate nodes (ZS, Ctrl+A, SE) and stay Latin.
  must(cad.includes('addItem("Zoom to Selected",zoomSelection,!hasSelection,false,"ZS")'),
    "the shortcut hint must stay its own node so it is never translated");
});

t("Ribbon tooltips: the sentences that are their own string read Arabic", () => {
  const dict = read("src/core/i18n-dicts.ts");
  const arBlock = dict.slice(dict.indexOf("ar: {"));
  const src = ["src/shell/ribbon.ts", "src/shell/modify-tab-model.ts", "src/shell/ribbon-draw-order.ts", "src/shell/viewport-toolbar.ts"].map(read).join("\n");
  // A ribbon button whose tooltip is a sentence, rather than its label plus a
  // shortcut, is its own dictionary key. Command, format and product names
  // inside those sentences stay Latin.
  const tips = [
    "Convert one conceptual mass into native walls, floors and roof.",
    "Group the selected elements into a model group (Revit: Model Group)",
    "Save the whole project (models, dimensions, tags...) to a .obsproj file on your computer. Ctrl+S then keeps that file up to date.",
    "Open a .rvt / .rfa file for viewing only. Decoded inside your browser, nothing is uploaded. Geometry is a reconstruction and can be incomplete.",
    "Search, group, select, hide and isolate the elements of an opened RVT model; export them to CSV",
    "Export loaded model(s) as ThatOpen Fragments (.frag) — official binary format",
    "Export plan, section and elevation views as DWG or DXF, like Revit's Export → CAD Formats. Same dialog as the palette's \\\"Export: Views to CAD (DWG / DXF)\\\".",
    "Interactive rebar clash, lap-splice and standards review (EC2 / ACI / BS) for the generated rebar",
    "Import .rvt / .nwd / .nwc / .nwf — converts to IFC locally with your Navisworks (or via APS)",
    "Convert IFC / IFCZIP to .frag and download — then Link FRAG (best for large models)",
    "Select many files at once, any mix of formats (IFC, RVT/RFA, DWG/DXF, GLB/OBJ/FBX…): each kind is linked in one step",
    "DXF / SVG / PNG underlay for plan tracing, or 3D drawing reference",
    "Query linked drawings by layer, element type, name / text, colour, linetype",
    "Auto Dimension: pick the first edge and the last edge - every wall, column, door and window between them is dimensioned",
    "Radial Dimension: pick center then edge — R =",
    "Draw a filled region with hatch pattern (plan view)",
    "Pick a standard hatch pattern (ANSI/ISO), then apply it to the selected region or draw a new filled region",
    "Draw a masking region to hide geometry (plan view)",
    "Place a revision cloud in the active plan view",
    "Parametric Family Creator — parameters, constraints, extrusion / revolve / sweep geometry, library save",
    "Draw a plan outline and create a parametric family from it",
    "Inspect and edit family parameters, rebuild geometry, open sketch",
    "New view filter",
    "Elements matching the rule get these graphics overrides",
    "Print the current view",
    "Batch-plot sheets to PDF",
    "Copy the selection to the clipboard, then delete it",
    "Place copies of the clipboard slightly offset from the originals",
    "Large cost and carbon S-curves; click or drag to move the 4D date",
    "Import carbon factors from a CSV or JSON file (type, unit, kgCO2e per unit)",
    "Finish placing and return to Modify",
    "Finish the current chain and keep the tool",
    "Cancel the current segment / chain",
    "Continue drawing from the last end point",
    "Join the selected walls",
    "Select every element of the same type",
    "Keep only the checked categories in the current selection",
    "Restore the previous selection (Revit: Ctrl+Left)",
    "Copy: place copies at new points",
    "Align the selected elements on X",
    "Align the selected elements on Z",
    "Trim or extend two line elements to a corner",
    "Reverse the drawing direction",
    "Join walls that meet at a corner",
    "Tab: select the branch, then the whole network, then back to one run",
    "Temporary isolate",
    "Temporary hide",
    "Modify | Linked Selection",
  ];
  for (const tip of tips) {
    must(arBlock.includes(`"${tip}": `), `Arabic dictionary should carry the ribbon tooltip: ${tip.slice(0, 60)}`);
    const probe = tip.length > 70 ? tip.slice(0, 50) : tip;
    must(src.includes(probe.replace(/\\"/g, '"')), `no ribbon source builds the tooltip starting "${probe.slice(0, 40)}", update this guard`);
  }
});

t("Plan command line: the prompt label follows the locale", () => {
  const src = read("src/features/plan-command-line.ts");
  const plan = read("src/features/plan-view-panel.ts");
  // The label is built before the locale is applied at boot and only rewrites
  // when the prompt changes, so a cold Arabic boot showed "Command ›".
  must(
    src.includes('window.addEventListener("obs-locale-changed", () => queueMicrotask(refresh))'),
    "the command line label must redraw AFTER the DOM dictionary swaps, not inside the event",
  );
  must(src.includes("setTimeout(refresh, 0)"), "the label must also redraw once after boot");
  must(
    src.includes('domTIn(currentDomLang(), "Command")'),
    "the idle prompt must resolve its word against the current language directly, not the shared dictionary",
  );
  must(read("src/core/dom-translate.ts").includes("export function domTIn("), "domTIn is the direct-lookup helper this depends on");
  must(plan.includes('default: return domT("Command")'), "the idle prompt must resolve through domT");
});

t("2D drawing workspace: its own tooltips read Arabic", () => {
  const dict = read("src/core/i18n-dicts.ts");
  const arBlock = dict.slice(dict.indexOf("ar: {"));
  const cad = read("src/features/cad-viewer.ts");
  // The drawing workspace's ribbon buttons, layer and text panels, zoom
  // controls and clipboard actions. Command names, shortcuts and format names
  // inside them stay Latin.
  const tips = [
    "AI Copilot — ask questions or run commands in this drawing",
    "Annotation scale (CANNOSCALE) — text, leaders and dimension arrowheads render at this scale; click to cycle 1:1 → 1:2 → 1:5 → 1:10 → 1:20 → 1:50 → 1:100",
    "Application menu",
    "Arc (A)",
    "Box (B)",
    "Choose between overlapping entities (SELECTIONCYCLING / Ctrl+W)",
    "Circle (C)",
    "Close drawing",
    "Copy (CO)",
    "Copy selection to the cross-drawing clipboard (Ctrl+C / Ctrl+Shift+C / COPYCLIP)",
    "Cut selection to the clipboard (Ctrl+X)",
    "Dynamic Input (F12)",
    "Dynamic UCS (F6)",
    "Edit the text content of a picked TEXT / MTEXT object (ED / DDEDIT)",
    "Entity count per layer (LAYERSTATS)",
    "Erase (E)",
    "Erase Sel",
    "Erase selected (DEL / E)",
    "Fence (FE)",
    "Full Screen (Ctrl+0)",
    "Grid (F7)",
    "Hide ALL layers of the current selection at once (LAYHIDEM / HM)",
    "Hide Multi",
    "Hide layers by name pattern (LAYFILTER A-*)",
    "Invert on/off visibility of every layer (LAYINV)",
    "Isolate the layer of a picked object — hide every other layer (LAYISO)",
    "Lasso (LSO)",
    "Lay List",
    "Lay Stats",
    "Leader (Y)",
    "Line (L)",
    "Linetype Manager: load linetypes, set current, global scale (LT)",
    "List layers and ON/OFF state (LAYLIST)",
    "MLeader (MLD)",
    "Match Layer",
    "Match Properties (MA)",
    "Mirror (MI)",
    "Move (M)",
    "New layout",
    "New tool",
    "Object Snap (F3)",
    "Offset (O)",
    "Open a DWG or DXF drawing",
    "Open drawing",
    "Open drawings",
    "Ortho (F8)",
    "Paint the selection over everything else — control what hatches and wipes cover (DRAWORDER Front)",
    "Pan (P)",
    "Paste clipboard at original coordinates (Ctrl+Alt+V / PASTEORIG)",
    "Paste clipboard at the cursor — click to place, click again for another copy (Ctrl+V / Ctrl+Shift+V / PASTECLIP)",
    "Paste to Origin",
    "Place multiline text (MTEXT)",
    "Pline (PL)",
    "Plot to PDF / paper",
    "Polar Tracking (F10)",
    "Quick Measure",
    "Rectang (REC)",
    "Reference line tracking (axis guides while drawing)",
    "Restore the layers hidden by LAYISO (LAYUNISO)",
    "Rotate (RO)",
    "Rotate 90° CCW",
    "Rotate 90° CW",
    "Save DXF (QSAVE)",
    "Scale (SC)",
    "Select (S)",
    "Select every object on the layers of the selection (SELBYLAYER)",
    "Select objects matching the selected set by type, layer, colour, linetype or lineweight (SELECTSIMILAR)",
    "Send the selection behind all other objects (DRAWORDER Back)",
    "Show Multi",
    "Show all layers of the selection (LAYSHOWM)",
    "Snap to grid (F9)",
    "Text (T)",
    "Text Style Manager: fonts, heights, presets (ST)",
    "Text Styles",
    "To Back",
    "To Front",
    "Toggle model/paper space",
    "Turn off the layer of a picked object (LAYOFF)",
    "UCS display — ON applies the drawing's saved view rotation (like AutoCAD); OFF shows raw world coordinates",
    "Undo (Ctrl+Z / U)",
    "ViewCube — Top View / Extents (Home)",
    "Zoom Extents (Z E)",
    "Zoom Previous (Backspace)",
    "Zoom Window (Z W)",
    "Zoom extents (Z E)",
    "drawing workspace Layer Properties Manager (LA)",
  ];
  for (const tip of tips) {
    must(arBlock.includes(`"${tip}": `), `Arabic dictionary should carry the drawing workspace tooltip: ${tip.slice(0, 50)}`);
  }
  const probes = ["Application menu", "Open a DWG or DXF drawing", "Plot to PDF / paper", "Zoom Previous (Backspace)"];
  for (const probe of probes) {
    must(cad.includes(probe), `the drawing workspace no longer builds the tooltip "${probe}", update this guard`);
  }
});

t("Drawing engine file and load lines: the words are Arabic, the command tokens Latin", () => {
  const dict = read("src/core/i18n-dicts.ts");
  const arBlock = dict.slice(dict.indexOf("ar: {"));
  const cad = read("src/features/cad-viewer.ts");
  const convert = read("src/modules/drawings/dwg-convert.ts");
  const link = read("src/modules/cad-link/index.ts");
  // The composed lines are glued from domT words around the file name and the
  // counts, so the sentence reads Arabic and the numbers stay numbers. domT
  // returns its input when no dictionary is loaded, which is what keeps the
  // engine's own unit tests reading English.
  for (const word of ["Reading", "Loaded:", "entities", "layers", "drawable entities on", "not drawn:", "model space was empty"]) {
    must(arBlock.includes('"' + word + '": '), "Arabic dictionary should carry the composed-line word: " + word);
  }
  must(cad.includes('domT("Loaded:")'), "the Loaded line should glue its words through domT");
  must(cad.includes('domT("Reading")'), "the Reading line should glue its words through domT");
  must(convert.includes('domT("drawable entities on")'), "the DWG summary should glue its words through domT");
  must(link.includes('domT("drawable entities on")'), "the DXF link summary should glue its words through domT");
  const statics = [
    "Opened on the view saved in the drawing.",
    "EXPORTSEL: nothing selected.",
    "OPENPL: select polylines first.",
    "IMPORT: not available inside BEDIT — close the session with BCLOSE first.",
    "EXPORT SVG: use SVGSAVE.",
    "EXPORT PNG: use SHAREVIEW.",
    "EXPORT PDF: use PLOT.",
    "Nothing to export — the model has no drawable entities.",
  ];
  for (const line of statics) {
    must(cad.includes(line), "the drawing engine no longer prints " + line.slice(0, 40));
    must(arBlock.includes('"' + line + '": '), "Arabic dictionary should carry the line " + line.slice(0, 40));
  }
});

t("2D plan tool hints: the line under the drawing reads Arabic", () => {
  const dict = read("src/core/i18n-dicts.ts");
  const arBlock = dict.slice(dict.indexOf("ar: {"));
  const plan = read("src/features/plan-view-panel.ts");
  // Every tool writes its own status line under the plan. Keys, tool names and
  // unit symbols inside them stay as they are (Delete, Ctrl+Z, Tab, Esc, H/V).
  const probes = [
    "Use Architecture / Annotate tabs to model",
    "Modify | Select",
    "Modify | Place Room",
    "Pan ",
    "Modify | Copy",
    "Modify | Fillet",
    "Modify | Offset",
    "Modify | Mirror",
    "Modify | Rotate",
    "Modify | Move",
    "Modify | Place Linear Dimension",
    "Modify | Place Angular Dimension",
    "Modify | Place Radial Dimension",
    "Modify | Place Diameter Dimension",
    "Modify | Place Arc Length Dimension",
    "Modify | Spot Elevation",
    "Modify | Spot Coordinate",
    "Modify | Slope Dimension",
    "Modify | Place Aligned Dimension",
    "Modify | Auto Dimension",
    "Text ",
    "Masking Region",
  ];
  for (const probe of probes) {
    must(plan.includes(probe), `no plan tool builds the hint starting "${probe}", update this guard`);
  }
  // The dictionary side: one entry per hint the panel writes.
  const hints = read("src/features/plan-view-panel.ts").match(/toolHint\.textContent = ("(?:[^"\\]|\\.)*")/g) || [];
  must(hints.length > 15, "the plan's tool hints are no longer assigned through toolHint.textContent");
  const arabicHints = (arBlock.match(/"تعديل \|/g) || []).length;
  must(arabicHints >= 18, `the Arabic dictionary should carry the plan's Modify hints, found ${arabicHints}`);
  must(arBlock.includes('"منطقة حجب: انقر نقاط المضلع'), "Arabic dictionary should carry the masking region hint");
  must(arBlock.includes('"نص · انقر لوضع ملاحظة"'), "Arabic dictionary should carry the text tool hint");
});

t("Command window: a composed line keeps the command's own name Latin", () => {
  // The lines the engine builds at run time put the command name in front of a
  // sentence. The name has to stay outside domT, or a bulk pass could translate
  // the one token that makes the line usable.
  const hits = cad.match(/\$\{cmd\}: \$\{domT\(/g) || [];
  must(hits.length >= 4, "expected the command-name lines to keep the token outside domT, found " + hits.length);
  must(!/\$\{domT\(`\$\{cmd\}/.test(cad), "a composed line puts the command name inside the translated text");
  const dict = read("src/core/i18n-dicts.ts");
  for (const k of ["select two or more objects.", "object(s) centred.",
    "not available inside BEDIT — close the session with BCLOSE first.",
    "select a table first (or draw one — this command needs exactly one table when nothing is selected).",
    "Drawing controls ready. Wheel zooms, drag pans, click selects. Type commands or pick tools."]) {
    must(dict.includes(k), `no dictionary entry for: ${k}`);
  }
  must(/object\(s\) centred\.\": \"تم توسيط العناصر:/.test(dict), "the centred line has no Arabic label");
});
t("Command window: ESC cancels instead of printing an unknown command", () => {
  // The capture handler swallows the real key, but a pasted or scripted "ESC"
  // reached the parser and answered with an unknown-command error for the
  // cancel key. The parser now treats it as the cancel it means.
  must(/if \(\/\^ESC\(APE\)\?\$\/i\.test\(trimmed\)\)/.test(cad), "the parser no longer treats a typed ESC as cancel");
  const body = cad.slice(cad.indexOf("if (/^ESC(APE)?$/i.test(trimmed))"), cad.indexOf("if (/^ESC(APE)?$/i.test(trimmed))") + 200);
  must(/onEscape\(\)/.test(body), "the typed ESC branch does not call the cancel handler");
  must(/domT\("Unknown command"\)/.test(cad), "the unknown-command line is not translated");
  must(!/logCmd\(`Unknown command "\$\{trimmed\}"\. Press \?/.test(cad), "the unknown-command line is still a bare English template");
});
t("Drawing units: the word for a unitless drawing is Arabic, the unit tokens stay Latin", () => {
  // The load line and the properties panel print the drawing's unit inside an
  // Arabic sentence. "unitless" is the only one that is a word; mm, cm, m, in
  // and ft are tokens and must not be looked up.
  must(/const unitWord = \(u\?: string\): string => \(u && u !== "unitless" \? u : domT\("unitless"\)\)/.test(cad),
    "the unit word helper no longer keeps the tokens and translates only unitless");
  must(!/\$\{doc\.units \|\| "mm"\}/.test(cad), "the load line still prints the raw unit");
  must(!/row\("Units", doc\.units \?\? "unitless"\)/.test(cad), "the properties panel still prints the raw unit");
  must(read("src/core/i18n-dicts.ts").includes('"unitless": "بدون وحدة"'), "no Arabic entry for unitless");
});
t("Cancel toast and footer: the scope ids are words, not internal names", () => {
  // The toast used to print "Cancelled: plan-view, authoring-tool" - internal
  // scope ids, in any language. The ids map to words and go through domT.
  const esc = read("src/core/escape-all.ts");
  must(/canceled\.map\(scopeLabel\)/.test(esc), "the toast no longer maps scope ids to words");
  must(/"plan-view": "plan view"/.test(esc), "plan-view has no label");
  must(/"authoring-tool": "authoring tool"/.test(esc), "authoring-tool has no label");
  const dict = read("src/core/i18n-dicts.ts");
  must(dict.includes('"plan view": "عرض المخطط"'), "no Arabic for plan view");
  must(dict.includes('"Cancelled — all commands ended": "أُلغي — انتهت كل الأوامر"'), "no Arabic for the footer cancel line");
  must(/footerStatus\(domT\("Cancelled \\u2014 all commands ended"\)\)/.test(plan), "the plan footer cancel line is not translated");
});
t("Command window: the 0 found result line is Arabic and the command name stays Latin", () => {
  // "EXPLODE — 0 found" fired on every command whose pick found nothing and was
  // outside the five ${cmd} lines: some sites are prefixed with the command name
  // in the literal, some are a bare "0 found".
  must(!/logCmd\("0 found"\)/.test(cad), "a bare 0 found line is still untranslated");
  must(!/logCmd\("Command: EXPLODE — 0 found"\)/.test(cad), "the EXPLODE 0 found line is still a bare literal");
  must(/logCmd\(`Command: EXPLODE — \$\{domT\("0 found"\)\}`\)/.test(cad), "the EXPLODE line lost its command name");
  must(/logCmd\(`\$\{sel\.size\} \$\{domT\("found"\)\}`\)/.test(cad), "the selection count line is not translated");
  const dict = read("src/core/i18n-dicts.ts");
  must(dict.includes('"0 found": "لم يُعثر على شيء"'), "no Arabic entry for 0 found");
  must(dict.includes('"found": "موجود"'), "no Arabic entry for found");
});
t("Point prompt: the sentence is Arabic and the bracketed keys stay Latin", () => {
  // The prompt under the command window is one sentence per tool and stage.
  // One wrapper puts the whole set through domT; the option keys inside the
  // brackets must survive exactly.
  must(/function toolPrompt\(\): string \{\s*return domT\(toolPromptRaw\(\)\);/.test(cad),
    "toolPrompt no longer routes the whole prompt set through domT");
  must(/c\.fillText\(domT\(text2\)/.test(cad), "the in-canvas prompt is not translated");
  const dict = read("src/core/i18n-dicts.ts");
  for (const [en, ar] of [
    ["Specify next point or [Close/Undo]:", "[Close/Undo]:"],
    ["Specify start point of arc or [C/E]:", "[C/E]:"],
    ["Specify first corner point or [Chamfer/Elevation/Fillet/Thickness/Width/Area]:", "[Chamfer/Elevation/Fillet/Thickness/Width/Area]:"],
  ]) {
    must(dict.includes('"' + en + '"'), `no entry for: ${en}`);
    const i = dict.indexOf('"' + en + '": "');
    must(i > -1 && dict.slice(i, i + 400).includes(ar), `the Arabic for ${en} lost its bracket keys`);
  }
});
t("Status bar and plan compass: the words are translated, the acronyms stay Latin", () => {
  const dicts = read("src/core/i18n-dicts.ts");
  const arStart = dicts.indexOf("  ar: {");
  const arBlock = dicts.slice(arStart, dicts.indexOf("\n  },", arStart));
  const bar = read("src/shell/status-bar.ts");
  const plan = read("src/features/plan-view-panel.ts");
  const hand = [
    ["3D MODEL", "نموذج 3D", bar],
    ["2D DOCS", "مستندات 2D", bar],
    ["LMB confirm · Esc cancel · Enter end chain", "زر الفأرة الأيسر تأكيد · Esc إلغاء · Enter إنهاء السلسلة", bar],
    ["True N:", "الشمال الحقيقي:", plan],
    ["True North up", "الشمال الحقيقي أعلى", plan],
    ["Project North up", "شمال المشروع أعلى", plan],
  ];
  for (const [en, ar, src] of hand) {
    must(src.includes(en), `the source no longer builds "${en}", update this guard`);
    must(arBlock.includes(`"${en}": "${ar}"`), `Arabic dictionary should read ${en} as ${ar}`);
  }
  // The units chip is built from the unit id, so the dictionary has to carry
  // the upper-case form the chip actually renders.
  must(arBlock.includes('"METRIC": "متري"'), "Arabic dictionary is missing the METRIC chip");
  // The compass angle must stay a separate node, or the words cannot translate.
  must(/trueNorthValue\.textContent !== angleText/.test(plan), "the plan compass angle must be written only when it changes");
  must(!/^const trueNorthWords = document\.createElement/m.test(plan), "the compass nodes must not be created at module load, where the Cloudflare build has no document");
  must(!/trueNorthBtn\.textContent = st\.trueNorthAngle/.test(plan), "the plan compass words and angle are one string again");

  // The compass tooltips and the legend: the three sentences main found around
  // the compass, in both spellings the app builds them.
  const north = read("src/features/north-ui.ts");
  const ribbonSrc = read("src/shell/ribbon.ts");
  const compass = [
    ["Set the angle between Project North and True North", "اضبط الزاوية بين شمال المشروع والشمال الحقيقي", plan],
    ["Set the angle between Project North (top of the plan) and True North", "اضبط الزاوية بين شمال المشروع (أعلى المخطط) والشمال الحقيقي", ribbonSrc],
    ["Red = True North · Blue = Project North (the top of the plan)", "الأحمر = الشمال الحقيقي · الأزرق = شمال المشروع (أعلى المخطط)", north],
    ["Red = True North · Blue = Project North", "الأحمر = الشمال الحقيقي · الأزرق = شمال المشروع", plan],
    ["Plan orientation: Project North keeps the model's own up; True North turns the plan so real north is up", "اتجاه المخطط: شمال المشروع يُبقي أعلى النموذج، والشمال الحقيقي يدير المخطط بحيث يكون الشمال الحقيقي أعلى", plan],
  ];
  for (const [en, ar, src] of compass) {
    must(src.includes(en), `the source no longer builds "${en}", update this guard`);
    must(arBlock.includes(`"${en}": "${ar}"`), `Arabic dictionary should read ${en} as ${ar}`);
  }

  // The 2D plan's View Properties panel: the header, the row labels, the
  // select options and the closing note are all Arabic in Arabic mode. The
  // four rows that carry a unit suffix pass the label to row() as a dictionary
  // string and the suffix as its own node, so the guard checks both halves:
  // the label goes through the dictionary and the unit stays Latin.
  const propsRows = ["Level", "View Scale", "Detail Level", "Display Model", "Wall Poché", "Crop View", "Annotation Crop", "Underlay", "Dimension Type", "Dimension Units"];

  for (const sec of ["View Range", "Annotations"]) {
    must(plan.includes(`section("${sec}")`), `the View Properties panel no longer has the ${sec} section`);
    must(arBlock.includes(`"${sec}": `), `Arabic dictionary should carry the ${sec} section`);
  }
  for (const row of propsRows) {
    must(plan.includes(`row("${row}"`), `the View Properties panel no longer has the ${row} row`);
    must(arBlock.includes(`"${row}": `), `Arabic dictionary should carry the View Properties row ${row}`);
  }
  for (const row of ["Cut Plane", "Bottom", "Top", "View Depth"]) {
    must(plan.includes(`row("${row}", lenNum(`), `the ${row} row should pass its label to row() and its unit as a separate node`);
    must(arBlock.includes(`"${row}": `), `Arabic dictionary should carry the View Properties row ${row}`);
  }
  must(plan.includes("const sfx = `(${units.lengthUnitSuffix()})`"), "the View Range rows should keep the unit suffix in the project unit");
  must(plan.includes('Floor Plan · View Properties'), "the View Properties header text is gone");
  must(arBlock.includes('"Floor Plan · View Properties": '), "Arabic dictionary should carry the View Properties header");
  must(plan.includes('BIM-style view properties'), "the View Properties note is gone");
  must(plan.includes('i18nT("Length in")'), "the length fields should translate their title and keep the unit suffix");
  must(arBlock.includes('"BIM-style view properties'), "Arabic dictionary should carry the View Properties note");
  for (const opt of ["Coarse", "Medium", "Fine", "None", "Below"]) {
    must(arBlock.includes(`"${opt}": `), `Arabic dictionary should carry the ${opt} option label`);
  }
});

console.log(`=== Result: ${pass} passed, ${fail} failed ===`); process.exit(fail ? 1 : 0);
